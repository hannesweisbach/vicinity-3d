import { copyFile, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { isMain } from './scripts/is-main.mjs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {esbuild.BuildOptions} */
const common = {
	absWorkingDir: import.meta.dirname,
	bundle: true,
	minify: production,
	sourcemap: !production,
	logLevel: 'info',
};

/**
 * The worker thread that reads models. An ES module, because the STEP kernel needs one.
 * Tests build it as well, see `test/worker.test.ts`.
 *
 * @type {esbuild.BuildOptions}
 */
export const workerTarget = {
	...common,
	entryPoints: { worker: 'src/worker/parse.ts' },
	outdir: 'dist',
	outExtension: { '.js': '.mjs' },
	platform: 'node',
	format: 'esm',
	target: 'node20',
};

/**
 * Everything that runs in the webview. The development page uses the same settings.
 *
 * @type {esbuild.BuildOptions}
 */
export const webviewTarget = {
	...common,
	entryPoints: { main: 'webview/main.ts', style: 'webview/style.css' },
	outdir: 'dist/webview',
	platform: 'browser',
	format: 'esm',
	target: 'chrome128',
};

/** @type {esbuild.BuildOptions[]} */
const targets = [
	webviewTarget,
	workerTarget,
	{
		...common,
		entryPoints: { extension: 'src/extension/extension.ts' },
		outdir: 'dist',
		outExtension: { '.js': '.cjs' },
		platform: 'node',
		format: 'cjs',
		target: 'node20',
		external: ['vscode'],
	},
];

if (isMain(import.meta.url)) {
	// Without this, starting the script in another folder would delete the `dist` there.
	process.chdir(import.meta.dirname);
	await rm('dist', { recursive: true, force: true });

	// The STEP kernel stays a separate, replaceable file next to its licence texts.
	const occt = fileURLToPath(new URL('../', import.meta.resolve('occt-wasm')));
	await mkdir('dist/occt', { recursive: true });
	await Promise.all(
		[
			'dist/occt-wasm.wasm',
			'LICENSE-MIT',
			'LICENSE_LGPL_21.txt',
			'LICENSE_RAPIDJSON.txt',
			'OCCT_LGPL_EXCEPTION.txt',
			'SOURCE.txt',
		].map((file) => copyFile(occt + file, `dist/occt/${file.replace('dist/', '')}`)),
	);

	if (watch) {
		for (const target of targets) {
			await (await esbuild.context(target)).watch();
		}
	} else {
		await Promise.all(targets.map((target) => esbuild.build(target)));
	}
}
