import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
	maskText,
	parseRestoreMap,
	restoreText,
	type DetectionMode,
} from '../nodes/Maskera/Maskera.utils';

// Deterministic Mulberry32 PRNG so every fuzz run is reproducible with zero extra dependencies.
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

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

function daysInMonth(year: number, month: number): number {
	if (month === 2) {
		return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
	}
	return [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] as number;
}

function genDigits(rng: Rng, count: number): string {
	let out = '';
	for (let i = 0; i < count; i++) out += String(rng.int(0, 9));
	return out;
}

function genPersonnummer(rng: Rng): string {
	const year = rng.int(1920, 2024);
	const month = rng.int(1, 12);
	const day = rng.int(1, daysInMonth(year, month));
	const yy = pad2(year % 100);
	const mm = pad2(month);
	const dd = pad2(day);
	const serial = genDigits(rng, 3);
	const check = luhnCheckDigit(`${yy}${mm}${dd}${serial}`);
	const sep = rng.pick(['-', '+', '']);
	const prefix = rng.chance(0.5) ? String(year) : yy;
	return `${prefix}${mm}${dd}${sep}${serial}${check}`;
}

function genSamordningsnummer(rng: Rng): string {
	const year = rng.int(1940, 2024);
	const month = rng.int(1, 12);
	const day = rng.int(1, daysInMonth(year, month)) + 60;
	const yy = pad2(year % 100);
	const mm = pad2(month);
	const dd = pad2(day);
	const serial = genDigits(rng, 3);
	const check = luhnCheckDigit(`${yy}${mm}${dd}${serial}`);
	const sep = rng.pick(['-', '+', '']);
	const prefix = rng.chance(0.5) ? String(year) : yy;
	return `${prefix}${mm}${dd}${sep}${serial}${check}`;
}

function genOrgnummer(rng: Rng): string {
	const firstTwo = rng.pick(['55', '21', '71', '80', '96']);
	const third = String(rng.int(2, 9));
	const rest = genDigits(rng, 6);
	const body = `${firstTwo}${third}${rest}`;
	const check = luhnCheckDigit(body);
	return `${body.slice(0, 6)}-${body.slice(6)}${check}`;
}

function genBankgiro(rng: Rng): string {
	const headLen = rng.pick([3, 4]);
	const head = String(rng.int(1, 9)) + genDigits(rng, headLen - 1);
	const tail3 = genDigits(rng, 3);
	const check = luhnCheckDigit(`${head}${tail3}`);
	return `${head}-${tail3}${check}`;
}

function genPlusgiro(rng: Rng): string {
	const bodyLen = rng.int(2, 7);
	const body = String(rng.int(1, 9)) + genDigits(rng, bodyLen - 1);
	const check = luhnCheckDigit(body);
	return `${body}-${check}`;
}

function genIban(rng: Rng): string {
	const digits = genDigits(rng, 22);
	if (rng.chance(0.5)) {
		return `SE${digits}`;
	}
	return `SE${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6, 10)} ${digits.slice(10, 14)} ${digits.slice(14, 18)} ${digits.slice(18, 22)}`;
}

function genPhone(rng: Rng): string {
	const mobilePrefix = rng.pick(['70', '72', '73', '76', '79']);
	const g1 = genDigits(rng, 3);
	const g2 = genDigits(rng, 2);
	const g3 = genDigits(rng, 2);
	const style = rng.int(0, 3);
	if (style === 0) return `0${mobilePrefix}-${g1} ${g2} ${g3}`;
	if (style === 1) return `+46 ${mobilePrefix} ${g1} ${g2} ${g3}`;
	if (style === 2) return `+46(0)${mobilePrefix}-${g1} ${g2} ${g3}`;
	return `08-${genDigits(rng, 3)} ${genDigits(rng, 2)} ${genDigits(rng, 2)}`;
}

function genEmail(rng: Rng): string {
	const localWords = ['anna', 'erik', 'sara', 'karl', 'maja', 'johan', 'linnea', 'andre'];
	const domains = ['example.se', 'foretaget.se', 'testbolag.com', 'post.nu', 'nordic.org'];
	const local = `${rng.pick(localWords)}.${rng.pick(localWords)}${rng.int(1, 999)}`;
	return `${local}@${rng.pick(domains)}`;
}

