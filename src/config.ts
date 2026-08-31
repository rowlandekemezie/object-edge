export type EdgeConfig = {
	port: number
	popName: string
	cacheDir: string
	defaultTtlSeconds: number
	bucket: string
	region: string
	endpoint?: string
	forcePathStyle: boolean
}

export function getEdgeConfig(): EdgeConfig {
	const bucket = process.env.S3_BUCKET
	if (!bucket) {
		throw new Error('S3_BUCKET is required')
	}

	return {
		port: parseInteger(process.env.PORT, 8080),
		popName: process.env.POP_NAME ?? 'local',
		cacheDir: process.env.CACHE_DIR ?? '.cache/local',
		defaultTtlSeconds: parseInteger(process.env.DEFAULT_TTL_SECONDS, 60),
		bucket,
		region: process.env.S3_REGION ?? 'us-east-1',
		endpoint: process.env.S3_ENDPOINT || undefined,
		forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true'
	}
}

function parseInteger(value: string | undefined, fallback: number): number {
	if (!value) {
		return fallback
	}

	const parsed = Number.parseInt(value, 10)
	return Number.isFinite(parsed) ? parsed : fallback
}
