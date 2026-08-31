# object-edge

`object-edge` is a small CDN experiment with S3-compatible object storage as the durable origin and a separate disk cache at each edge node.

It is not intended to replace Cloudflare, Fastly, or CloudFront. The project keeps the request path small enough to read while still implementing cache hits, stale-object revalidation, byte ranges, request collapsing, multiple logical points of presence, and signed origin requests.

## Supported origin contract

The origin adapter deliberately uses a narrow part of the S3 protocol:

- signed `GetObject` requests
- `Range` for partial reads
- `If-None-Match` for ETag revalidation
- response metadata such as `Cache-Control`, ETag, content type, and content length

That subset works with AWS S3 and MinIO. Cloudflare documents the same operations for R2's S3-compatible API, including `GetObject`, `Range`, and `If-None-Match`.

S3-compatible does not mean identical to AWS S3. The project only claims compatibility with the operations it uses and tests.

## Request flow

```mermaid
flowchart LR
    Client[Client] --> Router[POP router]
    Router --> Edge[Selected edge node]
    Edge --> Cache{Local disk cache}
    Cache -->|fresh hit| Client
    Cache -->|miss or stale| Origin[S3-compatible origin]
    Origin --> Edge
    Edge --> Cache
    Edge --> Client
```

Each POP owns its cache. The object store remains the source of truth, so deleting an edge cache loses no durable data.

## Cold-request collapsing

Concurrent requests for the same cold object share one origin fetch at an edge node.

```mermaid
flowchart LR
    R1[Request 1] --> Gate{Object already filling?}
    R2[Request 2] --> Gate
    R3[Request 3] --> Gate
    Gate -->|first request| Origin[One origin GET]
    Gate -->|followers wait| Fill[Shared fill]
    Origin --> Fill
    Fill --> Disk[Local cache]
    Disk --> R1
    Disk --> R2
    Disk --> R3
```

The in-flight map is local to one edge node. It prevents a burst at one POP from becoming a burst of identical origin reads.

## Stale-object revalidation

```mermaid
sequenceDiagram
    participant C as Client
    participant E as Edge
    participant O as Object store

    C->>E: GET /asset.jpg
    E->>E: cached object is stale
    E->>O: GET asset.jpg + If-None-Match
    alt object unchanged
        O-->>E: 304 Not Modified
        E->>E: extend local TTL
        E-->>C: cached bytes
    else object changed
        O-->>E: 200 + new object
        E->>E: replace cached object
        E-->>C: new bytes
    end
```

## Configure an origin

The same adapter is used for all three examples. The differences are configuration, not provider-specific request paths.

| Origin | `S3_ENDPOINT` | `S3_REGION` | `S3_FORCE_PATH_STYLE` |
| --- | --- | --- | --- |
| AWS S3 | empty | bucket region, such as `us-west-2` | `false` |
| Cloudflare R2 | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` | `auto` | `false` |
| MinIO | server URL, such as `http://localhost:9000` | `us-east-1` | `true` |

### AWS S3

```bash
export S3_BUCKET=my-assets
export S3_REGION=us-west-2
export S3_ENDPOINT=
export S3_FORCE_PATH_STYLE=false
export AWS_ACCESS_KEY_ID=...
export AWS_SECRET_ACCESS_KEY=...
export POP_NAME=vancouver
export CACHE_DIR=.cache/vancouver
export PORT=8080

npm run dev:edge
```

### Cloudflare R2

```bash
export S3_BUCKET=my-assets
export S3_REGION=auto
export S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
export S3_FORCE_PATH_STYLE=false
export AWS_ACCESS_KEY_ID=...
export AWS_SECRET_ACCESS_KEY=...
export POP_NAME=vancouver
export CACHE_DIR=.cache/vancouver
export PORT=8080

npm run dev:edge
```

The R2 account endpoint is converted to a virtual-hosted object URL such as:

```text
https://my-assets.<ACCOUNT_ID>.r2.cloudflarestorage.com/images/example.jpg
```

Request an object by using its object key as the path:

```bash
curl -i http://localhost:8080/images/example.jpg
```

A first cacheable request returns `X-Cache: MISS`. A later request to the same edge returns `X-Cache: HIT` until the object becomes stale.

## Cache identity

An object path is not globally unique. Two buckets can both contain `images/logo.png` with different bytes.

The disk cache therefore hashes the configured origin namespace together with the object key. The namespace includes the endpoint and bucket, so changing an edge from S3 to R2 cannot accidentally reuse bytes left by the previous origin.

The current cache key does not vary by query string, request headers, encoding, authorization, or HTTP `Vary`. One edge process is expected to serve one configured origin. Multi-tenant cache policy and content negotiation are outside the current scope.

## Run the three-POP demo

The Docker Compose demo uses MinIO as the origin and runs logical POPs named Vancouver, Toronto, and Frankfurt behind a small router.

```bash
npm run test:demo
```

The smoke test starts the complete stack and verifies:

1. the first Vancouver request is a `MISS`;
2. the second Vancouver request is a `HIT`;
3. the first Toronto request is a `MISS`, because Toronto has a separate cache.

You can also start the stack and inspect it manually:

```bash
docker compose up --build

curl -i -H 'x-demo-pop: vancouver' http://localhost:7070/hello.txt
curl -i -H 'x-demo-pop: vancouver' http://localhost:7070/hello.txt
curl -i -H 'x-demo-pop: toronto' http://localhost:7070/hello.txt
```

`x-demo-pop` is a test hook. A real CDN would normally route clients through Anycast, latency-aware DNS, or another global traffic-management layer.

## Verification

```bash
npm install
npm run typecheck
npm test
npm run test:demo
```

The automated checks cover:

- AWS virtual-hosted URL construction
- MinIO path-style URL construction
- Cloudflare R2 virtual-hosted URL construction and the `auto` signing region
- the published AWS Signature Version 4 GET Object reference vector
- cache-control parsing and byte ranges
- `MISS` to `HIT` behavior
- ETag revalidation
- concurrent-request collapsing
- cache isolation when the configured origin changes
- the complete MinIO, three-POP, and router flow

The R2 checks validate the documented S3 request contract without requiring a real Cloudflare account in CI. The complete network path is exercised against MinIO.

## What this is not

This is an educational CDN core, not a production CDN. It does not yet include:

- global Anycast or real geographic routing
- bounded cache eviction
- distributed purge or invalidation
- TLS certificate management
- origin shielding
- DDoS or WAF controls
- multi-tenant isolation
- full HTTP cache semantics
- production observability
- stream-through cache fills

The current cold path writes the complete object to disk before serving it from the cache. A later version can stream the origin response to the client and a temporary cache file at the same time, then publish the completed cache entry atomically.

Durable Objects are not used as a byte origin. They could be explored later as a coordination layer for purge state, per-object locking, or configuration, while R2 or another S3-compatible store continues to hold the object bytes.

## Why not Turbopuffer?

Turbopuffer is useful inspiration because it separates durable object storage from faster local cache tiers. It is a search database, not an object-serving interface, so it does not belong in the CDN byte path. It could sit beside the CDN later as an index for asset metadata or embeddings.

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
scripts/
  verify-demo.sh
```

## References

- [Cloudflare R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)
- [Cloudflare R2 S3 configuration](https://developers.cloudflare.com/r2/get-started/s3/)
- [AWS Signature Version 4 examples](https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html)

## License

MIT.