function genIp(rng: Rng): string {
	return `${rng.int(1, 254)}.${rng.int(0, 255)}.${rng.int(0, 255)}.${rng.int(1, 254)}`;
}

function genCreditCard(rng: Rng): string {
	const prefix = rng.pick(['4532', '5425', '4916', '5105']);
	const body = prefix + genDigits(rng, 11);
	const full = body + luhnCheckDigit(body);
	const sep = rng.pick([' ', '-', '']);
	if (sep === '') return full;
	return `${full.slice(0, 4)}${sep}${full.slice(4, 8)}${sep}${full.slice(8, 12)}${sep}${full.slice(12, 16)}`;
}

function genPostnummer(rng: Rng): string {
	const first = rng.int(1, 9);
	return `${first}${genDigits(rng, 2)} ${genDigits(rng, 2)}`;
}

function genUrl(rng: Rng): string {
	const host = rng.pick(['foretaget.se', 'example.com', 'portal.nord.se', 'app.test.nu']);
	const slug = `doc-${rng.int(1, 9999)}`;
	return rng.chance(0.5) ? `https://${host}/${slug}` : `www.${host}/${slug}`;
}

function genAdress(rng: Rng): string {
	const streets = [
		'Sveavägen',
		'Storgatan',
		'Kungsgatan',
		'Drottninggatan',
		'Maskeragränd',
		'Strandvägen',
		'Birgerjarlsgatan',
	];
	const suffix = rng.chance(0.4) ? rng.pick(['A', 'B', 'C']) : '';
	return `${rng.pick(streets)} ${rng.int(1, 180)}${suffix}`;
}

function genLagenhetsnummer(rng: Rng): string {
	const prefix = rng.pick(['lgh', 'Lgh', 'lägenhet']);
	return `${prefix} ${rng.int(1001, 1999)}`;
}

const PLATE_LETTERS = 'ABCDEFGHJKLMNPRSTUWXYZ';
const CURRENCY_CODES = new Set(['SEK', 'USD', 'EUR', 'NOK', 'DKK', 'GBP', 'CHF', 'JPY', 'ISK']);

function genRegnummer(rng: Rng): string {
	let letters = '';
	do {
		letters =
			PLATE_LETTERS[rng.int(0, PLATE_LETTERS.length - 1)]! +
			PLATE_LETTERS[rng.int(0, PLATE_LETTERS.length - 1)]! +
			PLATE_LETTERS[rng.int(0, PLATE_LETTERS.length - 1)]!;
	} while (CURRENCY_CODES.has(letters));
	const lastChar = rng.chance(0.5)
		? String(rng.int(0, 9))
		: PLATE_LETTERS[rng.int(0, PLATE_LETTERS.length - 1)]!;
	const sep = rng.pick([' ', '']);
	return `${letters}${sep}${genDigits(rng, 2)}${lastChar}`;
}

const STRUCTURED_GENERATORS: Array<{ name: string; gen: (rng: Rng) => string }> = [
	{ name: 'personnummer', gen: genPersonnummer },
	{ name: 'samordningsnummer', gen: genSamordningsnummer },
	{ name: 'organisationsnummer', gen: genOrgnummer },
	{ name: 'bankgiro', gen: genBankgiro },
	{ name: 'plusgiro', gen: genPlusgiro },
	{ name: 'iban', gen: genIban },
	{ name: 'phone', gen: genPhone },
	{ name: 'email', gen: genEmail },
	{ name: 'ip', gen: genIp },
	{ name: 'creditCard', gen: genCreditCard },
	{ name: 'postnummer', gen: genPostnummer },
	{ name: 'url', gen: genUrl },
];

const HEURISTIC_GENERATORS: Array<{ name: string; gen: (rng: Rng) => string }> = [
	{ name: 'adress', gen: genAdress },
	{ name: 'lagenhetsnummer', gen: genLagenhetsnummer },
	{ name: 'regnummer', gen: genRegnummer },
];

