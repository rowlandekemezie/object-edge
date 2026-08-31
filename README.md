# object-edge

`object-edge` is a small open-source CDN experiment with S3-compatible object storage as the source of truth and local disk caches at the edge.

The goal is not to replace Cloudflare, Fastly, or CloudFront. The goal is to make the mechanics of a CDN small enough to read, run, test, and change.

## What it implements

- S3-compatible origin reads
- AWS Signature V4 without a runtime SDK dependency
- one persistent disk cache per edge node
- `Cache-Control` TTL handling
- ETag revalidation with `If-None-Match`
- request collapsing so concurrent cold requests share one origin fetch
- byte-range responses from a cached object
- a small router that selects a demo POP
- a Docker Compose demo with three logical POPs and MinIO
- `X-Cache` and `X-Edge-Pop` response headers so the flow is visible

## Request flow

```mermaid
flowchart LR
    Client[Client] --> Router[POP Router]
    Router --> Edge[Selected Edge Node]
    Edge --> Cache{Local disk cache}
    Cache -->|fresh hit| Client
    Cache -->|miss or stale| Origin[S3-compatible origin]
    Origin --> Edge
    Edge --> Cache
    Edge --> Client
```

Each POP has its own cache. The object store remains the durable source of truth.

## Cold-request collapsing

A popular object can receive many requests before the first S3 read finishes. Sending every request to the origin is unnecessary, so each edge node keeps an in-flight promise per object key.

```mermaid
flowchart LR
    R1[Request 1] --> Gate{in-flight key?}
    R2[Request 2] --> Gate
    R3[Request 3] --> Gate
    Gate -->|first request| S3[S3 GET]
    Gate -->|followers wait| Fill[Shared fill]
    S3 --> Fill
    Fill --> Disk[Local cache]
    Disk --> R1
    Disk --> R2
    Disk --> R3
```

## Stale-object revalidation

```mermaid
sequenceDiagram
    participant C as Client
    participant E as Edge
    participant S as S3

    C->>E: GET /asset.jpg
    E->>E: cached object is stale
    E->>S: GET asset.jpg + If-None-Match
    alt object unchanged
        S-->>E: 304 Not Modified
        E->>E: extend local TTL
        E-->>C: cached bytes
    else object changed
        S-->>E: 200 + new object
        E->>E: replace cached object
        E-->>C: new bytes
    end
```

## Run the tests

Node 22 can execute this TypeScript subset with type stripping, so the test suite has no runtime package dependency.

```bash
npm test
```

The suite covers cache-control parsing, byte ranges, router selection, the AWS Signature V4 reference vector, `MISS → HIT`, cached range reads, and concurrent-request collapsing.

## Run one edge against AWS S3

Set credentials and origin configuration:

```bash
export S3_BUCKET=my-assets
export S3_REGION=us-west-2
export AWS_ACCESS_KEY_ID=...
export AWS_SECRET_ACCESS_KEY=...
export POP_NAME=vancouver
export CACHE_DIR=.cache/vancouver
export PORT=8080

npm run dev:edge
```

Then request an object using its S3 object key as the path:

```bash
curl -i http://localhost:8080/images/example.jpg
```

A first cacheable request returns `X-Cache: MISS`. A later request to the same edge returns `X-Cache: HIT` until the object becomes stale.

## Run the three-POP demo

The Docker Compose demo uses MinIO as an S3-compatible origin and runs logical POPs named Vancouver, Toronto, and Frankfurt behind the demo router.

```bash
docker compose up --build
```

Then:

```bash
curl -i -H 'x-demo-pop: vancouver' http://localhost:7070/hello.txt
curl -i -H 'x-demo-pop: vancouver' http://localhost:7070/hello.txt
curl -i -H 'x-demo-pop: toronto' http://localhost:7070/hello.txt
```

The second Vancouver request should be a hit. The first Toronto request should be a miss because each POP owns a separate local cache.

`x-demo-pop` is only a test hook. A real CDN would normally route clients through Anycast, latency-aware DNS, or another global traffic-management layer.

## What this is not

This is an educational CDN core, not a production CDN. In particular, v0.1 does not yet include:

- global Anycast or real geographic routing
- cache-size eviction
- distributed purge/invalidation
- TLS certificate management
- origin shielding
- DDoS/WAF controls
- multi-tenant isolation
- observability beyond response headers
- stream-through cache fills

The current cold path writes the complete object to local disk before the request is served from that cached copy. A production-quality next step is to stream the origin response to the client while writing the same bytes to a temporary cache file, then atomically publish the completed cache entry.

## Why S3 instead of Turbopuffer?

Turbopuffer is useful inspiration because it separates durable object storage from faster local cache tiers. It is not a good byte origin for a CDN because it is a search database, not an object-serving interface. This project therefore uses S3-compatible storage directly and leaves room for Turbopuffer as an optional metadata or asset-search plane later.

## Project structure

```text
src/
  cache/
    cache-control.ts
    cache-service.ts
    disk-cache.ts
    range.ts
  origin/
    s3-origin.ts
  edge.ts
  router.ts
  types.ts
test/
  edge.integration.test.ts
  s3-signature.test.ts
  ...
docs/
  article.md
```

## License

MIT.
