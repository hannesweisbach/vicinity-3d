import { rm } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {esbuild.BuildOptions} */
const common = {
	bundle: true,
	minify: production,
	sourcemap: !production,
	logLevel: 'info',
};

/** @type {esbuild.BuildOptions[]} */
const targets = [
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
	{
		...common,
		entryPoints: { main: 'webview/main.ts', style: 'webview/style.css' },
		outdir: 'dist/webview',
		platform: 'browser',
		format: 'esm',
		target: 'chrome128',
	},
];

await rm('dist', { recursive: true, force: true });
if (watch) {
	for (const target of targets) {
		await (await esbuild.context(target)).watch();
	}
} else {
	await Promise.all(targets.map((target) => esbuild.build(target)));
}
