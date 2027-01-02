// The page of an editor tab in a real browser, connected to a real host that reads real
// files. Only VS Code itself is replaced: it delivers the messages and keeps the state.
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { build } from 'esbuild';
import type { Browser, Page } from 'playwright-core';
// @ts-expect-error -- plain JavaScript
import { webviewTarget } from '../esbuild.mjs';
import { webviewHtml } from '../src/extension/html.ts';
import type { ModelHost } from '../src/extension/modelHost.ts';
import type { HostToWebview, WebviewToHost } from '../src/shared/messages.ts';
import type { Camera } from '../src/shared/notesFile.ts';
import { startBrowser } from './helpers/browser.ts';
import { startHosts } from './helpers/hosts.ts';
import { fixture } from './helpers/parse.ts';

const ADDRESS = 'http://webview.test';

interface SavedState {
	camera: Camera;
	options: Record<string, boolean>;
}

/** Like VS Code: JSON, and the buffers of typed arrays beside it. */
const pack = (message: HostToWebview) =>
	JSON.stringify(message, (_, value) => (ArrayBuffer.isView(value) ? { typedArray: value.constructor.name, base64: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64') } : value));

const VS_CODE = `
	window.receive = (text) => window.postMessage(JSON.parse(text, (_, value) => {
		if (!value?.typedArray) return value;
		return new window[value.typedArray](Uint8Array.from(atob(value.base64), (letter) => letter.charCodeAt(0)).buffer);
	}));
	window.acquireVsCodeApi = () => ({ postMessage: (message) => void send(message), getState: () => (SAVED), setState: (state) => void save(state) });`;

describe('editor tab', { concurrency: 4, timeout: 90_000 }, () => {
	let browser: Browser;
	let hosts: Awaited<ReturnType<typeof startHosts>>;
	const assets = new Map<string, string>();

	before(async () => {
		const [bundle, theme] = await Promise.all([
			build({ ...webviewTarget, write: false, sourcemap: false, logLevel: 'error' }),
			readFile(new URL('../webview/dev/theme.css', import.meta.url), 'utf8'),
		]);
		for (const { path, text } of bundle.outputFiles ?? []) {
			assets.set(path.replace(/^.*[/\\]/, '/'), path.endsWith('.css') ? theme + text : text);
		}
		// One after the other, so that the first is stopped if the second fails to start.
		hosts = await startHosts();
		browser = await startBrowser();
	});
	after(async () => {
		await browser?.close();
		await hosts?.stop();
	});

	/** Shows a host in a new page. `tab` plays the part of VS Code. */
	async function show(host: ModelHost, { saved, before = '' }: { saved?: SavedState; before?: string } = {}) {
		const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
		page.setDefaultTimeout(15_000);
		const tab = { page, saved, sent: [] as WebviewToHost[], errors: [] as string[], close: async () => (stop(), await page.close()) };
		let stop = () => {};
		page.on('pageerror', (error) => tab.errors.push(String(error)));
		page.on('console', (message) => message.type() === 'error' && tab.errors.push(message.text()));
		await page.exposeFunction('save', (state: SavedState) => void (tab.saved = state));
		await page.exposeFunction('send', (message: WebviewToHost) => {
			tab.sent.push(message);
			if (message.type === 'ready') {
				stop = host.subscribe((answer) => void page.evaluate(`receive(${JSON.stringify(pack(answer))})`).catch(() => {}));
			} else if (message.type === 'reload') {
				host.reload();
			} else if (message.type === 'stop') {
				host.stopLoading();
			}
		});
		await page.addInitScript(`${VS_CODE.replace('SAVED', JSON.stringify(saved) ?? 'undefined')}\n${before}`);
		const html = webviewHtml({ cspSource: ADDRESS, scriptUri: `${ADDRESS}/main.js`, styleUri: `${ADDRESS}/style.css`, nonce: 'test', title: 'a.stl' });
		await page.route(`${ADDRESS}/**`, (route) => {
			const path = new URL(route.request().url()).pathname;
			const contentType = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
			return route.fulfill({ contentType, body: assets.get(path) ?? html });
		});
		await page.goto(`${ADDRESS}/`);
		return tab;
	}
	async function open(path: string, content: Uint8Array | string) {
		const file = join(hosts.dir, path);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, content);
		const host = hosts.open(file);
		return { file, host, tab: await show(host) };
	}
	/** Waits until a model of this size is shown. */
	const hasSize = ({ page, errors }: { page: Page; errors: string[] }, size: string) =>
		page.locator('.viewer-status', { hasText: `Size ${size}` }).waitFor().catch((error) => assert.fail(`${error}\n${errors.join('\n')}`));
	const key = async ({ page }: { page: Page }, ...names: string[]) => {
		for (const name of names) {
			await page.keyboard.press(name);
		}
	};
	/** The state is saved with the next picture. */
	async function savedAfter(tab: { page: Page; saved?: SavedState }, isWanted: (state: SavedState) => boolean): Promise<SavedState> {
		for (let i = 0; i < 100; i++) {
			if (tab.saved && isWanted(tab.saved)) {
				return tab.saved;
			}
			await tab.page.waitForTimeout(50);
		}
		throw new Error(`The state is ${JSON.stringify(tab.saved)}`);
	}

	test('overwriting the file updates the view and keeps the camera', async () => {
		const { file, tab } = await open('overwrite/a.stl', await fixture('box-ascii.stl'));
		await hasSize(tab, '40 × 20 × 10');
		await key(tab, '4', 'ArrowLeft', '+', 'g');
		const { camera } = await savedAfter(tab, ({ options }) => options['grid'] === false);
		await writeFile(file, await fixture('bracket-coarse.stl'));
		await hasSize(tab, '80 × 60 × 58');
		await tab.page.waitForTimeout(200);
		assert.deepEqual(tab.saved?.camera, camera);
		assert.equal(tab.saved?.options['grid'], false);
		assert.deepEqual(tab.errors, []);
	});

	test('a half-written file shows a banner above the last good model', async () => {
		const { file, tab } = await open('half/a.stl', await fixture('box-ascii.stl'));
		await hasSize(tab, '40 × 20 × 10');
		const complete = await fixture('bracket-coarse.stl');
		await writeFile(file, complete.subarray(0, complete.length / 2));
		const banner = tab.page.getByRole('alert');
		await banner.waitFor();
		assert.match(await banner.innerText(), /You still see the last good version\./);
		// The button goes away soon, and the focus must not go with it.
		await banner.getByRole('button').click();
		assert.equal(await tab.page.evaluate('document.activeElement.tagName'), 'CANVAS');
		await hasSize(tab, '40 × 20 × 10');
		await writeFile(file, complete);
		await hasSize(tab, '80 × 60 × 58');
		await banner.waitFor({ state: 'detached' });
	});

	test('a file without a model says why, and the button tries again', async () => {
		const { file, tab } = await open('missing/a.stl', await fixture('box-ascii.stl'));
		await rm(file);
		await tab.close();
		const other = await show(hosts.open(file));
		const banner = other.page.getByRole('alert');
		assert.match(await banner.innerText(), /^The file does not exist\.\s*Try again$/);
		assert.equal(await other.page.getByText('Loading').count(), 0);
		await banner.getByRole('button').click();
		await banner.waitFor();
		assert.deepEqual(other.sent, [{ type: 'ready' }, { type: 'reload' }]);
		await writeFile(file, await fixture('box-ascii.stl'));
		await hasSize(other, '40 × 20 × 10');
	});

	test('loading that takes unusually long can be stopped', async () => {
		const file = join(hosts.dir, 'slow.stl');
		await writeFile(file, await fixture('box-ascii.stl'));
		const tab = await show(hosts.open(file, { patience: () => 200, load: hosts.slowAtFirst(2) }));
		const progress = tab.page.getByRole('status').filter({ hasText: 'unusually long' });
		const problem = tab.page.getByRole('alert');
		await progress.getByRole('button', { name: 'Stop' }).click();
		assert.match(await problem.innerText(), /^Loading was stopped\.\s*Try again$/);
		await progress.waitFor({ state: 'detached' });
		await problem.getByRole('button').click();
		await progress.waitFor();
		assert.equal(await problem.count(), 0);
		await progress.getByRole('button', { name: 'Stop' }).click();
		await problem.waitFor();
		await writeFile(file, await fixture('bracket-coarse.stl'));
		await hasSize(tab, '80 × 60 × 58');
		assert.deepEqual(tab.errors, []);
	});

	test('a tab that was hidden shows the same view of the newest version', async () => {
		const { file, host, tab } = await open('hidden/a.stl', await fixture('box-ascii.stl'));
		await hasSize(tab, '40 × 20 × 10');
		await key(tab, '5', 'ArrowUp', 'p', 'w', 'a');
		const saved = await savedAfter(tab, ({ options }) => options['axes'] === false);
		assert.equal(saved.camera.projection, 'orthographic');
		await tab.close();
		await writeFile(file, await fixture('bracket-coarse.stl'));
		// The state can come from an older version that did not have every option.
		const { edges: _, ...options } = saved.options;
		const again = await show(host, { saved: { ...saved, options } });
		await hasSize(again, '80 × 60 × 58');
		await again.page.waitForTimeout(200);
		assert.deepEqual(again.saved?.options, { perspective: false, grid: true, axes: false, edges: true, wireframe: true });
		for (const name of ['position', 'target', 'up'] as const) {
			again.saved.camera[name].forEach((value, i) => assert.ok(Math.abs(value - (saved.camera[name][i] ?? NaN)) < 1e-9, name));
		}
	});

	test('what was left out of the model can be read', async () => {
		const text = new TextDecoder().decode(await fixture('box-ascii.stl'));
		const { tab } = await open('remarks/a.stl', text.replace('endfacet', 'endfacet\nremark'));
		const remarks = tab.page.locator('.notice-warnings');
		await remarks.getByText('1 remark about this file').click();
		assert.match(await remarks.getByRole('listitem').innerText(), /not understood/);
	});

	test('a first model that cannot be drawn does not count as shown', async () => {
		const { file, host, tab } = await open('undrawable/a.stl', await fixture('box-ascii.stl'));
		await hasSize(tab, '40 × 20 × 10');
		await key(tab, '5', 'ArrowUp', '+');
		await tab.page.waitForTimeout(200);
		const saved = tab.saved ?? assert.fail();
		await tab.close();
		const again = await show(host, { saved, before: `{
			const original = window.getComputedStyle;
			window.isBroken = true;
			window.getComputedStyle = (...args) => { if (isBroken) throw new Error('test'); return original(...args); };
		}` });
		const banner = again.page.getByRole('alert');
		await banner.getByText('The model cannot be drawn').waitFor();
		await rm(file);
		await banner.getByText('The file does not exist').waitFor();
		assert.doesNotMatch(await banner.innerText(), /last good version/);
		await again.page.evaluate('isBroken = false');
		await writeFile(file, await fixture('box-ascii.stl'));
		await hasSize(again, '40 × 20 × 10');
		await again.page.waitForTimeout(200);
		for (const [i, value] of saved.camera.position.entries()) {
			assert.ok(Math.abs(value - (again.saved?.camera.position[i] ?? NaN)) < 1e-9, JSON.stringify([saved, again.saved]));
		}
	});

	test('a computer without 3D graphics gets a reason', async () => {
		const file = join(hosts.dir, 'b.stl');
		await writeFile(file, await fixture('box-ascii.stl'));
		const { page } = await show(hosts.open(file), { before: 'HTMLCanvasElement.prototype.getContext = () => null;' });
		assert.match(await page.getByRole('alert').innerText(), /^This computer cannot draw 3D graphics/);
	});
});
