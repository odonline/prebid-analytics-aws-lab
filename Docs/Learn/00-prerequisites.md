# Lesson 00 - Prerequisites

Goal: have the tools installed and verified before starting the lab. Every later lesson assumes this one is done.

## Tools

| Tool | Why the lab needs it | Version verified |
|------|----------------------|------------------|
| Docker | Runs the AWS emulator container (lesson 01) and later local services | 29.1.3 |
| Node.js + npm | Seed scripts (lesson 02, Node only), then TypeScript API, CDK and React dashboard (lessons 03-05) | Node 24.24.0, npm 11.21.3 |
| Git | Version control for the lab repo | 2.41.0.windows.3 |
| AWS CLI v2 | Talks to the emulator, and later to real AWS | 2.44.8 |

Environment used: Windows 10 Pro, PowerShell.

## Step 1 - Verify each tool

Run in PowerShell:

```powershell
docker --version
node --version
npm --version
git --version
aws --version
```

Sample output (your versions and build hashes will differ):

```text
Docker version 29.1.3, build f52814d
v24.24.0
11.21.3
git version 2.41.0.windows.3
aws-cli/2.44.8 Python/3.14.10 Windows/10 exe/AMD64
```

If a command is not found, install that tool and open a new terminal so `PATH` refreshes. Install pages (use the latest stable release; the lab was built with the versions above):

- Docker Desktop: https://docs.docker.com/desktop/
- Node.js (includes npm): https://nodejs.org/
- Git: https://git-scm.com/downloads
- AWS CLI v2: https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html

## Step 2 - Check that Docker is running

`docker --version` only proves the client is installed. Confirm the engine answers:

```powershell
docker info
```

On Windows, Docker Desktop must run **Linux containers** (see the [Docker Desktop Windows docs](https://docs.docker.com/desktop/setup/install/windows-install/) for the WSL2 backend and switching container type). Check it with `docker info --format '{{.OSType}}'`; it should print `linux`. The lab was run in Windows PowerShell; check yours with `$PSVersionTable.PSVersion`.

Expected: it prints Docker engine details (server version, containers, images). If it errors with a connection failure, start Docker Desktop and wait until it reports running.

## Step 3 - Get the repo

To follow the lab with the files already written:

```powershell
git clone https://github.com/odonline/prebid-analytics-aws-lab
cd prebid-analytics-aws-lab
```

Expected: the folder contains `README.md`, `CLAUDE.md`, `Docs/` and `emulator/` (more folders appear in later steps). `CLAUDE.md` holds the lab goal, rules and plan, and an AI assistant reads it automatically.

To build your own copy from scratch instead, run `git init <your-folder>` and recreate each file by following the lessons.

## Lab rules to keep

- Fake data only. Never copy data or `.env` files from the real prebid-analytics project; it is read-only reference.
- One step at a time. Each step ends with a short ADR and an updated C4 diagram.
- Code and docs in English.

## Keeping the AI assistant aligned

An assistant in a long session drifts: it adds scope, skips the learning part or calls untested work done. Three pieces in the repo counter that, each with a different job:

| Piece | File | Why | Limit |
|-------|------|-----|-------|
| Auditor | [.claude/agents/step-auditor.md](../../.claude/agents/step-auditor.md) | A second agent with a clean context compares plan and changes with `CLAUDE.md`, and teaches | Runs only when invoked (`CLAUDE.md` requires it) |
| Reminder hook | [.claude/settings.json](../../.claude/settings.json) and [goal-reminder.md](../../.claude/hooks/goal-reminder.md) | The harness injects the goal at session start and on every prompt, so it does not depend on the assistant remembering | Reminds, does not judge or block |
| Lesson reviewer | [.claude/agents/lesson-reviewer.md](../../.claude/agents/lesson-reviewer.md) | Checks at the end of a step that a newcomer can reproduce it | Does not watch direction |

Four specialist agents cover what those three do not. Each runs only when its trigger applies, because every run costs time and tokens:

| Agent | Question it answers | When |
|-------|---------------------|------|
| [architecture-reviewer](../../.claude/agents/architecture-reviewer.md) | Does the design hold at scale, under failure and between tenants? | An ADR is written or changed, and before it is `Accepted` |
| [migration-parity-reviewer](../../.claude/agents/migration-parity-reviewer.md) | Do the numbers still mean the same as in the platform we migrate? | Data model, seed, ingestion, API or dashboard changes. It needs private notes about the base project (`CLAUDE.local.md`, not in this repo); without them, skip it |
| [lab-verifier](../../.claude/agents/lab-verifier.md) | Do the commands really work? | A part with commands is finished, before `lesson-reviewer` |
| [aws-cost-safety-guard](../../.claude/agents/aws-cost-safety-guard.md) | What will it cost, who can reach it and how is it removed? | Before anything runs on real AWS (step 7); optional in steps 4 and 6 |

Why separate agents and not one big reviewer: each starts with a clean context, one question and only the tools it needs. Among the agents, only `lab-verifier` is meant to run lab commands. `step-auditor` also has Bash, but only its instructions limit it to read-only git: an instruction guides, a permission prevents.

If two assistant sessions work on the repo at the same time, they share the working tree and the emulator. Agree which files each one edits, commit with explicit paths, and never reset the emulator while the other session uses it.

The hook uses `cat`, so on Windows it needs Git Bash (installed with Git). Claude Code adds the plain-text output of `SessionStart` and `UserPromptSubmit` hooks to the context ([hooks reference](https://code.claude.com/docs/en/hooks)).

Start a new Claude Code session after adding these files. Expected: asking "which lab reminder did you receive?" returns the reminder text, and `step-auditor` can be invoked by name ("run the step-auditor on this plan").

## Done when

All five version commands print a version and `docker info` answers without error. Next: [Lesson 01](01-aws-emulator-docker.md).
