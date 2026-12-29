# ADR 0002 - Multi-tenant data model on DynamoDB and S3

- Status: Accepted on 2026-12-28 (the access patterns were verified in B4, and the last architecture review found nothing that blocks it)
- Date: 2026-12-25, revised 2026-12-26 after the architecture and migration parity reviews, and 2026-12-27 (hourly retention, performance by hour of the day, meaning of a batch)
- Step: 2 (see [lesson 02](../Learn/02-s3-dynamodb-tenant-model.md), Part B)

## Context

The platform we migrate keeps live counters in a Redis time-series store, cold summaries and settings in SQL, and optional raw events in SQL. The lab replicates its functionality on AWS as a migration exercise, to learn how to build, scale and operate it. Tenant is the site, identified by the `clientId` that the SDK sends with every request. The emulator from [ADR 0001](0001-local-aws-emulator-in-docker.md) is the runtime. This repo is public, so the ADR describes our design and not the internals of the source platform.

## Decision

- **Pool tenancy.** All sites share the same tables and bucket. The `siteId` is the first part of every key.
- **`prebid-lab-sites`** (DynamoDB, on-demand): `pk=SITE#{siteId}`; `sk=META` (site, hashed `apiKey`, IANA time zone, settings) or `sk=DIM#{type}#{value}` (which values of each dimension exist).
- **`prebid-lab-metrics`** (DynamoDB, on-demand), dimension value in the sort key:
  - `global`, `bidder`, `adunit`, `size`, `renderSize`, `domain`, `mediaType`: `pk=SITE#{siteId}#{dimensionType}`, `sk=H#{UTC hour}#{value}` or `D#{site-local date}#{value}`.
  - `bidderGeo`, `bidderAdUnit`, `bidderDevice`: `pk=SITE#{siteId}#{dimensionType}#{bidder}`, same `sk` with the geo, ad unit or device as the value.
  - `bidderCpm`: `pk=SITE#{siteId}#bidderCpm#{bidder}`, same `sk` with the ad unit as the value. One counter attribute per price range, because the sum of CPM cannot give a distribution.
- **Counters** are integers updated with `UpdateItem ADD`. The source event of each one, the formulas and the dimensions that store it are defined in lesson 02, B1.4.
- **Money** is stored as the sum of CPM in USD times 100, rounded per event. It is not cents earned: earned USD = value / 100 / 1000. `revenue` adds on `bidWon`; `renderedRevenue` adds when the render of that win is confirmed, and is the figure to report. The confirmation uses the time of the render and the dimension values of the win, except in `renderSize`, which uses the size of the render.
- **Two sizes.** `size` is the size of the bid and `renderSize` the size the ad server reports for the render. `renders` by size exists only in `renderSize`; `renderedWins` and `renderedRevenue` are in both. Two counters measure the renders where they differ.
- **Time.** Hourly rows use the UTC hour. Daily rows use the site-local date of the exact event time and are computed from events, not from hourly rows. Hourly rows carry `expiresAt` (start of the hour plus the retention, epoch seconds) and TTL: 9 days, and 92 for the rows of `global`, so that performance by hour of the day covers 7 full days for bidders and 90 for the site. Never less than the live window of the site. Daily rows do not expire.
- **`prebid-lab-raw-events`** (S3): `raw/{siteId}/{yyyy}/{MM}/{dd}/{HH}/{batchId}.jsonl`, by UTC hour of the event, one object per batch and hour. A batch is a group written by the ingestion and may join many SDK requests; its `batchId` and content must not change on retry. Every accepted event is stored, also the types that no counter uses. Objects keep the event as received; placeholder values are cleaned only for counting (lesson 02, B1.4). One lifecycle rule for the `raw/` prefix expires objects after 7 days (a lab value: enough to reprocess a recent error without keeping events that may hold user data for longer).
- Users and their access to sites arrive with RDS (step 6).
- Not handled for now, by decision of the lab owner: invalid traffic metrics, currency conversion and consent-blocking events. Adding them later would not change the keys.

## Alternatives considered

Compared on paper only; none was run in the emulator.

