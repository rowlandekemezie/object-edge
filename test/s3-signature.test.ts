import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildObjectUrl, signRequest } from '../src/origin/s3-origin.ts'

describe('S3 origin', () => {
	it('builds the AWS virtual-hosted object URL', () => {
		assert.equal(buildObjectUrl({ bucket: 'examplebucket', region: 'us-west-2' }, 'photos/a b.jpg').toString(), 'https://examplebucket.s3.us-west-2.amazonaws.com/photos/a%20b.jpg')
	})
	it('matches the AWS SigV4 GET Object example', () => {
		const headers = new Headers({ range: 'bytes=0-9' })
		signRequest(new URL('https://examplebucket.s3.amazonaws.com/test.txt'), headers, 'us-east-1', { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }, new Date('2013-05-24T00:00:00.000Z'))
		assert.equal(headers.get('authorization'), 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
	})
})
