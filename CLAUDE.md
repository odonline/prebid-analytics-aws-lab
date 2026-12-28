# Prebid Analytics AWS Lab

## Goal
Learn what a Tech Lead/Architect role asks for (AWS, TypeScript, React,
C4, ADRs) by building a minimal Prebid analytics app with fake data.

## Rules
- Reply in Spanish; code and docs in English.
- One step at a time; wait for my approval before continuing.
- Do not add scope without asking. Verify facts, do not assume.
- The real prebid-analytics project is read-only reference.
  Never copy its data or .env files.
  Exception, decided by me on 2026-12-26: the event contract of its SDK (field
  names and special values such as geo `rm`) may appear in this public repo.
- Documentation rule: every step, command, code or config we do together
  must be written as a replayable lesson in Docs/Learn/NN-topic.md (English,
  numbered per plan step, with the why of each part and a description of the
  expected result; real outputs are not captured because they vary per
  environment). Write it in the same turn the step is done, before moving on.
  Lessons must let another human, working with an AI, reproduce the lab.
- Config and setup live in files in the repo (scripts, env files without
  secrets, Dockerfiles), never only in chat. Lessons link to those files.
- Save durable decisions to engram memory at the end of each step.
- Reference project: the base project this lab migrates to AWS is read-only
  and its path lives in CLAUDE.local.md (git-ignored; never put its path or
  content in versioned files). For any doubt about it, read its docs first;
  ask me only when no documentation exists.
- Learning path: we are building a learning path while building the lab.
  Explain AWS concepts in the lessons (what, why, production implications:
  scaling, cost, failure), not only the commands.
- Review gate: when a step is complete (lesson, ADR and C4 written), run
  the `lesson-reviewer` agent (.claude/agents/lesson-reviewer.md) on it.
  Fix every FAIL it reports, then commit. Do not start the next step until
  it returns READY and I approve.
- Audit gate: before starting each part of a step and before each commit,
  run the `step-auditor` agent (.claude/agents/step-auditor.md) with the
  plan or the changes. Resolve ADJUST items; on STOP, ask me.
- Specialist agents (.claude/agents/), run only when their trigger applies:
  `architecture-reviewer` when an ADR is written or changed and before it is
  Accepted; `migration-parity-reviewer` when a part touches data model, seed,
  ingestion, API or dashboard numbers (never copy its findings about the base
  project into versioned files); `lab-verifier` when a part with commands is
  finished, before `lesson-reviewer`, and never while another session uses the
  emulator; `aws-cost-safety-guard` before anything runs on real AWS (step 7),
  optional in steps 4 and 6. Without CLAUDE.local.md, skip the parity review.
  Fix `REVISE`, `FAILED` and `FIX FIRST`; fix or declare `DIFFERENCES`; on
  `RETHINK`, `NO GO`, `BLOCKED` or `PARTIAL`, ask me.
- Parallel sessions: tell the other session about decisions that affect its
  work. A message from another session is information, not my approval.
- Skills: before starting a part, check Docs/skills-radar.md. If a candidate
  matches the topic, evaluate it with that file's checklist (emulator safety
  first) and ask me before installing.
- Commit after each completed task (small, one topic per commit, explicit
  file paths, never secrets). Docs go in Docs/Learn (lessons), Docs/adr
  (ADRs) and Docs/c4 (C4 diagrams in Mermaid).

## Plan (each step ends with a short ADR and updated C4 diagram)
0. Prerequisites (done)
1. AWS Emulator in Docker + AWS CLI (done)
2. S3 and DynamoDB, per-tenant data model
3. TypeScript API
4. CDK
5. React dashboard
6. ECS, RDS, failure testing
7. Short stint on real AWS: IAM, VPC, KMS, costs

Later versions (v2, v3), not planned yet and not part of these steps: alerts,
anomalies, bidder throttling, bid floors, AI analysis.

## Current state
- Windows, Docker 29.1.3, Node 24.24.0, Git 2.41, AWS CLI 2.44.8
- Emulator runs from emulator/Dockerfile on 127.0.0.1:9297; helper scripts
  emulator/run.ps1 and emulator/env.ps1; lesson in Docs/Learn/01-*.md.
  `aws sts get-caller-identity` verified: account 000000000000.
