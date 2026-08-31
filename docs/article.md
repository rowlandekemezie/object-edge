# I Built a Small CDN on Top of S3 to Understand What a CDN Actually Does

I have been reading more systems that treat object storage as the durable layer and use faster local storage only when data becomes active. Turbopuffer is an interesting example: its durable state lives in object storage, while NVMe and memory are used as cache tiers for the data that is being queried.

That got me thinking about a simpler problem. If S3 is already durable, cheap, and available almost everywhere, how much work would it take to put a small CDN in front of it?

Not a Cloudflare replacement. I wanted something small enough that I could read the whole path from an HTTP request to the cache and then to S3 without hiding the interesting parts behind a managed service.

I ended up building `object-edge`, an open-source TypeScript experiment with S3-compatible storage as the source of truth and separate local caches for each edge node.

## The basic shape

```mermaid
flowchart LR
    Browser[Client] --> Router[POP Router]
    Router --> Edge[Edge Node]
    Edge --> Cache{Local SSD / disk cache}
    Cache -->|HIT| Browser
    Cache -->|MISS or stale| S3[S3-compatible object store]
    S3 --> Edge
    Edge --> Cache
    Edge --> Browser
```

The router chooses an edge node. The edge checks its local cache. A fresh object is served locally. A missing or stale object goes back to S3.

The key idea is that the edge owns no durable state. If I delete the Vancouver cache, nothing is lost. The next request simply fills it again from the object store.

For the local demo I run three logical POPs: Vancouver, Toronto, and Frankfurt. They all read the same object store, but each one has a separate disk cache.

## A cache miss is more interesting than it looks

The first version of a caching proxy is easy to imagine: check local disk, fetch from S3 on a miss, save it locally, then return it.

The problem appears when a cold object suddenly becomes popular. If 100 requests arrive before the first S3 request finishes, the naive implementation sends 100 identical reads to S3.

So the edge keeps a small in-memory map of object keys that are currently being filled. The first request owns the origin read. Requests that arrive behind it wait for the same fill instead of creating another one.

```mermaid
flowchart LR
    A[Request A] --> Gate{asset already filling?}
    B[Request B] --> Gate
    C[Request C] --> Gate
    Gate -->|No: become owner| Origin[One S3 GET]
    Gate -->|Yes: wait| Shared[Shared in-flight promise]
    Origin --> Shared
    Shared --> Disk[Write cache entry]
    Disk --> A
    Disk --> B
    Disk --> C
```

I added an integration test that sends 12 simultaneous requests to an empty edge cache. All 12 clients receive the object, but the fake origin records one read.

## Freshness comes from HTTP

The edge follows the object’s `Cache-Control` header and stores its ETag. When the TTL expires, it asks the origin whether the object changed by sending `If-None-Match`.

```mermaid
sequenceDiagram
    participant C as Client
    participant E as Edge
    participant S as S3

    C->>E: GET /video.mp4
    E->>E: local copy exists but TTL expired
    E->>S: GET + If-None-Match: "etag"
    alt unchanged
        S-->>E: 304 Not Modified
        E->>E: refresh TTL
        E-->>C: serve local bytes
    else changed
        S-->>E: 200 OK + new bytes
        E->>E: replace cached copy
        E-->>C: serve new object
    end
```

The project also supports byte-range responses once an object is cached, which matters for large media and resumable downloads.

## I also removed the AWS SDK from the runtime path

The S3 adapter signs GET requests with AWS Signature Version 4 using Node’s built-in crypto APIs. AWS publishes a known GET Object signing example, so the implementation is tested against that reference vector.

## What I deliberately did not solve

The code contains the CDN data path, but the local demo does not create a real global network. The POP router uses a header to choose Vancouver, Toronto, or Frankfurt. In production, that decision normally comes from Anycast, latency-aware DNS, or another global traffic layer.

There are other missing pieces: distributed purge, cache-size eviction, TLS automation, origin shielding, DDoS protection, proper metrics, and multi-tenant isolation.

The current cold path has another limitation. It completes the cache fill before it serves the object from disk. The next version should stream bytes to the client and a temporary cache file at the same time, then atomically publish the cache entry when the origin stream finishes.

## Where Turbopuffer fits

I would not build the CDN on Turbopuffer. Turbopuffer is a search system, and its object-storage architecture is already doing a different job.

What I would consider later is using it beside the CDN. S3 would continue to hold the bytes while Turbopuffer could index asset metadata, descriptions, embeddings, or access information.

For now, the useful experiment is much smaller: durable objects in S3, disposable caches at the edge, and enough code around them to see what really happens between a cache miss and a cache hit.
