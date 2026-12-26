# Lesson 02 - S3 and DynamoDB, per-tenant data model

Goal: move the analytics data of the base Prebid analytics platform onto S3 and DynamoDB, one tenant (site) at a time, running on the local emulator from lesson 01.

This lesson is written in parts as the step progresses.

- Part A (this file, below): check that the emulator supports what the design needs.
- Part B (in progress): the data model (B1) and the resource scripts (B2) are written; seed data and queries (B3, B4) are not.

## Part A - Can the emulator do what the design needs?

Before designing, we verify the AWS operations we plan to use. The emulator documentation has no list of supported services. It says that anything not implemented returns HTTP `501 NotImplemented`, and that fidelity is measured with public tests ([Fidelity in AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/fidelity.html), [Checking whether your project works](https://docs.aws.amazon.com/emulator/latest/userguide/check-project.html)). So we check in two ways:

1. Option 1: the `aws-emulator` skill and the published fidelity tests.
2. Option 2 (fallback for what option 1 cannot confirm): a script that runs the operations by hand.

### Step 1 - Install the `aws-emulator` skill (once)

The skill teaches an AI coding agent how to install, connect and check the emulator. Source: [Getting started with an AI coding agent](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-agent.html).

Requirement: AWS CLI 2.35.0 or later (`aws --version`; this lab uses 2.44.8).

```powershell
aws agent-toolkit add-skill --skill-name aws-emulator --agent claude-code --region us-east-1
aws agent-toolkit list-installed-skills --agent claude-code --region us-east-1
```

Notes:
- `--agent claude-code` limits the install to Claude Code. Without `--agent` the CLI installs into every supported agent it finds on the machine (the guide uses that form). Valid values come from `aws agent-toolkit add-skill help`.
- The install is global: files go to `~/.claude/skills/aws-emulator/` (`C:\Users\<you>\.claude\skills\aws-emulator\` on Windows). Nothing is added to this repo.
- The command downloads from the AWS skill catalog, a real AWS service, so run it in a terminal where `env.ps1` was NOT applied (otherwise `AWS_ENDPOINT_URL` points at the emulator).
- Other commands: `update-skill` and `remove-skill` with the same `--skill-name` and `--agent` ([Managing skills with the AWS CLI](https://docs.aws.amazon.com/agent-toolkit/latest/userguide/aws-cli.html)).
- Restart your agent session if it does not list the skill. Then ask it, for example: "Does `dynamodb:UpdateItem` with ADD work on AWS Emulator?"

### Step 2 - What the check does

For each operation (the skill's "single operation" path):

1. Find the latest emulator release and download its score report `scores.json.gz` (GitHub releases of `aws/aws-emulator`).
2. Shallow-clone the test corpus `aws/aws-emulator-evaluation-suite` and read its `manifest.jsonl`: each row is a trace (a test recorded against real AWS) with the operations it calls.
3. Pick traces that exercise the operation directly in their test body, and read their assertions.
4. Look up each trace's result in the score report. A passing direct trace means `WILL WORK`. No direct trace means `UNVERIFIED`, which counts as `WILL NOT WORK`.

Anything that is not proven is not trusted: that is why option 2 exists.

### Step 3 - Operations to check

The operations come from the data model we plan (Part B): per-site hourly and daily counters, raw events by site and date.

| Service | Operation | Why the design needs it |
|---------|-----------|-------------------------|
| DynamoDB | `CreateTable` | `prebid-lab-sites` and `prebid-lab-metrics` tables, on-demand billing |
| DynamoDB | `PutItem`, `GetItem` | site records, point reads |
| DynamoDB | `UpdateItem` with `ADD` | atomic counters (requests, wins, revenue) |
| DynamoDB | `Query` on the sort key | a time range of one dimension |
| DynamoDB | `BatchWriteItem` | loading seed data |
| DynamoDB | `UpdateTimeToLive` | expire the "hot" hourly rows |
| S3 | `CreateBucket`, `PutObject`, `GetObject`, `ListObjectsV2` | raw events by site and date |
| S3 | `PutBucketLifecycleConfiguration` | retention of raw events |

### Step 4 - Result of the check (option 1)

Run on 2026-12-25 against release `v1.0.1393` (score report scored on commit `bb47e478`, sha256 of the report `544214ab81489e3b5da5d95afb749f2c9e364575a4d2e1279af4e0a893a3a8b2`). Corpus commit `f50b34c6`. The image first built in lesson 01 was `1.0.1388` (commit `928670c`), older than the release checked, so it was rebuilt (see "Keeping the emulator current" below). It now reports `1.0.1393`, commit `bb47e478`, the same commit the score report was made on.

"Corpus traces" counts the traces in the single-service area of that service that call the operation; "passed" is how many of those passed in the report.

| Operation | Direct traces that passed | Corpus traces (passed / with result) | Verdict |
|-----------|---------------------------|--------------------------------------|---------|
| `dynamodb:CreateTable` | `atomic-increment`, `batch-write-item-full-batch-accepted`, `ddb-gsi-composite-index-sort-key-narrows-within-the-partition` (on-demand billing, GSI) | 1726 / 1781 | WILL WORK |
| `dynamodb:PutItem` | `deploy-cfn-table-put-get-roundtrip`, `batch-write-item-full-batch-accepted` | 1198 / 1230 | WILL WORK |
| `dynamodb:GetItem` | `deploy-cfn-table-put-get-roundtrip`, `atomic-increment` | 955 / 985 | WILL WORK |
| `dynamodb:UpdateItem` (ADD) | `atomic-increment` (asserts `hits == 5` after five ADD +1), `atomic-counter-and-set-add-survive-concurrent-updates`, `atomic-counter-on-missing-attribute` | 445 / 454 | WILL WORK |
| `dynamodb:Query` | `ddb-gsi-composite-index-sort-key-narrows-within-the-partition`, `ddb-gsi-numeric-sort-key-orders-and-ranges-numerically`, `binary-sort-key-begins-with-selects-by-byte-prefix` | 268 / 275 | WILL WORK for the cases covered (see gaps) |
| `dynamodb:BatchWriteItem` | `batch-write-item-full-batch-accepted` (25 puts, no unprocessed items) | 187 / 196 | WILL WORK |
| `dynamodb:UpdateTimeToLive` | `ttl-enable-disable` (status becomes ENABLED, attribute name kept) | 12 / 12 | WILL WORK (enable and describe) |
| `s3:CreateBucket` | `object-put-get-delete`, `list-objects-v2-basic` | 1525 / 1623 | WILL WORK |
| `s3:PutObject` | `object-put-get-delete` (byte-exact round trip, MD5 ETag) | 862 / 926 | WILL WORK |
| `s3:GetObject` | `object-put-get-delete` | 629 / 677 | WILL WORK |
| `s3:ListObjectsV2` | `list-objects-v2-basic`, `delimiter-listing-returns-immediate-prefixes-only` | 635 / 692 | WILL WORK |
| `s3:PutBucketLifecycleConfiguration` | `lifecycle-expiration-ttl` (rule stored and echoed; expiry header on matching objects) | 141 / 141 | WILL WORK (store and read the rule) |

How this was done, honestly:
- The check was applied in its short "single operation" form. The "direct" choice of traces is a judgment made by reading their assertions, not a mechanical match, and the quotes were not re-verified by a tool.
- `jq` is not installed on this machine, so the report was read with a small Node.js script instead of the `jq` commands in the skill. The result lookup is the same.
- The "with result" counts leave out traces that have no result in the report (for example skipped or not run for that release).

### Step 5 - Gaps: what the fidelity tests do not prove

These are the points option 1 cannot confirm, with what each one means for the design:

1. **TTL deletion is not tested.** `ttl-expired-item-auto-deletion` only asserts that an expired item stays readable and is filtered out by a filter expression. Its own comment says the sweep is best effort, and AWS deletes expired items "within a few days". Design consequence: never rely on TTL for correctness. Queries must still filter `expiresAt` when reading.
2. **Lifecycle expiry of objects is not tested.** The trace proves the rule is stored and objects get the expiration header, not that the emulator deletes old objects. Retention of raw events is a rule in the data model, not something we can watch happen locally.
3. **`Query` with `BETWEEN` / `begins_with` on the sort key of a string-keyed table** has no direct trace. The nearest passing traces are equality on a GSI sort key, numeric ranges on a GSI, and `begins_with` on a binary sort key.
4. **Counters and indexes together** (`ADD` on a table with global secondary indexes) are not combined in one trace we read.

### Step 6 - Hand check (option 2)

Run the script [scripts/step02-capability-check.ps1](../../scripts/step02-capability-check.ps1). It creates a temporary bucket and table, runs the operations above (including gap 3: `BETWEEN` and `begins_with` on a string sort key), plus ADD counters, TTL enable, a lifecycle rule and `BatchWriteItem`. It prints `PASS`/`FAIL` for each and deletes everything.

1. Terminal 1: start the emulator, `.\emulator\run.ps1` (lesson 01).
2. Terminal 2, from the repo root:

   ```powershell
   . .\emulator\env.ps1
   .\scripts\step02-capability-check.ps1
   ```

3. Expected: a table with every check `PASS` and the line `13 checks, 0 failed`. If the account printed by the script's guard is not `000000000000`, it stops before touching anything: rerun `env.ps1`.

Where the script cannot help: TTL deletion and lifecycle expiry need days to observe, so they stay as documented gaps (items 1 and 2 above).

Result of the lab run (emulator `1.0.1393`, commit `bb47e478`, the same release as the score report): 13 checks, 0 failed. This closes gap 3 (`BETWEEN` and `begins_with` on a string sort key) and shows `ADD` counters working on a table with the key shape we plan (`pk` plus string `sk`). It is the test table of the script, not the final design, and it has no secondary indexes, so gap 4 (counters on a table with indexes) stays open until part B. It does not close gaps 1 and 2.

Gotcha found while running it: the first run showed one `FAIL` on `ListObjectsV2` (`KeyCount` came back `None`). It was the script, not the emulator. With automatic pagination (the AWS CLI v2 default) the CLI did not return `KeyCount` in this lab (AWS CLI 2.44.8); `--no-paginate` returns it. Observed here, not checked against the AWS CLI pagination documentation. Confirmed by hand: paginated `KeyCount` is `None`, `--no-paginate` gives `1`, and `length(Contents)` gives `1`. When a check fails, first decide whether it is the script or the emulator: HTTP 501 `NotImplemented` means the operation is not implemented in that build; anything else is usually the call.

### Keeping the emulator current

The skill's guidance is to always use the latest release and not to pin a version. The image from lesson 01 pulls `LTS/latest` at build time, so an image built earlier can be older than the latest release. To upgrade: stop the container (Ctrl+C), then rebuild, then start again. State in memory is lost on restart.

```powershell
docker build --pull --no-cache -t aws-emulator emulator
.\emulator\run.ps1
```

Check the version with `docker run --rm --entrypoint aws-emulator aws-emulator --version` (prints `Version`, `Release date` and `Commit`).

### Cleanup of the check

The skill deletes its corpus clone. The score report and working files stay in a temporary folder of the AI session, not in the repo.

## Part B - Data model

Part B is split in four sub-parts, each ending with a commit:

- B1 (this section): the design. No commands yet. The decision is recorded as [ADR 0002](../adr/0002-dynamodb-s3-multi-tenant-data-model.md) (status `Proposed`) and a draft diagram in [C4 step 2](../c4/02-data-model.md).
- B2: scripts that create the tables, TTL and bucket.
- B3: fake data generator and loader.
- B4: run the access patterns, verify the results, then mark the ADR `Accepted`.

### B1.1 - What we are replacing

The platform we migrate keeps live counters in a Redis time-series store and cold summaries in SQL tables. This repo is public, so the lessons describe the roles and our own design, not the internal names of that project.

| Role in the platform | In this lab |
|----------------------|-------------|
| live counters in hourly buckets | `prebid-lab-metrics`, hourly rows with TTL |
| cold summaries by hour and by day | `prebid-lab-metrics`, same table: hourly and daily rows |
| which dimension values exist (bidders, ad units, ...) | `prebid-lab-sites`, `DIM#` items |
| tenant and per-site settings | `prebid-lab-sites`, `META` item |
| optional raw event backup | S3 objects |
| dashboard users and access | out of this step: RDS in step 6 |

Because live and cold data share one table, there is no hot/cold merge at read time: a query reads one table.

### B1.2 - Tenancy model: pool

Tenant = site. Its id is the `clientId` (a UUID v4) the SDK already sends with every request. We use the pool model: every tenant shares the same tables and buckets, and the `siteId` is the first part of every key.

| | Pool (chosen) | Silo (a table or bucket per site) |
|---|---|---|
| Cost and operations | one table to manage and monitor | many tables to create, tag and alarm |
| Noisy neighbour | a busy site shares capacity with others | isolated |
| Isolation | by key prefix and IAM conditions | by resource |
| Onboarding a site | write one item | create infrastructure |

Here we choose pool and write down the trade-off. Enforcing isolation in IAM with `dynamodb:LeadingKeys` cannot be tested in the emulator: the `aws-emulator` skill lists "not a security test target" among the emulator's limits by design (it never denies a request signed with its own keys), and the user guide says it does not check KMS key policies or S3 bucket policies ([Security](https://docs.aws.amazon.com/emulator/latest/userguide/security.html)). That belongs to step 7.

### B1.3 - Tables

All names have the prefix `prebid-lab-`. Billing mode is on-demand (`PAY_PER_REQUEST`): no capacity to plan, and scaling is automatic.

**`prebid-lab-sites`**: key `pk` (string) and `sk` (string).

| `pk` | `sk` | Attributes |
|------|------|------------|
| `SITE#{siteId}` | `META` | `name`, `domain`, `status`, `apiKeyHash` (SHA-256 hex), `timezoneOffset` (minutes), `settings` (map) |
| `SITE#{siteId}` | `DIM#{type}#{value}` | `firstSeen` (epoch seconds). One item per bidder, ad unit, geo or size seen for the site |

`settings` is a map we define for the lab: `samplingRate`, `liveWindowDays`, `hourlyRetentionDays`, and switches for the optional dimensions (`trackAdUnits`, `trackGeo`).

**`prebid-lab-metrics`**: key `pk` (string) and `sk` (string).

| Part | Format | Notes |
|------|--------|-------|
| `pk` | `SITE#{siteId}#{dimensionType}#{dimensionValue}` | `dimensionType` is `global`, `bidder`, `adunit`, `size`, `bidderGeo`, `bidderAdUnit`. Global uses the value `all`. For `bidderGeo` the value is `{bidder}\|{geo}` and for `bidderAdUnit` `{bidder}\|{adUnitCode}` |
| `sk` hourly | `H#{yyyy-MM-dd}T{HH}` | UTC hour |
| `sk` daily | `D#{yyyy-MM-dd}` | the site-local date, computed from the site's `timezoneOffset`. Hourly rows stay in UTC, so a day boundary is the only place where the offset matters |

Attributes (numbers): the counters `requests`, `responses`, `wins`, `auctions`, `timeouts`, `errors`, `renders`, `viewables`, `cpmSum`, `responseTimeSum`, and `revenue`; plus `analyticsSamplingRate` (the effective rate of that bucket, set, not added), `updatedAt`, and on hourly rows `expiresAt`.

Design rules of the lab:
- Counters are integers. `revenue` and `cpmSum` are stored as the sum of CPM in USD times 100 (integer cents), so no floating point is added up.
- Not every dimension stores every counter: `global` has no `cpmSum` or `responseTimeSum` (averages are derived from the bidder rows), `size` keeps a narrower set, and `bidderGeo` and `bidderAdUnit` keep `requests`, `responses`, `wins`, `revenue`, `cpmSum` and `errors`. The writer enforces this, not DynamoDB.
- The key format accepts any other dimension type (for example domain or media type) without a schema change. Decision: the lab uses only the six types above.
- `expiresAt` is a Number in epoch seconds on hourly rows only; TTL is enabled on that attribute.

### B1.4 - Raw events in S3

Bucket `prebid-lab-raw-events` (bucket names are global on real AWS, so a real deployment needs a unique suffix).

Key: `raw/{siteId}/{yyyy}/{MM}/{dd}/{HH}/{batchId}.jsonl`. Each object is a batch of events, one JSON object per line. Why a batch and not one object per event: S3 charges per request and the SDK already sends batches. The `batchId` in the key makes a retry write the same key, so it is idempotent. Prefixes by site and hour make "events of site X in hour H" a prefix listing.

Retention uses a lifecycle rule. S3 allows up to 1,000 rules per bucket and the limit is not adjustable ([Lifecycle configuration elements](https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html)), so one rule per site (prefix `raw/{siteId}/`) would cap the number of sites at 1,000. In the lab one rule covers the whole `raw/` prefix. Alternatives for per-site retention: object tags and a rule per retention class, or one bucket per class.

### B1.5 - Access patterns

In this table `sites` and `metrics` are short for `prebid-lab-sites` and `prebid-lab-metrics`.

| # | Question | Operation | Key condition |
|---|----------|-----------|---------------|
| AP1 | Is this `apiKey` valid for this site? | `GetItem` on `sites` | `pk=SITE#{clientId}`, `sk=META`, compare `apiKeyHash` and `status` |
| AP2 | Add a batch of events | `UpdateItem ... ADD` on `metrics` (per dimension, hourly and daily), `PutItem` of a new `DIM#` item with `attribute_not_exists`, `PutObject` to S3 | see B1.6 |
| AP3 | Rolling window, up to 48 h, one dimension | `Query` on `metrics` | `pk=...`, `sk BETWEEN H#start AND H#end` |
| AP4 | Calendar range, more than 48 h | `Query` on `metrics` | `sk BETWEEN D#start AND D#end` |
| AP5 | Which bidders (ad units, sizes, geos) exist? | `Query` on `sites` | `pk=SITE#{id}`, `begins_with(sk, 'DIM#bidder#')` |
| AP6 | Top bidders for the dashboard | AP5, then one AP3 or AP4 per bidder, in parallel | one query per bidder is the cost of this key design |
| AP7 | Raw events of a site in an hour | `ListObjectsV2` on S3 | prefix `raw/{siteId}/{yyyy}/{MM}/{dd}/{HH}/` |

AP1 needs no secondary index: the SDK sends the `clientId` (the site id) together with the `apiKey`, so the item is found by its primary key and the hash is compared. A lookup by `apiKey` alone would need a global secondary index or a key item; that is not part of this flow.

The 48-hour boundary between rolling (hourly) and calendar (daily) reads is a lab rule: short windows read hourly rows (UTC), long ranges read daily rows (site-local day).

### B1.6 - Production topics this design raises

1. **Hot item.** Every event of a busy site adds to the same `global` hourly item. A DynamoDB partition is designed for up to 1,000 write units and 3,000 read units per second ([partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html); that page gives no separate per-item limit). Two mitigations: aggregate before writing (events go to a queue and a worker adds them up and flushes about once a minute, so an item is written about once a minute and not once per event; we build that in step 3), or write sharding: a suffix `#s0` to `#sN` in `pk`, and sum the shards on read. We keep the key simple and aggregate before writing in step 3.
2. **Write amplification.** One batch touches the global item plus one item per bidder, ad unit, size, bidderGeo and bidderAdUnit involved, in both an hourly and a daily row. `BatchWriteItem` cannot help: it only puts or deletes, replaces whole items and cannot add to a counter ([BatchWriteItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html): up to 25 put or delete requests, 16 MB, no updates). Counters need `UpdateItem`, one call per item. The seed in B3 can use `BatchWriteItem` only because it writes already-aggregated rows.
3. **Hourly and daily rows.** Two options: write both when aggregating (simple, twice the writes), or a roll-up job that builds daily rows from hourly rows (a scheduled job). The seed writes both; the ingestion path is decided in step 3.
4. **Retention.** Hourly rows expire after `max(hourlyRetentionDays, liveWindowDays)` days (7 by default, our own choice for the lab); retention never goes below the live window, and it must stay above 2 days because the rolling window reads up to 48 hours of hourly rows. Daily rows have no TTL in this lab; in production their growth is a cost to review.
5. **TTL is asynchronous.** The timestamp must be a Number in epoch seconds, items with another type are ignored, and DynamoDB deletes expired items "within a few days of their expiration time" ([Time to Live](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/howitworks-ttl.html)). The page says to use filter expressions to remove expired items from `Query` and `Scan` results. So reads must not rely on TTL for correctness: AP3 filters `expiresAt` if the rolling window may reach expired rows. The emulator cannot show the deletion in hours (lesson gap 1).
6. **Limits to respect.** Item size 400 KB, partition key value 2048 bytes and sort key value 1024 bytes ([BatchWriteItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html)). Ingestion must also bound the size of each event and reject values that would break a key (for example a `|` inside a bidder name); the exact bounds are decided in step 3.
7. **Loader.** `BatchWriteItem` can return `UnprocessedItems`; the loader must resend them with exponential backoff, and one call must not contain two operations on the same item ([BatchWriteItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html)).

### B1.7 - Simplifications of the lab

- Revenue in the seed is summed on `bidWon`. A production system would count it only once the ad is confirmed rendered, because a won bid can fail to render. This is a deliberate simplification, recorded in the ADR.
- `apiKey` is stored as a hash, not in clear.
- No user model yet (RDS in step 6).

### B1.8 - Facts not verified here

- The 1 MB limit of a single `Query` response was not found in the pages read, so the lab does not rely on it; paging with `LastEvaluatedKey` is handled in B4.
- Gap 4 (counters on a table with secondary indexes) stays open. The planned tables have no secondary index, so the design does not depend on it. A small hand test is planned in B4.

## Part B2 - Create the resources

Three scripts turn the design into resources on the emulator:

| File | What it does |
|------|--------------|
| [scripts/lab-common.ps1](../../scripts/lab-common.ps1) | resource names, emulator guard, AWS CLI wrapper that stops on the first error |
| [scripts/step02-create-resources.ps1](../../scripts/step02-create-resources.ps1) | both tables, TTL on `expiresAt`, the bucket and its lifecycle rule |
| [scripts/step02-delete-resources.ps1](../../scripts/step02-delete-resources.ps1) | deletes those three resources and their data |

### Run

1. Terminal 1, from the repo root: `.\emulator\run.ps1`
2. Terminal 2, from the repo root:

   ```powershell
   .\scripts\step02-create-resources.ps1
   ```

Expected: one `created` line per table and bucket, a TTL `enabled` line, and a final `OK:` line naming the three resources, TTL `ENABLED` (or `ENABLING`) and `7` days. Run it again: the lines say `exists` and the `OK:` line is the same.

To start over:

```powershell
.\scripts\step02-delete-resources.ps1
```

Expected: `deleted` for each resource, or `not found` if it is already gone. Restarting the emulator also clears everything, because its state is in memory.

You do not need to load `env.ps1` first: the scripts do it. The variables stay in your terminal afterwards, and `env.ps1` removes `AWS_PROFILE` and access key variables from it. Open a new terminal to go back to real AWS.

### Why the scripts look like this

- **Guard.** The scripts stop unless the account is `000000000000`. They also stop if `AWS_ENDPOINT_URL_DYNAMODB` or `AWS_ENDPOINT_URL_S3` is set: a service-specific endpoint takes precedence over `AWS_ENDPOINT_URL` ([service-specific endpoints](https://docs.aws.amazon.com/sdkref/latest/guide/feature-ss-endpoints.html)), and the account check only calls STS.
- **Idempotent.** "Create if missing" lets you rerun after a half-finished run. An existing table is also checked for key names, key types and billing mode, because a right name with a wrong shape fails later and far from the cause. TTL is read before it is enabled, because enabling it twice fails (`ValidationException: TimeToLive is already enabled`, observed on the emulator).
- **Lifecycle.** `put-bucket-lifecycle-configuration` replaces the whole configuration of the bucket. A second rule added by hand would be lost, so all rules of a bucket belong in one place.
- **7 days of raw events** (`-RawRetentionDays` changes it). Longer retention means more storage cost and more user data to protect; shorter means less time to notice a bug and reprocess.
- **Only key attributes are declared.** DynamoDB is schemaless apart from the keys, so `attribute-definitions` lists `pk` and `sk` only.
- **Quoted shorthand.** In PowerShell, `AttributeName=pk,AttributeType=S` passed through a function without quotes is split at the comma and the CLI rejects it.
- **Imperative script now, CDK in step 4.** A script shows each API call. It keeps no record of what it created, does not detect most drift and cannot roll back. Infrastructure as code solves that, and you will compare both.

### What production would add (not built here)

Deletion protection and point-in-time recovery on the tables; an explicit choice of encryption key, a check that S3 Block Public Access stays on (new buckets do not allow public access by default, [Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html)), tags and alarms; a globally unique bucket name; and no delete script that can reach production data.

## Next

B3: the fake data generator and loader, after B2 is approved.