const HOSTILE_FRAGMENTS = [
	'$1',
	'$2',
	'$&',
	'$$',
	'$`',
	"$'",
	'\\',
	'\\\\',
	'.*+?^${}()|[]',
	'[PERSONNUMMER_1]',
	'[EPOST_1]',
	'[TELEFON_1]',
	'[ADRESS_1]',
	'\u200b',
	'\u00ad',
	'\u2060',
	'\ufeff',
	'A\u030a',
	'🇸🇪',
	'😀',
	'\u0000',
	'\n\t\r',
	'""',
	"''",
	'__proto__',
	'constructor',
	'toString',
];

function genHostileString(rng: Rng): string {
	const parts: string[] = [];
	const count = rng.int(1, 10);
	for (let i = 0; i < count; i++) {
		const roll = rng.int(0, 4);
		if (roll === 0) {
			parts.push(rng.pick(HOSTILE_FRAGMENTS));
		} else if (roll === 1) {
			parts.push(rng.pick(STRUCTURED_GENERATORS).gen(rng));
		} else if (roll === 2) {
			parts.push(rng.pick(HEURISTIC_GENERATORS).gen(rng));
		} else if (roll === 3) {
			parts.push(rng.pick(['Kund', 'Ärende', 'Faktura', 'Kontakt', 'Notering', 'Åsa', 'Örjan']));
		} else {
			parts.push(rng.pick([' ', ', ', '; ', ': ', ' / ', '\n', '']));
		}
	}
	return parts.join('');
}

function listFilesRelative(rootDir: string, currentDir = rootDir): string[] {
	if (!existsSync(currentDir)) return [];
	const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
		a.name.localeCompare(b.name),
	);
	const files: string[] = [];
	for (const entry of entries) {
		if (entry.name === '.DS_Store') continue;
		const fullPath = path.join(currentDir, entry.name);
		if (entry.isDirectory()) {
			files.push(...listFilesRelative(rootDir, fullPath));
		} else if (entry.isFile()) {
			files.push(path.relative(rootDir, fullPath).split(path.sep).join('/'));
		}
	}
	return files;
}

