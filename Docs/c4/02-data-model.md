# C4 - Step 2: data model on DynamoDB and S3 (draft)

Status: draft. The access patterns were verified in B4; it is confirmed when the ADR is Accepted. Decision: [ADR 0002](../adr/0002-dynamodb-s3-multi-tenant-data-model.md). Step 1 diagrams: [C4 step 1](01-emulator.md).

## Level 2 - Containers

The emulator now holds three data stores. The ingestion and query components are added in step 3; in step 2 the AWS CLI and the seed scripts play their role.

```mermaid
C4Container
  title Containers - data stores on the local emulator (step 2, draft)

  Person(dev, "Developer")

  System_Boundary(host, "Developer machine (Windows)") {
    Container(scripts, "AWS CLI and lab scripts", "PowerShell, Node.js", "Create resources, load fake data, run the access patterns")

    System_Boundary(emu, "AWS Emulator (Docker, 127.0.0.1:9297)") {
      ContainerDb(sites, "prebid-lab-sites", "DynamoDB", "Site settings, hashed apiKey, dimension values per site")
      ContainerDb(metrics, "prebid-lab-metrics", "DynamoDB", "Hourly and daily counters per site and dimension, TTL on hourly rows (9 days, 92 for the site total)")
      ContainerDb(raw, "prebid-lab-raw-events", "S3", "Event batches by site and hour, lifecycle expiry")
    }
  }

  Rel(dev, scripts, "Runs")
  Rel(scripts, sites, "GetItem, Query, conditional PutItem, BatchWriteItem, Scan (seed check)", "HTTPS 9297")
  Rel(scripts, metrics, "UpdateItem ADD, Query, BatchWriteItem, Scan (seed check)", "HTTPS 9297")
  Rel(scripts, raw, "PutObject, GetObject, ListObjectsV2, DeleteObject (test data)", "HTTPS 9297")
```

## Key shapes

```text
sites    pk SITE#{siteId}                              sk META | DIM#{type}#{value}
metrics  pk SITE#{siteId}#{dimensionType}[#{bidder}]   sk H#{yyyy-MM-dd}T{HH}#{value} | D#{yyyy-MM-dd}#{value}
raw      raw/{siteId}/{yyyy}/{MM}/{dd}/{HH}/{batchId}.jsonl
```

## Notes

- The `siteId` is the first part of every key: that is how tenants are separated in the pool model.
- `#{bidder}` is in the `pk` only for `bidderGeo`, `bidderAdUnit`, `bidderDevice` and `bidderCpm`.
- `HH` is the UTC hour of the event; the `D#` date is local to the site.
- Users and their access to sites are not here; they arrive with RDS in step 6.
