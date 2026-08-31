import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseRangeHeader } from '../src/cache/range.ts'

describe('parseRangeHeader', () => {
	it('parses a bounded byte range', () => assert.deepEqual(parseRangeHeader('bytes=10-19', 100), { start: 10, end: 19 }))
	it('parses an open-ended byte range', () => assert.deepEqual(parseRangeHeader('bytes=90-', 100), { start: 90, end: 99 }))
	it('parses a suffix range', () => assert.deepEqual(parseRangeHeader('bytes=-10', 100), { start: 90, end: 99 }))
})
