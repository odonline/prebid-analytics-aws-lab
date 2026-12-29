# Lesson 02 - S3 and DynamoDB, per-tenant data model

Goal: move the analytics data of the base Prebid analytics platform onto S3 and DynamoDB, one tenant (site) at a time, running on the local emulator from lesson 01.

This lesson is written in parts as the step progresses.

- Part A (this file, below): check that the emulator supports what the design needs.
- Part B: the data model (B1), the resource scripts (B2), the seed data (B3) and the access patterns (B4). ADR 0002 stays `Proposed` until its last review.

## Prerequisites

- [Lesson 00](00-prerequisites.md) and [lesson 01](01-aws-emulator-docker.md) done: tools installed, image `aws-emulator` built, `aws sts get-caller-identity` verified.
- Two PowerShell terminals at the repo root: terminal 1 runs the emulator, terminal 2 runs the commands of this lesson.
- Internet access only to install the skill of Part A and to rebuild the image.
- No npm packages: the Node scripts use only what Node includes.

| Tool | Version used |
|------|--------------|
| Shell | Windows PowerShell 5.1 |
| AWS CLI | 2.44.8 |
| Node.js | 24.24.0 |
| Docker | 29.1.3 |
| AWS Emulator | 1.0.1393 |

If a command stops, go to [If something stops](#if-something-stops).

## Words used in this lesson

Storage:

| Word | Meaning |
|------|---------|
| Item | One record of a DynamoDB table: a set of named attributes. This lesson also calls it a row |
| Partition key (`pk`) | The part of the key that chooses the partition where the item is stored |
| Sort key (`sk`) | The part of the key that orders the items with the same `pk`. `pk` and `sk` together identify one item |
| `Query` | Reads a range of sort keys of **one** `pk`. This is why the keys are designed from the questions |
| Global secondary index (GSI) | A copy of the table's data that DynamoDB keeps up to date with other keys, to find items by another attribute |
| Write unit | What a write costs: one unit per item of up to 1 KB, rounded up, and double in a transaction ([read and write operations](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/read-write-operations.html)) |
| TTL | Time to live: DynamoDB deletes an item some time after the date in one of its attributes |
| Idempotent | An operation that leaves the same state when it is repeated |
| Flush | One write of the totals added up in memory since the last one |
| Live window (`liveWindowDays`) | A setting of each site: how many recent days it treats as live. Hourly rows are never kept for less. It is not the rolling window of up to 48 hours that a screen asks for (AP3) |

Advertising:

| Word | Meaning |
|------|---------|
| Prebid | The open source library that asks several bidders for a price, in the browser, before the ad server decides |
| Ad unit | A place on the page where an ad can go |
| Bidder | A company that answers with a price for an ad unit |
| Auction | One round of asking the bidders. `auctions` counts it once per ad unit |
| Win and render | A bid wins in Prebid (`bidWon`); a render is the ad that was really shown (`renderAd`). A win can fail to render |
| Ad server | The system that makes the last decision about what is shown. It can prefer its own ads |
| Line item | An entry of the ad server that says what may fill a place and at what price. Prebid bids compete through line items |
| CPM and eCPM | CPM is a price per 1,000 impressions. eCPM is what 1,000 renders really earned: `renderedRevenue / renders / 100` (B1.4) |
| Geo | The country of the visitor |
| SDK | In this lesson, the analytics script on the pages of the site: it sends the events. The library that calls AWS from code is always called "AWS SDK" |

## Part A - Can the emulator do what the design needs?

Before designing, we verify the AWS operations we plan to use. The emulator documentation has no list of supported services. It says that anything not implemented returns HTTP `501 NotImplemented`, and that fidelity is measured with public tests ([Fidelity in AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/fidelity.html), [Checking whether your project works](https://docs.aws.amazon.com/emulator/latest/userguide/check-project.html)). So we checked in two ways:

1. Option 1 (steps 1 to 5): the `aws-emulator` skill and the published fidelity tests. It needs an AI agent. You do not need to repeat it: read the result and the gaps.
2. Option 2 (step 6): a script that runs the operations by hand, for what option 1 cannot confirm. **This one you must run.**

### Step 1 - Install the `aws-emulator` skill (once, optional)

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

### Step 2 - What the check does (record of our check)

You do not need to repeat it. To do it with your own agent, with the skill installed, ask:

```text
Use the aws-emulator skill. For each operation in the table "Step 3 - Operations to check" of
Docs/Learn/02-s3-dynamodb-tenant-model.md, check whether it works on the latest release of AWS
Emulator, with the "single operation" path of the skill. For each one give the direct traces, their
result in the score report and a verdict. Say which behaviour no trace proves. Do not change the repo.
```

This text sums up what we asked over several messages; it was not run in this exact form. The counts change with every release, so expect other numbers than those of step 4.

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

### Step 4 - Result of the check (record of our check, option 1)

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
- `jq` is not installed on this machine, so the report was read with a small Node.js script instead of the `jq` commands in the skill. The result lookup is the same. That script was temporary and is not in the repo.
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
   .\scripts\step02-capability-check.ps1
   ```

3. Expected: a table with every check `PASS` and the line `13 checks, 0 failed`.

The script points the terminal at the emulator by itself. It stops with an error, before creating anything, if the account is not `000000000000` or if `AWS_ENDPOINT_URL_DYNAMODB` or `AWS_ENDPOINT_URL_S3` is set. The guard is the one shared by all the scripts that call the emulator, [scripts/lab-common.ps1](../../scripts/lab-common.ps1) (B2 explains it). At first this script had its own copy, which checked only the account: a copy falls behind, and a guard must not.

Where the script cannot help: TTL deletion and lifecycle expiry need days to observe, so they stay as documented gaps (items 1 and 2 above).

Result of the lab run (emulator `1.0.1393`, commit `bb47e478`, the same release as the score report): 13 checks, 0 failed. This closes gap 3 (`BETWEEN` and `begins_with` on a string sort key) and shows `ADD` counters working on a table with the key shape we plan (`pk` plus string `sk`). It is the test table of the script, not the final design, and it has no secondary indexes, so gap 4 (counters on a table with indexes) stays open here; part B4 tests it. It does not close gaps 1 and 2.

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
- B4: run the access patterns and verify the results. The ADR becomes `Accepted` after that and a last architecture review.

### B1.1 - What we are replacing

The platform we migrate keeps live counters in a Redis time-series store and cold summaries in SQL tables. This repo is public, so the lessons describe the roles and our own design, not the internal names of that project.

| Role in the platform | In this lab |
|----------------------|-------------|
| live counters in hourly buckets | `prebid-lab-metrics`, hourly rows with TTL |
| cold summaries by hour and by day | `prebid-lab-metrics`, same table: hourly and daily rows |
| which dimension values exist (bidders, ad units, ...) | `prebid-lab-sites`, `DIM#` items |
| tenant and per-site settings | `prebid-lab-sites`, `META` item |
| optional raw event backup | S3 objects |
| dashboard users and their access to sites | out of this step: RDS in step 6 |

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
| `SITE#{siteId}` | `META` | `name`, `domain`, `status`, `apiKeyHash` (SHA-256 hex), `timeZone` (IANA name, for example `Europe/Madrid`), `settings` (map) |
| `SITE#{siteId}` | `DIM#{type}#{value}` | `firstSeen` (epoch seconds). One item per bidder, ad unit, geo, size, render size, device, domain or media type seen for the site |

`settings` is a map: `priceGranularity` (the Prebid price granularity of the site, used to show the CPM distribution), `samplingRate`, `liveWindowDays`, `hourlyRetentionDays`, `globalHourlyRetentionDays` (B1.7, point 5), and the switches `trackAdUnits` (`adunit` and `bidderAdUnit`; with it off, `bidderCpm` keeps one `all` row per bidder), `trackGeo` (`bidderGeo`), `trackRenders` (`renders`, `renderedWins`, `renderedRevenue`, the two size mismatch counters and the `renderSize` rows) and `trackViewable` (`viewables`). With a switch off, those counters are not stored and reports show no data, not 0.

Why a time zone name and not an offset in minutes: with daylight saving time the offset of a site changes during the year, so a fixed number gives wrong day boundaries for months.

**`prebid-lab-metrics`**: key `pk` (string) and `sk` (string).

| `dimensionType` | `pk` | `sk` hourly | `sk` daily |
|---|---|---|---|
| `global` (value `all`), `bidder`, `adunit`, `size`, `renderSize`, `domain`, `mediaType` | `SITE#{siteId}#{dimensionType}` | `H#{yyyy-MM-dd}T{HH}#{value}` | `D#{yyyy-MM-dd}#{value}` |
| `bidderGeo`, `bidderAdUnit`, `bidderDevice` | `SITE#{siteId}#{dimensionType}#{bidder}` | `H#{yyyy-MM-dd}T{HH}#{geo, ad unit or device}` | `D#{yyyy-MM-dd}#{geo, ad unit or device}` |
| `bidderCpm` | `SITE#{siteId}#bidderCpm#{bidder}` | `H#{yyyy-MM-dd}T{HH}#{ad unit}` | `D#{yyyy-MM-dd}#{ad unit}` |

- **Why the value is in the `sk`**: the main screens ask "all bidders of this site in this period". With the value in the `pk` that is one query per bidder; with the value in the `sk` it is one range query. The price: reading a single bidder reads the rows of all of them, and the writes of all bidders of a site go to the same partition key.
- **Free text always comes last** in a key, so a `#` inside an ad unit code cannot be confused with a separator.
- **Hourly rows** use the UTC hour of the event.
- **Daily rows** use the site-local date of the exact event time, in the site's `timeZone`. They are computed from events, never from hourly rows: where the offset is not a whole number of hours (India is +05:30) local midnight falls in the middle of a UTC hour, and an hourly row cannot be split. Consequence: for those sites the hourly rows of a day may not add up to the daily row.

### B1.4 - What each counter means

A counter name is not a definition. Two systems can both have `requests` and report different numbers, so this table is part of the design.

| Counter | Event | Adds |
|---|---|---|
| `auctions` | `auctionInit` | 1 per ad unit |
| `requests` | `bidRequested` | 1 per bidder and ad unit |
| `responses` | `bidResponse` | 1 |
| `cpmSum` | `bidResponse` | `round(CPM_USD * 100)` |
| `responseTimeSum` | `bidResponse` | `min(timeToRespond, 3000)` milliseconds |
| `nobids` | `noBid` | 1 |
| `timeouts` | `timeout` | 1 |
| `errors` | `bidderError` | 1 |
| `wins` | `bidWon` | 1 |
| `revenue` | `bidWon` | `round(CPM_USD * 100)` |
| `renders` | `renderAd` | 1 if a Prebid bidder filled the slot; empty slots and direct ad server wins do not count |
| `renderedWins` | `renderAd` matched to its `bidWon` | 1 |
| `renderedRevenue` | `renderAd` matched to its `bidWon` | the `round(CPM_USD * 100)` of the matched win |
| `sizeMismatches` | `renderAd` matched to its `bidWon` | 1 if both sizes are known (see "Two sizes, not one") and differ |
| `sizeMismatchRevenue` | `renderAd` matched to its `bidWon` | the `renderedRevenue` of those renders |
| `viewables` | `bidViewable` | 1, same rule as `renders` |

- **Accepted event**: its domain equals the site's domain, ignoring `www.`. Only accepted events are counted and stored.
- **Event time** is the `timestamp` of the event, set by the browser. Step 3 must define how much clock drift is accepted and use the reception time outside it.
- **Unknown values**: a missing bidder, geo, device or render size is stored as `unknown`, so the rows of a dimension still add up to the total. A geo of `rm`, the code events carry when the country could not be found, is also stored as `unknown`. A bid with no size or media type adds to no row of that dimension.
- **Placeholder values**: a field can hold a text that means "nothing", and code that only checks for empty values takes it for real data. Two cases besides the geo. An `adId` with the text `unknown` counts as missing; otherwise unrelated ads would share an id. A render or viewable event with bidder `google` (direct or ad server ad) or `none` (empty slot) is not a Prebid one: it does not add to `renders` or `viewables`, matches no win and creates no bidder. It is still an accepted event, so it is stored in S3 and counts for sampling. These rules run once, before counting, so that every counter sees the same clean values.
- **`responseTimeSum`** caps each response at 3,000 ms, so that one extreme value does not distort the average. The cost: real latencies above the cap are hidden.
- **Matching a render to its win**:
  - **The rule.** Match by `adId`. Only when neither event has a real `adId`, match by auction, bidder and ad unit. If only one of them has it, they do not match.
  - **The time limit.** With either way of matching, the render must come within 60 seconds after the win. A later one, or one dated before the win, does not match.
  - **Example.** A bid with a CPM of 2.50 wins at 10:59:50 and renders at 11:00:05. They match: hour 10 gets `wins` 1 and `revenue` 250; hour 11 gets `renders` 1, `renderedWins` 1 and `renderedRevenue` 250. If it renders at 11:01:00, 70 seconds later, hour 11 gets only `renders` 1.
  - **Which row gets the counters.** `renderedWins`, `renderedRevenue` and the two size mismatch counters use the time of the render and the dimension values of the matched win. The only exception is `renderSize`, which takes the size of the render. A win with no render stays in `wins` and `revenue` only.
  - **Why there is no match if only one has an `adId`.** The evidence is weaker, and we prefer to report too little revenue rather than too much. The cost: such a render adds to `renders` and not to `renderedWins`, so eCPM and Prebid win rate go down and the ad server win rate goes up, although the ad server won nothing.
  - **Why the auction is part of the key.** Without it, a render could take the price of a win from another auction.
  - **Order of arrival.** The two events can arrive in different batches, and in any order. So the ingestion of step 3 needs somewhere to keep pending wins and pending renders, which adds writes. The seed knows both and needs nothing.
- **Watching the match in production**: a lost `adId` raises no error, it only lowers the revenue, so watch two ratios and compare each with the usual value of the site. The share of Prebid renders with no match (the ad server win rate below) goes up if the `adId` is lost in only one of the two events. `renderedWins / wins` (the Prebid win rate) goes down in that case, and also if a Prebid render arrives with bidder `google`: that render is missing from `renders` too, so the first ratio does not see it. The second ratio also goes down when the ad server shows more of its own ads, so it tells you to look, not what broke. With `trackRenders` off, neither ratio exists.
- **Which revenue to show**: `renderedRevenue` is the figure to report, because a won bid can fail to render. `revenue` is the value of the wins; the gap between the two shows what is lost between win and render.
- **Money unit**: `revenue`, `renderedRevenue` and `cpmSum` are sums of CPM in USD times 100, rounded per event. CPM is a price per 1,000 impressions, so earned USD = value / 100 / 1000. Ten wins at a CPM of 2.50 store 2500, which is 0.025 USD and not 25. A CPM below 0.005 rounds to 0.
- **Which dimension stores what**: a dimension stores the counters whose events carry its value.
  - `global`: all.
  - `adunit` and `domain`: all except the two size mismatch counters.
  - `bidder`, `bidderGeo`, `bidderAdUnit` and `bidderDevice`: the same as `adunit` without `auctions`, because an auction does not belong to one bidder.
  - `size`, the size of the bid: `responses`, `cpmSum`, `responseTimeSum`, `wins`, `revenue`, `renderedWins`, `renderedRevenue`, `sizeMismatches` and `sizeMismatchRevenue`. The size is known when a bid answers, not when it is requested.
  - `renderSize`, the size the ad server reports for the render: `renders`, `renderedWins`, `renderedRevenue`, `sizeMismatches` and `sizeMismatchRevenue`.
  - `mediaType`: `responses`, `cpmSum`, `responseTimeSum`, `wins`, `revenue`, `renderedWins` and `renderedRevenue`. The render event has no media type, so `renders` is not stored.
  - `bidderCpm`: `responses` and one counter per price bucket. With `trackAdUnits` off, its value is `all`.
- **Two sizes, not one**: a bid of 728x90 can be rendered in a slot that the ad server reports as 970x250 (slots with several sizes, or an ad server setup that overrides the size).
  - **The rule.** Each size has its own dimension: `size` is the size of the bid, `renderSize` the one the ad server reports. Choosing one of the two when the render is matched to its win would lose the other.
  - **Which one to use.** `renderSize` to compare with the ad server's report; `size` to follow a bid from response to paid render.
  - **Example.** That bid has a CPM of 2.50 and is rendered. Both rows, `728x90` of `size` and `970x250` of `renderSize`, get `renderedWins` 1, `renderedRevenue` 250, `sizeMismatches` 1 and `sizeMismatchRevenue` 250. Only the `renderSize` row gets `renders` 1.
  - **What the mismatch counters are for.** `renderedWins - sizeMismatches` and `renderedRevenue - sizeMismatchRevenue` leave out the renders with two different sizes.
  - **The cost** is one more dimension: per flush, an hourly and a daily item for each render size, and again in a later flush if the win arrives after the render.
  - **Limit 1: what can be compared.** The comparison with the ad server is only for Prebid line items, and the counters are observed values: divide by the effective sampling rate first.
  - **Limit 2: unknown sizes.** A size counts as known for the mismatch counters only if it is `{width}x{height}` with both above 0: `fluid`, `0x0`, `undefinedxundefined` or a missing size is never a mismatch. So the subtraction removes known differences and does not prove that the rest match. The rows keep the value that arrived, so each of those texts gets a row of its own, and a render with no size adds to the `unknown` row of `renderSize`.
  - **Limit 3: technical sizes.** A size such as `1x1` counts as known: a mismatch rate near 100% points to the ad server setup, not to lost value.
- **CPM distribution (`bidderCpm`)**: an average hides the shape. A bidder that answers 0.10 and 4.00 looks the same as one that always answers 2.05, and price floors need the difference. So each `bidResponse` also adds 1 to the bucket of its CPM, in the row of its bidder and ad unit. How the bucket is computed:
  1. `cents = round(CPM_USD * 100)`, the same integer that `cpmSum` adds.
  2. The step is 1 if `cents < 300`, 5 if `cents < 800`, 10 if `cents < 2000`. The bucket is `floor(cents / step) * step`. From 2000 on, the bucket is always `2000`.
  3. The counter is an attribute named `b` plus the bucket in four digits: `b0000` is the first, a CPM of 2.50 adds to `b0250`, one of 3.07 to `b0305`. There are at most 521 (300 + 100 + 120 + 1), and only those with bids exist.

  The limits include those of the `low`, `medium`, `auto` and `dense` price granularities of Prebid ([price granularity](https://docs.prebid.org/dev-docs/publisher-api-reference/setConfig.html)), so any of them can be rebuilt by adding buckets; `high` (steps of 0.01 up to 20) cannot. This is exact for a CPM with two decimals; one with more decimals is rounded first and can move to the next bucket. Buckets of several days can be added up, which is why the design stores them and not ready-made percentiles: percentiles cannot be added. A percentile is accurate to the size of its bucket.
  - Buckets count bids, not distinct prices. A price on a limit belongs to the range that starts there.
  - `b2000` is open: a percentile that falls in it means "20 USD or more". `b0000` includes bids of zero, so a floor calculation must skip it.
  - If the row exists, a missing bucket is 0. If the row does not exist, there is no data.
  - Why one row with many attributes and not one row per bucket: a read brings one row and not hundreds, and a flush is normally one write and not one per bucket (see the 4 KB limit in B1.7). The price: DynamoDB charges a write by the size of the whole item, one unit per KB ([capacity units](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html)), so a row with many buckets costs several write units each time.
  - Why not attributes of the `bidder` or `bidderAdUnit` rows: every "top bidders" read would carry them.
- **Hourly and daily rows** of a dimension store the same counters, and a row is written even if `requests` is 0.
- **Sampling**: only `global` rows store `samplingRateSum` (rate times 10,000, integer) and `samplingRateCount`, one per accepted event. Effective rate = sum / count / 10000. A single "current rate" would keep only the last value of the day. Counters hold observed values and are never scaled.
- **Missing is not zero**: `ADD` creates an attribute the first time it is used, so new counters need no migration. A row without the attribute has no data for it, and a reader must not show 0. For this to work, every write includes 0 for all the counters (the mismatch ones too) that the dimension stores and the site's switches leave on (`ADD` with 0 in step 3): a bidder with requests and no timeouts must read as 0 timeouts, not as "no data". Price buckets are the exception: only those with bids are written.

Each row also has `updatedAt`, and hourly rows have `expiresAt`: a Number in epoch seconds, equal to the start of the row's hour plus the retention days of its dimension (B1.7, point 5; not "now" plus the retention, or reloading old data would extend its life). TTL is enabled on that attribute.

Formulas (percentages from 0 to 100; a zero denominator returns 0; fill rate and bid rate are capped at 100). A metric is not available in a dimension that does not store its counters: `size`, `renderSize` and `mediaType` have no fill rate or bid rate; eCPM and ad server win rate need `renders`, so by size they come from `renderSize`; Prebid win rate needs `wins`, so it comes from `size`.

| Metric | Formula |
|---|---|
| Fill rate | `renders / auctions * 100`; for `bidder` and the `bidder*` dimensions, `renders / requests * 100` |
| Bid rate | `responses / requests * 100` |
| Win rate | `wins / responses * 100` |
| Prebid win rate (wins that were rendered) | `renderedWins / wins * 100` |
| Ad server win rate (renders with no matched win) | `(renders - renderedWins) / renders * 100` |
| Size mismatch rate (rendered wins shown in another size) | `sizeMismatches / renderedWins * 100` |
| Timeout rate | `timeouts / requests * 100` |
| Error rate | `errors / requests * 100` |
| Viewability | `viewables / renders * 100` |
| eCPM (USD per 1,000 renders) | `renderedRevenue / renders / 100` |
| True eCPM (USD per 1,000 rendered wins) | `renderedRevenue / renderedWins / 100` |
| Average CPM (USD) | `cpmSum / responses / 100` |
| Average response time (ms) | `responseTimeSum / responses` |

Not handled for now, by decision of the lab owner: invalid traffic metrics, currency conversion and consent-blocking events. Invalid-traffic events never add to these counters, and fake events use USD only. They can be added later as new attributes or a new `dimensionType`, without changing the keys.

### B1.5 - Raw events in S3

Bucket `prebid-lab-raw-events` (bucket names are global on real AWS, so a real deployment needs a unique suffix).

Key: `raw/{siteId}/{yyyy}/{MM}/{dd}/{HH}/{batchId}.jsonl`, one JSON object per line. Prefixes by site and hour make "events of site X in hour H" a prefix listing. Why a batch and not one object per event: S3 charges per request.

**A batch is a group written by the ingestion, not one request of the SDK.** It may join the events of many requests of a site.

- **Why**: money. For example, at 200 events per second and 10 events per request, one object per request is at least 51.8 million `PUT` in 30 days: about 259 USD, without storage. Groups of 1,000 events would cost about 2.60 USD. The price is 0.005 USD per 1,000 in us-east-1 (usage type `Requests-Tier1` in the [AWS price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/us-east-1/index.json), a big JSON file, read on 2026-12-27).
- **The price of grouping**: time and risk. An object holds events of one site and one hour, so a group that crosses the hour becomes several objects. If 10 equal sites share those 200 events per second, one of them needs 50 seconds to fill a group of 1,000, and a small site much longer. So a group needs two limits, size and time, and 2.60 USD is the best case. While a group waits, its events are lost if the process stops and they were not stored durably first.
- The seed writes one object per simulated SDK request and hour (up to 10 events), which is fine for its small volume. Step 3 sets the limits of the group.

- **`{HH}` is the UTC hour of the event**, not of reception. A batch that crosses the hour is written as one object per hour.
- **`batchId` is created once and kept in every retry.** Together with the event hour, a retry writes the same key and nothing is duplicated. With the reception hour, a retry a minute later could create a second object. Step 3 must keep the `batchId` and the content of the group in every retry: if a new worker groups the events again, the key changes and the events are stored twice.
- **`batchId` does not detect what the browser sends twice.** A request that the browser sends again can land in another group, with another `batchId`. Repeated events must be dropped before they are counted (B1.7, point 2); doing it before grouping also keeps them out of S3, if a crash cannot lose the event (B1.9, when to mark an event as seen).
- **Every accepted event is stored**, including types that no counter uses. A new counter can be rebuilt only for the period that raw events still cover.

Retention uses a lifecycle rule. S3 allows up to 1,000 rules per bucket and the limit is not adjustable ([Lifecycle configuration elements](https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html)), so one rule per site (prefix `raw/{siteId}/`) would cap the number of sites at 1,000. In the lab one rule covers the whole `raw/` prefix. Alternatives for per-site retention: object tags and a rule per retention class, or one bucket per class.

### B1.6 - Access patterns

In this table `sites` and `metrics` are short for `prebid-lab-sites` and `prebid-lab-metrics`.

| # | Question | Operation | Key condition |
|---|----------|-----------|---------------|
| AP1 | Is this `apiKey` valid for this site? | `GetItem` on `sites` | `pk=SITE#{clientId}`, `sk=META`, compare `apiKeyHash` and `status` |
| AP2 | Add a batch of events (a group made by the ingestion, B1.5) | `UpdateItem ... ADD` on `metrics` (per dimension, hourly and daily), `PutItem` of a new `DIM#` item with `attribute_not_exists`, `PutObject` to S3 | see B1.7 |
| AP3 | Rolling window of up to 48 h: site totals, or all bidders, ad units, sizes, render sizes, domains or media types | one `Query` on `metrics` | `pk=SITE#{id}#{dimensionType}`, `sk BETWEEN H#{start} AND H#{end}` |
| AP4 | Any range of whole calendar days (one or more), same dimensions | one `Query` on `metrics` | `sk BETWEEN D#{first day} AND D#{day after the last}` |
| AP5 | Which bidders (ad units, sizes, geos...) exist? | `Query` on `sites` | `pk=SITE#{id}`, `begins_with(sk, 'DIM#bidder#')` |
| AP6 | Geos, ad units or devices of one bidder | AP3 or AP4 | `pk=SITE#{id}#bidderGeo#{bidder}` |
| AP7 | Geos or devices of the whole site | AP5, then one AP6 per bidder, in parallel | the one fan-out of this design |
| AP8 | Raw events of a site in an hour | `ListObjectsV2` on S3 | prefix `raw/{siteId}/{yyyy}/{MM}/{dd}/{HH}/` |
| AP9 | CPM distribution of one bidder, in total or per ad unit | AP3 or AP4, ad units and buckets added up in the application | `pk=SITE#{id}#bidderCpm#{bidder}` |
| AP10 | Performance by hour of the day, for the site, one bidder or all, over any full days that still have hourly rows | one `Query` on `metrics`, in several pages above 1 MB; the application converts each UTC hour to the site's time zone and adds the hours up | `pk=SITE#{id}#global` or `SITE#{id}#bidder`, `sk BETWEEN H#{start} AND H#{end}` |

"Top bidders" is AP3 or AP4 plus a sum and a sort in the application.

The end of a range is exclusive. `BETWEEN` includes both limits, but `H#2026-01-02T10` sorts before `H#2026-01-02T10#rubicon`, so passing the end hour without a value leaves that hour out. A 24-hour window returns 24 hours, not 25. To include the current hour, `end` is the next UTC hour and `start` is `end` minus the hours of the window.

AP1 needs no secondary index: the SDK sends the `clientId` (the site id) together with the `apiKey`, so the item is found by its primary key and the hash is compared. A lookup by `apiKey` alone would need a global secondary index or a key item; that is not part of this flow.

Which rows to read is a lab rule: hourly rows for rolling windows of up to 48 hours and for the profile by hour of the day (AP10), daily rows for everything else. Calendar ranges are computed from the site-local date, not from the UTC date.

The current day is also AP4: its daily row exists from the first event and grows during the day. Its numbers are partial, and the screen must say so.

AP10 answers "at what time of the day does this site earn more?". Daily rows cannot answer it.

- **Range**: any dates, not only the last days, as long as their hourly rows live: the last 90 full days for the site and 7 for bidders (B1.7, point 5). The API must refuse a range that is longer than that or that starts before the oldest hour that is still complete, or days would be missing with no error (B1.7, point 5, says how to know that hour). Like AP3, it filters `expiresAt`.
- **The current day** by hour is the same query, from local midnight to the next UTC hour. It is partial, and the screen must say so.
- **Pages.** A page holds 1 MB. We estimate the rows of the seed with the size rule of AWS (names plus values, a number about one byte per two digits plus one, [item sizes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/CapacityUnitCalculations.html)) and counters of 2 to 8 digits: about 320 to 380 bytes for `global` and 240 to 290 for `bidder`. That gives 0.7 to 0.8 MB for 90 days of the site and nearly 1 MB for 20 bidders over 7 days. More bidders, or bigger numbers, need a second page: always follow `LastEvaluatedKey`.
- **Best hour**: the one with the highest sum of `renderedRevenue`, the figure to report (B1.4). The highest eCPM would often be an hour with a handful of renders. With `trackRenders` off there is no best hour: show "no data".
- **Sum, then divide.** Each hour of the day shows the sum of its counters over the range, and the ratios (eCPM, win rate) are computed from those sums. The average of daily ratios is wrong: a day with 2 renders would weigh as much as a day with 2,000.
- **Clock changes.** On the day the clock goes back one local hour happens twice, and on the day it goes forward one does not exist. Each UTC hour is converted on its own, so the sum is right; that hour just covers more or less time.
- **Offsets that are not whole hours.** At +05:30 one UTC hour covers parts of two local hours. The row is assigned to the local hour in which it starts, so the profile of that site is half an hour off (45 minutes at +05:45). The range moves too: both ends are the first UTC hour that starts at or after local midnight, so every row belongs to the local day in which it starts. A day then runs from 00:30 to 00:30. Two ranges that follow each other neither overlap nor leave a gap, but the AP10 total may differ from the AP4 total for the same days, which is exact. And in the first half hour of the current day the result is empty.

### B1.7 - Production topics this design raises

1. **Hot partition.** All bidder rows of a site share one partition key, and every event also adds to the same `global` item. A DynamoDB partition is designed for up to 1,000 write units and 3,000 read units per second ([partition key design](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html); that page gives no separate per-item limit). Two mitigations: aggregate before writing (events go to a queue and a worker adds them up and writes the totals at an interval, for example once a minute, so an item is written once per interval and not once per event; we build that in step 3, which sets the interval from the delay that the dashboard accepts: a longer one means fewer writes, and more events to process again after a failure, or to lose if they were not stored durably first), or write sharding: a suffix `#s0` to `#sN` in `pk`, and sum the shards on read. We keep the key simple and aggregate before writing in step 3.
2. **Retries count twice.** `ADD` is not idempotent: if a batch is sent again after a timeout, the counters grow again, and AWS documents that atomic counters can overcount ([atomic counters](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/WorkingWithItems.html#WorkingWithItems.AtomicCounters)). The same event can also arrive in two different batches, so step 3 must drop repeated events too, not only repeated batches. Aggregating first does not fix it: a flush that fails halfway has the same problem. B4 shows the double count by sending a batch twice. Two options, and step 3 decides:
   - **A marker** written in the same transaction as the counters: if the marker exists, the whole transaction is refused.
     - **Limits.** A transaction holds up to 100 actions and 4 MB, and needs two write units, not one, for an item of up to 1 KB ([transactions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html)).
     - **Example.** The events of one SDK request can already be too many: ten `bidResponse` of ten bidders touch 110 rows (128 if the sizes differ), and the marker takes one more action. Added-up flushes are nearly always bigger.
     - **Consequence.** A flush needs several transactions, each with its own marker, and a retry must send exactly the same parts with the same content.
     - **Why not the marker of AWS.** `ClientRequestToken` is valid for 10 minutes only (same page), so it does not cover a batch that arrives later.
     - **Conflicts.** Two transactions at the same time on the same item conflict. Every flush of a site writes its `global` row, so flushes of one site should not run in parallel.
   - **A rebuild** from raw events, writing the row whole. Its limits: only while S3 keeps all the events of the period (7 days, and less than that for a daily row that has already lost some hours); never while other writers use `ADD` on the same row, or an event counts twice or is lost; repeated events must be dropped here too; and the S3 prefix is per site and hour, so rebuilding one bidder reads the events of all.
3. **Write amplification.** One batch touches the global item plus one item per value of the other ten dimensions, in both an hourly and a daily row. More dimensions mean more writes per batch: that is the cost of tracking them. `BatchWriteItem` cannot help: it only puts or deletes, replaces whole items and cannot add to a counter ([BatchWriteItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html): up to 25 put or delete requests, 16 MB, no updates). Counters need `UpdateItem`, one action per item. `TransactWriteItems` can group up to 100 of them in one call, at double the write cost (point 2). The seed in B3 can use `BatchWriteItem` only because it writes already-aggregated rows.

   With aggregation, the cost is active rows times flushes, not events. Take a site with 10 bidders, 5 ad units, 20 geos and 3 devices:

   | Dimensions | Rows per period |
   |---|---|
   | `global` 1, `bidder` 10, `adunit` 5, `size` 5, `renderSize` 5, `domain` 1, `mediaType` 2 | 29 |
   | `bidderGeo` (10 x 20) | 200 |
   | `bidderAdUnit` and `bidderCpm` (10 x 5 each) | 100 |
   | `bidderDevice` (10 x 3) | 30 |
   | **Total** | **359**, and 718 with hourly and daily |

   If every row is active in every flush, which is the maximum, 10 such sites that flush once a minute make 310 million updates in 30 days. At one write unit each that is about 194 USD, and 388 in transactions (0.625 USD per million in us-east-1, usage type `WriteRequestUnits` in the [AWS price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonDynamoDB/current/us-east-1/index.json), read on 2026-12-27). `bidderCpm` rows above 1 KB cost more. A flush every 5 minutes divides the maximum by 5. So the interval is the first cost decision of step 3, and one dimension, `bidderGeo`, is more than half of the updates (and of the bill while every row fits in 1 KB).
4. **Hourly and daily rows.** Both are written from the events. A roll-up job that builds daily rows from hourly rows would halve the writes, but it is wrong for sites whose offset is not a whole number of hours (B1.3).
5. **Retention.** The questions decide it, not the table. AP10 needs 7 full days of every bidder and 90 of the site, so that a user can choose dates in the past. So there are two values: hourly rows expire 9 days after their hour, and those of `global` after 92. Never less than the live window: `max(hourlyRetentionDays, liveWindowDays)`, and the same with `globalHourlyRetentionDays`. The result must also stay above 2 days, because the rolling window (AP3) reads up to 48 hours of hourly rows.
   - Why 9 and 92: when the current day ends, the oldest hour of the last N full local days is N + 1 days old, plus an hour if the clock went back (a little less if the offset is not a whole number of hours, because the range starts at the next UTC hour). With 7 days, the first day would disappear hour by hour during the current day; with 90, only 88 full days would be safe. A test of B3 checks 9 and 92 for a year in the time zones of the seed.
   - Why not 92 for all: `global` has one row per hour, about 2,160 in 90 days. The other dimensions multiply that by bidders, geos and ad units.
   - A site with lower values can ask for fewer days, so the API must take the longest range from the settings of the site.
   - Changing the retention does not change the rows already written: each keeps its `expiresAt`. In production a longer retention fills up day by day, unless you update the old rows. The lab hides this, because it loads every row again.
   - So the settings alone are not enough after a site raises its retention: hours from before the change still leave after the old number of days. With one change, a range is complete only if it starts after the change or within the old retention.
     - **Proposal for step 3.** Store the history of changes, each with its date and the retention that was really used (the maximum with `liveWindowDays`), and refuse any range that is not complete.
     - **Example, why the last old value is not enough.** A site goes from 9 to 30 days on 1 March 2026 and from 30 to 92 on 6 March. The rows of 28 February leave on 9 March. On 20 March, an API that knows only "30 before, 92 now" would accept a range from 28 February, which is gone. With the history it knows that, on that day, the data is complete from 1 March.
     - **The alternative** is to update `expiresAt` in the rows that still exist and store one date, "complete since".
     - **What does not work** is looking for the oldest row: a site with no traffic has no old rows, and an expired row that TTL has not deleted looks like a good one.
   - Hourly rows now outlive raw events: by 2 days, and by 85 those of `global`. An error found in that time is visible in the chart and can no longer be repaired from S3. The way out is to keep raw events longer, which costs storage and keeps user data for longer.

   After that only the daily rows remain. Daily rows have no TTL in this lab; in production their growth is a cost to review. `bidderCpm` has the biggest rows (up to 521 buckets, a few KB each), so AP9 over a month with many ad units can pass 1 MB and must read several pages.
6. **TTL is asynchronous.** The timestamp must be a Number in epoch seconds, items with another type are ignored, and DynamoDB deletes expired items "within a few days of their expiration time" ([Time to Live](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/howitworks-ttl.html)). The page says to use filter expressions to remove expired items from `Query` and `Scan` results. So reads must not rely on TTL for correctness: AP3 filters `expiresAt` if the rolling window may reach expired rows. A filter does not lower the cost, because it is applied after the items are read ([filter expressions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.FilterExpression.html)). The emulator cannot show the deletion in hours (lesson gap 1).
7. **Limits to respect.**

   | What | Limit | Source |
   |---|---|---|
   | Item | 400 KB | [BatchWriteItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html) |
   | Partition key value, sort key value | 2048 bytes, 1024 bytes | same page |
   | One `Query` response | 1 MB, counted before the filter | [pagination](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.Pagination.html) |
   | One expression string | 4 KB | [constraints](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html) |

   - **1 MB per response**: a site with many ad units needs several pages, so the reader must follow `LastEvaluatedKey`.
   - **4 KB per expression**: one `UpdateItem` may not fit all the buckets of a `bidderCpm` row. Splitting it in two is not safe to retry, because a transaction cannot hold two actions on the same item ([transaction limits](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html#limits-dynamodb-transactions)). The limit is for the expression, not for the item, so there are three ways out, and step 3 decides:
     - Read the row, add in the application and write it whole with a `Put` whose condition is that a version number has not changed (a conflict means read again and retry), in the same transaction as the marker. Every writer of the row must change the version, also the ones that use `ADD`, or the `Put` can erase an `ADD` with no error.
     - Split it in fixed parts, one transaction and one marker per part.
     - Rebuild it from raw events (point 2).
   - **What comes in**: ingestion must also bound the size of each event and the number of values per dimension. The exact bounds are decided in step 3.
8. **Loader.** `BatchWriteItem` can return `UnprocessedItems`; the loader must resend them with exponential backoff, and one call must not contain two operations on the same item ([BatchWriteItem](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html)).

### B1.8 - What the seed must do (B3)

- Random seed and base date are parameters. Everything that identifies or dates a record comes from them (`siteId`, `apiKey`, `batchId`, `adId`, `updatedAt`, `firstSeen`), so a second run with the same values generates exactly the same rows and the same S3 objects. With other values, run the delete and create scripts first, or old and new data mix.
- Choose a base date close to today: hourly rows expire 9 days after their hour (92 those of `global`). The loader skips hourly rows that have already expired and warns if none is left apart from those of `global`, so what is generated never changes but what is loaded depends on the day. The queries of B4 take their window from the base date, not from the clock.
- Generate events first, then compute both hourly and daily rows from them.
- Include one site at +05:30 and one with daylight saving time. The base date is rarely near a clock change, so also check the local date function on a day of change, for example 2026-10-25 in `Europe/Madrid`.
- Generate files first and load them in a second step. The loader uses the AWS CLI (no AWS SDK until step 3) behind the emulator guard of [scripts/lab-common.ps1](../../scripts/lab-common.ps1), and reads `UnprocessedItems` from each response, because the CLI ends with success even when some items were not written.
- Generated files go to a folder ignored by git.
- Sites, bidders, days and auctions are parameters with small defaults. Each call loads 25 rows, so the loader prints how many calls it will make and stops above a limit.
- Events look like the ones a real SDK sends: `size` only on `bidResponse` and `bidWon` (text, `300x250`) and `renderAd` (a list, `[300, 250]`, or `null` for an empty slot: the ad server library documents text, a list or `null`, [SlotRenderEndedEvent](https://developers.google.com/publisher-tag/reference#googletag.events.SlotRenderEndedEvent)); `mediaType` only on `bidResponse` and `bidWon`; domain, geo and device type on all, except the cases below. `adId` is on `bidWon`, `renderAd` and `bidViewable`, not on `bidResponse`. `auctionEnd` is sent only for ad units that got bids, `renderAd` also says who filled the slot in `winner` (`prebid`, `google` or `none`), and `bidderError` has a `statusMessage`.
- Every event carries `pageUrl`, `userAgent` and `schemaVersion`. No counter uses them; they are there because the raw files must look like real ones. In production the first two can be personal data (a URL may contain an email or a search), which is one more reason for short retention.
- The domain of each event is the domain of its site, so `domain` normally has one value per site.
- One `auctionInit` per ad unit, and at most one event per type, auction, bidder and ad unit.
- Include renders whose size differs from the size of their win.
- Include a render that falls in the next hour and one in the next local day after its win, and events whose geo is `rm` or with no device, counted as `unknown`.
- Include renders with bidder `google` and `none`, one kind of them with the `adId` of a real win, and some wins whose `adId`, and that of their render, is the text `unknown` (see "Placeholder values" in B1.4). The seed includes this last case to test the matching rule; a browser is not expected to send it. The case where only one of the two has an `adId` is only in the tests.
- `trackRenders` on in the sites that report revenue, and one site with it off to show "no data".
- Different CPM ranges per bidder, so that the distribution has a shape to look at, plus fixed bids at the limits: 0.004, 2.99, 3.00, 3.07, 7.99, 8.00, 19.99 and 20.00. In every `bidderCpm` row the buckets must add up to `responses`, and that must equal the `responses` of the `bidderAdUnit` row with the same key values. With `trackAdUnits` off there is no such row: compare the `all` row with the `bidder` row of the same period.
- One constant sampling rate per site.

### B1.9 - Notes and open points

- `apiKey` is stored as a hash, not in clear.
- No user model yet (RDS in step 6). Listing all the sites has no key in this design; it is needed there.
- Gap 4 (counters on a table with secondary indexes) is tested by hand in B4, with one index. The tables of the design have no secondary index, so they do not depend on it.
- Open for step 3. The seed controls its own events, so it does not need these rules; real traffic does. Except where marked as decided, they are proposals, to be settled when the ingestion is designed (repeated events, clock drift, pending wins and pending renders are already named in B1.4 and B1.7):
  - **One win, two renders.** Today both would add the revenue of the win. Proposal: use each win only once. Marking the pending win as used and adding its revenue must then be one atomic step, or a failure between the two loses the revenue or counts it twice.
  - **Known dimension values.** A refused `PutItem` also uses write units ([conditional writes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/WorkingWithItems.html)), and nearly every batch repeats known values. Proposal: keep the known `DIM#` values in memory and write only new ones.
  - **One bad event in an SDK request.** Proposal: reject only that event and not the whole request, or one malformed value loses the good events that travel with it. The size of a render has three valid forms: text, list or null (B1.8).
  - **Events of another domain (decided).** They are dropped once, at the input of the ingestion, before anything else reads the events. Counting, listing the dimension values and writing to S3 then receive only accepted events, and none of them needs its own check. In the seed only `aggregate` checks the domain; that is harmless because all its events are of the right domain.
  - **Values to validate.** A CPM that is not a number would spoil the sum of its whole row, and a country code in upper and lower case would make two rows of one country. Proposal: reject the event with the bad CPM, and count the country in upper case; S3 keeps the original value.
  - **Sampling rate.** Take it from each SDK request, before grouping, because a site can change it during the day.
  - **When to answer "received".** To resolve: the answer should come only after the events are stored durably. If it comes before, a crash loses the events, even if the sender could try again. A page that uses `sendBeacon` cannot read the answer, so do not count on a resend.
  - **When to mark an event as seen.** To resolve: a mark written before the event is stored can lose it. If the process stops between the two, a second copy (from the browser or from a retry of the queue) is dropped as repeated. So the mark goes after the event is stored, or in the same atomic step. After is safe but not exact: a crash between the two stores the event twice, so the counting must still drop repeated events. This is safe only if the counting reads the stored events and can resume after a crash; otherwise the event is stored, marked and never counted. An S3 write and a DynamoDB write cannot be one atomic step.
  - **The date of a retention change** (B1.7, point 5). To resolve: it is not the moment when the setting is saved. When the retention goes up, the date is when every writer already uses the new value; when it goes down, when the first writer uses it. After a rise, a writer that still has the old value in memory writes rows that expire too early, after the date that promises complete data.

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
- **7 days of raw events** (`-RawRetentionDays` changes it). Longer retention means more storage cost and more user data to protect; shorter means less time to notice a bug and reprocess. The value is not remembered: running the script again without the parameter sets it back to 7.
- **Only key attributes are declared.** DynamoDB is schemaless apart from the keys, so `attribute-definitions` lists `pk` and `sk` only.
- **Quoted shorthand.** In PowerShell, `AttributeName=pk,AttributeType=S` passed through a function without quotes is split at the comma and the CLI rejects it.
- **Imperative script now, CDK in step 4.** A script shows each API call. It keeps no record of what it created, does not detect most drift and cannot roll back. Infrastructure as code solves that, and you will compare both.

### What production would add (not built here)

Deletion protection and point-in-time recovery on the tables; an explicit choice of encryption key, a check that S3 Block Public Access stays on (new buckets do not allow public access by default, [Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html)), tags and alarms; a globally unique bucket name; and no delete script that can reach production data.

## Part B3 - Generate and load fake data

The seed plays the role of the SDK and of the ingestion service we do not have yet: it invents events, adds them up into rows and loads the result.

| File | What it does |
|------|--------------|
| [scripts/step02-seed-lib.mjs](../../scripts/step02-seed-lib.mjs) | the rules of B1.3 to B1.8 as pure functions: fake events, clean values, buckets, local dates, render matching, rows |
| [scripts/step02-seed.test.mjs](../../scripts/step02-seed.test.mjs) | checks of those rules |
| [scripts/step02-seed-generate.mjs](../../scripts/step02-seed-generate.mjs) | writes the data to `seed-output/` (ignored by git); never calls AWS |
| [scripts/step02-seed-load.ps1](../../scripts/step02-seed-load.ps1) | loads `seed-output/` into the emulator and reads it back |
| [scripts/step02-seed-compare.mjs](../../scripts/step02-seed-compare.mjs) | compares what was read back with the files: every attribute of a row, the MD5 of an object |
| [scripts/step02-seed-batch.ps1](../../scripts/step02-seed-batch.ps1), [its test](../../scripts/step02-seed-batch.test.ps1) | one `BatchWriteItem` call with its retries |

### Run

With the emulator running and the resources of B2 created, from the repo root:

1. Run the checks. Neither command needs the emulator.

   ```powershell
   node --test scripts/step02-seed.test.mjs
   ```

   ```powershell
   .\scripts\step02-seed-batch.test.ps1
   ```

   Expected: `pass 27` and `fail 0`; then two `PASS` lines.

2. Generate.

   ```powershell
   node scripts/step02-seed-generate.mjs
   ```

   Expected: the parameters, the UTC window and the counts, about 1,700 events, 2,700 metric rows and 210 raw objects. The exact numbers depend on the base date, which is today (UTC) by default. Parameters: `--seed`, `--base-date` (the data ends at 00:00 UTC of that day), `--days`, `--sites` (up to 3), `--bidders` (up to 5) and `--auctions` (per site and day).

3. Load.

   ```powershell
   .\scripts\step02-seed-load.ps1
   ```

   Expected: about 320 requests (110 to DynamoDB, 210 to S3), a few minutes, then three lines with `0 missing, 0 different, 0 extra` and a final `OK:` line.

4. Run step 3 again. Expected: the same three lines. The data did not double. To compare without writing, add `-CheckOnly`.

`seed-output/manifest.json` holds the parameters, the site ids, the fake API keys and `fullLocalDays`: the days that B4 can ask for (`fullLocalDaysUtcHours` has the UTC hours that start inside those days, for AP10). The window is cut in UTC, so the first and last local day of each site are incomplete.

If it fails with `extra` rows or objects, the tables hold data of another seed or base date (for example, you generated again the next day). Totals would be wrong, so run the delete and create scripts, then load again. There is one more cause: an interrupted double count (B4). Rows of the same seed that expired after an earlier load are accepted: TTL has not deleted them yet.

### What to look at in the data

- **Three sites**: `Europe/Madrid` (daylight saving time), `Asia/Kolkata` (+05:30) and `America/New_York` with renders switched off. The rows of the last one have no `renders` attribute at all: "no data", not 0.
- **Late renders**: in the first two sites, one ad wins one second before the end of an hour and renders in the next one; another does the same around local midnight. `wins` and `renderedWins` land in different rows, so in a single row `renderedWins` can be greater than `wins`. That is correct, and a chart must not treat it as an error.
- **Renders with no win**: some renders name a bidder but their `bidWon` never arrived. They count in `renders`, not in `renderedWins`.
- **Renders that are not Prebid's**: bidder `google` (direct or ad server ad) or `none` (empty slot). They are in the raw events and in the sampling counters, and nowhere else. Some `google` renders carry the `adId` of a real win: the bidder won in Prebid, but the ad server showed its own ad. Matching by `adId` alone would report revenue that nobody earned.
- **Placeholders in the raw files**: `rm` as geo, `unknown` as `adId`, and a list as the size of a render. In the rows, `rm` is `unknown` and the list is `300x250`. A win and a render that both have `unknown` as `adId` match by auction, bidder and ad unit.
- **Two sizes**: in the first two sites, some 728x90 bids are rendered as 970x250, or the other way round. Compare the `size` and `renderSize` rows of a day: `renderedWins` adds up to the same total, split differently, and `sizeMismatches` says how many moved.
- **Fixed bids** at the limits of the price ranges, in the first bidder of each site. They are fake outliers: they distort its average CPM, and the distribution shows why.
- **Raw lines** also carry `clientId` and `samplingRate`. They travel once per SDK request; without them in the file, the rows could not be rebuilt from S3 alone.

### Why it is built like this

- **Generate first, load later.** The files can be inspected, loaded again or compared. No clock and no real randomness are used after the parameters, so a problem can be reproduced.
- **Counting a render does not wait for its win.** `renders` uses only values of the render event, its own size included, so step 3 can add it at once. Only `renderedWins`, `renderedRevenue` and the mismatch counters need the win. Counting the render in the size of the bid would have forced every render to wait, because a win that is late looks the same as one that never arrives.
- **Clean once, keep the original.** `normalizeEvent` turns placeholders into one form before anything is counted, and S3 keeps the event as it came. If a cleaning rule is wrong, you fix it and rebuild the rows from the raw events, as far back as they are kept (7 days here); if the raw events were already cleaned, the original value would be lost. Without this step nothing fails: `rm` becomes one more country, `google` one more bidder, and `300,250` one more size, and the totals are quietly wrong. The function is pure, so step 3 can reuse it in the ingestion.
- **Loading twice is safe, counting twice is not.** `BatchWriteItem` puts whole items: the second load writes the same values over the first. `UpdateItem ADD` would double them. We tested the check itself: after adding 1 to one counter by hand, the comparison reported `1 different`, and loading again repaired the row. This is the idea behind "rebuild the row from raw events and write it whole" in B1.7.
- **Compare values, not counts.** After a double `ADD` the number of rows is the same. A count would say that everything is fine.
- **`Scan` is only for this check.** It reads, and on real AWS charges, the whole table; with `--consistent-read`, which we need to see the last writes, it costs twice an eventually consistent read ([read operations](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/read-write-operations.html)). That is fine with 2,700 rows on an emulator. In production you would check a sample, or export the table, and the application would never `Scan` to answer a screen: every pattern of B1.6 is a `GetItem` or a `Query`, except raw events, which are listed by S3 prefix.
- **Partial failure.** `BatchWriteItem` is not atomic: each put is, the batch is not. It can succeed and still return `UnprocessedItems`. The loader sends only those again, waits longer each time (exponential backoff) with a random part (jitter, so that several workers do not retry at the same moment), and stops with an error at the limit. The emulator did not return unprocessed items, so this logic is verified only with the fake responses of its test.
- **Workers.** On the lab machine each AWS CLI call takes over 3 seconds, almost all of it starting the program. One call at a time took 7 minutes; 6 workers (`-Workers`) took a bit over 3 on a CPU with 6 cores. The time goes into starting processes, so we expect little from more workers than cores (not measured). The AWS SDK keeps one process and its connections open: that is one reason to use it from step 3.
- **Request limit.** Requests = site items / 25 + metric rows / 25, each rounded up, plus one `PutObject` per raw file. The loader prints the number and stops above `-MaxCalls` (500) before writing anything. Retries, the listing and the final scans are not counted. On real AWS this habit avoids a costly mistake.
- **Expired rows are skipped.** Loading an hourly row whose `expiresAt` is in the past would pay to write something that TTL deletes. With an old base date only daily rows and perhaps hourly rows of `global` are left, and the loader warns. The warning does not count `global`: those rows live longer and would hide that all the others are gone. To see it, do test 1 of "See the script stop" (B4) and, before you restore your seed, run the loader with `-CheckOnly`: it warns, then fails because the emulator holds other data, and writes nothing.
- **Only `seed-output/raw` is uploaded**, never the folder above it: the manifest holds API keys. They are fake here, but uploading a whole folder is a common way to leak real ones.

### Production view

- **Cost.** One write unit covers an item of up to 1 KB, rounded up per item ([capacity units](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/read-write-operations.html)). A batch saves network trips, not units: 25 small items are 25 units. All items here are under 1 KB, so a full load is about 2,700 units.
- **Scaling.** An on-demand table takes up to double its previous peak at once, and can throttle if you go beyond that within 30 minutes ([on-demand capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/on-demand-capacity-mode.html)). A big load must speed up gradually.
- **Hot partitions.** Loading one tenant after another sends all the traffic to a few partition keys. AWS recommends spreading the upload over many keys ([distributing write activity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-data-upload.html)). In a pool table this also protects the other tenants.
- **Millions of rows into a new table.** [Import from S3](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/S3DataImport.HowItWorks.html) does not consume write capacity.
- The emulator shows none of this: use it for behaviour, not to measure throttling or cost.

## Part B4 - Run the access patterns

The design made promises: one query per screen, no index, a range with an exclusive end. Here we run every pattern of B1.6 on the seed data and compare the result with the files, so the promises become facts before any API is built on them.

| File | What it does |
|------|--------------|
| [scripts/step02-access-patterns.ps1](../../scripts/step02-access-patterns.ps1) | AP1 and AP3 to AP10, read only |
| [scripts/step02-hour-profile.mjs](../../scripts/step02-hour-profile.mjs) | the hour-of-the-day part of AP10, called by the script above |
| [scripts/step02-double-count.ps1](../../scripts/step02-double-count.ps1), [its request builder](../../scripts/step02-double-count.mjs) | AP2: sends the same batch twice |
| [scripts/step02-index-counters.ps1](../../scripts/step02-index-counters.ps1) | gap 4: counters on a table with a secondary index |
| [scripts/step02-seed-load.ps1](../../scripts/step02-seed-load.ps1) `-CheckOnly` | compares the emulator with the files and writes nothing |

### Run

You need the emulator running and the seed of B3 loaded, with its three default sites. The scripts take the dates from `seed-output/manifest.json`, so they also work some days after you generated the data. When all the hourly rows of the window have expired (9 days), the first script stops and asks you to generate again. Raw events are kept for less time (7 days): between the two, the script does not run the two checks of AP8 and says `NOT RUN`.

1. Read patterns, 1 to 3 minutes:

   ```powershell
   .\scripts\step02-access-patterns.ps1
   ```

   Expected: one `PASS` line per check, a small "top bidders" table, a table by hour of the day and `30 checks, 0 failed`. With another number of `--bidders` the number of checks changes, because AP6 runs once per bidder.

2. The double count, 2 to 4 minutes (it makes about 50 calls, one process each):

   ```powershell
   .\scripts\step02-double-count.ps1
   ```

   Expected: a table with two lines, one per send. `ExactRows` is 22 in both: all the rows hold exactly one, then exactly two times the batch. `Requests` goes from 1 to 2 and `RenderedRevenue` from 250 to 500. `DimensionItem` is `created`, then `refused`; `RawObjects` stays at 1. The last line starts with `OK:`.

   If you interrupt it, its test rows stay in the tables and `-CheckOnly` reports them as `extra`. Run it again: it cleans up before it starts. That works only with the same `seed-output/`, because the keys come from its base date. If you generated again in between, use the delete and create scripts and load again.

3. Counters and an index, under a minute:

   ```powershell
   .\scripts\step02-index-counters.ps1
   ```

   Expected: two `index:` lines. In the first, `rubicon` leads; in the second, `appnexus`, with its new values. Then an `OK:` line.

4. Check that the seed data is untouched:

   ```powershell
   .\scripts\step02-seed-load.ps1 -CheckOnly
   ```

   Expected: three lines with `0 missing, 0 different, 0 extra`. Do not use a normal load for this: it writes every row again, so it would repair a damaged one before comparing.

   We learned this the hard way. The first time we ran `-CheckOnly`, the parameter did not exist yet, PowerShell ignored it without a word and the script did a full load. So we have no comparison from before that load. `[CmdletBinding()]` in the script now turns an unknown parameter into an error. In production, a "check only" or "dry run" option that is silently ignored is a write.

### See the script stop

A check that cannot fail is worth little. Tests 1 and 2 only change the files, and load nothing. Run everything in the same terminal, because the variables live there.

**Before.** The generator deletes `seed-output/` with its manifest, so first keep the parameters of the seed you loaded:

```powershell
$loaded = (Get-Content .\seed-output\manifest.json -Raw | ConvertFrom-Json).parameters
$loaded
```

Expected: six values, from `seed` to `auctions`.

**Test 1, expired rows.** Files of 15 days ago:

```powershell
$old = [DateTime]::UtcNow.AddDays(-15).ToString('yyyy-MM-dd')
node scripts/step02-seed-generate.mjs --seed $loaded.seed --base-date $old
.\scripts\step02-access-patterns.ps1
```

Expected: the AP1 checks pass (the sites have the same ids), then it stops: every hourly row of the window has expired.

**Test 2, missing site.**

```powershell
node scripts/step02-seed-generate.mjs --sites 2
.\scripts\step02-access-patterns.ps1
```

Expected: it stops at once, because it needs the three sites.

**Restore the files** of the seed you loaded:

```powershell
node scripts/step02-seed-generate.mjs --seed $loaded.seed --base-date $loaded.baseDate --days $loaded.days --sites $loaded.sites --bidders $loaded.bidders --auctions $loaded.auctions
.\scripts\step02-seed-load.ps1 -CheckOnly
```

Expected: `0 missing, 0 different, 0 extra` three times. The same parameters give the same files, so nothing has to be loaded.

**Test 3, raw events that S3 no longer keeps.** This one changes the bucket and needs a seed whose base date is yesterday (UTC) or earlier. If `$loaded.baseDate` is today, load another seed first:

```powershell
.\scripts\step02-delete-resources.ps1
.\scripts\step02-create-resources.ps1
node scripts/step02-seed-generate.mjs --base-date ([DateTime]::UtcNow.AddDays(-1).ToString('yyyy-MM-dd'))
.\scripts\step02-seed-load.ps1
```

If you loaded another seed, repeat the "Before" block, because `$loaded` is out of date.

Then set one day of retention, run the patterns and go back to 7 days:

```powershell
.\scripts\step02-create-resources.ps1 -RawRetentionDays 1
.\scripts\step02-access-patterns.ps1
.\scripts\step02-create-resources.ps1
.\scripts\step02-seed-load.ps1 -CheckOnly
```

Expected: `28 checks, 0 failed, 2 NOT RUN` from the patterns, `7` days in the last `OK:` line of the create script, and zeros at the end. If `-CheckOnly` reports missing objects, load again. Never do this on a real bucket to test: a shorter retention also applies to the objects already stored, and S3 may delete them before you change it back.

### What the checks prove, and what they do not

- They prove **keys, ranges and reads**: each query returns exactly the expected rows, with every attribute. The expected rows are chosen from an explicit list of hours or days, not with the text comparison that the query uses, or both could share the same mistake.
- They do not prove the **counting rules** of B1.4. The rows in the emulator were loaded from the same files, so those rules rest on the tests of B3. AP8 is a small extra check: the raw events of an hour are as many as the hourly row counted. AP10 is another: it counts the raw events by their own local hour and compares that with the hourly rows added up, for the counters that need only one event (requests, responses, wins, `revenue`, renders; for the site also auctions and the number of events). The eCPM in its table uses `renderedRevenue`, which rests on the matching tests of B3.
- AP10 is run on the full days of the seed, 2 by default, and only for a site whose offset is a whole number of hours. It proves the query and the conversion, not a range of 90 days: the generator makes 31 at most. Clock changes and +05:30 are in the tests of B3.
- **The best hour and its "no data" case** are defined in B1.6; no script computes them yet (step 3).
- **An empty result never passes.** Nothing equals nothing, and a wrong key returns nothing without any error.
- **A refusal is checked by its code.** The second `PutItem` must fail with `ConditionalCheckFailedException`. If any error were accepted, a stopped emulator would look like a success.
- Not exercised: the 24-hour window (AP3) is run for `bidder` only, because the other dimensions have the same key shape and are read by day (AP4); AP2 writes one `DIM#` item, although a real batch would try all its dimension values; the inactive site of AP1 is simulated in memory, because the seed has none; AP7 sends its queries one after another, and an application would send them in parallel; "top bidders" shows sums only, not the other formulas of B1.4.

### What to look at

- **AP3, exclusive end.** The window ends at an hour that has rows, so including that hour by mistake would fail. The numbers of rows depend on your data.
- **AP3, expired rows.** The script asks again as if it were later, when half of the window has expired and TTL has not deleted it. It returns fewer rows than it reads (`Count` and `ScannedCount`). Two lessons: without the filter those old rows would be in the total, and the filter does not make the query cheaper.
- **AP3, pages.** The CLI follows the pages by itself, which hides the work. With `--no-paginate --limit 10` you see `LastEvaluatedKey` and must send it back. An API that forgets this returns correct numbers for small sites and too low ones for big sites, with no error.
- **AP4, totals.** The bidder rows add up to the global row, but only for the counters that both store: not for `auctions`, the sampling counters or the size mismatches (B1.4).
- **AP4, no data.** The site with renders switched off has no `renders` attribute. The API must send "no data", not 0.
- **Top bidders.** Divide the sum by 100 and by 1,000 to get USD: a few thousand units are a few cents.
- **AP9.** The price ranges add up to `responses`, over several rows added in the application.
- **AP8, two retentions.** The script takes only hours that S3 still keeps. It counts from the hour of the event; S3 counts from the creation of the object, which is later here, so the script is on the safe side.
- **AP10, small numbers.** An hour can show a high win rate with two wins. Show the counts next to the ratios. An hour can also have an eCPM and no auctions: its render comes from a win of the hour before.

### Which writes can be repeated

A retry is normal: a request can time out after the server did the work. One batch, sent twice:

| Write | Second time | Safe to repeat? |
|-------|-------------|-----------------|
| `UpdateItem ADD` | adds again | No: `renderedRevenue` doubles, and nothing reports an error |
| `PutItem` with `attribute_not_exists` | refused | Yes: a refusal means "already there", so the code must not treat it as a failure |
| `PutObject` with the same key | replaces the object with the same content | Yes, because `batchId` does not change in a retry (B1.5) |

An operation that leaves the same state when it is repeated is called idempotent. The counters are the only writes here that are not, and they hold the money. This part only shows the problem; the options are in B1.7, point 2, and step 3 decides.

Look also at the number of calls: five events became 22 updates, two for each of the eleven dimensions. That is the write amplification of B1.7, and the reason to add up events before writing.

The batch has no no-bids, timeouts or errors, but its rows hold those counters with 0: `ADD` with 0 creates the attribute, which is what "missing is not zero" (B1.4) needs. The script fails if one is missing.

The script uses its own test site and deletes it at the end, so no real counter has to be repaired. In a pool table a new tenant is only a new key.

### Why not an index for "top bidders"

Gap 4 is closed for this case: `ADD` works on a table with a global secondary index, and the row moves to its new place in the index when the counter changes. So why not sort bidders with an index on revenue?

- **It sorts rows, not sums.** Each row is one hour or one day. The top of a week needs the sum of seven rows per bidder, which no index of this table holds.
- **It costs more writes.** When the value of an indexed key changes, DynamoDB needs two writes in the index, one to delete the old entry and one to add the new one ([global secondary indexes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html)). A counter changes all the time.
- **It is behind the table.** Indexes are updated asynchronously and only support eventually consistent reads (same page). The script retries for that reason. In our run the emulator was up to date at the first read: do not expect that from AWS.

We assume that a site has tens of bidders and not thousands (step 3 sets the limit), so adding and sorting them in the application is cheap.

### Production view

- **Cost of a query.** You pay for what is read before the filter, not for what comes back ([filter expressions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.FilterExpression.html)). What you always select by belongs in the key; a filter is for exceptions, like rows waiting for TTL.
- **Consistency.** These queries use the default, eventually consistent reads: half the price of strongly consistent ones, and the answer may not show a write that just finished ([read consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html)). That is enough for a dashboard. The check of the seed uses `--consistent-read`, because it must see the last write.
- **Fan-out.** AP7 needs one query per bidder. In parallel, its time is that of the slowest query, and the more queries, the more likely one is slow or fails. The API of step 3 must decide what to show when one fails: a partial total that looks complete is the worst option.
- **Time.** On this machine each call takes seconds, almost all of it starting the CLI. These times say nothing about DynamoDB.

### Cleanup (optional)

Keep everything if you go on to step 3. To remove what this lesson created, from the repo root:

```powershell
.\scripts\step02-delete-resources.ps1
Remove-Item -Recurse -Force .\seed-output
```

- `seed-output/` is ignored by git, but it holds API keys. They are fake here; with real ones, deleting the local copy would not be optional.
- Stop the emulator with Ctrl+C in terminal 1. That also clears any `cap-check-*` bucket or table left by an interrupted capability check, because the state is in memory.
- Close terminal 2: its variables point at the emulator.
- To remove the skill, in a new terminal: `aws agent-toolkit remove-skill --skill-name aws-emulator --agent claude-code --region us-east-1`.

## If something stops

For problems with Docker, the emulator or certificates, see [Troubleshooting in lesson 01](01-aws-emulator-docker.md#troubleshooting). The messages of the scripts of this lesson:

| Message | Cause | What to do |
|---------|-------|------------|
| `aws sts get-caller-identity failed` | The emulator is not running, or is still starting | Start `.\emulator\run.ps1` in terminal 1, wait for the startup lines and run the script again. If the emulator is running, look at `Get-ChildItem Env:AWS_*`: another endpoint variable, such as `AWS_ENDPOINT_URL_STS`, may send the call elsewhere. Open a new terminal |
| `table ... is missing` or `bucket ... is missing`; or `aws dynamodb get-item failed` right after the `site:` line of the access patterns; or `aws dynamodb batch-write-item failed` in the double count | The emulator was restarted and is empty: its state is in memory. This is the usual case when you come back another day | `step02-create-resources.ps1`, then `step02-seed-load.ps1`. The files are still in `seed-output/`, so you do not need to generate again unless their hourly rows have expired |
| `every hourly row of the window has expired`, `only one hour of the window is left` or the warning `no hourly row left` | The seed is too old | Delete and create the resources, generate without `--base-date`, load |
| `seed-output is missing` | Nothing was generated, or the folder was deleted | Generate, then load |
| `the emulator does not hold what was generated`, with `extra` rows | The emulator holds another seed, or an interrupted double count left its rows | Run `step02-double-count.ps1` again if you interrupted it and did not generate again since. Otherwise delete and create the resources, then load |
| the same message, with `missing` or `different` rows only | A load did not finish, or a row was changed | Load again |
| `an access pattern did not return what the seed holds` | A `FAIL` line above it: the emulator and the files do not agree, or a query is wrong | Run `step02-seed-load.ps1 -CheckOnly` and follow the row above that matches. If it reports zeros, the data is right: look at the query that failed |
| `too many calls` | The seed needs more requests than the limit | Generate less data, or pass `-MaxCalls` with the number of the message |
| `a worker failed` | One of the parallel loads failed | Read the AWS error above it, fix it and load again: loading twice is safe |
| `Stop: AWS_ENDPOINT_URL_... is set` | That variable would send S3 or DynamoDB calls to another place | `Remove-Item` the variable, as the message says |
| `Stop: account is ...` | The calls do not reach the emulator | Do not go on. Look at `Get-ChildItem Env:AWS_*` and open a new terminal |

## Next

The last reviews of part B, and ADR 0002 becomes `Accepted`. Then step 3: the TypeScript API, starting with the open points of B1.9.