| Decision | Chosen | Alternative | Why not (for now) |
|----------|--------|-------------|-------------------|
| Tenancy | Pool: shared tables, `siteId` in every key | Silo: a table and bucket per site | More resources to create, tag and monitor per site; the isolation benefit can wait for a tenant that needs it |
| Place of the dimension value | In `sk`: one query returns all bidders of a site | In `pk`: one partition per bidder | Cheaper to read one bidder and spreads the writes, but the main screens would need one query per value |
| Size of a render | Both: `size` (bid) and `renderSize` (ad server), and counters of the difference | Only the size of the bid, or only the size of the render | One dimension less to write. With the bid size only, `renders` would wait for the win and could not be compared with the ad server; with the render size only, a bid could not be followed to its render |
| CPM distribution | One row per bidder, ad unit and period, one attribute per price range | One row per price range | Smaller writes, but a read brings hundreds of rows and a batch needs one write per range |
| Counter writes | Aggregate before writing, simple key | Write sharding: suffix on `pk`, sum on read | Sharding makes every read a fan-out; keep it for a partition that stays hot after aggregation |
| Hourly and daily rows | Write both from the events | Roll-up job from hourly to daily | Half the writes, but local midnight falls inside a UTC hour for offsets such as +05:30, and an hourly row cannot be split |
| Site time | IANA time zone name | Fixed offset in minutes | Wrong day boundaries for part of the year where there is daylight saving time |
| Hourly retention | 9 days, 92 for `global` | 92 days for every dimension | `global` is one row per hour; the others multiply it by bidders, geos and ad units, for a question nobody asked yet |
| Raw events | One object per group of the ingestion and hour | One object per event, or per SDK request | More requests and more small objects. For example, at 200 events per second, one per SDK request of 10 events costs about 259 USD a month in `PUT` requests (us-east-1, 2026-12-27; calculation in lesson 02, B1.5) |
| S3 retention | One rule for `raw/` | One rule per site | The limit of 1,000 lifecycle rules per bucket ([S3 docs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html)) would cap the number of sites |

## Consequences

Expected benefits. Lesson 02, B4 verified the first two on the emulator (daily rows in every dimension, hourly rows for bidders and the site total, small data); the other two are not tested:
- One table serves hourly and daily reads, so there is no hot/cold merge at read time.
- Site totals and the list of all bidders, ad units, sizes, render sizes, domains or media types are one range `Query` (several pages if it passes 1 MB). No secondary index is planned.
- New counters and dimensions are new attributes or a new `dimensionType`: no key change and no migration. Their history starts when they are added, except for what raw events still cover.
- On-demand billing means no capacity to reserve. It is not without limits: it can throttle above double the previous peak within 30 minutes ([on-demand mode](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/on-demand-capacity-mode.html)), so big loads must speed up gradually.

Negative and risks:
- `UpdateItem ADD` is not idempotent: a retried batch counts twice. B4 shows it: the same batch sent twice doubles `renderedRevenue` with no error. Step 3 must solve it; the options are in lesson 02, B1.7: a marker written in the same transaction as the counters, or a rebuild from raw events. Two limits shape it. A transaction holds 100 actions, and ten responses of ten bidders already touch 110 rows. And a CPM distribution row whose update passes the 4 KB limit of an expression cannot be split inside one transaction; it can be written whole, or split over several transactions with a marker each.
- Hot partition: all bidders of a site share a partition key, and every event adds to the same global item (partition limit of 1,000 write units per second). Needs aggregation before writing, or write sharding.
- Reading one bidder reads the rows of all bidders. Geos or devices of a whole site need one query per bidder.
- Write amplification: one batch updates items in eleven dimensions, twice (hourly and daily), and `BatchWriteItem` cannot add to counters. The cost is the number of active rows times the number of flushes, and double in transactions. Step 3 sets the interval; lesson 02, B1.7 has an example.
- `batchId` makes a retry of the S3 write safe, not a retry of the counters, nor a request that the browser sends again: it can land in another group. Step 3 must drop repeated events before counting them.
- A rebuild from raw events works only for the last 7 days, and hourly rows (up to 92 days) and daily rows live longer. An error found later is visible and cannot be repaired.
- `renderedWins`, `renderedRevenue` and the size mismatch counters need a render to be matched with its win, and either can arrive first, so step 3 needs state between batches for pending wins and pending renders. That state adds writes. `renders` does not wait for the win.
- `renderSize` can be compared with the ad server only for Prebid line items and after correcting for sampling. Subtracting the mismatches removes known differences only: renders with no size, or with a value such as `fluid` or `0x0`, stay in, and a technical size such as `1x1` counts as a difference. The rows do not say which bid size became which render size; that pair can be read only from raw events, for 7 days.
- For sites whose offset is not a whole number of hours, the hourly rows of a day may not add up to the daily row.
- A CPM below 0.005 USD rounds to 0. The CPM distribution keeps ranges, not exact prices.
- `size` and `mediaType` are known only when a bid answers, and `renderSize` only when an ad renders, so fill rate and bid rate do not exist for them. By size, eCPM comes from `renderSize` and Prebid win rate from `size`.
- TTL and lifecycle expiry are asynchronous. AWS documents "a few days" for TTL and gives no figure for S3. Reads must filter expired rows and not depend on the deletion.
- Hourly detail is lost after the retention, so a range by hour of the day is limited to the last 7 full days for bidders and 90 for the site. For sites whose offset is not a whole number of hours that profile and the ends of its range are off by that fraction: half an hour at +05:30, 45 minutes at +05:45. So its total may differ from the daily rows. Daily rows never expire, so storage grows without bound in production, mostly from the CPM distribution (up to 521 price ranges per row).
- Pool tenancy shares capacity between tenants (noisy neighbour); isolation by IAM is not testable in the emulator and is left to step 7.
- Counters on a table with secondary indexes were not covered by the fidelity tests. A hand check in B4 with one index passed; the design has no such index.
