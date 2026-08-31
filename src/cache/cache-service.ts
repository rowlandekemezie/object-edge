import type { ServerResponse } from 'node:http'
import type { CacheMetadata, Origin } from '../types.ts'
import { getTtlSeconds } from './cache-control.ts'
import { DiskCache } from './disk-cache.ts'
import { parseRangeHeader } from './range.ts'

export type CacheServiceOptions = {
	defaultTtlSeconds: number
	popName: string
}

type FillOutcome = 'filled' | 'revalidated' | 'not-found' | 'uncacheable'

export class CacheService {
	private readonly inFlight = new Map<string, Promise<FillOutcome>>()
	private readonly cache: DiskCache
	private readonly origin: Origin
	private readonly options: CacheServiceOptions

	public constructor(cache: DiskCache, origin: Origin, options: CacheServiceOptions) {
		this.cache = cache
		this.origin = origin
		this.options = options
	}

	public async serve(
		originKey: string,
		rangeHeader: string | undefined,
		response: ServerResponse
	): Promise<void> {
		const cacheIdentity = this.cacheIdentity(originKey)
		let lookup = await this.cache.lookup(cacheIdentity)

		if (lookup.state === 'fresh' && lookup.metadata && lookup.bodyPath) {
			this.serveCached(lookup.metadata, lookup.bodyPath, rangeHeader, response, 'HIT')
			return
		}

		const outcome = await this.fillOnce(cacheIdentity, originKey, lookup.metadata)
		if (outcome === 'not-found') {
			response.writeHead(404, this.edgeHeaders('MISS'))
			response.end('Not found')
			return
		}

		if (outcome === 'uncacheable') {
			await this.serveDirect(originKey, rangeHeader, response)
			return
		}

		lookup = await this.cache.lookup(cacheIdentity)
		if (lookup.state !== 'miss' && lookup.metadata && lookup.bodyPath) {
			const cacheState = outcome === 'revalidated' ? 'REVALIDATED' : 'MISS'
			this.serveCached(lookup.metadata, lookup.bodyPath, rangeHeader, response, cacheState)
			return
		}

		response.writeHead(502, this.edgeHeaders('ERROR'))
		response.end('Cache fill failed')
	}

	private async fillOnce(
		cacheIdentity: string,
		originKey: string,
		staleMetadata?: CacheMetadata
	): Promise<FillOutcome> {
		const existing = this.inFlight.get(cacheIdentity)
		if (existing) {
			return existing
		}

		const fill = this.fill(cacheIdentity, originKey, staleMetadata).finally(() =>
			this.inFlight.delete(cacheIdentity)
		)
		this.inFlight.set(cacheIdentity, fill)
		return fill
	}

	private async fill(
		cacheIdentity: string,
		originKey: string,
		staleMetadata?: CacheMetadata
	): Promise<FillOutcome> {
		const originResponse = await this.origin.getObject({
			key: originKey,
			ifNoneMatch: staleMetadata?.etag
		})
		if (originResponse.statusCode === 304 && staleMetadata) {
			const ttlSeconds = getTtlSeconds(
				staleMetadata.cacheControl,
				this.options.defaultTtlSeconds
			)
			await this.cache.refresh(staleMetadata, Date.now() + ttlSeconds * 1000)
			return 'revalidated'
		}
		if (originResponse.statusCode === 404) {
			if (staleMetadata) {
				await this.cache.remove(staleMetadata.cacheKey)
			}
			return 'not-found'
		}
		if (originResponse.statusCode !== 200 || !originResponse.body) {
			throw new Error(`Unexpected origin response: ${originResponse.statusCode}`)
		}

		const cacheControl = originResponse.headers['cache-control']
		const ttlSeconds = getTtlSeconds(cacheControl, this.options.defaultTtlSeconds)
		if (ttlSeconds === 0) {
			originResponse.body.destroy()
			if (staleMetadata) {
				await this.cache.remove(staleMetadata.cacheKey)
			}
			return 'uncacheable'
		}

		await this.cache.put(cacheIdentity, originKey, originResponse.body, {
			etag: originResponse.headers.etag,
			contentType: originResponse.headers['content-type'],
			cacheControl,
			contentLength: parseOptionalInteger(originResponse.headers['content-length']),
			expiresAt: Date.now() + ttlSeconds * 1000
		})
		return 'filled'
	}

	private async serveDirect(
		originKey: string,
		rangeHeader: string | undefined,
		response: ServerResponse
	): Promise<void> {
		const originResponse = await this.origin.getObject({ key: originKey, range: rangeHeader })
		if (originResponse.statusCode === 404) {
			response.writeHead(404, this.edgeHeaders('BYPASS'))
			response.end('Not found')
			return
		}
		if (!originResponse.body) {
			throw new Error(`Origin returned ${originResponse.statusCode} without a body`)
		}

		response.writeHead(originResponse.statusCode, {
			...originResponse.headers,
			...this.edgeHeaders('BYPASS')
		})
		originResponse.body.pipe(response)
	}

	private serveCached(
		metadata: CacheMetadata,
		bodyPath: string,
		rangeHeader: string | undefined,
		response: ServerResponse,
		cacheState: 'HIT' | 'MISS' | 'REVALIDATED'
	): void {
		const size = metadata.contentLength
		const range = size !== undefined ? parseRangeHeader(rangeHeader, size) : undefined
		const headers: Record<string, string> = {
			...this.edgeHeaders(cacheState),
			'accept-ranges': 'bytes'
		}
		copyMetadataHeaders(metadata, headers)

		if (rangeHeader && !range && size !== undefined) {
			response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` })
			response.end()
			return
		}
		if (range && size !== undefined) {
			headers['content-range'] = `bytes ${range.start}-${range.end}/${size}`
			headers['content-length'] = String(range.end - range.start + 1)
			response.writeHead(206, headers)
			this.cache.createBodyStream(bodyPath, range).pipe(response)
			return
		}

		if (size !== undefined) {
			headers['content-length'] = String(size)
		}
		response.writeHead(200, headers)
		this.cache.createBodyStream(bodyPath).pipe(response)
	}

	private cacheIdentity(originKey: string): string {
		return `${this.origin.cacheNamespace}\0${originKey}`
	}

	private edgeHeaders(cacheState: string): Record<string, string> {
		return { 'x-cache': cacheState, 'x-edge-pop': this.options.popName }
	}
}

function copyMetadataHeaders(metadata: CacheMetadata, headers: Record<string, string>): void {
	if (metadata.contentType) {
		headers['content-type'] = metadata.contentType
	}
	if (metadata.cacheControl) {
		headers['cache-control'] = metadata.cacheControl
	}
	if (metadata.etag) {
		headers.etag = metadata.etag
	}
}

function parseOptionalInteger(value: string | undefined): number | undefined {
	if (!value) {
		return undefined
	}

	const parsed = Number.parseInt(value, 10)
	return Number.isFinite(parsed) ? parsed : undefined
}
