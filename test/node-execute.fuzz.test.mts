import type { IExecuteFunctions, INode, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { Maskera } from '../nodes/Maskera/Maskera.node';
import type { DetectionMode } from '../nodes/Maskera/Maskera.utils';

function createRng(seed: number) {
	let state = seed >>> 0;
	const next = (): number => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
	const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)] as T;
	const chance = (p: number): boolean => next() < p;
	return { next, int, pick, chance };
}

type Rng = ReturnType<typeof createRng>;

function luhnCheckDigit(bodyDigits: string): string {
	let sum = 0;
	let double = true;
	for (let i = bodyDigits.length - 1; i >= 0; i--) {
		let d = bodyDigits.charCodeAt(i) - 48;
		if (double) {
			d *= 2;
			if (d > 9) d -= 9;
		}
		sum += d;
		double = !double;
	}
	return String((10 - (sum % 10)) % 10);
}

function genDigits(rng: Rng, count: number): string {
	let out = '';
	for (let i = 0; i < count; i++) out += String(rng.int(0, 9));
	return out;
}

function genPersonnummer(rng: Rng): string {
	const year = rng.int(1930, 2020);
	const month = rng.int(1, 12);
	const day = rng.int(1, 28);
	const yy = String(year % 100).padStart(2, '0');
	const mm = String(month).padStart(2, '0');
	const dd = String(day).padStart(2, '0');
	const serial = genDigits(rng, 3);
	const check = luhnCheckDigit(`${yy}${mm}${dd}${serial}`);
	return `${year}${mm}${dd}-${serial}${check}`;
}

function genEmail(rng: Rng): string {
	const first = rng.pick(['anna', 'erik', 'sara', 'karl', 'maja', 'johan', 'linnea']);
	const last = rng.pick(['lind', 'holm', 'berg', 'strom', 'ek', 'svensson']);
	const domain = rng.pick(['example.se', 'foretaget.se', 'nordic.org', 'testbolag.com']);
	return `${first}.${last}${rng.int(1, 9999)}@${domain}`;
}

function genPhone(rng: Rng): string {
	const prefix = rng.pick(['070', '072', '073', '076', '079']);
	return `${prefix}-${genDigits(rng, 3)} ${genDigits(rng, 2)} ${genDigits(rng, 2)}`;
}

function genAddress(rng: Rng): string {
	const street = rng.pick(['Sveavägen', 'Storgatan', 'Kungsgatan', 'Strandvägen', 'Drottninggatan']);
	return `${street} ${rng.int(1, 180)}`;
}

