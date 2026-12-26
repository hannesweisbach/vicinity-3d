import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
// @ts-expect-error -- plain JavaScript
import { workerTarget } from '../esbuild.mjs';
import { loadModel } from '../src/core/loadModel.ts';
import { ModelError } from '../src/core/parsers/input.ts';
import { ModelLoader } from '../src/worker/client.ts';
import { modelProblems } from './helpers/check-model.ts';
import { fixture, trianglesOf } from './helpers/parse.ts';

const FIXTURES = fileURLToPath(new URL('fixtures/', import.meta.url));

describe('worker for reading models', () => {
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
		for (const [name, triangles] of [['box-ascii.stl', 12], ['box.obj', 12], ['box.glb', 12], ['bracket-coarse.stl', 412]] as const) {
			const { model } = await loader.load(join(FIXTURES, name), { onProgress: (text) => steps.push(text) });
			assert.deepEqual(modelProblems(model), []);
			assert.equal(trianglesOf(model), triangles, name);
		}
		assert.equal(steps.length, 8);
	});

	test('the version covers the file and its companions', async () => {
		const [obj, mtl] = [await fixture('box.obj'), await fixture('box.mtl')];
		const hash = (...parts: Uint8Array[]) => createHash('sha256').update(Buffer.concat(parts)).digest('hex');
		await mkdir(file('hash'));
		await write('hash/box.obj', obj);
		assert.equal((await loader.load(file('hash/box.obj'))).sha256, hash(obj));
		await write('hash/box.mtl', mtl);
		assert.equal((await loader.load(file('hash/box.obj'))).sha256, hash(obj, mtl));
	});

	test('an error reaches the caller, and the next file works', async () => {
		const model = JSON.stringify({
			asset: { version: '2.0' },
			nodes: [{ mesh: 0 }],
			meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
			accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
			bufferViews: [{ buffer: 0, byteLength: 36 }],
			buffers: [{ uri: 'gone.bin', byteLength: 36 }],
		});
		await assert.rejects(loader.load(await write('a.gltf', model)), (error) => {
			assert.ok(error instanceof ModelError);
			assert.match(error.message, /gone.bin/);
			assert.deepEqual(error.companions, ['gone.bin']);
			return true;
		});
		await assert.rejects(loader.load(file('gone.stl')), /does not exist/);
		await assert.rejects(loader.load(dir + '.txt'), /not supported/);
		await mkdir(file('folder.stl'));
		await assert.rejects(loader.load(file('folder.stl')), /not a regular file/);
		assert.equal(trianglesOf((await loader.load(join(FIXTURES, 'box.glb'))).model), 12);
	});

	test('every cut-off or random file ends with a result or an error', async () => {
		const jobs: string[] = [];
		for (const name of ['box-ascii.stl', 'bracket-coarse.stl', 'box.obj', 'box.glb']) {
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
		const other = loader.load(join(FIXTURES, 'box.glb'));
		await assert.rejects(stopped, { name: 'AbortError' });
		assert.equal(trianglesOf((await other).model), 12);
		await assert.rejects(loader.load(join(FIXTURES, 'box.glb'), { signal: controller.signal }), { name: 'AbortError' });
	});

	test('an answer that cannot be decoded is an error', { timeout: 20_000 }, async (t) => {
		// The stack of a worker is larger. The deepest list that it can send is too deep for the receiver.
		const script = await write('deep.mjs', `
			import { parentPort } from 'node:worker_threads';
			parentPort.on('message', () => {
				for (let depth = 200_000; ; depth *= 0.9) {
					let deep = [];
					for (let i = 0; i < depth; i++) deep = [deep];
					try {
						return parentPort.postMessage(deep);
					} catch {}
				}
			});
		`);
		const nested = new ModelLoader(script);
		t.after(() => nested.dispose());
		await assert.rejects(nested.load('any'), (error) => error instanceof ModelError && /cannot be passed on .*nested too deeply/.test(error.message));
	});

	test('a closed loader stops its work', async () => {
		const closing = new ModelLoader(file('worker.mjs'));
		const work = closing.load(join(FIXTURES, 'bracket-fine.stl'));
		closing.dispose();
		await assert.rejects(work, /stopped/);
		await assert.rejects(closing.load(join(FIXTURES, 'box.glb')), /closed/);
	});

	test('a model cannot name files by an absolute path or an address', async () => {
		await cp(join(FIXTURES, 'box.mtl'), file('secret.mtl'));
		for (const path of [file('secret.mtl'), 'file:secret.mtl', '\\\\server\\share\\secret.mtl', 'C:\\secret.mtl']) {
			const { model } = await loadModel(await write('path.obj', `mtllib ${path}\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl orange\nf 1 2 3\n`));
			assert.equal(model.bodies[0]?.color, undefined);
			assert.match(model.warnings.join(), /cannot be read/);
		}
		await mkdir(file('sub'));
		const { model } = await loadModel(await write('sub/path.obj', 'mtllib ..\\secret.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl orange\nf 1 2 3\n'));
		assert.equal(model.bodies[0]?.color, '#ff8000');
	});
});
