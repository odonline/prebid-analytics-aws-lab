# Skills radar

Agent skills that may help in a later part of the lab. **None of the candidates is installed**; reviews and decisions are recorded at the end. A skill is a set of instructions (and sometimes scripts) that the assistant will follow, so one written for real AWS could skip the emulator, create billable resources or break the lab rules.

## When to use this file

Before starting a part of a step that touches a topic below, the assistant re-evaluates the candidate and asks the user whether to install it. Never install one in advance.

## Candidates

Found with `npx skills find` on 2026-12-25. Install counts show popularity, not safety or quality. Search again when the step arrives: the list may be outdated.

| Skill | Installs | Step that needs it | Status |
|-------|----------|--------------------|--------|
| `aws/agent-toolkit-for-aws@amazon-dynamodb` | 7.2K | 2 (part B, data model) | Evaluated twice, not installed (see Decisions); re-evaluate at step 3 |
| `aws/agent-toolkit-for-aws@aws-cdk` | 12.6K | 4 (CDK) | Not yet due |
| `wshobson/agents@architecture-decision-records` | 30.5K | any ADR (optional) | Not yet due |
| `magnus919/agent-skills@c4-diagramming` | 288 | any C4 diagram (optional) | Not yet due |

### Analytics behaviour and production-ready architecture

Searched on 2026-12-26. Only pre-screened: the file list, the description and a keyword search of `SKILL.md`, at the commit shown. This is not the evaluation checklist below, which is still required before any install. Nothing found is specific to ad analytics.

| Skill | Commit | Step that needs it | First impression |
|-------|--------|--------------------|------------------|
| `aws/agent-toolkit-for-aws@aws-well-architected-review` | `554ab0a` | 6 and 7 | Best fit. Reviews code and IaC against the AWS framework; can deploy guardrails on confirmation and recommends an AWS MCP server |
| `addyosmani/agent-skills@observability-and-instrumentation` | `702dac3` | 3 | Markdown only. Logs, metrics, tracing and alerts while writing the API |
| `magnus919/agent-skills@production-readiness` | `4096cb5` | 6 | Markdown and eval files only. Go/no-go launch gates |
| `jeffallan/claude-skills@architecture-designer` | `2a77592` | any design | Markdown only. Overlaps with the `architecture-reviewer` agent |
| `aws/agent-toolkit-for-aws@aws-observability` | `554ab0a` | 6 and 7 | Ships scripts that call AWS and relies on real CloudWatch features; check carefully |
| `wshobson/agents@kpi-dashboard-design` | `6bd8827` | 5 | Aimed at SaaS business metrics; low fit |
| `sickn33/agentic-awesome-skills@data-engineering-data-pipeline` | `750863c` | 3 | Generic pipeline persona; low value |

Already installed: `aws-emulator` (see [lesson 02](Learn/02-s3-dynamodb-tenant-model.md)). The search of 2026-12-25 found nothing clearly useful for TypeScript API, React dashboard or ECS/RDS; the table above comes from a later search on other topics. Search again at steps 3, 5, 6 and 7. Step 7 uses real AWS on purpose, so checklist items 1 and 2 need different criteria there (which account, which limits, what it costs, how it is cleaned up), agreed with the user first.

## Evaluation checklist

Read the skill's source repository first (`SKILL.md`, scripts and referenced files), **without installing it**. Then answer:

1. **Emulator**: could any of its commands reach real AWS? `emulator/env.ps1` only affects the terminal where it is applied, and an assistant's shell calls may not keep that state. Each command must load it in the same invocation (or pass the emulator endpoint and credentials) and check that the account is `000000000000` before creating anything. It must not set its own profiles or endpoints.
2. **Real effects**: does it deploy, create resources, need real credentials or cost money?
3. **Extras**: does it run scripts, download code, add MCP servers or hooks, or change settings?
4. **Lab rules**: does it push scope beyond the current step or conflict with `CLAUDE.md`?
5. **Value**: what does it add over the official docs the assistant can already read?

Any doubt on 1-3 means do not install.

## If approved

The commands below come from `npx skills --help` and have not been run in this lab yet. Note the commit of the source repository you reviewed. Install for Claude Code only, from a terminal where `emulator/env.ps1` was not applied (so the download is not redirected to the emulator):

```powershell
npx skills add <owner/repo@skill> -g -a claude-code
```

`-g` installs for the user, outside this repo, so **every project on the machine** gets the skill. The repository can change between review and install: before using the skill, compare the installed files with the reviewed commit. If they differ or anything fails the checklist, remove it:

```powershell
npx skills remove <skill-name> -g -a claude-code
```

Then record the decision below, and copy the install command into the lesson of that step.

## Decisions

| Date | Skill | Reviewed commit | Decision | Reason |
|------|-------|-----------------|----------|--------|
| 2026-12-25 | `amazon-dynamodb` | `554ab0a` | Not installed (user decision) | Its deploy and benchmark stages create a table, a Lambda and an IAM role in real AWS using a configured profile and region, and cost money. The design it would help with (B1) is already approved. Reviewed: `SKILL.md` and `scripts/deploy_model.py` by keyword search, not every file. |
| 2026-12-26 | `amazon-dynamodb` | `554ab0a` | Not installed (user decision) | Re-evaluated at B4. The latest commit of the source repository is still the one reviewed, so the reasons above stand, and B4 only runs a design already approved. The files were not read again. |