describe('Maskera property and fuzz tests', () => {
	it('preserves exact roundtrip and safe metadata across 4,000 randomized Swedish PII documents', () => {
		const rng = createRng(0x5eed1001);
		const modes: DetectionMode[] = ['standard', 'extended'];
		const allGenerators = [...STRUCTURED_GENERATORS, ...HEURISTIC_GENERATORS];

		for (const mode of modes) {
			const pool = mode === 'extended' ? allGenerators : STRUCTURED_GENERATORS;
			for (let i = 0; i < 2000; i++) {
				const entityCount = rng.int(1, 5);
				const segments: string[] = [];
				const chosenValues: string[] = [];
				for (let e = 0; e < entityCount; e++) {
					const val =
						chosenValues.length > 0 && rng.chance(0.25)
							? rng.pick(chosenValues)
							: rng.pick(pool).gen(rng);
					chosenValues.push(val);
					segments.push(`${rng.pick(['Uppgift', 'Ref', 'Kund', 'Kontakt', 'Post'])}: ${val}.`);
				}
				const input = segments.join(' ');
				const masked = maskText(input, mode);
				const restored = restoreText(masked.maskedText, masked.restoreMap);

				expect(restored.restoredText).toBe(input);
				expect(restored.restoredPlaceholderCount).toBe(masked.detectionCount);
				expect(masked.redactions.length).toBe(masked.detectionCount);
				expect(masked.detectedLabels).toEqual([
					...new Set(masked.redactions.map((redaction) => redaction.label)),
				]);

				for (const redaction of masked.redactions) {
					expect('value' in redaction).toBe(false);
					expect(redaction.start).toBeGreaterThanOrEqual(0);
					expect(redaction.end).toBeGreaterThan(redaction.start);
					expect(redaction.end).toBeLessThanOrEqual(input.length);
				}

				const parsedMap = parseRestoreMap(JSON.stringify(masked.restoreMap));
				expect(parsedMap).toEqual({ ok: true, map: masked.restoreMap });
			}
		}
	});

	it('leaves zero raw PII unmasked across 3,000 structured standard cases and 900 extended heuristic cases', () => {
		const rng = createRng(0x5eed2002);

		for (const { name, gen } of STRUCTURED_GENERATORS) {
			for (let i = 0; i < 250; i++) {
				const pii = gen(rng);
				const input = `Kundens ${name} är ${pii} för granskning.`;
				const masked = maskText(input, 'standard');

				expect(masked.detectionCount, `${name} case #${i} (${pii})`).toBeGreaterThanOrEqual(1);
				expect(masked.maskedText.includes(pii), `${name} leaked raw value ${pii}`).toBe(false);
				expect(restoreText(masked.maskedText, masked.restoreMap).restoredText).toBe(input);
			}
		}

		for (const { name, gen } of HEURISTIC_GENERATORS) {
			for (let i = 0; i < 300; i++) {
				const pii = gen(rng);
				const input = `Kundens ${name} är ${pii} för granskning.`;
				const masked = maskText(input, 'extended');

				expect(masked.detectionCount, `${name} case #${i} (${pii})`).toBeGreaterThanOrEqual(1);
				expect(masked.maskedText.includes(pii), `${name} leaked raw value ${pii}`).toBe(false);
				expect(restoreText(masked.maskedText, masked.restoreMap).restoredText).toBe(input);
			}
		}
	});

	it('survives 3,000 hostile and adversarial inputs without throwing or corrupting roundtrip', () => {
		const rng = createRng(0x5eed3003);
		const modes: DetectionMode[] = ['standard', 'extended'];

		for (const mode of modes) {
			for (let i = 0; i < 1500; i++) {
				const input = i === 0 ? '' : genHostileString(rng);
				const masked = maskText(input, mode);
				const restored = restoreText(masked.maskedText, masked.restoreMap);

				expect(restored.restoredText).toBe(input);
				expect(restored.restoredPlaceholderCount).toBeGreaterThanOrEqual(0);
			}
		}

		// Large document stress case with pre-seeded colliding tokens and regex replacement markers.
		const seeded = Array.from({ length: 200 }, (_, idx) => `[EPOST_${idx + 1}]`).join(' ');
		const bigInput = `${seeded} ${'$& $$ $1 '.repeat(500)}anna.svensson@example.se 19900101-2385 ${'text '.repeat(15000)}`;
		const bigMasked = maskText(bigInput, 'extended');
		expect(bigMasked.maskedText).not.toContain('anna.svensson@example.se');
		expect(bigMasked.maskedText).not.toContain('19900101-2385');
		expect(restoreText(bigMasked.maskedText, bigMasked.restoreMap).restoredText).toBe(bigInput);
	});

	it('catches 500 canonicalization-obfuscated Swedish PII values via synced @maskera/core 0.9.2', () => {
		const rng = createRng(0x5eed3505);
		const invisibles = ['\u200b', '\u00ad', '\u2060', '\ufeff'];
		const toFullwidth = (value: string): string =>
			value.replace(/[0-9]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) + 0xfee0));

		for (let i = 0; i < 500; i++) {
			const raw = i % 2 === 0 ? genPersonnummer(rng) : genEmail(rng);
			const obfuscated =
				i % 3 === 0 && i % 2 === 0
					? toFullwidth(raw)
					: `${raw.slice(0, 4)}${rng.pick(invisibles)}${raw.slice(4)}`;
			const input = `Kontaktuppgift: ${obfuscated} registrerad.`;
			const masked = maskText(input, 'standard');

			expect(masked.detectionCount, `obfuscated case #${i}`).toBeGreaterThanOrEqual(1);
			expect(masked.maskedText.includes(obfuscated)).toBe(false);
			expect(restoreText(masked.maskedText, masked.restoreMap).restoredText).toBe(input);
		}
	});

	it('handles 1,500 hostile and malformed restore maps safely without throwing or prototype pollution', () => {
		const rng = createRng(0x5eed4004);
		const invalidValues: unknown[] = [
			null,
			undefined,
			0,
			42,
			true,
			false,
			[],
			['[EPOST_1]'],
			'',
			'{',
			'not-json',
			'null',
			'[]',
			'123',
			'"str"',
			{ '': 'value' },
			{ '[EPOST_1]': 123 },
			{ '[EPOST_1]': null },
			{ '[EPOST_1]': {} },
			{ '[EPOST_1]': [] },
			{ '[EPOST_1]': true },
		];

		for (let i = 0; i < 750; i++) {
			const candidate =
				i < invalidValues.length
					? invalidValues[i]
					: rng.chance(0.5)
						? `{${rng.pick(HOSTILE_FRAGMENTS)}${i}`
						: { [rng.chance(0.3) ? '' : `[K_${i}]`]: rng.pick([null, i, false, [], {}]) };
			const parsed = parseRestoreMap(candidate);
			expect(parsed.ok).toBe(false);
		}

		for (let i = 0; i < 750; i++) {
			const tokenA = rng.pick(['[EPOST_1]', '[X_1]', 'A', 'token$', '__proto__']);
			const tokenB = rng.pick(['[EPOST_10]', '[X_10]', 'AB', 'token$$', 'constructor']);
			const valA = `${rng.pick(HOSTILE_FRAGMENTS)}_valA_${i}`;
			const valB = `${rng.pick(HOSTILE_FRAGMENTS)}_valB_${i}`;
			const json = `{"${tokenA.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}":${JSON.stringify(valA)},"${tokenB.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}":${JSON.stringify(valB)}}`;
			const parsed = parseRestoreMap(json);
			expect(parsed.ok).toBe(true);
			if (!parsed.ok) continue;

			expect(Object.getPrototypeOf(parsed.map)).toBe(Object.prototype);
			expect(({} as Record<string, unknown>).polluted).toBeUndefined();

			const sample = `prefix ${tokenB} mid ${tokenA} suffix`;
			const restored = restoreText(sample, parsed.map);
			expect(restored.restoredPlaceholderCount).toBe(2);
			expect(restored.restoredText).toContain(valB);
		}

		// Direct restoreText call with an empty key must never infinite-loop.
		const directEmptyKey = restoreText('hello [EPOST_1]', {
			'': 'should-not-loop',
			'[EPOST_1]': '$& $$ $1 anna@example.se',
		});
		expect(directEmptyKey.restoredText).toBe('hello $& $$ $1 anna@example.se');
		expect(directEmptyKey.restoredPlaceholderCount).toBe(1);

		// Overlapping keys must count actual single-pass replacements, not double-count substrings.
		const overlapping = restoreText('AB A', { A: '1', AB: '2' });
		expect(overlapping.restoredText).toBe('2 1');
		expect(overlapping.restoredPlaceholderCount).toBe(2);
	});

	it('keeps lib/maskera-core/ in lockstep with ../maskera/packages/core/src/ and enforces zero runtime dependencies', () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const repoRoot = path.resolve(testDir, '..');
		const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
			dependencies?: Record<string, string>;
		};

		expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);

		const maskeraRepo = path.resolve(repoRoot, '..', 'maskera');
		const sourceDir = path.join(maskeraRepo, 'packages', 'core', 'src');
		const sourcePkgPath = path.join(maskeraRepo, 'packages', 'core', 'package.json');
		const targetDir = path.join(repoRoot, 'lib', 'maskera-core');

		if (!existsSync(sourceDir) || !existsSync(sourcePkgPath)) {
			// Standalone checkout without sibling maskera repo: still assert embedded core exists.
			expect(listFilesRelative(targetDir).length).toBeGreaterThan(0);
			return;
		}

		const sourceFiles = listFilesRelative(sourceDir);
		const targetFiles = listFilesRelative(targetDir);
		expect(targetFiles).toEqual(sourceFiles);

		for (const relPath of sourceFiles) {
			const srcBuf = readFileSync(path.join(sourceDir, relPath));
			const dstBuf = readFileSync(path.join(targetDir, relPath));
			expect(dstBuf.equals(srcBuf), `lib/maskera-core/${relPath} drifted from @maskera/core`).toBe(
				true,
			);
		}

		const sourcePkg = JSON.parse(readFileSync(sourcePkgPath, 'utf8')) as { version: string };
		const notice = readFileSync(path.join(repoRoot, 'NOTICE'), 'utf8');
		expect(notice).toContain(`@maskera/core ${sourcePkg.version}:`);
	});
});
