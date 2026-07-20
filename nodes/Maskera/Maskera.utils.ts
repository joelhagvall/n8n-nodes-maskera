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

	const map: Record<string, string> = {};
	for (const [token, originalValue] of Object.entries(parsed)) {
		if (token.length === 0 || typeof originalValue !== 'string') {
			return {
				ok: false,
				error: 'Restore Map must contain non-empty placeholder keys and string values',
			};
		}
		map[token] = originalValue;
	}

	return { ok: true, map };
}

export function restoreText(input: string, map: Record<string, string>): RestoreTextResult {
	let restoredPlaceholderCount = 0;

	for (const token of Object.keys(map)) {
		let cursor = 0;
		while (cursor < input.length) {
			const matchIndex = input.indexOf(token, cursor);
			if (matchIndex === -1) break;
			restoredPlaceholderCount += 1;
			cursor = matchIndex + token.length;
		}
	}

	return {
		restoredText: restore(input, map),
		restoredPlaceholderCount,
	};
}