const TEST_NODE: INode = {
	id: 'maskera-test-node',
	name: 'Maskera',
	type: 'n8n-nodes-maskera.maskera',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

interface MockItemParams {
	operation?: unknown;
	sourceText?: unknown;
	detectionMode?: unknown;
	processedText?: unknown;
	restoreMap?: unknown;
	throwOnParam?: Partial<Record<string, unknown>>;
}

function createExecuteContext(
	itemParams: MockItemParams[],
	continueOnFail: boolean,
): IExecuteFunctions {
	const inputData: INodeExecutionData[] = itemParams.map((_, idx) => ({
		json: { row: idx },
	}));

	return {
		getInputData: () => inputData,
		getNode: () => TEST_NODE,
		continueOnFail: () => continueOnFail,
		getNodeParameter: (name: string, itemIndex: number, fallbackValue?: unknown) => {
			const params = itemParams[itemIndex];
			if (!params) return fallbackValue;
			if (params.throwOnParam && name in params.throwOnParam) {
				throw params.throwOnParam[name];
			}
			const record = params as Record<string, unknown>;
			if (record[name] === undefined && fallbackValue !== undefined) {
				return fallbackValue;
			}
			return record[name];
		},
	} as unknown as IExecuteFunctions;
}

describe('Maskera.prototype.execute end-to-end fuzz and security invariants', () => {
	const node = new Maskera();

	it('preserves pairedItem, roundtrip integrity, and safe metadata across 300 multi-item batches (1..20 items, >6,000 item executions)', async () => {
		const rng = createRng(0x2026a001);
		const modes: DetectionMode[] = ['standard', 'extended'];
		let totalItemExecutions = 0;

		// 300 multi-item batches * average ~10.5 items = ~3,150 item executions
		// plus chained restore executions -> well over 2,000 item-level fuzz cases here alone.
		for (let batch = 0; batch < 300; batch++) {
			const batchSize = rng.int(1, 20);
			const redactParams: MockItemParams[] = [];
			const originals: string[] = [];
			const itemModes: DetectionMode[] = [];

			for (let idx = 0; idx < batchSize; idx++) {
				const mode = rng.pick(modes);
				itemModes.push(mode);
				let text: string;
				if (rng.chance(0.08)) {
					text = '';
				} else {
					const pnr = genPersonnummer(rng);
					const email = genEmail(rng);
					const phone = genPhone(rng);
					const address = genAddress(rng);
					text = `Ärende ${batch}-${idx}: pnr ${pnr}, e-post ${email}, tel ${phone}, adress ${address}, kopia ${email}.`;
				}
				originals.push(text);
				redactParams.push({
					operation: 'redact',
					sourceText: text,
					detectionMode: rng.chance(0.1) && mode === 'standard' ? undefined : mode,
				});
			}

			const redactCtx = createExecuteContext(redactParams, false);
			const [redactedItems] = await node.execute.call(redactCtx);
			expect(redactedItems).toHaveLength(batchSize);

			const restoreParams: MockItemParams[] = [];
			for (let idx = 0; idx < batchSize; idx++) {
				const item = redactedItems[idx]!;
				expect(item.pairedItem).toEqual({ item: idx });

				const maskedText = item.json.maskedText as string;
				const restoreMap = item.json.restoreMap as Record<string, string>;
				const detectionCount = item.json.detectionCount as number;
				const detectedLabels = item.json.detectedLabels as string[];
				const redactions = item.json.redactions as Array<Record<string, unknown>>;

				expect(typeof maskedText).toBe('string');
				expect(redactions.length).toBe(detectionCount);
				expect(detectedLabels).toEqual([...new Set(redactions.map((r) => r.label as string))]);
				for (const r of redactions) {
					expect('value' in r).toBe(false);
				}

				if (originals[idx]!.length === 0) {
					expect(maskedText).toBe('');
					expect(detectionCount).toBe(0);
					expect(restoreMap).toEqual({});
				} else {
					expect(detectionCount).toBeGreaterThanOrEqual(3);
					if (itemModes[idx] === 'extended') {
						expect(detectedLabels).toContain('ADRESS');
					}
				}

				restoreParams.push({
					operation: 'restore',
					processedText: maskedText,
					restoreMap: rng.chance(0.5) ? JSON.stringify(restoreMap) : restoreMap,
				});
				totalItemExecutions += 1;
			}

			const restoreCtx = createExecuteContext(restoreParams, false);
			const [restoredItems] = await node.execute.call(restoreCtx);
			expect(restoredItems).toHaveLength(batchSize);

			for (let idx = 0; idx < batchSize; idx++) {
				const item = restoredItems[idx]!;
				expect(item.pairedItem).toEqual({ item: idx });
				expect(item.json.restoredText).toBe(originals[idx]);
				expect(item.json.restoredPlaceholderCount).toBe(redactedItems[idx]!.json.detectionCount);
				totalItemExecutions += 1;
			}
		}

		expect(totalItemExecutions).toBeGreaterThanOrEqual(2000);
	});

	it('isolates mixed redact and restore operations within the same multi-item batch across 150 randomized batches', async () => {
		const rng = createRng(0x2026c003);
		for (let batch = 0; batch < 150; batch++) {
			const batchSize = rng.int(2, 20);
			const params: MockItemParams[] = [];
			const expectedKind: Array<'redact' | 'restore'> = [];
			const expectedOriginals: string[] = [];

			for (let idx = 0; idx < batchSize; idx++) {
				const pnr = genPersonnummer(rng);
				const email = genEmail(rng);
				if (rng.chance(0.5)) {
					const text = `Item ${idx}: ${pnr} ${email}`;
					params.push({
						operation: 'redact',
						sourceText: text,
						detectionMode: rng.pick(['standard', 'extended']),
					});
					expectedKind.push('redact');
					expectedOriginals.push(text);
				} else {
					const token = `[EPOST_${idx + 1}]`;
					const map = { [token]: email };
					params.push({
						operation: 'restore',
						processedText: `Svar till ${token} om ärende ${idx}.`,
						restoreMap: rng.chance(0.5) ? JSON.stringify(map) : map,
					});
					expectedKind.push('restore');
					expectedOriginals.push(`Svar till ${email} om ärende ${idx}.`);
				}
			}

			const [output] = await node.execute.call(createExecuteContext(params, false));
			expect(output).toHaveLength(batchSize);
			for (let idx = 0; idx < batchSize; idx++) {
				expect(output[idx]!.pairedItem).toEqual({ item: idx });
				if (expectedKind[idx] === 'redact') {
					expect(output[idx]!.json.detectionCount).toBeGreaterThanOrEqual(2);
				} else {
					expect(output[idx]!.json.restoredText).toBe(expectedOriginals[idx]);
					expect(output[idx]!.json.restoredPlaceholderCount).toBe(1);
				}
			}
		}
	});

	it('handles empty batches and huge payloads without crashing or leaking PII', async () => {
		const emptyCtx = createExecuteContext([], false);
		expect(await node.execute.call(emptyCtx)).toEqual([[]]);

		const pnr = '19900101-2385';
		const email = 'secret.person@example.se';
		const hugePayload = `${'Kundanteckning utan personuppgifter. '.repeat(4000)}${pnr} ${email} ${'Mer text. '.repeat(4000)}`;

		const [redacted] = await node.execute.call(
			createExecuteContext(
				[{ operation: 'redact', sourceText: hugePayload, detectionMode: 'extended' }],
				false,
			),
		);
		expect(redacted).toHaveLength(1);
		const maskedText = redacted[0]!.json.maskedText as string;
		const restoreMap = redacted[0]!.json.restoreMap as Record<string, string>;
		expect(maskedText).not.toContain(pnr);
		expect(maskedText).not.toContain(email);

		const [restored] = await node.execute.call(
			createExecuteContext(
				[{ operation: 'restore', processedText: maskedText, restoreMap: JSON.stringify(restoreMap) }],
				false,
			),
		);
		expect(restored[0]!.json.restoredText).toBe(hugePayload);
	});

	it('never leaks raw PII into thrown errors or continueOnFail outputs across 1,200 adversarial failure cases', async () => {
		const rng = createRng(0x2026b002);

		for (let i = 0; i < 1200; i++) {
			const pnr = genPersonnummer(rng);
			const email = genEmail(rng);
			const phone = genPhone(rng);
			const secretMarker = `RAW_SECRET_${i}_${genDigits(rng, 6)}`;
			const secrets = [pnr, email, phone, secretMarker];
			const continueOnFail = i % 2 === 0;
			const mode = i % 10;

			let badItem: MockItemParams;
			if (mode === 0) {
				// Malformed JSON string containing raw PII in restoreMap
				badItem = {
					operation: 'restore',
					processedText: 'Hej [PERSONNUMMER_1]',
					restoreMap: `{"[PERSONNUMMER_1]": "${pnr}", "[EPOST_1]": "${email}", "${secretMarker}"`,
				};
			} else if (mode === 1) {
				// Restore map with non-string value containing raw PII
				badItem = {
					operation: 'restore',
					processedText: 'Hej [PERSONNUMMER_1]',
					restoreMap: {
						'[PERSONNUMMER_1]': pnr,
						'[BAD_1]': { leaked: email, phone, secretMarker },
					},
				};
			} else if (mode === 2) {
				// Restore map with empty key containing raw PII
				badItem = {
					operation: 'restore',
					processedText: 'Hej [EPOST_1]',
					restoreMap: { '': `${pnr} ${email} ${secretMarker}` },
				};
			} else if (mode === 3) {
				// Non-plain object restore map (Date, Map, Set, RegExp, Array)
				badItem = {
					operation: 'restore',
					processedText: 'Hej [EPOST_1]',
					restoreMap: rng.pick([
						new Date(),
						new Map([['[EPOST_1]', email]]),
						new Set([pnr, secretMarker]),
						new RegExp(secretMarker),
						[pnr, email, phone, secretMarker],
						null,
						42,
						true,
					]),
				};
			} else if (mode === 4) {
				// Non-string sourceText on redact containing raw PII inside an object/array
				badItem = {
					operation: 'redact',
					sourceText: rng.pick([
						null,
						undefined,
						12345,
						false,
						{ pnr, email, phone, secretMarker },
						[pnr, email, secretMarker],
					]),
					detectionMode: 'standard',
				};
			} else if (mode === 5) {
				// Non-string processedText on restore containing raw PII
				badItem = {
					operation: 'restore',
					processedText: rng.pick([
						null,
						undefined,
						999,
						{ pnr, email, phone, secretMarker },
						[pnr, secretMarker],
					]),
					restoreMap: { '[EPOST_1]': email },
				};
			} else if (mode === 6) {
				// Unsupported operation containing raw PII
				badItem = {
					operation: `invalid_${pnr}_${email}_${phone}_${secretMarker}`,
					sourceText: `Text ${pnr}`,
				};
			} else if (mode === 7) {
				// Invalid detectionMode containing raw PII
				badItem = {
					operation: 'redact',
					sourceText: `Text ${pnr}`,
					detectionMode: `badmode_${pnr}_${email}_${secretMarker}`,
				};
			} else if (mode === 8) {
				// n8n getNodeParameter('restoreMap') throws SyntaxError embedding raw PII JSON
				badItem = {
					operation: 'restore',
					processedText: 'Hej [EPOST_1]',
					throwOnParam: {
						restoreMap: new SyntaxError(
							`Unexpected token in JSON: {"[EPOST_1]":"${email}","[PERSONNUMMER_1]":"${pnr}","x":"${secretMarker}"`,
						),
					},
				};
			} else {
				// Upstream parameter throw (Error or raw string) embedding raw PII
				const rawErrorPayload = `Param evaluation failed for ${pnr} ${email} ${phone} ${secretMarker}`;
				badItem = {
					operation: 'redact',
					throwOnParam: {
						sourceText: rng.chance(0.5) ? new Error(rawErrorPayload) : rawErrorPayload,
					},
				};
			}

			// Embed badItem inside a multi-item batch (1..5 items) to test pairedItem & partial-batch isolation.
			const prefixCount = rng.int(0, 2);
			const suffixCount = rng.int(0, 2);
			const batchParams: MockItemParams[] = [];
			for (let p = 0; p < prefixCount; p++) {
				batchParams.push({
					operation: 'redact',
					sourceText: `Valid prefix ${p}: ${genEmail(rng)}`,
					detectionMode: 'standard',
				});
			}
			const badIndex = batchParams.length;
			batchParams.push(badItem);
			for (let s = 0; s < suffixCount; s++) {
				batchParams.push({
					operation: 'redact',
					sourceText: `Valid suffix ${s}: ${genPhone(rng)}`,
					detectionMode: 'standard',
				});
			}

			const ctx = createExecuteContext(batchParams, continueOnFail);

			if (continueOnFail) {
				const [output] = await node.execute.call(ctx);
				expect(output).toHaveLength(batchParams.length);
				for (let idx = 0; idx < output.length; idx++) {
					expect(output[idx]!.pairedItem).toEqual({ item: idx });
				}
				const errEntry = output[badIndex]!;
				const errMsg = errEntry.json.error;
				expect(typeof errMsg).toBe('string');
				expect((errMsg as string).length).toBeGreaterThan(0);
				for (const secret of secrets) {
					expect(errMsg, `case #${i} mode=${mode} leaked secret in continueOnFail`).not.toContain(
						secret,
					);
				}
			} else {
				let caught: unknown;
				try {
					await node.execute.call(ctx);
				} catch (err) {
					caught = err;
				}
				expect(caught, `case #${i} mode=${mode} should throw NodeOperationError`).toBeInstanceOf(
					NodeOperationError,
				);
				const opErr = caught as NodeOperationError;
				expect(opErr.context?.itemIndex).toBe(badIndex);
				const combined = `${opErr.message} ${opErr.description ?? ''}`;
				for (const secret of secrets) {
					expect(combined, `case #${i} mode=${mode} leaked secret in thrown error`).not.toContain(
						secret,
					);
				}
			}
		}
	});

	it('locks explicit regressions for non-string inputs, non-plain restore maps, and PII-bearing throws', async () => {
		// Regression 1: unsupported operation containing PII must not echo the operation value.
		await expect(
			node.execute.call(
				createExecuteContext([{ operation: '19900101-2385 anna@example.se' }], false),
			),
		).rejects.toThrow('Unsupported operation');
		try {
			await node.execute.call(
				createExecuteContext([{ operation: '19900101-2385 anna@example.se' }], false),
			);
		} catch (err) {
			expect((err as Error).message).toBe('Unsupported operation');
		}

		// Regression 2: non-plain object restoreMap (Date / Map / Set) must be rejected, not silently treated as {}.
		for (const nonPlain of [new Date(), new Map([['[EPOST_1]', 'a@b.se']]), new Set(['a@b.se'])]) {
			const [res] = await node.execute.call(
				createExecuteContext(
					[{ operation: 'restore', processedText: '[EPOST_1]', restoreMap: nonPlain }],
					true,
				),
			);
			expect(res[0]!.json).toEqual({ error: 'Restore Map must be a JSON object' });
		}

		// Regression 3: non-string sourceText and processedText must fail with static message, not raw TypeError.
		const [badRedact] = await node.execute.call(
			createExecuteContext([{ operation: 'redact', sourceText: null, detectionMode: 'standard' }], true),
		);
		expect(badRedact[0]!.json).toEqual({ error: 'Text must be a string' });

		const [badRestore] = await node.execute.call(
			createExecuteContext(
				[{ operation: 'restore', processedText: { raw: '19900101-2385' }, restoreMap: '{}' }],
				true,
			),
		);
		expect(badRestore[0]!.json).toEqual({ error: 'Text must be a string' });

		// Regression 4: getNodeParameter('restoreMap') throwing raw PII JSON must map to static JSON error.
		const [badJsonParam] = await node.execute.call(
			createExecuteContext(
				[
					{
						operation: 'restore',
						processedText: '[EPOST_1]',
						throwOnParam: {
							restoreMap: new Error('Invalid JSON near "anna@example.se"'),
						},
					},
				],
				true,
			),
		);
		expect(badJsonParam[0]!.json).toEqual({ error: 'Restore Map must be valid JSON' });
	});
});
