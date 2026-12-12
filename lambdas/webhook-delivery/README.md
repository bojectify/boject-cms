# webhook-delivery (Rust Lambda): draft

Delivers EXTERNAL webhooks from the `WebhookDelivery` outbox table. Port of
`apps/cms/server/utils/webhookWorker.ts`. INTERNAL webhooks (search sync and
cache invalidation) stay in the Node container.

This is optional, for AWS deployments only. The self-hosted Docker image keeps
the in-process worker. Tracked in #539; it depends on the Node-side changes in
#87.

## How it runs

- EventBridge Scheduler: `rate(1 minute)`. Lambda timeout 60s, arm64,
  `provided.al2023`.
- Each invocation claims batches of 10 due rows and delivers up to 10 at
  once. It stops 15s before its deadline.
- Claiming is one `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`
  that moves `nextAttemptAt` 60s ahead (a lease). Overlapping invocations
  never double-deliver. If an invocation crashes, its rows become due again
  when the lease ends, so delivery is at-least-once as before.

## Environment

| Variable                     | Notes                                                                  |
| ---------------------------- | ---------------------------------------------------------------------- |
| `DATABASE_URL`               | Same database as the CMS. Put it in Secrets Manager and use RDS Proxy. |
| `WEBHOOK_ALLOW_PRIVATE_URLS` | `true` only for dev. Production pins DNS and blocks private IPs.       |
| `WEBHOOK_DNS_TIMEOUT_MS`     | Optional. Default 3000, clamped to 100–30000.                          |

The function needs to run in the VPC (to reach Postgres) **and** reach the
internet (through a NAT gateway), because it calls customer URLs.

## Build and deploy

```bash
cargo lambda build --release --arm64
cargo lambda deploy webhook-delivery   # or use SAM/CDK (cargo-lambda-cdk)
```

## Tests

```bash
cargo test                                                   # unit tests
TEST_DATABASE_URL=postgres://…/boject_scratch cargo test     # + end-to-end; TRUNCATES webhook tables
```

The end-to-end test needs a database with all of `apps/cms/prisma/migrations`
applied. Never point it at a database you care about.

## Required change on the Node side (#87, not made yet)

Both workers would otherwise pick up EXTERNAL rows. #87 adds
`WEBHOOK_EXTERNAL_DELIVERY=external`; when it's set, the in-process worker
claims INTERNAL webhooks only, e.g.:

```sql
SELECT d.id, d."webhookId", d.event, d.payload, d.attempts, d.status
FROM "WebhookDelivery" d
JOIN "Webhook" w ON w.id = d."webhookId"
WHERE d.status = 'PENDING' AND w.kind = 'INTERNAL'
  AND (d."nextAttemptAt" IS NULL OR d."nextAttemptAt" <= NOW())
ORDER BY d."nextAttemptAt" ASC NULLS FIRST
LIMIT ${batchSize}
FOR UPDATE OF d SKIP LOCKED
```

## Differences from the Node worker

- **Redirects aren't followed.** A 3xx counts as a failed attempt. Following
  one could send the request to an internal host.
- **IP-literal URLs are checked at dispatch too**, not only when the webhook
  is saved. `::` (unspecified) is also treated as private.
- **The body is `payload::text` from Postgres.** Its whitespace differs from
  `JSON.stringify`, but the signature covers the exact bytes sent, so
  verification is unaffected.
- **The response body is read up to 2048 bytes only.** Node reads the whole
  body and then slices it. NUL bytes are stripped (Postgres `text` rejects them).
- **There's no "webhook no longer exists" branch.** Deleting a webhook
  cascades to its deliveries.
