import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, it } from 'node:test'
import { CacheService } from '../src/cache/cache-service.ts'
import { DiskCache } from '../src/cache/disk-cache.ts'
import { createEdgeServer } from '../src/edge.ts'
import type { Origin, OriginRequest, OriginResponse } from '../src/types.ts'

const tempDirs: Array<string> = []
afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('edge server', () => {
	it('serves a miss, then a hit, then a byte range from the cached object', async () => {
		const origin = new FakeOrigin('hello world')
		const fixture = await createFixture(origin)
		const first = await fetch(`${fixture.baseUrl}/hello.txt`)
		assert.equal(await first.text(), 'hello world')
		assert.equal(first.headers.get('x-cache'), 'MISS')
		assert.equal(origin.readCount, 1)

		const second = await fetch(`${fixture.baseUrl}/hello.txt`)
		assert.equal(await second.text(), 'hello world')
		assert.equal(second.headers.get('x-cache'), 'HIT')
		assert.equal(origin.readCount, 1)

		const range = await fetch(`${fixture.baseUrl}/hello.txt`, {
			headers: { range: 'bytes=6-10' }
		})
		assert.equal(range.status, 206)
		assert.equal(await range.text(), 'world')
		assert.equal(range.headers.get('content-range'), 'bytes 6-10/11')
		assert.equal(origin.readCount, 1)
		await fixture.close()
	})

	it('revalidates a stale object with its ETag instead of downloading it again', async () => {
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		const origin = new FakeOrigin('still current', 0, 'public, max-age=1')
		const fixture = await createFixture(origin)

		try {
			const first = await fetch(`${fixture.baseUrl}/etag.txt`)
			assert.equal(await first.text(), 'still current')
			assert.equal(first.headers.get('x-cache'), 'MISS')

			now = 3_000
			const second = await fetch(`${fixture.baseUrl}/etag.txt`)
			assert.equal(await second.text(), 'still current')
			assert.equal(second.headers.get('x-cache'), 'REVALIDATED')
			assert.equal(origin.readCount, 2)
			assert.equal(origin.conditionalReadCount, 1)
		} finally {
			Date.now = originalNow
			await fixture.close()
		}
	})

	it('collapses concurrent cold requests into one origin read', async () => {
		const origin = new FakeOrigin('shared response', 50)
		const fixture = await createFixture(origin)
		const responses = await Promise.all(
			Array.from({ length: 12 }, () => fetch(`${fixture.baseUrl}/asset.bin`))
		)
		const bodies = await Promise.all(responses.map((response) => response.text()))
		assert.deepEqual(new Set(bodies), new Set(['shared response']))
		assert.equal(origin.readCount, 1)
		await fixture.close()
	})
})

class FakeOrigin implements Origin {
	public readCount = 0
	public conditionalReadCount = 0

	private readonly content: string
	private readonly delayMs: number
	private readonly cacheControl: string

	public constructor(
		content: string,
		delayMs = 0,
		cacheControl = 'public, max-age=60'
	) {
		this.content = content
		this.delayMs = delayMs
		this.cacheControl = cacheControl
	}

	public async getObject(request: OriginRequest): Promise<OriginResponse> {
		this.readCount += 1

		if (this.delayMs > 0) {
			await new Promise((resolve) => setTimeout(resolve, this.delayMs))
		}

		if (request.ifNoneMatch === '"v1"') {
			this.conditionalReadCount += 1
			return { statusCode: 304, headers: {} }
		}

		return {
			statusCode: 200,
			body: Readable.from([this.content]),
			headers: {
				etag: '"v1"',
				'cache-control': this.cacheControl,
				'content-type': 'text/plain',
				'content-length': String(Buffer.byteLength(this.content))
			}
		}
	}
}

async function createFixture(origin: Origin): Promise<{
	baseUrl: string
	close: () => Promise<void>
}> {
	const cacheDir = await mkdtemp(join(tmpdir(), 'object-edge-'))
	tempDirs.push(cacheDir)
	const cache = new DiskCache(cacheDir)
	const service = new CacheService(cache, origin, {
		defaultTtlSeconds: 60,
		popName: 'test-pop'
	})
	const server = createEdgeServer(service)

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	const address = server.address()
	if (!address || typeof address === 'string') {
		throw new Error('Expected TCP server address')
	}

	return {
		baseUrl: `http://127.0.0.1:${address.port}`,
		close: () =>
			new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve()))
			)
	}
}
