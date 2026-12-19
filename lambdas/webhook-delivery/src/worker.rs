//! Claim → deliver → record. Port of `server/utils/webhookWorker.ts`
//! (EXTERNAL deliveries only).

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures::{stream, StreamExt};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use url::Url;

use crate::sign::sign;
use crate::ssrf;

/// Same schedule as `webhookBackoff.ts`: wait before attempt N+1.
const BACKOFF_SECS: [f64; 6] = [1.0, 10.0, 60.0, 600.0, 3_600.0, 21_600.0];
const MAX_ATTEMPTS: i32 = BACKOFF_SECS.len() as i32;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const RESPONSE_BODY_MAX: usize = 2048;
const ERROR_MAX: usize = 500;

const BATCH_SIZE: i64 = 10;
const CONCURRENCY: usize = 10;

/// A claimed row is hidden from other workers for this long. If this Lambda
/// dies mid-delivery the lease runs out and the row is picked up again
/// (at-least-once, as today). Must exceed DNS timeout + request timeout.
const LEASE_SECS: f64 = 60.0;

pub struct Config {
    pub allow_private: bool,
    pub dns_timeout: Duration,
}

#[derive(FromRow)]
struct Claimed {
    id: String,
    event: String,
    /// `payload::text`: the exact bytes we sign and send.
    payload: String,
    attempts: i32,
    url: Option<String>,
    secret: Option<String>,
}

/// Claim due rows by pushing their `nextAttemptAt` forward by the lease,
/// in one statement. This fixes the `TODO(multi-worker)` race in the Node
/// worker (whose `FOR UPDATE SKIP LOCKED` lock ends with its SELECT), so
/// overlapping invocations are safe.
///
/// Only EXTERNAL webhooks; the Node container keeps the INTERNAL ones.
/// Times are UTC because Prisma stores `DateTime` as `timestamp without time zone` in UTC.
const CLAIM_SQL: &str = r#"
UPDATE "WebhookDelivery" d
SET "nextAttemptAt" = timezone('utc', now()) + make_interval(secs => $2)
FROM "Webhook" w
WHERE w.id = d."webhookId"
  AND d.id IN (
    SELECT d2.id
    FROM "WebhookDelivery" d2
    JOIN "Webhook" w2 ON w2.id = d2."webhookId"
    WHERE d2.status = 'PENDING'
      AND w2.kind = 'EXTERNAL'
      AND (d2."nextAttemptAt" IS NULL OR d2."nextAttemptAt" <= timezone('utc', now()))
    ORDER BY d2."nextAttemptAt" ASC NULLS FIRST
    LIMIT $1
    FOR UPDATE OF d2 SKIP LOCKED
  )
RETURNING d.id, d.event::text AS event, d.payload::text AS payload, d.attempts, w.url, w.secret
"#;

/// One UPDATE shape for every outcome. `$8` (retry delay in seconds) is NULL
/// for terminal outcomes, which also sets `completedAt`.
const RECORD_SQL: &str = r#"
UPDATE "WebhookDelivery" SET
  status = $2::"DeliveryStatus",
  attempts = $3,
  "lastRequestHeaders" = COALESCE($4::jsonb, "lastRequestHeaders"),
  "lastResponseCode" = $5,
  "lastResponseBody" = $6,
  "lastError" = $7,
  "nextAttemptAt" = CASE WHEN $8::float8 IS NULL THEN NULL
                         ELSE timezone('utc', now()) + make_interval(secs => $8::float8) END,
  "completedAt"   = CASE WHEN $8::float8 IS NULL THEN timezone('utc', now()) ELSE NULL END
WHERE id = $1
"#;

#[derive(Debug)]
struct Outcome {
    status: &'static str,
    attempts: i32,
    request_headers: Option<Value>,
    response_code: Option<i32>,
    response_body: Option<String>,
    error: Option<String>,
    retry_in_secs: Option<f64>,
}

