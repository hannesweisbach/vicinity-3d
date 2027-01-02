import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';
// @ts-expect-error -- plain JavaScript
import { workerTarget } from '../esbuild.mjs';
import { loadModel } from '../src/core/loadModel.ts';
import { ModelError } from '../src/core/parsers/input.ts';
import { MemoryError, ModelLoader } from '../src/worker/client.ts';
import { modelProblems } from './helpers/check-model.ts';
import { fixture, parseLink, trianglesOf } from './helpers/parse.ts';

const FIXTURES = fileURLToPath(new URL('fixtures/', import.meta.url));

/** Waits until this process has ended, but not longer than 10 s. */
async function endOf(pid: number): Promise<void> {
	const exists = () => {
		try {
			return process.kill(pid, 0);
		} catch {
			return false;
		}
	};
	for (const start = Date.now(); exists(); ) {
		assert.ok(Date.now() - start < 10_000, `Process ${pid} has not ended.`);
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

describe('process for reading models', () => {
	let dir: string;
	let loader: ModelLoader;
	const file = (name: string) => join(dir, name);
	const write = async (name: string, content: string | Uint8Array) => (await writeFile(file(name), content), file(name));

	before(async () => {
		// Outside the repository, so that the bundle cannot use node_modules by accident.
		dir = await mkdtemp(join(tmpdir(), 'vicinity-3d-'));
		await build({ ...workerTarget, outdir: dir, sourcemap: false, logLevel: 'error' });
		loader = new ModelLoader(file('worker.mjs'));
	});
	after(async () => {
		loader.dispose();
		await rm(dir, { recursive: true, force: true });
	});

	test('reads every mesh format and reports progress', async () => {
		const steps: string[] = [];
		for (const [name, triangles] of [['box-ascii.stl', 12], ['box.obj', 12], ['bracket-coarse.stl', 412]] as const) {
			const { model } = await loader.load(join(FIXTURES, name), { onProgress: (text) => steps.push(text) });
			assert.deepEqual(modelProblems(model), []);
			assert.equal(trianglesOf(model), triangles, name);
		}
		assert.equal(steps.length, 6);
	});

	test('the version covers the file and its companions', async () => {
		const hash = (...parts: (Uint8Array | string)[]) => createHash('sha256').update(Buffer.concat(parts.map((part) => Buffer.from(part)))).digest('hex');
		const box = await fixture('box-ascii.stl');
		assert.equal((await loader.load(join(FIXTURES, 'box-ascii.stl'))).sha256, hash(box));
		const path = await write('hash.stl', 'part.stl');
		for (const part of [box, await fixture('bracket-coarse.stl')]) {
			await write('part.stl', part);
			assert.equal((await loadModel(path, undefined, parseLink)).sha256, hash('part.stl', part));
		}
	});

	test('an error names the files that belong to the model', async (t) => {
		const isComplete = (error: unknown) => {
			assert.ok(error instanceof ModelError);
			assert.equal(error.message, 'The file gone.stl cannot be read.');
			assert.deepEqual(error.companionStates, new Map([['gone.stl', 'gone']]));
			return true;
		};
		await assert.rejects(loadModel(await write('missing.stl', 'gone.stl'), undefined, parseLink), isComplete);
		const script = await write('missing.mjs', "process.on('message', () => process.send({ type: 'failed', text: 'The file gone.stl cannot be read.', companionStates: new Map([['gone.stl', 'gone']]) }));");
		const failing = new ModelLoader(script);
		t.after(() => failing.dispose());
		await assert.rejects(failing.load(''), isComplete);
	});

	test('an error reaches the caller, and the next file works', async () => {
		await assert.rejects(loader.load(file('gone.stl')), /does not exist/);
		await assert.rejects(loader.load(dir + '.txt'), /not supported/);
		await mkdir(file('folder.stl'));
		await assert.rejects(loader.load(file('folder.stl')), /not a regular file/);
		assert.equal(trianglesOf((await loader.load(join(FIXTURES, 'box-ascii.stl'))).model), 12);
	});

	test('every cut-off or random file ends with a result or an error', async () => {
		const jobs: string[] = [];
		for (const name of ['box-ascii.stl', 'bracket-coarse.stl', 'box.obj']) {
			const bytes = await fixture(name);
			for (let part = 1; part < 12; part++) {
				jobs.push(await write(`cut-${part}-${name}`, bytes.subarray(0, Math.floor((bytes.length * part) / 12))));
			}
			const noise = Uint8Array.from(bytes, (value, i) => (i % 97 === 50 ? (value * 31 + i) % 256 : value));
			jobs.push(await write(`noise-${name}`, noise));
		}
		for (const job of jobs) {
			const result = await loader.load(job).catch((error) => error);
			assert.ok(result instanceof ModelError ? result.message.length > 10 : modelProblems(result.model).length === 0, job);
		}
	});

	test('work can be stopped, and two files are read at the same time', async () => {
		const controller = new AbortController();
		const stopped = loader.load(join(FIXTURES, 'bracket-fine.stl'), { signal: controller.signal, onProgress: () => controller.abort() });
		const other = loader.load(join(FIXTURES, 'box-ascii.stl'));
		await assert.rejects(stopped, { name: 'AbortError' });
		assert.equal(trianglesOf((await other).model), 12);
		await assert.rejects(loader.load(join(FIXTURES, 'box-ascii.stl'), { signal: controller.signal }), { name: 'AbortError' });
	});

	test('a crash only ends the other process', { timeout: 30_000 }, async (t) => {
		// Each job is done instead of reading a file.
		const script = await write('crash.mjs', `
			const jobs = {
				memory: () => { for (const all = []; ; ) all.push({}); },
				size: () => 'a'.repeat(1.4e8).split(''),
				crash: () => process.abort(),
				full: () => process.stderr.write('FATAL ERROR: CALL_AND_RETRY_LAST Allocation failed - JavaScript heap out of memory\\n'),
				tooLong: () => process.stderr.write('FATAL ERROR: invalid array length Allocation failed - JavaScript heap out of memory\\n'),
				nonsense: () => process.send({ type: 'loaded', packed: Uint8Array.from([255, 15, 1, 2, 3]) }),
			};
			process.on('message', (job) => jobs[job]());
		`);
		const crashing = new ModelLoader(script);
		t.after(() => crashing.dispose());
		await assert.rejects(crashing.load('memory', { memoryLimit: 64 }), (error) => error instanceof MemoryError && /needs more than 64 MB of memory/.test(error.message));
		for (const [job, message] of [['size', /ended unexpectedly/], ['tooLong', /ended unexpectedly/], ['crash', /ended unexpectedly/], ['nonsense', /cannot be passed on/]] as const) {
			await assert.rejects(crashing.load(job), (error) => error instanceof ModelError && !(error instanceof MemoryError) && message.test(error.message), job);
		}
		// While the system writes a crash report, the process still exists.
		await assert.rejects(crashing.load('full'), MemoryError);
	});

	test('each file can have its own memory limit', async () => {
		for (const memoryLimit of [256, 256, 512]) {
			assert.equal(trianglesOf((await loader.load(join(FIXTURES, 'box-ascii.stl'), { memoryLimit })).model), 12);
		}
	});

	test('a process without work is used again, and ends after a while', async (t) => {
		const script = await write('idle.mjs', "process.on('message', () => process.send({ type: 'failed', text: String(process.pid), companionStates: new Map() }));");
		const idling = new ModelLoader(script, 500);
		t.after(() => idling.dispose());
		const work = () => idling.load('').then(() => 0, (error) => Number(error.message));
		const first = await work();
		assert.ok(first > 0);
		assert.equal(await work(), first);
		await endOf(first);
		assert.notEqual(await work(), first);
	});

	test('a process that is reading ends with the program that started it', async () => {
		const script = await write('busy.mjs', `
			process.on('message', () => {
				process.send({ type: 'progress', text: String(process.pid) }, () => {
					for (const end = Date.now() + 15_000; Date.now() < end; );
				});
			});
		`);
		const program = `
			const { ModelLoader } = await import(${JSON.stringify(new URL('../src/worker/client.ts', import.meta.url).href)});
			void new ModelLoader(${JSON.stringify(script)}).load('', { onProgress: (pid) => {
				console.log(pid);
				process.exit();
			} });
		`;
		const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', program]);
		assert.ok(Number(stdout) > 0, stdout);
		await endOf(Number(stdout));
	});

	test('a loader that is not reading leaves nothing behind, also without being closed', async (t) => {
		const listeners = () => process.listenerCount('exit');
		const before = listeners();
		const unclosed = new ModelLoader(file('worker.mjs'));
		t.after(() => unclosed.dispose());
		assert.equal(listeners(), before);
		const work = [1, 2].map(() => unclosed.load(join(FIXTURES, 'box-ascii.stl')));
		assert.equal(listeners(), before + 1);
		await Promise.all(work);
		assert.equal(listeners(), before);
	});

	test('a closed loader stops its work', async () => {
		const closing = new ModelLoader(file('worker.mjs'));
		const work = closing.load(join(FIXTURES, 'bracket-fine.stl'));
		closing.dispose();
		await assert.rejects(work, /stopped/);
		await assert.rejects(closing.load(join(FIXTURES, 'box-ascii.stl')), /closed/);
	});

	test('a model cannot name files by an absolute path or an address', async () => {
		const load = async (name: string, path: string) => loadModel(await write(name, path), undefined, parseLink);
		await write('secret.stl', await fixture('box-ascii.stl'));
		for (const path of [file('secret.stl'), 'file:secret.stl', '\\\\server\\share\\secret.stl', 'C:\\secret.stl']) {
			await assert.rejects(load('path.stl', path), /secret\.stl cannot be read/);
		}
		await mkdir(file('sub'));
		for (const path of ['../secret.stl', '..\\secret.stl']) {
			assert.equal(trianglesOf((await load('sub/path.stl', path)).model), 12);
		}
	});
});
