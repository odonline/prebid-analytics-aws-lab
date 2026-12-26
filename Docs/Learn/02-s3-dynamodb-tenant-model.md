# Lesson 02 - S3 and DynamoDB, per-tenant data model

Goal: move the analytics data of the base Prebid analytics platform onto S3 and DynamoDB, one tenant (site) at a time, running on the local emulator from lesson 01.

This lesson is written in parts as the step progresses.

- Part A (this file, below): check that the emulator supports what the design needs.
- Part B (not written yet): the data model, seed data and the commands to create and query it.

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
| DynamoDB | `CreateTable` | `Sites` and `Metrics` tables, on-demand billing |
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

## Next

Part B: data model and seed data. Ready to start, pending approval.
