#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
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

if (!existsSync(sourceDir) || !existsSync(sourcePkgPath)) {
	console.error(`Sibling @maskera/core source not found at ${sourceDir}`);
	process.exit(1);
}

const sourcePkg = JSON.parse(readFileSync(sourcePkgPath, 'utf8'));
const coreVersion = sourcePkg.version;
if (typeof coreVersion !== 'string' || coreVersion.length === 0) {
	console.error(`Invalid version in ${sourcePkgPath}`);
	process.exit(1);
}

const sourceFiles = listFilesRelative(sourceDir);
if (sourceFiles.length === 0) {
	console.error(`No source files found in ${sourceDir}`);
	process.exit(1);
}

const existingFiles = listFilesRelative(targetDir);
const sourceSet = new Set(sourceFiles);

for (const relPath of existingFiles) {
	if (!sourceSet.has(relPath)) {
		rmSync(path.join(targetDir, relPath), { force: true });
	}
}

for (const relPath of sourceFiles) {
	const srcPath = path.join(sourceDir, relPath);
	const dstPath = path.join(targetDir, relPath);
	mkdirSync(path.dirname(dstPath), { recursive: true });
	writeFileSync(dstPath, readFileSync(srcPath));
}

const noticeContent = readFileSync(noticePath, 'utf8');
const expectedHeader = `n8n-nodes-maskera includes source code from @maskera/core ${coreVersion}:`;
const updatedNotice = noticeContent.replace(
	/^n8n-nodes-maskera includes source code from @maskera\/core [^:\n]+:/m,
	expectedHeader,
);
if (updatedNotice === noticeContent && !noticeContent.includes(expectedHeader)) {
	console.error(`Could not update @maskera/core version line in ${noticePath}`);
	process.exit(1);
}
if (updatedNotice !== noticeContent) {
	writeFileSync(noticePath, updatedNotice);
}

console.log(`Synced ${sourceFiles.length} files from @maskera/core@${coreVersion} into lib/maskera-core/.`);
