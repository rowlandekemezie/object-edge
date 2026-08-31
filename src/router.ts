import { createServer, request as httpRequest } from 'node:http'
import { pathToFileURL } from 'node:url'
import { request as httpsRequest } from 'node:https'

export type EdgeNode = {
	name: string
	baseUrl: URL
}

export function parseEdgeNodes(value: string | undefined): Array<EdgeNode> {
	if (!value) {
		return []
	}

	return value.split(',').map((entry) => {
		const [name, baseUrl] = entry.split('=', 2)
		if (!name || !baseUrl) {
			throw new Error(`Invalid EDGE_NODES entry: ${entry}`)
		}
		return { name, baseUrl: new URL(baseUrl) }
	})
}

export function chooseEdge(nodes: Array<EdgeNode>, requestedPop: string | undefined, defaultPop: string): EdgeNode | undefined {
	return nodes.find((node) => node.name === requestedPop)
		?? nodes.find((node) => node.name === defaultPop)
		?? nodes[0]
}

export function startRouter(): void {
	const port = Number.parseInt(process.env.ROUTER_PORT ?? '7070', 10)
	const defaultPop = process.env.DEFAULT_POP ?? 'vancouver'
	const nodes = parseEdgeNodes(process.env.EDGE_NODES)
	if (nodes.length === 0) {
		throw new Error('EDGE_NODES is required')
	}

	const server = createServer((incoming, outgoing) => {
		const selected = chooseEdge(nodes, headerValue(incoming.headers['x-demo-pop']), defaultPop)
		if (!selected) {
			outgoing.writeHead(503)
			outgoing.end('No edge nodes available')
			return
		}

		const target = new URL(incoming.url ?? '/', selected.baseUrl)
		const requester = target.protocol === 'https:' ? httpsRequest : httpRequest
		const upstream = requester(target, {
			method: incoming.method,
			headers: {
				...incoming.headers,
				host: target.host
			}
		}, (upstreamResponse) => {
			outgoing.writeHead(upstreamResponse.statusCode ?? 502, {
				...upstreamResponse.headers,
				'x-router-pop': selected.name
			})
			upstreamResponse.pipe(outgoing)
		})

		upstream.on('error', (error) => {
			console.error(error)
			if (!outgoing.headersSent) {
				outgoing.writeHead(502)
			}
			outgoing.end('Edge unavailable')
		})

		incoming.pipe(upstream)
	})

	server.listen(port, () => {
		console.log(`router listening on :${port}`)
	})
}

function headerValue(value: string | Array<string> | undefined): string | undefined {
	return Array.isArray(value) ? value[0] : value
}

if (isMainModule()) {
	startRouter()
}

function isMainModule(): boolean {
	return process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false
}
