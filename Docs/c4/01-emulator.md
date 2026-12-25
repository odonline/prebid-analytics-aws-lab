# C4 - Step 1: local AWS emulator

Diagrams use [Mermaid](https://mermaid.js.org/syntax/c4.html), rendered by GitHub and VS Code Markdown preview. Decision: [ADR 0001](../adr/0001-local-aws-emulator-in-docker.md).

## Level 1 - System context

```mermaid
C4Context
  title System context - Prebid analytics lab (step 1)

  Person(dev, "Developer", "Learns and builds the lab on a Windows machine")
  System(lab, "Prebid analytics lab", "Fake-data Prebid analytics app, built step by step")
  System_Ext(aws, "Real AWS", "Not used until step 7")

  Rel(dev, lab, "Builds and runs")
  Rel(lab, aws, "Later, step 7 only", "HTTPS")
```

## Level 2 - Containers

```mermaid
C4Container
  title Containers - local AWS emulator (step 1)

  Person(dev, "Developer")

  System_Boundary(host, "Developer machine (Windows)") {
    Container(cli, "AWS CLI v2", "aws, PowerShell", "Configured by emulator/env.ps1")
    Container(emu, "AWS Emulator", "Docker container, port 9297", "Serves AWS APIs; state in memory")
    ContainerDb(creds, "Shared directory", "%USERPROFILE%\.aws\emulator\9297", "emulator_credentials, config, ca.pem")
  }

  Rel(dev, cli, "Runs commands")
  Rel(cli, emu, "AWS API calls", "HTTPS 127.0.0.1:9297, signed, CA from AWS_CA_BUNDLE")
  Rel(emu, creds, "Writes on every start")
  Rel(cli, creds, "Reads credentials, config and CA")
```

## Notes

- The port is published on `127.0.0.1` only; the emulator itself binds `0.0.0.0` inside the container.
- Later steps add S3 and DynamoDB (step 2), the TypeScript API (step 3), CDK (step 4) and the React dashboard (step 5) to these diagrams.
