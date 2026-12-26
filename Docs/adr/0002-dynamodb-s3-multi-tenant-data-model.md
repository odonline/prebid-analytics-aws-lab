# ADR 0002 - Multi-tenant data model on DynamoDB and S3

- Status: Proposed (becomes Accepted after the access patterns are verified in B4)
- Date: 2026-12-25
- Step: 2 (see [lesson 02](../Learn/02-s3-dynamodb-tenant-model.md), Part B)

## Context

The platform we migrate keeps live counters in a Redis time-series store, cold summaries and settings in SQL, and optional raw events in SQL. The lab replicates its functionality on AWS as a migration exercise, to learn how to build, scale and operate it. Tenant is the site, identified by the `clientId` that the SDK sends with every request. The emulator from [ADR 0001](0001-local-aws-emulator-in-docker.md) is the runtime. This repo is public, so the ADR describes our design and not the internals of the source platform.

## Decision

- **Pool tenancy.** All sites share the same tables and bucket. The `siteId` is the first part of every key.
- **`prebid-lab-sites`** (DynamoDB, on-demand): `pk=SITE#{siteId}`; `sk=META` (site, hashed `apiKey`, settings) or `sk=DIM#{type}#{value}` (which bidders, ad units, geos and sizes exist).
- **`prebid-lab-metrics`** (DynamoDB, on-demand): `pk=SITE#{siteId}#{dimensionType}#{dimensionValue}`; `sk=H#{UTC hour}` or `D#{site-local date}`. Integer counters updated with `UpdateItem ADD`; revenue and CPM sums as integer cents. Hourly rows carry `expiresAt` (epoch seconds) and TTL; daily rows do not expire.
- **`prebid-lab-raw-events`** (S3): `raw/{siteId}/{yyyy}/{MM}/{dd}/{HH}/{batchId}.jsonl`, one object per event batch, with one lifecycle rule for the `raw/` prefix that expires objects after 7 days (a lab value: the same window as the hourly rows, enough to reprocess a recent error without keeping events that may hold user data for longer).
- Users and `UserSite` are out of scope until RDS (step 6).

## Alternatives considered

Compared on paper only; none was run in the emulator.

| Decision | Chosen | Alternative | Why not (for now) |
|----------|--------|-------------|-------------------|
| Tenancy | Pool: shared tables, `siteId` in every key | Silo: a table and bucket per site | More resources to create, tag and monitor per site; the isolation benefit can wait for a tenant that needs it |
| Counter writes | Aggregate before writing, simple key | Write sharding: suffix on `pk`, sum on read | Sharding makes every read a fan-out; keep it for an item that stays hot after aggregation |
| Hourly and daily rows | Seed both; ingestion path decided in step 3 | Roll-up job from hourly to daily | Needs a scheduled runtime that does not exist yet |
| Raw events | One object per batch | One object per event | More requests and more small objects |
| S3 retention | One rule for `raw/` | One rule per site | The limit of 1,000 lifecycle rules per bucket ([S3 docs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html)) would cap the number of sites |

## Consequences

Expected benefits (to be confirmed in B4):
- One table serves hourly and daily reads, so there is no hot/cold merge at read time.
- Each access pattern should be a single `GetItem` or a range `Query` on the primary key; no secondary index is planned.
- On-demand billing means no capacity planning; the key design is the one a production system would start from.

Negative and risks:
- Hot item: all events of a busy site add to the same global hourly item (partition limit of 1,000 write units per second). Needs aggregation before writing, or write sharding.
- Write amplification: one batch updates many items, twice (hourly and daily), and `BatchWriteItem` cannot add to counters.
- TTL and lifecycle expiry are asynchronous (a few days); reads must filter expired rows and not depend on them.
- Daily rows never expire: storage grows without bound in production.
- Pool tenancy shares capacity between tenants (noisy neighbour); isolation by IAM is not testable in the emulator and is left to step 7.
- Deliberate simplifications: revenue is summed on `bidWon`, not after a confirmed render; `apiKey` is stored hashed.
- Known gap: counters on a table with secondary indexes were not covered by the fidelity tests; the design has no such index.
