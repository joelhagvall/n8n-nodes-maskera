import { defaultDetectors, heuristicDetectors, redact, restore } from '../../lib/maskera-core';
import type { Detector } from '../../lib/maskera-core';

export type DetectionMode = 'standard' | 'extended';

export interface SafeRedaction {
	start: number;
	end: number;
	label: string;
	replacement: string;
}

export interface MaskTextResult {
	maskedText: string;
	restoreMap: Record<string, string>;
	detectionCount: number;
	detectedLabels: string[];
	redactions: SafeRedaction[];
}

export interface RestoreTextResult {
	restoredText: string;
	restoredPlaceholderCount: number;
}

export type RestoreMapParseResult =
	| { ok: true; map: Record<string, string> }
	| { ok: false; error: string };

export function maskText(input: string, detectionMode: DetectionMode): MaskTextResult {
	const detectors: Detector[] =
		detectionMode === 'extended' ? [...defaultDetectors, ...heuristicDetectors] : defaultDetectors;
	const result = redact(input, { detectors });

	return {
		maskedText: result.text,
		restoreMap: result.map,
		detectionCount: result.redactions.length,
		detectedLabels: [...new Set(result.redactions.map((redaction) => redaction.label))],
		redactions: result.redactions.map(({ start, end, label, replacement }) => ({
			start,
			end,
			label,
			replacement,
		})),
	};
}

export function parseRestoreMap(value: unknown): RestoreMapParseResult {
	let parsed: unknown = value;

	if (typeof value === 'string') {
		try {
			parsed = JSON.parse(value) as unknown;
		} catch {
			return { ok: false, error: 'Restore Map must be valid JSON' };
		}
	}

	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return { ok: false, error: 'Restore Map must be a JSON object' };
	}

	const proto = Object.getPrototypeOf(parsed);
	if (proto !== Object.prototype && proto !== null) {
		return { ok: false, error: 'Restore Map must be a JSON object' };
	}

	const map: Record<string, string> = {};
	for (const [token, originalValue] of Object.entries(parsed)) {
		if (token.length === 0 || typeof originalValue !== 'string') {
			return {
				ok: false,
				error: 'Restore Map must contain non-empty placeholder keys and string values',
			};
		}
		Object.defineProperty(map, token, {
			value: originalValue,
			enumerable: true,
			writable: true,
			configurable: true,
		});
	}

	return { ok: true, map };
}

interface PlaceholderTrieNode {
	terminal: boolean;
	next: Map<string, PlaceholderTrieNode>;
}

function countRestoredPlaceholders(input: string, map: Record<string, string>): number {
	const tokens = Object.keys(map).filter(
		(token) => token.length > 0 && typeof map[token] === 'string',
	);
	if (tokens.length === 0 || input.length === 0) return 0;

	const root: PlaceholderTrieNode = { terminal: false, next: new Map() };
	for (const token of tokens) {
		let node = root;
		for (let k = 0; k < token.length; k++) {
			const ch = token[k] as string;
			let child = node.next.get(ch);
			if (!child) {
				child = { terminal: false, next: new Map() };
				node.next.set(ch, child);
			}
			node = child;
		}
		node.terminal = true;
	}

	let count = 0;
	let i = 0;
	while (i < input.length) {
		let node = root.next.get(input[i] as string);
		let matchEnd = -1;
		let j = i;
		while (node) {
			j++;
			if (node.terminal) {
				matchEnd = j;
			}
			node = j < input.length ? node.next.get(input[j] as string) : undefined;
		}
		if (matchEnd === -1) {
			i++;
			continue;
		}
		count += 1;
		i = matchEnd;
	}

	return count;
}

export function restoreText(input: string, map: Record<string, string>): RestoreTextResult {
	return {
		restoredText: restore(input, map),
		restoredPlaceholderCount: countRestoredPlaceholders(input, map),
	};
}
