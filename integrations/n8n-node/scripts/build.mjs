import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(packageDir, 'dist');
const tscBin = join(packageDir, 'node_modules', '.bin', 'tsc');

rmSync(distDir, { recursive: true, force: true });
execFileSync(tscBin, ['--project', join(packageDir, 'tsconfig.json')], {
	cwd: packageDir,
	stdio: 'inherit',
});

function copyStaticAssets(relativeDir) {
	const sourceDir = join(packageDir, relativeDir);
	for (const entry of readdirSync(sourceDir)) {
		const fullPath = join(sourceDir, entry);
		const relPath = join(relativeDir, entry);
		if (statSync(fullPath).isDirectory()) {
			copyStaticAssets(relPath);
			continue;
		}
		if (entry.endsWith('.svg') || entry.endsWith('.png') || entry.endsWith('.node.json')) {
			const targetPath = join(distDir, relPath);
			mkdirSync(dirname(targetPath), { recursive: true });
			cpSync(fullPath, targetPath);
		}
	}
}

copyStaticAssets('credentials');
copyStaticAssets('nodes');
