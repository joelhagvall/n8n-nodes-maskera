import { describe, expect, it } from 'vitest';

import { maskText, parseRestoreMap, restoreText } from '../nodes/Maskera/Maskera.utils';

describe('Maskera utilities', () => {
	it('redacts structured Swedish PII without exposing source values in metadata', () => {
		const result = maskText(
			'Personnummer 19900101-2385, telefon 070-174 06 58, e-post anna@example.com.',
			'standard',
		);

		expect(result.maskedText).toContain('[PERSONNUMMER_1]');
		expect(result.maskedText).toContain('[TELEFON_1]');
		expect(result.maskedText).toContain('[EPOST_1]');
		expect(result.detectionCount).toBe(3);
		expect(result.redactions).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ label: 'PERSONNUMMER', replacement: '[PERSONNUMMER_1]' }),
			]),
		);
		expect(result.redactions.some((redaction) => 'value' in redaction)).toBe(false);
	});

	it('only enables address heuristics in extended mode', () => {
		const source = 'Kunden bor på Sveavägen 44.';

		expect(maskText(source, 'standard').maskedText).toBe(source);
		expect(maskText(source, 'extended').maskedText).toContain('[ADRESS_1]');
	});

	it('parses restore maps from objects and JSON strings', () => {
		expect(parseRestoreMap({ '[EPOST_1]': 'anna@example.com' })).toEqual({
			ok: true,
			map: { '[EPOST_1]': 'anna@example.com' },
		});
		expect(parseRestoreMap('{"[TELEFON_1]":"070-174 06 58"}')).toEqual({
			ok: true,
			map: { '[TELEFON_1]': '070-174 06 58' },
		});
	});

	it('rejects malformed restore maps', () => {
		expect(parseRestoreMap('not-json')).toEqual({
			ok: false,
			error: 'Restore Map must be valid JSON',
		});
		expect(parseRestoreMap([])).toEqual({
			ok: false,
			error: 'Restore Map must be a JSON object',
		});
		expect(parseRestoreMap({ '[EPOST_1]': 42 })).toEqual({
			ok: false,
			error: 'Restore Map must contain non-empty placeholder keys and string values',
		});
	});

	it('restores every placeholder occurrence and reports the count', () => {
		const result = restoreText('Mejla [EPOST_1]. Bekräfta med [EPOST_1].', {
			'[EPOST_1]': 'anna@example.com',
		});

		expect(result.restoredText).toBe('Mejla anna@example.com. Bekräfta med anna@example.com.');
		expect(result.restoredPlaceholderCount).toBe(2);
	});
});
