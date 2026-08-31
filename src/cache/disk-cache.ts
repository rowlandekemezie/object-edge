import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { CacheLookup, CacheMetadata } from '../types.ts'

export class DiskCache {
	private readonly rootDir: string

	public constructor(rootDir: string) {
		this.rootDir = rootDir
	}

	public async lookup(cacheIdentity: string): Promise<CacheLookup> {
		const cacheKey = hashKey(cacheIdentity)
		const metadataPath = this.metadataPath(cacheKey)
		const bodyPath = this.bodyPath(cacheKey)

		try {
			const metadata = JSON.parse(await readFile(metadataPath, 'utf8')) as CacheMetadata
			await stat(bodyPath)

			return {
				state: metadata.expiresAt > Date.now() ? 'fresh' : 'stale',
				metadata,
				bodyPath
			}
		} catch {
			return { state: 'miss' }
		}
	}

	public async put(
		cacheIdentity: string,
		originKey: string,
		body: Readable,
		metadata: Omit<CacheMetadata, 'cacheKey' | 'originKey' | 'createdAt'>
	): Promise<CacheMetadata> {
		const cacheKey = hashKey(cacheIdentity)
		const bodyPath = this.bodyPath(cacheKey)
		const tempPath = `${bodyPath}.${process.pid}.${Date.now()}.tmp`
		const now = Date.now()

		await mkdir(dirname(bodyPath), { recursive: true })
		await pipeline(body, createWriteStream(tempPath))
		await rename(tempPath, bodyPath)

		const fullMetadata: CacheMetadata = {
			...metadata,
			cacheKey,
			originKey,
			createdAt: now
		}

		await this.writeMetadata(fullMetadata)
		return fullMetadata
	}

	public async refresh(metadata: CacheMetadata, expiresAt: number): Promise<CacheMetadata> {
		const refreshed = {
			...metadata,
			expiresAt
		}
		await this.writeMetadata(refreshed)
		return refreshed
	}

	public createBodyStream(bodyPath: string, range?: { start: number; end: number }): Readable {
		return createReadStream(bodyPath, range)
	}

	public async remove(cacheKey: string): Promise<void> {
		await Promise.all([
			rm(this.bodyPath(cacheKey), { force: true }),
			rm(this.metadataPath(cacheKey), { force: true })
		])
	}

	private bodyPath(cacheKey: string): string {
		return join(this.rootDir, 'objects', cacheKey.slice(0, 2), `${cacheKey}.body`)
	}

	private metadataPath(cacheKey: string): string {
		return join(this.rootDir, 'metadata', cacheKey.slice(0, 2), `${cacheKey}.json`)
	}

	private async writeMetadata(metadata: CacheMetadata): Promise<void> {
		const path = this.metadataPath(metadata.cacheKey)
		await mkdir(dirname(path), { recursive: true })
		await writeFile(path, JSON.stringify(metadata), 'utf8')
	}
}

function hashKey(value: string): string {
	return createHash('sha256').update(value).digest('hex')
}
