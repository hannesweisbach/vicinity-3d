// With real files and folders. A test waits for messages. It only waits for a fixed time to see that nothing happens.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { utimesSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadModel } from '../src/core/loadModel.ts';
import { ModelError } from '../src/core/parsers/input.ts';
import type { ModelHostEnvironment } from '../src/extension/modelHost.ts';
import { memoryLimitOf, patienceFor } from '../src/extension/modelHost.ts';
import type { HostToWebview } from '../src/shared/messages.ts';
import { LARGEST_MEMORY_LIMIT, MemoryError } from '../src/worker/client.ts';
import { startHosts } from './helpers/hosts.ts';
import { fixture, parseLink } from './helpers/parse.ts';

const fixturePath = (name: string) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));

describe('an open model file', { concurrency: true, timeout: 60_000 }, () => {
	let hosts: Awaited<ReturnType<typeof startHosts>>;
	before(async () => {
		hosts = await startHosts();
	});
	after(() => hosts.stop());

	/** Creates `folder/name` and opens it. */
	async function open(path: string, content?: Uint8Array | string, changes?: Partial<ModelHostEnvironment>) {
		const file = join(hosts.dir, path);
		await mkdir(dirname(file), { recursive: true });
		if (content !== undefined) {
			await writeFile(file, content);
		}
		const host = hosts.open(file, changes);
		const messages: HostToWebview[] = [];
		const waiting = new Set<() => void>();
		host.subscribe((message) => {
			messages.push(message);
			waiting.forEach((check) => check());
		});
		/** The next message of this type that was not returned yet and passes the test. Older ones are dropped. */
		const next = <Type extends HostToWebview['type']>(type: Type, isWanted: (message: Extract<HostToWebview, { type: Type }>) => boolean = () => true) =>
			new Promise<Extract<HostToWebview, { type: Type }>>((resolve, reject) => {
				const timeout = setTimeout(() => reject(new Error(`No ${type} arrived. Last: ${JSON.stringify(messages.at(-1))?.slice(0, 200)}`)), 15_000);
				const check = () => {
					const index = messages.findIndex((message) => message.type === type && isWanted(message as never));
					if (index >= 0) {
						const [message] = messages.splice(0, index + 1).slice(-1);
						waiting.delete(check);
						clearTimeout(timeout);
						resolve(message as never);
					}
				};
				waiting.add(check);
				check();
			});
		/** A new version whose size along X is as given. */
		const width = (value: number) => next('model', ({ model }) => Math.abs(model.bounds.max[0] - model.bounds.min[0] - value) < 1e-3);
		return { file, host, next, width };
	}

	test('is loaded again when it is overwritten', async () => {
		const { file, host, width } = await open('overwrite/a.stl', await fixture('box-ascii.stl'));
		const { sha256 } = await width(40);
		await writeFile(file, await fixture('bracket-coarse.stl'));
		assert.notEqual((await width(80)).sha256, sha256);
		await writeFile(file, await fixture('box-ascii.stl'));
		assert.equal((await width(40)).sha256, sha256);
		assert.equal(host.loaded?.sha256, sha256);
	});

	test('keeps the last good model while a file is only half written', async () => {
		const { file, host, next, width } = await open('half/a.stl', await fixture('box-ascii.stl'));
		const { sha256 } = await width(40);
		const complete = await fixture('bracket-coarse.stl');
		await writeFile(file, complete.subarray(0, complete.length / 2));
		const problem = await next('problem');
		assert.equal(problem.action, 'Try again');
		assert.ok(problem.text.length > 20, problem.text);
		assert.equal(host.loaded?.sha256, sha256);
		// A webview that opens now gets the model first and then the problem.
		const types: string[] = [];
		host.subscribe(({ type }) => types.push(type))();
		assert.deepEqual(types, ['model', 'problem']);
		await writeFile(file, complete);
		await width(80);
		host.subscribe(({ type }) => types.push(type))();
		assert.deepEqual(types.slice(2), ['model']);
	});

	test('keeps a complete model when the new version may be cut off, unless the user wants to see it', async () => {
		const complete = new TextDecoder().decode(await fixture('box-ascii.stl'));
		const facets = complete.split(/(?<=endfacet\r?\n)/);
		const cutOff = facets.slice(0, 5).join('');
		const { file, host, next, width } = await open('between-facets/a.stl', complete);
		const { sha256 } = await width(40);
		await writeFile(file, cutOff);
		assert.equal((await next('problem')).action, 'Show anyway');
		assert.equal(host.loaded?.sha256, sha256);
		await writeFile(file, complete);
		assert.equal((await next('model')).sha256, sha256);

		await writeFile(file, cutOff);
		await next('problem');
		host.reload();
		assert.equal((await next('model')).model.shapes[0]?.indices.length, 5 * 3);
		// Some programs never write the last line. Their next version needs no click.
		await writeFile(file, facets.slice(0, 7).join(''));
		assert.equal((await next('model')).model.shapes[0]?.indices.length, 7 * 3);
	});

	test('may be cut off until it is shown, once the user has agreed', async () => {
		const facets = new TextDecoder().decode(await fixture('box-ascii.stl')).split(/(?<=endfacet\r?\n)/);
		const saveFacets = (count: number) => writeFile(file, facets.slice(0, count).join(''));
		let isAccepted = false;
		const { file, host, next, width } = await open('changes-again/a.stl', facets.join(''), {
			load: async (path, { onProgress, signal }) => {
				if (isAccepted) {
					// The program writes the next part while the version before is still being read.
					isAccepted = false;
					await saveFacets(7);
					await once(signal ?? assert.fail(), 'abort');
				}
				return loadModel(path, onProgress);
			},
		});
		await width(40);
		await saveFacets(5);
		assert.equal((await next('problem')).action, 'Show anyway');
		isAccepted = true;
		host.reload();
		await next('progress', ({ text }) => text === 'The file is changing');
		assert.equal((await next('model')).model.shapes[0]?.indices.length, 7 * 3);
		// The agreement is used up.
		await writeFile(file, facets.join(''));
		await next('model');
		await saveFacets(5);
		await next('problem');
	});

	test('is loaded again when only the content is different, not the size or the date', async () => {
		const text = new TextDecoder().decode(await fixture('box-ascii.stl'));
		const file = join(hosts.dir, 'same-date', 'a.stl');
		const save = (content: string) => {
			writeFileSync(file, content);
			utimesSync(file, 1_700_000_000, 1_700_000_000);
		};
		await mkdir(dirname(file));
		save(text);
		const { width } = await open('same-date/a.stl');
		await width(40);
		save(text.replaceAll('4.000000000000e+01', '5.000000000000e+01'));
		await width(50);
	});

	test('is found again after it was deleted, replaced or its folder was created anew', async () => {
		const { file, next, width } = await open('delete/out/a.stl', await fixture('box-ascii.stl'));
		await width(40);
		await rm(file);
		assert.match((await next('problem')).text, /does not exist/);
		await copyFile(fixturePath('bracket-coarse.stl'), file);
		await width(80);

		// How many programs save: write another file, then rename it.
		await copyFile(fixturePath('box-ascii.stl'), `${file}.tmp`);
		await rename(`${file}.tmp`, file);
		await width(40);

		// How build scripts clean up.
		await rm(dirname(file), { recursive: true });
		assert.match((await next('problem')).text, /does not exist/);
		await mkdir(dirname(file));
		await copyFile(fixturePath('bracket-coarse.stl'), file);
		await width(80);
		await copyFile(fixturePath('box-ascii.stl'), file);
		await width(40);
	});

	test('can be missing at first', async () => {
		const { file, next, width } = await open('late/a.stl');
		await next('problem');
		await copyFile(fixturePath('box-ascii.stl'), file);
		await width(40);
	});

	test('changes with the files that belong to it, also if they were missing', async () => {
		const load: ModelHostEnvironment['load'] = (path, { onProgress }) => loadModel(path, onProgress, parseLink);
		const { file, next, width } = await open('companions/a.stl', 'parts/box.stl', { load });
		assert.match((await next('problem')).text, /box\.stl cannot be read/);
		const part = join(dirname(file), 'parts', 'box.stl');
		await mkdir(dirname(part));
		await copyFile(fixturePath('box-ascii.stl'), part);
		await width(40);
		await copyFile(fixturePath('bracket-coarse.stl'), part);
		await width(80);
	});

	test('is loaded again when a file that belongs to it changes during the first loading', async () => {
		let part = '';
		const load: ModelHostEnvironment['load'] = async (path, { onProgress }) => {
			const loaded = await loadModel(path, onProgress, parseLink);
			if (loaded.model.bounds.max[0] - loaded.model.bounds.min[0] < 50) {
				await copyFile(fixturePath('bracket-coarse.stl'), part);
			}
			return loaded;
		};
		part = join(hosts.dir, 'early', 'box.stl');
		await mkdir(dirname(part));
		await copyFile(fixturePath('box-ascii.stl'), part);
		const { width } = await open('early/a.stl', 'box.stl', { load });
		await width(80);
	});

	test('is loaded again without a change if it was locked for a moment', async () => {
		let attempts = 0;
		const load: ModelHostEnvironment['load'] = async (path, { onProgress }) => {
			if (attempts++ === 0) {
				throw Object.assign(new ModelError('Another program is using this file.'), { isLocked: true });
			}
			return loadModel(path, onProgress);
		};
		const { next, width } = await open('busy/a.stl', await fixture('box-ascii.stl'), { load });
		await next('problem');
		await width(40);
	});

	test('is loaded again when another program unlocks it', { skip: process.platform !== 'win32' && 'only Windows locks files for reading' }, async (t) => {
		const { file, host, next, width } = await open('locked/a.stl', await fixture('box-ascii.stl'));
		await width(40);
		const script = "$f = [IO.File]::Open($env:LOCKED, 'Open', 'Read', 'None'); [Console]::Out.WriteLine('locked'); [void][Console]::In.ReadLine(); $f.Close()";
		const other = spawn('powershell', ['-NoProfile', '-Command', script], { env: { ...process.env, LOCKED: file }, stdio: ['pipe', 'pipe', 'inherit'] });
		t.after(() => other.kill());
		await once(other.stdout, 'data');
		host.reload();
		assert.match((await next('problem')).text, /Another program is using this file/);
		other.stdin.end('\n');
		await width(40);
	});

	test('is followed through a link', { skip: process.platform === 'win32' && 'links need special rights on Windows' }, async () => {
		const target = join(hosts.dir, 'links', 'build', 'a.stl');
		await mkdir(dirname(target), { recursive: true });
		await copyFile(fixturePath('box-ascii.stl'), target);
		await symlink(target, join(hosts.dir, 'links', 'a.stl'));
		const { width } = await open('links/a.stl');
		await width(40);
		await copyFile(fixturePath('bracket-coarse.stl'), target);
		await width(80);
	});

	test('is only loaded with the consent of the user if it is very large', async () => {
		const { file, host, next, width } = await open('large/a.stl', '');
		await next('problem', ({ text }) => /empty/.test(text));
		await truncate(file, 301e6);
		const question = await next('problem', ({ text }) => /301 MB/.test(text));
		assert.equal(question.action, 'Load anyway');
		host.reload();
		await next('problem', ({ text, action }) => !/MB/.test(text) && action === 'Try again');
		await writeFile(file, await fixture('box-ascii.stl'));
		await width(40);
	});

	test('can be stopped if it takes unusually long', async () => {
		const { file, host, next, width } = await open('slow/a.stl', await fixture('box-ascii.stl'), { patience: () => 200, load: hosts.slowAtFirst(2) });
		const slow = await next('progress', ({ action }) => action === 'Stop');
		assert.match(slow.text, /unusually long/);
		// A webview that opens now gets the button as well.
		const current = () => {
			const messages: HostToWebview[] = [];
			host.subscribe((message) => messages.push(message))();
			return messages;
		};
		assert.deepEqual(current(), [slow]);
		host.stopLoading();
		assert.deepEqual(await next('problem'), { type: 'problem', text: 'Loading was stopped.', action: 'Try again' });
		// While it is loading again, the old message and its button are gone.
		host.reload();
		assert.deepEqual(current(), [{ type: 'progress', text: 'Reading the file' }]);
		host.stopLoading();
		await next('problem');
		await writeFile(file, await fixture('bracket-coarse.stl'));
		await width(80);
		// Too late: nothing is loading any more.
		host.stopLoading();
		assert.deepEqual(current().map(({ type }) => type), ['model']);
	});

	test('is loaded with more memory if the user allows it', async () => {
		const limits: (number | undefined)[] = [];
		const failing: Partial<ModelHostEnvironment> = {
			memoryLimit: () => 1024,
			load: (_file, { memoryLimit }) => {
				limits.push(memoryLimit);
				return Promise.reject(new MemoryError('Too little memory.'));
			},
		};
		const { file, host, next } = await open('memory/a.stl', await fixture('box-ascii.stl'), failing);
		assert.deepEqual(await next('problem'), { type: 'problem', text: 'Too little memory.', action: 'Allow 4 GB' });
		// Only the user allows more, not a new version of the file.
		await writeFile(file, await fixture('bracket-coarse.stl'));
		await next('problem', ({ action }) => action === 'Allow 4 GB' && limits.length > 1);
		host.reload();
		// There is no more to allow.
		await next('problem', ({ action }) => action === 'Try again');
		assert.deepEqual([...new Set(limits)], [1024, LARGEST_MEMORY_LIMIT]);
	});

	test('is shown as soon as it is ready, also if it takes unusually long', async () => {
		const { next, width } = await open('late-but-good/a.stl', await fixture('box-ascii.stl'), { patience: () => 0 });
		await next('progress', ({ action }) => action === 'Stop');
		await width(40);
	});

	test('has more time if it is large', () => {
		assert.deepEqual([0, 20e6, 100e6].map(patienceFor), [10_000, 20_000, 60_000]);
	});

	test('has a memory limit, whatever the setting says', () => {
		assert.deepEqual([0.5, 2, 3.3, 4].map(memoryLimitOf), [512, 2048, 3379, 4096]);
		assert.deepEqual([0, -1, 64].map(memoryLimitOf), [512, 512, 4096]);
		assert.deepEqual(['4 GB', null, undefined].map(memoryLimitOf), [2048, 2048, 2048]);
	});

	test('is only looked at while somebody listens', async () => {
		const { file, host, width } = await open('hidden/a.stl', await fixture('box-ascii.stl'));
		const { sha256 } = await width(40);
		host.dispose();
		await writeFile(file, await fixture('bracket-coarse.stl'));
		await new Promise((resolve) => setTimeout(resolve, 800));
		assert.equal(host.loaded?.sha256, sha256);

		// As in a tab that is hidden for a while.
		const hidden = hosts.open(file);
		const version = (isWanted: (sha256: string) => boolean) => new Promise<string>((resolve) => {
			const stop = hidden.subscribe((message) => {
				if (message.type === 'model' && isWanted(message.sha256)) {
					setImmediate(() => (stop(), resolve(message.sha256)));
				}
			});
		});
		const changed = await version(() => true);
		assert.notEqual(changed, sha256);
		await writeFile(file, await fixture('box-ascii.stl'));
		await new Promise((resolve) => setTimeout(resolve, 800));
		assert.equal(hidden.loaded?.sha256, changed);
		assert.equal(await version((value) => value !== changed), sha256);
	});
});
