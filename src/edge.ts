import { createServer, type Server } from 'node:http'
import { pathToFileURL } from 'node:url'
import { getEdgeConfig } from './config.ts'
import { CacheService } from './cache/cache-service.ts'
import { DiskCache } from './cache/disk-cache.ts'
import { S3Origin } from './origin/s3-origin.ts'

export function createEdgeServer(service: CacheService): Server {
	return createServer(async (request, response) => {
		try {
			if (request.url === '/health') {
				response.writeHead(200, { 'content-type': 'text/plain' })
				response.end('ok')
				return
			}

			if (request.method !== 'GET') {
				response.writeHead(405, { allow: 'GET' })
				response.end('Method not allowed')
				return
			}

			const url = new URL(request.url ?? '/', 'http://edge.local')
			const key = normalizeKey(url.pathname)
			if (!key) {
				response.writeHead(400)
				response.end('Object key is required')
				return
			}

			await service.serve(key, request.headers.range, response)
		} catch (error) {
			console.error(error)
			if (!response.headersSent) {
				response.writeHead(502, { 'content-type': 'text/plain' })
			}
			response.end('Origin error')
		}
	})
}

export function startEdgeServer(): void {
	const config = getEdgeConfig()
	const cache = new DiskCache(config.cacheDir)
	const origin = new S3Origin({
		bucket: config.bucket,
		region: config.region,
		endpoint: config.endpoint,
		forcePathStyle: config.forcePathStyle
	})
	const service = new CacheService(cache, origin, {
		defaultTtlSeconds: config.defaultTtlSeconds,
		popName: config.popName
	})
	const server = createEdgeServer(service)

	server.listen(config.port, () => {
		console.log(`edge pop=${config.popName} listening on :${config.port}`)
	})
}

function normalizeKey(pathname: string): string {
	return decodeURIComponent(pathname).replace(/^\/+/, '')
}

if (isMainModule()) {
	startEdgeServer()
}

function isMainModule(): boolean {
	return process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false
}
