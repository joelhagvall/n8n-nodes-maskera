#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const maskeraRepo = process.env.MASKERA_REPO_DIR
	? path.resolve(process.env.MASKERA_REPO_DIR)
	: path.resolve(repoRoot, '..', 'maskera');

const sourceDir = path.join(maskeraRepo, 'packages', 'core', 'src');
const sourcePkgPath = path.join(maskeraRepo, 'packages', 'core', 'package.json');
const targetDir = path.join(repoRoot, 'lib', 'maskera-core');
const pkgPath = path.join(repoRoot, 'package.json');
const noticePath = path.join(repoRoot, 'NOTICE');

function listFilesRelative(rootDir, currentDir = rootDir) {
	if (!existsSync(currentDir)) return [];
	const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
		a.name.localeCompare(b.name),
	);
	const files = [];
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

const errors = [];

// 1. Verified n8n community nodes require zero runtime dependencies.
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const runtimeDeps = pkg.dependencies ? Object.keys(pkg.dependencies) : [];
if (runtimeDeps.length > 0) {
	errors.push(
		`package.json must have zero runtime dependencies for n8n verification, found: ${runtimeDeps.join(', ')}`,
	);
}

// 2. Embedded core directory must exist and be non-empty.
const targetFiles = listFilesRelative(targetDir);
if (targetFiles.length === 0) {
	errors.push('lib/maskera-core/ is missing or empty');
}

// 3. NOTICE must record a valid @maskera/core version.
const noticeText = existsSync(noticePath) ? readFileSync(noticePath, 'utf8') : '';
const noticeMatch = noticeText.match(
	/^n8n-nodes-maskera includes source code from @maskera\/core (\d+\.\d+\.\d+[^\s:]*):/m,
);
if (!noticeMatch) {
	errors.push('NOTICE is missing the @maskera/core version header');
}

// 4. When the sibling maskera repo is present, verify byte-for-byte parity.
if (existsSync(sourceDir) && existsSync(sourcePkgPath)) {
	const sourcePkg = JSON.parse(readFileSync(sourcePkgPath, 'utf8'));
	const sourceFiles = listFilesRelative(sourceDir);

	if (noticeMatch && noticeMatch[1] !== sourcePkg.version) {
		errors.push(
			`NOTICE records @maskera/core ${noticeMatch[1]}, expected ${sourcePkg.version}. Run "npm run sync:core".`,
		);
	}

	const targetSet = new Set(targetFiles);
	const sourceSet = new Set(sourceFiles);

	for (const relPath of sourceFiles) {
		if (!targetSet.has(relPath)) {
			errors.push(`Missing synced file in lib/maskera-core/: ${relPath}. Run "npm run sync:core".`);
		}
	}
	for (const relPath of targetFiles) {
		if (!sourceSet.has(relPath)) {
			errors.push(`Extra stale file in lib/maskera-core/: ${relPath}. Run "npm run sync:core".`);
		}
	}

	for (const relPath of sourceFiles) {
		if (!targetSet.has(relPath)) continue;
		const srcBuf = readFileSync(path.join(sourceDir, relPath));
		const dstBuf = readFileSync(path.join(targetDir, relPath));
		if (!srcBuf.equals(dstBuf)) {
			errors.push(`Drift detected in lib/maskera-core/${relPath}. Run "npm run sync:core".`);
		}
	}

	if (errors.length === 0) {
		console.log(
			`OK: lib/maskera-core/ matches @maskera/core@${sourcePkg.version} (${sourceFiles.length} files, byte-for-byte) and package.json has 0 runtime dependencies.`,
		);
	}
} else if (errors.length === 0) {
	console.log(
		`OK: sibling maskera repo not present (skipped parity diff); lib/maskera-core/ has ${targetFiles.length} files and package.json has 0 runtime dependencies.`,
	);
}

if (errors.length > 0) {
	for (const err of errors) {
		console.error(`ERROR: ${err}`);
	}
	process.exit(1);
}
