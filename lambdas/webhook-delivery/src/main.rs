//! Webhook delivery Lambda for boject-cms.
//!
//! Runs on an EventBridge schedule (every minute). Each invocation loops,
//! claiming due EXTERNAL deliveries from the `WebhookDelivery` outbox table and
//! POSTing them, until the invocation is close to its deadline. Postgres stays
//! the queue: retries, backoff and delivery history keep living in the same
//! columns the admin UI already reads.
//!
//! INTERNAL webhooks (search sync, cache invalidation) are not handled here:
//! they stay in the Node container, which owns the Prisma/Meili/Redis clients.

mod sign;
mod ssrf;
mod worker;

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use lambda_runtime::{run, service_fn, Error, LambdaEvent};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;

use worker::Config;

/// Stop claiming new work once less than this is left before the Lambda
/// deadline. It must cover a DNS lookup plus the 10s request timeout plus the
/// final status UPDATE, or a delivery could be cut off mid-flight. (A cut-off
/// delivery is not lost: its lease expires and it is retried.)
const SAFETY_MARGIN: Duration = Duration::from_secs(15);

/// How long to wait between polls when the outbox is empty.
const IDLE_POLL: Duration = Duration::from_secs(1);

#[tokio::main]
async fn main() -> Result<(), Error> {
    lambda_runtime::tracing::init_default_subscriber();

    // Created once per container and reused by warm invocations. Lazy, so a
    // cold start doesn't fail before the first invocation if the DB is slow.
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy(&std::env::var("DATABASE_URL")?)?;

    let cfg = Config {
        allow_private: std::env::var("WEBHOOK_ALLOW_PRIVATE_URLS").as_deref() == Ok("true"),
        dns_timeout: ssrf::clamp_timeout(std::env::var("WEBHOOK_DNS_TIMEOUT_MS").ok()),
    };

    let (pool, cfg) = (&pool, &cfg);
    run(service_fn(move |event: LambdaEvent<Value>| async move {
        handler(pool, cfg, event).await
    }))
    .await
}

async fn handler(pool: &PgPool, cfg: &Config, event: LambdaEvent<Value>) -> Result<Value, Error> {
    let deadline = UNIX_EPOCH + Duration::from_millis(event.context.deadline);
    let mut claimed = 0;

    loop {
        let remaining = deadline
            .duration_since(SystemTime::now())
            .unwrap_or_default();
        if remaining < SAFETY_MARGIN {
            break;
        }

        let n = worker::tick(pool, cfg).await?;
        claimed += n;
        if n == 0 {
            tokio::time::sleep(IDLE_POLL).await;
        }
    }

    tracing::info!(claimed, "invocation finished");
    Ok(json!({ "claimed": claimed }))
}
