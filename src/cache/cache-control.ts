export function getTtlSeconds(cacheControl: string | undefined, fallback: number): number {
	if (!cacheControl) {
		return fallback
	}

	const directives = cacheControl
		.split(',')
		.map((directive) => directive.trim().toLowerCase())

	if (directives.includes('no-store') || directives.includes('private')) {
		return 0
	}

	for (const name of ['s-maxage', 'max-age']) {
		const directive = directives.find((item) => item.startsWith(`${name}=`))
		if (!directive) {
			continue
		}

		const seconds = Number.parseInt(directive.slice(name.length + 1), 10)
		if (Number.isFinite(seconds) && seconds >= 0) {
			return seconds
		}
	}

	return fallback
}
