import type { Readable } from 'node:stream'

export type OriginRequest = {
	key: string
	ifNoneMatch?: string
	range?: string
}

export type OriginResponse = {
	statusCode: number
	body?: Readable
	headers: Record<string, string>
}

export interface Origin {
	readonly cacheNamespace: string
	getObject(request: OriginRequest): Promise<OriginResponse>
}

export type CacheMetadata = {
	cacheKey: string
	originKey: string
	etag?: string
	contentType?: string
	cacheControl?: string
	contentLength?: number
	createdAt: number
	expiresAt: number
}

export type CacheLookup = {
	state: 'fresh' | 'stale' | 'miss'
	metadata?: CacheMetadata
	bodyPath?: string
}
