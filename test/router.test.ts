import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { chooseEdge, parseEdgeNodes } from '../src/router.ts'

describe('router', () => {
	it('selects the requested pop', () => {
		const nodes = parseEdgeNodes('vancouver=http://localhost:1,toronto=http://localhost:2')
		assert.equal(chooseEdge(nodes, 'toronto', 'vancouver')?.name, 'toronto')
	})
	it('falls back to the default pop', () => {
		const nodes = parseEdgeNodes('vancouver=http://localhost:1,toronto=http://localhost:2')
		assert.equal(chooseEdge(nodes, 'missing', 'vancouver')?.name, 'vancouver')
	})
})