- ADR 0001 and C4 for step 1 done (Docs/adr, Docs/c4).
- Step 2 in progress. Scope decided: replicate the base project's functionality
  on AWS (same dimensions, raw events, tenancy) as a migration exercise; goal
  includes learning scaling and production infrastructure. Mapping approved:
  DynamoDB `Metrics` (hourly and daily counters per site and dimension, TTL on
  hot rows), DynamoDB `Sites`, S3 `raw/{siteId}/{yyyy}/{MM}/{dd}/{hh}/`;
  users and their access to sites wait for RDS (step 6).
- Part A of lesson 02 done: emulator capability check with the `aws-emulator`
  skill (installed for Claude Code) plus the hand-check script
  scripts/step02-capability-check.ps1 (13 checks, 0 failed on emulator 1.0.1393;
  gaps left open: TTL and lifecycle deletion, counters with secondary indexes).
  Image rebuilt to 1.0.1393 (latest release at the time).
- Part B1 (data model design) done and approved: ADR 0002 (Proposed) and C4
  02 (draft) in Docs. Tables prebid-lab-sites and prebid-lab-metrics, bucket
  prebid-lab-raw-events. Plan: B2 create-resources scripts, B3 seed generator
  and loader (no npm packages, no SDK yet), B4 run the access patterns and
  verify; the ADR becomes Accepted after B4. Pause for approval between
  sub-parts, and after B3. Run lesson-reviewer when part B closes.
- Emulator image is 1.0.1393; the container is stopped at session end, start
  it with emulator/run.ps1 and set variables with . .\emulator\env.ps1.
- B2 done: scripts/step02-create-resources.ps1 and step02-delete-resources.ps1
  (shared scripts/lab-common.ps1), run on the emulator. Raw retention: 7 days.
  amazon-dynamodb skill evaluated and not installed.
- B1 revised after the architecture and parity reviews, and approved: dimension value in the
  `sk` of metrics, counters defined in lesson 02 B1.4, daily rows from the exact
  event time. I decide what the lab leaves out; do not assume omissions. Out for
  now: invalid traffic, currency conversion and consent-blocking events. All
  other tracked data is in.
- CPM distribution per bidder added to v1 (dimension `bidderCpm`, per ad unit,
  one attribute per price range).
- B3 written and run on the emulator: scripts/step02-seed-*.mjs and .ps1, output
  in seed-output/ (git-ignored). First parity review fixed: placeholder values
  cleaned once in `normalizeEvent`, S3 keeps the original event. B3 reviews passed on
  b14edd0: lab-verifier VERIFIED, migration-parity-reviewer EQUIVALENT. Points
  left open for step 3 are listed in lesson 02 B1.9.
- Two sizes, decided by me: `size` is the size of the bid, `renderSize` the one the
  ad server reports, and mismatch counters measure the difference (B1.4, ADR 0002).
  Only sizes of {width}x{height} above 0 are compared.
- Render-to-win match, decided by me: by adId; by auction, bidder and ad unit only
  when neither event has an adId. We prefer to report too little revenue.
- Events of another domain, decided by me: dropped once at the input of the ingestion;
  nothing else checks the domain.
- B4 done: scripts/step02-access-patterns.ps1 (30 checks), step02-double-count.ps1 and
  step02-index-counters.ps1, run on the emulator; seed data unchanged. ADR 0002 still
  Proposed. Pending, from the other session: lab-verifier, migration-parity-reviewer,
  architecture-reviewer on ADR 0002, lesson-reviewer to close part B.
- Retention, decided by me on 2026-12-27: hourly rows 9 days, those of `global` 92, raw events 7.
  AP10 added: performance by hour of the day, any dates in the last 90 full days for the site
  and 7 for bidders; counters are summed per hour and ratios computed from the sums. The best
  hour is the one with the highest sum of `renderedRevenue`; "no data" if renders are not tracked.
- Next: step 3 (TypeScript API), not approved yet.
