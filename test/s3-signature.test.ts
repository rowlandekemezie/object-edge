import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	buildObjectUrl,
	buildOriginNamespace,
	signRequest
} from '../src/origin/s3-origin.ts'

const r2Endpoint = 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'

describe('S3-compatible origin', () => {
	it('builds an AWS virtual-hosted object URL', () => {
		assert.equal(
			buildObjectUrl(
				{ bucket: 'examplebucket', region: 'us-west-2' },
				'photos/a b.jpg'
			).toString(),
			'https://examplebucket.s3.us-west-2.amazonaws.com/photos/a%20b.jpg'
		)
	})

	it('builds a path-style object URL for MinIO', () => {
		assert.equal(
			buildObjectUrl(
				{
					bucket: 'assets',
					region: 'us-east-1',
					endpoint: 'http://localhost:9000',
					forcePathStyle: true
				},
				'video/demo.mp4'
			).toString(),
			'http://localhost:9000/assets/video/demo.mp4'
		)
	})

	it('builds a Cloudflare R2 virtual-hosted object URL', () => {
		const options = {
			bucket: 'assets',
			region: 'auto',
			endpoint: r2Endpoint
		}

		assert.equal(
			buildObjectUrl(options, 'images/a b.jpg').toString(),
			'https://assets.0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/images/a%20b.jpg'
		)
		assert.equal(
			buildOriginNamespace(options),
			'https://assets.0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'
		)
	})

	it('matches the AWS SigV4 GET Object example', () => {
		const headers = new Headers({ range: 'bytes=0-9' })
		signRequest(
			new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
			headers,
			'us-east-1',
			{
				accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
				secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
			},
			new Date('2013-05-24T00:00:00.000Z')
		)

		assert.equal(
			headers.get('authorization'),
			'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
		)
	})

	it('uses the R2 auto region and signs conditional range requests', () => {
		const url = buildObjectUrl(
			{ bucket: 'assets', region: 'auto', endpoint: r2Endpoint },
			'video.mp4'
		)
		const headers = new Headers({
			'if-none-match': '"v1"',
			range: 'bytes=0-99'
		})

		signRequest(
			url,
			headers,
			'auto',
			{ accessKeyId: 'R2ACCESS', secretAccessKey: 'R2SECRET' },
			new Date('2026-08-31T00:00:00.000Z')
		)

		assert.equal(
			headers.get('host'),
			'assets.0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'
		)
		assert.match(
			headers.get('authorization') ?? '',
			/^AWS4-HMAC-SHA256 Credential=R2ACCESS\/20260831\/auto\/s3\/aws4_request, SignedHeaders=host;if-none-match;range;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/
		)
	})
})
