export type ByteRange = {
	start: number
	end: number
}

export function parseRangeHeader(value: string | undefined, size: number): ByteRange | undefined {
	if (!value || !value.startsWith('bytes=')) {
		return undefined
	}

	const [startText, endText] = value.slice(6).split('-', 2)
	if (startText === undefined || endText === undefined) {
		return undefined
	}

	if (startText === '') {
		const suffixLength = Number.parseInt(endText, 10)
		if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
			return undefined
		}
		return {
			start: Math.max(0, size - suffixLength),
			end: size - 1
		}
	}

	const start = Number.parseInt(startText, 10)
	const end = endText === '' ? size - 1 : Number.parseInt(endText, 10)
	if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
		return undefined
	}

	return { start, end: Math.min(end, size - 1) }
}
