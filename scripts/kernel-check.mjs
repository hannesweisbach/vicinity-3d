// Checks the STEP kernel in a bundled worker thread and prints what it measures.
//
//   node scripts/kernel-check.mjs [--runtime <VS Code binary>] <file.step>...
//
// The runtime is started as plain Node (ELECTRON_RUN_AS_NODE), like the extension
// does for the MCP server.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { build } from 'esbuild';
import { isMain } from './is-main.mjs';

const probe = fileURLToPath(new URL('../test/helpers/step-probe.ts', import.meta.url));
const wasmFile = fileURLToPath(import.meta.resolve('occt-wasm/dist/occt-wasm.wasm'));

const starter = `
import { Worker } from 'node:worker_threads';
const [wasmFile, ...stepFiles] = process.argv.slice(2);
const worker = new Worker(new URL('./probe.mjs', import.meta.url), { workerData: { wasmFile, stepFiles } });
worker.on('message', (report) => process.stdout.write(JSON.stringify({ versions: process.versions, ...report })));
worker.on('error', (error) => { console.error(error); process.exitCode = 1; });
`;

/** @returns {Promise<import('../test/helpers/step-probe.ts').ProbeReport & { versions: NodeJS.ProcessVersions }>} */
export async function checkKernel(stepFiles, runtime = process.execPath) {
	// Outside the repository, so that nothing can be loaded from node_modules by accident.
	const dir = await mkdtemp(join(tmpdir(), 'vicinity-3d-'));
	try {
		await build({ entryPoints: { probe }, outdir: dir, outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', target: 'node20', logLevel: 'error' });
		await writeFile(join(dir, 'start.mjs'), starter);
		const { stdout } = await promisify(execFile)(runtime, [join(dir, 'start.mjs'), wasmFile, ...stepFiles.map((file) => resolve(file))], {
			env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
			maxBuffer: 1 << 28,
			timeout: 110_000,
		});
		return JSON.parse(stdout);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

if (isMain(import.meta.url)) {
	const { values, positionals } = parseArgs({ options: { runtime: { type: 'string' } }, allowPositionals: true });
	const report = await checkKernel(positionals, values.runtime);
	const { node, electron } = report.versions;
	console.log(`Node ${node}${electron ? `, Electron ${electron}` : ''}: kernel loaded in ${report.loadMilliseconds} ms, memory ${report.megabytes.before} -> ${report.megabytes.kernel} MB`);
	console.table(Object.fromEntries(report.results.map((r, i) => [positionals[i], {
		parts: r.parts.length,
		faces: r.faces.length,
		edges: r.edges.length,
		triangles: r.triangles,
		'tree ms': r.milliseconds.tree,
		'shape ms': r.milliseconds.shape,
		'mesh ms': r.milliseconds.mesh,
		'query ms': r.milliseconds.query,
		'memory MB': r.megabytes,
	}])));
}
