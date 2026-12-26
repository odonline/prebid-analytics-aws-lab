# Prebid Analytics AWS Lab

A step-by-step lab to learn what a Tech Lead / Architect role asks for (AWS, TypeScript, React, C4, ADRs) by building a minimal Prebid analytics app with **fake data**, running on a local AWS emulator.

It is written as a learning guide: each step has a lesson you can replay, an ADR with the decision, and a C4 diagram. You can follow it alone or with an AI assistant.

## Quick start

```powershell
git clone https://github.com/odonline/prebid-analytics-aws-lab
cd prebid-analytics-aws-lab
```

Then follow the lessons in order, starting at [lesson 00](Docs/Learn/00-prerequisites.md).

## Lessons

| Step | Topic | Lesson | Status |
|------|-------|--------|--------|
| 0 | Prerequisites | [00](Docs/Learn/00-prerequisites.md) | Done |
| 1 | AWS Emulator in Docker + AWS CLI | [01](Docs/Learn/01-aws-emulator-docker.md) | Done |
| 2 | S3 and DynamoDB, per-tenant data model | [02](Docs/Learn/02-s3-dynamodb-tenant-model.md) (parts A and B1 to B4) | In progress |
| 3 | TypeScript API | - | Planned |
| 4 | CDK | - | Planned |
| 5 | React dashboard | - | Planned |
| 6 | ECS, RDS, failure testing | - | Planned |
| 7 | Short stint on real AWS: IAM, VPC, KMS, costs | - | Planned |

## Repo layout

| Path | What it holds |
|------|---------------|
| `Docs/Learn/` | One lesson per step: every command and code, why, and what to expect |
| `Docs/adr/` | Architecture Decision Records, one per step |
| `Docs/c4/` | C4 diagrams in Mermaid, updated each step |
| `emulator/` | Dockerfile and PowerShell scripts for the local AWS emulator |
| `scripts/` | Helper scripts per step (for example the step 2 capability check) |
| `CLAUDE.md` | Lab goal, rules, plan and current state, read by the AI assistant |
| `.claude/agents/` | Review agents, each with one job: see [lesson 00](Docs/Learn/00-prerequisites.md#keeping-the-ai-assistant-aligned) |

## Working with an AI assistant

Open the repo in an AI coding assistant. It reads `CLAUDE.md` for the rules and the current state. The lab rules are:

- One step at a time; wait for approval before continuing.
- Every step is written as a lesson in `Docs/Learn/`, with an ADR and a C4 update.
- After each step the `lesson-reviewer` agent checks the lesson, then the work is committed.
- Fake data only. Never copy data or `.env` files from a real project.

## Requirements

Windows with PowerShell, Docker, Node.js, Git and AWS CLI v2. Versions and install links are in [lesson 00](Docs/Learn/00-prerequisites.md). The lab uses no real AWS account until step 7.
