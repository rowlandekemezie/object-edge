import { createHash, createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Origin, OriginRequest, OriginResponse } from '../types.ts'

export type S3OriginOptions = {
	bucket: string
	region: string
	endpoint?: string
	forcePathStyle?: boolean
	accessKeyId?: string
	secretAccessKey?: string
	sessionToken?: string
}

type AwsCredentials = {
	accessKeyId: string
	secretAccessKey: string
	sessionToken?: string
}

export class S3Origin implements Origin {
	public readonly cacheNamespace: string
	private readonly options: S3OriginOptions

	public constructor(options: S3OriginOptions) {
		this.options = options
		this.cacheNamespace = buildOriginNamespace(options)
	}

	public async getObject(request: OriginRequest): Promise<OriginResponse> {
		const url = buildObjectUrl(this.options, request.key)
		const headers = new Headers()

		if (request.ifNoneMatch) {
			headers.set('if-none-match', request.ifNoneMatch)
		}
		if (request.range) {
			headers.set('range', request.range)
		}

		const credentials = getCredentials(this.options)
		if (credentials) {
			signRequest(url, headers, this.options.region, credentials)
		}

		const response = await fetch(url, {
			method: 'GET',
			headers,
			redirect: 'manual'
		})

		return {
			statusCode: response.status,
			body: response.body ? Readable.from(response.body) : undefined,
			headers: Object.fromEntries(response.headers.entries())
		}
	}
}

export function buildObjectUrl(options: S3OriginOptions, key: string): URL {
	const encodedKey = key.split('/').map(awsEncodeURIComponent).join('/')
	if (!options.endpoint) {
		return new URL(`https://${options.bucket}.s3.${options.region}.amazonaws.com/${encodedKey}`)
	}

	const url = new URL(options.endpoint)
	if (options.forcePathStyle) {
		const prefix = url.pathname.replace(/\/$/, '')
		url.pathname = `${prefix}/${awsEncodeURIComponent(options.bucket)}/${encodedKey}`
		return url
	}

	url.hostname = `${options.bucket}.${url.hostname}`
	const prefix = url.pathname.replace(/\/$/, '')
	url.pathname = `${prefix}/${encodedKey}`
	return url
}

export function buildOriginNamespace(options: S3OriginOptions): string {
	const url = buildObjectUrl(options, '')
	url.pathname = url.pathname.replace(/\/+$/, '')
	url.search = ''
	url.hash = ''
	return url.toString().replace(/\/$/, '')
}

export function signRequest(
	url: URL,
	headers: Headers,
	region: string,
	credentials: AwsCredentials,
	now = new Date()
): void {
	const amzDate = toAmzDate(now)
	const dateStamp = amzDate.slice(0, 8)
	const payloadHash = sha256Hex('')

	headers.set('host', url.host)
	headers.set('x-amz-content-sha256', payloadHash)
	headers.set('x-amz-date', amzDate)
	if (credentials.sessionToken) {
		headers.set('x-amz-security-token', credentials.sessionToken)
	}

	const signedHeaderNames = Array.from(headers.keys())
		.map((name) => name.toLowerCase())
		.filter(
			(name) =>
				name === 'host' ||
				name === 'range' ||
				name === 'if-none-match' ||
				name.startsWith('x-amz-')
		)
		.sort()

	const canonicalHeaders = signedHeaderNames
		.map((name) => `${name}:${normalizeHeaderValue(headers.get(name) ?? '')}\n`)
		.join('')
	const signedHeaders = signedHeaderNames.join(';')
	const canonicalRequest = [
		'GET',
		url.pathname,
		canonicalQueryString(url),
		canonicalHeaders,
		signedHeaders,
		payloadHash
	].join('\n')
	const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
	const stringToSign = [
		'AWS4-HMAC-SHA256',
		amzDate,
		credentialScope,
		sha256Hex(canonicalRequest)
	].join('\n')
	const signingKey = getSignatureKey(credentials.secretAccessKey, dateStamp, region, 's3')
	const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex')

	headers.set(
		'authorization',
		`AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
	)
}

function getCredentials(options: S3OriginOptions): AwsCredentials | undefined {
	const accessKeyId = options.accessKeyId ?? process.env.AWS_ACCESS_KEY_ID
	const secretAccessKey = options.secretAccessKey ?? process.env.AWS_SECRET_ACCESS_KEY
	if (!accessKeyId || !secretAccessKey) {
		return undefined
	}

	return {
		accessKeyId,
		secretAccessKey,
		sessionToken: options.sessionToken ?? process.env.AWS_SESSION_TOKEN
	}
}

function canonicalQueryString(url: URL): string {
	return Array.from(url.searchParams.entries())
		.sort(([leftKey, leftValue], [rightKey, rightValue]) =>
			leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue)
		)
		.map(([key, value]) => `${awsEncodeURIComponent(key)}=${awsEncodeURIComponent(value)}`)
		.join('&')
}

function awsEncodeURIComponent(value: string): string {
	return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
		`%${character.charCodeAt(0).toString(16).toUpperCase()}`
	)
}

function normalizeHeaderValue(value: string): string {
	return value.trim().replace(/\s+/g, ' ')
}

function toAmzDate(date: Date): string {
	return date.toISOString().replace(/[:-]|\.\d{3}/g, '')
}

function sha256Hex(value: string): string {
	return createHash('sha256').update(value, 'utf8').digest('hex')
}

function hmac(key: Buffer | string, value: string): Buffer {
	return createHmac('sha256', key).update(value, 'utf8').digest()
}

function getSignatureKey(
	secretAccessKey: string,
	dateStamp: string,
	region: string,
	service: string
): Buffer {
	const dateKey = hmac(`AWS4${secretAccessKey}`, dateStamp)
	const regionKey = hmac(dateKey, region)
	const serviceKey = hmac(regionKey, service)
	return hmac(serviceKey, 'aws4_request')
}
