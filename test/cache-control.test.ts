import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getTtlSeconds } from '../src/cache/cache-control.ts'

describe('getTtlSeconds', () => {
	it('prefers s-maxage', () => assert.equal(getTtlSeconds('public, max-age=60, s-maxage=300', 10), 300))
	it('falls back to max-age', () => assert.equal(getTtlSeconds('public, max-age=60', 10), 60))
	it('does not cache private responses', () => assert.equal(getTtlSeconds('private, max-age=60', 10), 0))
})
