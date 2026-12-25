# Lesson 00 - Prerequisites

Goal: have the tools installed and verified before starting the lab. Every later lesson assumes this one is done.

## Tools

| Tool | Why the lab needs it | Version verified |
|------|----------------------|------------------|
| Docker | Runs the AWS emulator container (lesson 01) and later local services | 29.1.3 |
| Node.js + npm | TypeScript API, CDK and React dashboard (lessons 03-05) | Node 24.24.0, npm 11.21.3 |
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

Expected output (your patch versions may differ):

```text
Docker version 29.1.3, build f52814d
v24.24.0
11.21.3
git version 2.41.0.windows.3
aws-cli/2.44.8 Python/3.14.10 Windows/10 exe/AMD64
```

If a command is not found, install that tool from its official site and open a new terminal so `PATH` refreshes.

## Step 2 - Check that Docker is running

`docker --version` only proves the client is installed. Confirm the engine answers:

```powershell
docker info
```

If it errors with a connection failure, start Docker Desktop and wait until it reports running.

## Step 3 - Create the repo

```powershell
git init prebid-analytics-aws-lab
cd prebid-analytics-aws-lab
```

The repo starts with a `README.md` and a `CLAUDE.md` holding the lab goal, rules and plan. Initial commit: `first commit`.

## Lab rules to keep

- Fake data only. Never copy data or `.env` files from the real prebid-analytics project; it is read-only reference.
- One step at a time. Each step ends with a short ADR and an updated C4 diagram.
- Code and docs in English.

## Done when

All five version commands print a version and `docker info` answers without error. Next: [Lesson 01](01-aws-emulator-docker.md).