impl Outcome {
    /// For deliveries that end before any HTTP request is made.
    fn terminal(status: &'static str, attempts: i32, error: &str) -> Self {
        Outcome {
            status,
            attempts,
            request_headers: None,
            response_code: None,
            response_body: None,
            error: Some(error.to_owned()),
            retry_in_secs: None,
        }
    }
}

/// Claim one batch and deliver it concurrently. Returns how many rows were claimed.
pub async fn tick(pool: &PgPool, cfg: &Config) -> Result<usize, sqlx::Error> {
    let rows: Vec<Claimed> = sqlx::query_as(CLAIM_SQL)
        .bind(BATCH_SIZE)
        .bind(LEASE_SECS)
        .fetch_all(pool)
        .await?;
    let claimed = rows.len();

    stream::iter(rows)
        .for_each_concurrent(CONCURRENCY, |row| async move {
            let id = row.id.clone();
            let outcome = deliver(cfg, row).await;
            if let Err(err) = record(pool, &id, &outcome).await {
                // The lease will expire and the delivery will be retried.
                tracing::error!(delivery_id = %id, ?err, "failed to record delivery outcome");
            }
        })
        .await;

    Ok(claimed)
}

async fn deliver(cfg: &Config, row: Claimed) -> Outcome {
    let attempts = row.attempts + 1;

    // (No "webhook no longer exists" branch: the claim is an inner join, and
    // deleting a Webhook cascades to its deliveries.)
    let (Some(raw_url), Some(secret)) = (row.url.as_deref(), row.secret.as_deref()) else {
        return Outcome::terminal(
            "DEAD_LETTERED",
            attempts,
            "External webhook is missing a URL or secret",
        );
    };

    let client = match build_client(cfg, raw_url).await {
        Ok(client) => client,
        // A DNS or SSRF rejection is FAILED, with no retry, as in Node.
        Err(err) => {
            tracing::warn!(delivery_id = %row.id, ?err, "webhook dispatch blocked");
            return Outcome::terminal("FAILED", attempts, err.message());
        }
    };

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock after 1970")
        .as_secs();
    let signature = sign(secret, ts, &row.payload);

    let headers = [
        ("Content-Type", "application/json".to_owned()),
        ("User-Agent", "boject-cms".to_owned()),
        ("X-Boject-Event", row.event.clone()),
        ("X-Boject-Delivery-Id", row.id.clone()),
        ("X-Boject-Timestamp", ts.to_string()),
        ("X-Boject-Signature", format!("sha256={signature}")),
    ];
    let request_headers: Value = headers
        .iter()
        .map(|(k, v)| (k.to_string(), json!(v)))
        .collect::<serde_json::Map<_, _>>()
        .into();

    let mut req = client.post(raw_url).body(row.payload);
    for (name, value) in &headers {
        req = req.header(*name, value);
    }

    // As in Node: a status code counts even if reading the body then fails.
    let (response_code, response_body, error) = match req.send().await {
        Ok(resp) => {
            let code = i32::from(resp.status().as_u16());
            match read_capped(resp).await {
                Ok(body) => (Some(code), Some(body), None),
                Err(err) => (Some(code), None, Some(error_text(&err))),
            }
        }
        Err(err) => (None, None, Some(error_text(&err))),
    };

    let succeeded = matches!(response_code, Some(200..=299));
    let (status, retry_in_secs) = if succeeded {
        ("SUCCESS", None)
    } else if attempts < MAX_ATTEMPTS {
        ("PENDING", Some(BACKOFF_SECS[(attempts - 1) as usize]))
    } else {
        ("DEAD_LETTERED", None)
    };

    Outcome {
        status,
        attempts,
        request_headers: Some(request_headers),
        response_code,
        response_body,
        error: if succeeded { None } else { error },
        retry_in_secs,
    }
}

/// A client per delivery, so the DNS pin applies to this one host only.
async fn build_client(cfg: &Config, raw_url: &str) -> Result<reqwest::Client, ssrf::DnsError> {
    let mut builder = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        // Don't follow redirects: a 3xx to an internal host would get around
        // the SSRF check. A redirect now counts as a failed attempt.
        .redirect(reqwest::redirect::Policy::none());

    if !cfg.allow_private {
        let url = Url::parse(raw_url).map_err(|_| ssrf::DnsError::InvalidUrl)?;
        if let Some(pinned) = ssrf::resolve_public(&url, cfg.dns_timeout).await? {
            let host = url.host_str().ok_or(ssrf::DnsError::InvalidUrl)?;
            builder = builder.resolve(host, pinned);
        }
    }

    builder.build().map_err(|_| ssrf::DnsError::InvalidUrl)
}

/// Read at most RESPONSE_BODY_MAX bytes, so a huge response can't use up the
/// Lambda's memory. Node reads the whole body and then slices it.
async fn read_capped(mut resp: reqwest::Response) -> reqwest::Result<String> {
    let mut buf = Vec::with_capacity(RESPONSE_BODY_MAX);
    while let Some(chunk) = resp.chunk().await? {
        let take = chunk.len().min(RESPONSE_BODY_MAX - buf.len());
        buf.extend_from_slice(&chunk[..take]);
        if buf.len() == RESPONSE_BODY_MAX {
            break;
        }
    }
    Ok(pg_safe(String::from_utf8_lossy(&buf).into_owned()))
}

/// reqwest's top-level message is generic ("error sending request"), so
/// include the source chain: it holds the useful part (timeout, TLS, refused).
fn error_text(err: &(dyn std::error::Error + 'static)) -> String {
    let mut text = err.to_string();
    let mut source = err.source();
    while let Some(inner) = source {
        text.push_str(": ");
        text.push_str(&inner.to_string());
        source = inner.source();
    }
    pg_safe(text.chars().take(ERROR_MAX).collect())
}

/// Postgres `text` can't hold NUL bytes, and a receiver can send them.
fn pg_safe(s: String) -> String {
    if s.contains('\0') {
        s.replace('\0', "")
    } else {
        s
    }
}

async fn record(pool: &PgPool, id: &str, o: &Outcome) -> Result<(), sqlx::Error> {
    sqlx::query(RECORD_SQL)
        .bind(id)
        .bind(o.status)
        .bind(o.attempts)
        .bind(&o.request_headers)
        .bind(o.response_code)
        .bind(&o.response_body)
        .bind(&o.error)
        .bind(o.retry_in_secs)
        .execute(pool)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_matches_node_schedule() {
        // webhookBackoff.ts: 1s, 10s, 1m, 10m, 1h, 6h; MAX_ATTEMPTS = 6.
        assert_eq!(MAX_ATTEMPTS, 6);
        assert_eq!(BACKOFF_SECS[0], 1.0);
        assert_eq!(BACKOFF_SECS[5], 21_600.0);
    }

    #[test]
    fn strips_nul_bytes() {
        assert_eq!(pg_safe("a\0b".into()), "ab");
    }
}

/// End-to-end against a real, migrated boject-cms database. Skipped unless
/// `TEST_DATABASE_URL` is set. Truncates the webhook tables.
#[cfg(test)]
mod db_tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Debug, Clone)]
    struct Received {
        path: String,
        headers: Vec<(String, String)>,
        body: String,
    }

    /// Minimal HTTP/1.1 receiver: `/ok` answers 200, anything else 500.
    async fn receiver() -> (String, Arc<Mutex<Vec<Received>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let log = Arc::new(Mutex::new(Vec::new()));
        let log2 = log.clone();
        tokio::spawn(async move {
            loop {
                let (mut sock, _) = listener.accept().await.unwrap();
                let log = log2.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut tmp = [0u8; 4096];
                    let (head_end, len) = loop {
                        let n = sock.read(&mut tmp).await.unwrap();
                        buf.extend_from_slice(&tmp[..n]);
                        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            let head = String::from_utf8_lossy(&buf[..i]).to_lowercase();
                            let len = head
                                .lines()
                                .find_map(|l| l.strip_prefix("content-length: "))
                                .map(|v| v.trim().parse::<usize>().unwrap())
                                .unwrap_or(0);
                            break (i + 4, len);
                        }
                    };
                    while buf.len() < head_end + len {
                        let n = sock.read(&mut tmp).await.unwrap();
                        buf.extend_from_slice(&tmp[..n]);
                    }
                    let head = String::from_utf8_lossy(&buf[..head_end - 4]).to_string();
                    let mut lines = head.lines();
                    let path = lines.next().unwrap().split(' ').nth(1).unwrap().to_string();
                    let headers = lines
                        .filter_map(|l| l.split_once(": "))
                        .map(|(k, v)| (k.to_lowercase(), v.to_string()))
                        .collect();
                    let body = String::from_utf8_lossy(&buf[head_end..head_end + len]).to_string();
                    let ok = path == "/ok";
                    log.lock().unwrap().push(Received {
                        path,
                        headers,
                        body,
                    });
                    let resp: &[u8] = if ok {
                        b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok"
                    } else {
                        b"HTTP/1.1 500 Internal Server Error\r\ncontent-length: 4\r\nconnection: close\r\n\r\nboom"
                    };
                    sock.write_all(resp).await.unwrap();
                });
            }
        });
        (base, log)
    }

    async fn insert_webhook(pool: &PgPool, id: &str, kind: &str, url: Option<&str>) {
        sqlx::query(
            r#"INSERT INTO "Webhook" (id, name, kind, url, secret, "contentTypeIds", events, "updatedAt")
               VALUES ($1, $1, $2::"WebhookKind", $3, 'whsec_test', '{}', '{ENTRY_PUBLISHED}', now())"#,
        )
        .bind(id)
        .bind(kind)
        .bind(url)
        .execute(pool)
        .await
        .unwrap();
    }

    async fn insert_delivery(pool: &PgPool, id: &str, webhook_id: &str, attempts: i32) {
        sqlx::query(
            r#"INSERT INTO "WebhookDelivery" (id, "webhookId", event, "contentTypeId", payload, attempts, "nextAttemptAt")
               VALUES ($1, $2, 'ENTRY_PUBLISHED', 'ct1', jsonb_build_object('deliveryId', $1::text, 'event', 'ENTRY_PUBLISHED'), $3, timezone('utc', now()))"#,
        )
        .bind(id)
        .bind(webhook_id)
        .bind(attempts)
        .execute(pool)
        .await
        .unwrap();
    }

    #[derive(FromRow, Debug)]
    struct Row {
        status: String,
        attempts: i32,
        last_response_code: Option<i32>,
        last_response_body: Option<String>,
        retry_in_future: Option<bool>,
        completed: bool,
        has_headers: bool,
    }

    async fn fetch(pool: &PgPool, id: &str) -> Row {
        sqlx::query_as(
            r#"SELECT status::text AS status, attempts,
                      "lastResponseCode" AS last_response_code,
                      "lastResponseBody" AS last_response_body,
                      "nextAttemptAt" > timezone('utc', now()) AS retry_in_future,
                      "completedAt" IS NOT NULL AS completed,
                      "lastRequestHeaders" IS NOT NULL AS has_headers
               FROM "WebhookDelivery" WHERE id = $1"#,
        )
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn claim_deliver_record() {
        let Ok(db) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("TEST_DATABASE_URL not set; skipping");
            return;
        };
        let pool = PgPool::connect(&db).await.unwrap();
        sqlx::query(r#"TRUNCATE "WebhookDelivery", "Webhook""#)
            .execute(&pool)
            .await
            .unwrap();

        let (base, log) = receiver().await;
        insert_webhook(&pool, "wh-ok", "EXTERNAL", Some(&format!("{base}/ok"))).await;
        insert_webhook(&pool, "wh-fail", "EXTERNAL", Some(&format!("{base}/fail"))).await;
        insert_webhook(&pool, "wh-internal", "INTERNAL", None).await;
        insert_webhook(&pool, "wh-nourl", "EXTERNAL", None).await;

        insert_delivery(&pool, "d-ok", "wh-ok", 0).await;
        insert_delivery(&pool, "d-retry", "wh-fail", 0).await;
        insert_delivery(&pool, "d-dead", "wh-fail", 5).await; // 6th attempt is the last
        insert_delivery(&pool, "d-internal", "wh-internal", 0).await;
        insert_delivery(&pool, "d-nourl", "wh-nourl", 0).await;

        // Localhost receiver, so allow private (as dev does).
        let cfg = Config {
            allow_private: true,
            dns_timeout: Duration::from_secs(1),
        };

        // Two overlapping ticks must not double-claim anything.
        let (a, b) = tokio::join!(tick(&pool, &cfg), tick(&pool, &cfg));
        assert_eq!(
            a.unwrap() + b.unwrap(),
            4,
            "4 EXTERNAL rows claimed once in total"
        );
        // Nothing is due any more: retries are backed off, the rest are terminal.
        assert_eq!(tick(&pool, &cfg).await.unwrap(), 0);

        let ok = fetch(&pool, "d-ok").await;
        assert_eq!(
            (ok.status.as_str(), ok.attempts, ok.last_response_code),
            ("SUCCESS", 1, Some(200))
        );
        assert_eq!(ok.last_response_body.as_deref(), Some("ok"));
        assert!(ok.completed && ok.has_headers);

        let retry = fetch(&pool, "d-retry").await;
        assert_eq!(
            (
                retry.status.as_str(),
                retry.attempts,
                retry.last_response_code
            ),
            ("PENDING", 1, Some(500))
        );
        assert_eq!(retry.retry_in_future, Some(true));
        assert!(!retry.completed);

        let dead = fetch(&pool, "d-dead").await;
        assert_eq!((dead.status.as_str(), dead.attempts), ("DEAD_LETTERED", 6));
        assert!(dead.completed && dead.retry_in_future.is_none());

        let nourl = fetch(&pool, "d-nourl").await;
        assert_eq!(
            (nourl.status.as_str(), nourl.attempts),
            ("DEAD_LETTERED", 1)
        );

        let internal = fetch(&pool, "d-internal").await;
        assert_eq!(
            (internal.status.as_str(), internal.attempts),
            ("PENDING", 0),
            "INTERNAL left for Node"
        );

        // The receiver can verify the signature over exactly the bytes it got.
        let got = log.lock().unwrap().clone();
        assert_eq!(got.len(), 3);
        let okreq = got.iter().find(|r| r.path == "/ok").unwrap();
        let h = |k: &str| {
            okreq
                .headers
                .iter()
                .find(|(n, _)| n == k)
                .map(|(_, v)| v.clone())
                .unwrap()
        };
        let ts: u64 = h("x-boject-timestamp").parse().unwrap();
        assert_eq!(
            h("x-boject-signature"),
            format!("sha256={}", sign("whsec_test", ts, &okreq.body))
        );
        assert_eq!(h("x-boject-delivery-id"), "d-ok");
        assert_eq!(h("x-boject-event"), "ENTRY_PUBLISHED");
        assert_eq!(h("user-agent"), "boject-cms");
        let body: Value = serde_json::from_str(&okreq.body).unwrap();
        assert_eq!(body["deliveryId"], "d-ok");
    }

    #[tokio::test]
    async fn blocks_private_targets_in_production_mode() {
        let cfg = Config {
            allow_private: false,
            dns_timeout: Duration::from_secs(1),
        };
        let row = Claimed {
            id: "d".into(),
            event: "ENTRY_PUBLISHED".into(),
            payload: "{}".into(),
            attempts: 0,
            url: Some("http://127.0.0.1:9/hook".into()),
            secret: Some("s".into()),
        };
        let out = deliver(&cfg, row).await;
        assert_eq!(out.status, "FAILED");
        assert!(out.error.unwrap().contains("private IP"));
    }
}
