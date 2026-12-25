// The viewer in a real browser, on the development page. Everything is done the way a
// user does it: with buttons, keys and the mouse.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
// @ts-expect-error -- plain JavaScript
import { startDevPage } from '../scripts/dev-page.mjs';
import type { Vec3 } from '../src/core/model.ts';
import type { Camera } from '../src/shared/notesFile.ts';
import { startBrowser } from './helpers/browser.ts';

// Small, because the pictures are drawn without a graphics card.
const [WIDTH, HEIGHT] = [600, 400];

/** Colours of the sides on the development page: which of red, green and blue shine. */
const SIDES = {
	front: [1, 0, 0],
	right: [0, 1, 0],
	back: [0, 1, 1],
	left: [1, 0, 1],
	bottom: [1, 1, 0],
	top: [0, 0, 1],
} as const;

type Side = keyof typeof SIDES;

const sum = (a: Vec3, b: Vec3, factor: number): Vec3 => [a[0] + b[0] * factor, a[1] + b[1] * factor, a[2] + b[2] * factor];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where a world point appears, in parts of the width and height of the picture. */
function placeOf({ position, target, up, projection, height }: Camera, point: Vec3): [number, number] {
	const toViewer = sum(position, target, -1);
	const distance = Math.hypot(...toViewer);
	const back = sum([0, 0, 0], toViewer, 1 / distance);
	const right: Vec3 = [up[1] * back[2] - up[2] * back[1], up[2] * back[0] - up[0] * back[2], up[0] * back[1] - up[1] * back[0]];
	const offset = sum(point, target, -1);
	const visible = projection === 'perspective' ? (height * (distance - dot(offset, back))) / distance : height;
	return [0.5 + dot(offset, right) / visible / (WIDTH / HEIGHT), 0.5 - dot(offset, up) / visible];
}

/** How different two colours look, on a scale where black and white are 100 apart and 1 is hardly visible (OKLab). */
function difference(a: number[], b: number[]): number {
	const lab = (color: number[]) => {
		const [red = 0, green = 0, blue = 0] = color.map((value) => (value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
		const l = Math.cbrt(0.4122 * red + 0.5363 * green + 0.0515 * blue);
		const m = Math.cbrt(0.2119 * red + 0.6807 * green + 0.1074 * blue);
		const s = Math.cbrt(0.0883 * red + 0.2817 * green + 0.63 * blue);
		return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
	};
	const [first, second] = [lab(a), lab(b)];
	return 100 * Math.hypot(...first.map((value, i) => value - (second[i] ?? 0)));
}

describe('viewer in the browser', { concurrency: 4 }, () => {
	let browser: Browser;
	let server: { url: string; stop(): Promise<void> };

	before(async () => {
		[browser, server] = await Promise.all([startBrowser(), startDevPage()]);
	});
	after(async () => {
		await browser?.close();
		await server?.stop();
	});

	async function open(model: string): Promise<Page> {
		// Each page has its own window. In a tab behind another one, a turn of the wheel can take seconds.
		// German, because its decimal comma has caused a mistake before.
		const page = await browser.newPage({ locale: 'de-DE', viewport: { width: WIDTH, height: HEIGHT } });
		page.setDefaultTimeout(20_000);
		page.on('pageerror', (error) => assert.fail(error));
		await page.goto(`${server.url}?model=${model}`);
		await page.waitForFunction('window.viewer');
		return page;
	}
	const cameraOf = (page: Page) => page.evaluate<Camera>('viewer.camera');
	const button = (page: Page, name: string) => page.getByRole('toolbar').getByRole('button', { name, exact: true });
	/** Much faster than a click with the mouse, which other tests check. */
	const press = (page: Page, name: string) => page.evaluate(`[...document.querySelectorAll('.toolbar button')].find((button) => button.textContent === '${name}').click()`);
	const pixels = (page: Page, places: number[][]) => page.evaluate<number[][]>(`pixels(${JSON.stringify(places)})`);

	/** The sides of the box that are seen at some places, given as parts of the width and height. */
	async function sidesAt(page: Page, places: number[][]): Promise<(Side | undefined)[]> {
		return (await pixels(page, places)).map((color) => {
			const brightest = Math.max(...color.slice(0, 3));
			const shines = color.slice(0, 3).map((value) => (value > brightest / 3 ? 1 : 0));
			const isDrawn = color[3] === 255 && brightest > 40;
			return isDrawn ? (Object.keys(SIDES) as Side[]).find((side) => SIDES[side].join() === shines.join()) : undefined;
		});
	}
	/** Beside the middle, where no line of the grid or the axes is. */
	const sideInFront = async (page: Page) => (await sidesAt(page, [[0.513, 0.517]]))[0];

	/** Whether anything is drawn within one pixel of a world point. */
	async function isDrawnAt(page: Page, point: Vec3): Promise<boolean> {
		const [x, y] = placeOf(await cameraOf(page), point);
		const around = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [x + dx / WIDTH, y + dy / HEIGHT]));
		return (await pixels(page, around)).some((color) => (color[3] ?? 0) > 0);
	}

	for (const model of ['box', 'box-y']) {
		test(`every view shows its side: ${model === 'box' ? 'Z up' : 'Y up'}`, async () => {
			const page = await open(model);
			const keys: Record<Side, string> = { top: '2', bottom: '3', front: '4', back: '5', left: '6', right: '7' };
			for (const side of Object.keys(SIDES) as Side[]) {
				await press(page, 'Iso');
				const camera = await cameraOf(page);
				// Points on three sides of the box, away from its edges.
				const points: Vec3[] = model === 'box' ? [[21, 0, 4], [40, 9, 4], [21, 9, 10]] : [[21, 9, 10], [40, 9, 4], [21, 20, 4]];
				assert.deepEqual(await sidesAt(page, points.map((point) => placeOf(camera, point))), ['front', 'right', 'top']);
				await press(page, side[0]?.toUpperCase() + side.slice(1));
				assert.equal(await sideInFront(page), side, `button ${side}`);
				await page.keyboard.press('1');
				await page.keyboard.press(keys[side]);
				assert.equal(await sideInFront(page), side, `key ${keys[side]}`);
			}
		});
	}

	test('the view cube turns with the model, and its sides can be clicked', async () => {
		const page = await open('box');
		const cube = (side: Side) => page.locator('.view-cube').getByRole('button', { name: `View from the ${side}` });
		// Each side can only be clicked from a view that shows it.
		const route: [from: string, side: Side][] = [['1', 'right'], ['1', 'top'], ['1', 'front'], ['2', 'top']];
		for (const [from, side] of route) {
			await page.keyboard.press(from);
			await cube(side).click();
			assert.equal(await sideInFront(page), side);
		}
		// From the back, left and below.
		await page.evaluate('viewer.moveCamera((camera) => Object.assign(camera, { azimuth: -135, elevation: -30 }))');
		const camera = await cameraOf(page);
		for (const side of ['back', 'left', 'bottom'] as const) {
			await page.evaluate(`viewer.camera = ${JSON.stringify(camera)}; viewer.render()`);
			await cube(side).click();
			assert.equal(await sideInFront(page), side);
		}
	});

	test('grid, axes, wireframe and projection can be switched', async () => {
		const page = await open('box');
		await button(page, 'Perspective').click();
		assert.equal((await cameraOf(page)).projection, 'orthographic');
		await button(page, 'Top').click();
		await page.keyboard.press('-');
		await page.keyboard.press('-');
		// A line of the grid beside the box, the end of the X axis beyond the grid, and the top of the box.
		const places = { Grid: [-2, 9, 0], Axes: [45, 0, 0], Wireframe: [21, 9, 10] } as const;
		const isDrawn = (name: keyof typeof places) => isDrawnAt(page, places[name]);
		assert.deepEqual([await isDrawn('Grid'), await isDrawn('Axes')], [true, true]);
		for (const [name, key] of [['Grid', 'g'], ['Axes', 'a']] as const) {
			await button(page, name).click();
			assert.equal(await isDrawn(name), false, `${name} off`);
			assert.equal(await button(page, name).getAttribute('aria-pressed'), 'false');
			await page.keyboard.press(key);
			assert.equal(await isDrawn(name), true, `${name} on`);
			assert.equal(await button(page, name).getAttribute('aria-pressed'), 'true');
			await page.keyboard.press(key);
		}
		await button(page, 'Wireframe').click();
		assert.equal(await isDrawn('Wireframe'), false);
		assert.equal(await isDrawnAt(page, [20, 20, 10]), true, 'the edges stay');
		await page.keyboard.press('w');
		assert.equal(await isDrawn('Wireframe'), true);
		await page.keyboard.press('p');
		assert.equal((await cameraOf(page)).projection, 'perspective');
	});

	test('faces with different directions have different shades', async () => {
		const page = await open('bracket-fine.stl');
		await page.keyboard.press('e');
		// One point on each face, where no other part hides it.
		const points = {
			front: [12, -30, 3], back: [15, 30, 45], top: [12, -22, 8], bottom: [12, -22, 0],
			left: [-40, -10, 4], right: [40, -10, 4], slope: [30, 9.5, 20.5], crest: [15, 26, 58],
		} satisfies Record<string, Vec3>;
		const views: [turn: [number, number], visible: (keyof typeof points)[]][] = [
			[[0, 0], ['front', 'top', 'right', 'slope']],
			[[-90, 0], ['front', 'top', 'left', 'slope']],
			[[-45, 20], ['front', 'top', 'slope']],
			[[110, 0], ['back', 'crest', 'right']],
			[[0, -75], ['front', 'bottom', 'right']],
			[[180, -75], ['back', 'bottom', 'left']],
		];
		for (const [turn, visible] of views) {
			await page.keyboard.press('1');
			await page.evaluate(`viewer.moveCamera((camera) => camera.orbit(${turn}))`);
			const camera = await cameraOf(page);
			const colors = await pixels(page, visible.map((name) => placeOf(camera, points[name])));
			colors.forEach((color, i) => {
				assert.equal(color[3], 255, `${visible[i]} is drawn`);
				colors.slice(0, i).forEach((other, k) => {
					const distance = difference(color, other);
					assert.ok(distance > 4, `${visible[i]} and ${visible[k]} look the same after a turn of ${turn}: ${distance.toFixed(1)}`);
				});
			});
		}
	});

	test('outlines separate the faces of a mesh and can be switched off', async () => {
		const page = await open('bracket-fine.stl');
		await page.keyboard.press('g');
		await page.keyboard.press('a');
		// Between the slope of a gusset and its side, and in the middle of the base.
		const [edge, plain]: Vec3[] = [[33, 9.5, 20.5], [12, -22, 8]];
		const brightness = async (point: Vec3) => {
			const [x, y] = placeOf(await cameraOf(page), point);
			const around = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [x + dx / WIDTH, y + dy / HEIGHT]));
			return Math.min(...(await pixels(page, around)).map((color) => Math.max(...color.slice(0, 3))));
		};
		assert.ok((await brightness(edge as Vec3)) < 60);
		assert.ok((await brightness(plain as Vec3)) > 100);
		await button(page, 'Edges').click();
		assert.ok((await brightness(edge as Vec3)) > 80);
		// In a wireframe they are bright, because the background is dark.
		await page.keyboard.press('w');
		const [x, y] = placeOf(await cameraOf(page), edge as Vec3);
		const around = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [x + dx / WIDTH, y + dy / HEIGHT]));
		assert.ok((await pixels(page, around)).some((color) => Math.max(...color.slice(0, 3)) > 150));
	});

	test('mouse and keyboard move the camera', async () => {
		const page = await open('box');
		const drag = async (dx: number, dy: number, options: { button?: 'left' | 'right' | 'middle' } = {}) => {
			await page.mouse.move(200, 200);
			await page.mouse.down(options);
			await page.mouse.move(200 + dx / 2, 200 + dy / 2);
			await page.mouse.move(200 + dx, 200 + dy);
			await page.mouse.up(options);
		};
		await page.keyboard.press('4');
		// The model follows the pointer: to the right, its left side appears.
		await drag(225, 0);
		assert.equal(await sideInFront(page), 'left');
		await drag(0, 190);
		await drag(0, 190);
		assert.equal(await sideInFront(page), 'top');

		await page.keyboard.press('4');
		for (let i = 0; i < 6; i++) {
			await page.keyboard.press('ArrowRight');
		}
		assert.equal(await sideInFront(page), 'right');

		for (const [name, move] of [
			['right button', () => drag(100, 0, { button: 'right' })],
			['middle button', () => drag(100, 0, { button: 'middle' })],
			['Shift and drag', async () => (await page.keyboard.down('Shift'), await drag(100, 0), await page.keyboard.up('Shift'))],
		] as const) {
			await page.keyboard.press('4');
			const start = await cameraOf(page);
			await move();
			const end = await cameraOf(page);
			assert.ok(Math.abs(start.target[0] - end.target[0] - (100 / HEIGHT) * start.height) < 1e-6, name);
			assert.deepEqual(end.up, start.up);
		}
	});

	test('the wheel zooms towards the model under the pointer', async () => {
		const page = await open('box');
		await page.keyboard.press('4');
		const before = await cameraOf(page);
		// On the front of the box, which is nearer than its middle.
		const [x, y] = placeOf(before, [39, 0, 9]);
		const [column, row] = [Math.round(x * WIDTH), Math.round(y * HEIGHT)];
		await page.mouse.move(column, row);
		// The point under this pixel: the picture of the front side is not distorted.
		const [x0, y0] = placeOf(before, [0, 0, 0]);
		const point: Vec3 = [(39 * (column / WIDTH - x0)) / (x - x0), 0, (9 * (row / HEIGHT - y0)) / (y - y0)];
		for (let i = 0; i < 25; i++) {
			await page.mouse.wheel(0, -200);
		}
		const after = await cameraOf(page);
		assert.ok(after.height < before.height / 100, `${before.height} to ${after.height}`);
		// The camera is still outside of the box, and the same point is still under the pointer.
		assert.ok(after.position[1] < 0);
		assert.deepEqual(await sidesAt(page, [[column / WIDTH, row / HEIGHT]]), ['front']);
		placeOf(after, point).forEach((value, i) => assert.ok(Math.abs(value - ([column / WIDTH, row / HEIGHT][i] ?? 0)) < 1e-3, `${value}`));
		await page.keyboard.press('f');
		assert.ok(Math.abs((await cameraOf(page)).height - before.height) < 1e-9);
	});

	test('nothing is drawn while nothing changes', async () => {
		const page = await open('box');
		await page.evaluate('window.count = 0; { const render = viewer.render; viewer.render = () => { window.count++; render.call(viewer); }; }');
		await page.waitForTimeout(300);
		assert.equal(await page.evaluate('count'), 0);
		await page.keyboard.press('ArrowLeft');
		await page.waitForFunction('count > 0');
		await page.waitForTimeout(300);
		assert.equal(await page.evaluate('count'), 1);
	});

	test('the picture comes back after the graphics card has lost its memory', async () => {
		const page = await open('box');
		await page.keyboard.press('4');
		assert.equal(await sideInFront(page), 'front');
		await page.evaluate(`{
			window.count = 0;
			const render = viewer.render;
			viewer.render = () => { window.count++; render.call(viewer); };
			window.loss = document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context');
			loss.loseContext();
		}`);
		await page.waitForTimeout(200);
		await page.evaluate('window.count = 0; loss.restoreContext()');
		// Without any action of the user.
		await page.waitForFunction('count > 0');
		assert.equal(await sideInFront(page), 'front');
	});

	test('a new version of the model keeps the camera', async () => {
		const page = await open('box');
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('+');
		const camera = await cameraOf(page);
		await page.evaluate("load('bracket-coarse.stl').then((model) => viewer.setModel(model))");
		assert.deepEqual(await cameraOf(page), camera);
		assert.match(await page.locator('.viewer-status').innerText(), /^Size 80 × 60 × 58 \(unit unknown\) · Grid 5$/);
	});

	test('models without edges and in other units are shown', async () => {
		for (const [model, status] of [['bracket-fine.stl', /80 × 60 × 58/], ['box.glb', /^Size 0.04 × 0.01 × 0.02 m · Grid 0.002 m · Axes start at 0.1, 0, 0$/], ['box-ascii.stl', /40 × 20 × 10/]] as const) {
			const page = await open(model);
			assert.match(await page.locator('.viewer-status').innerText(), status);
			const places = Array.from({ length: 20 }, (_, i) => [0.45 + i * 0.005, 0.5 + i * 0.005]);
			const drawn = async () => (await pixels(page, places)).filter((color) => color[3] === 255).length;
			assert.equal(await drawn(), 20, model);
			await page.keyboard.press('g');
			await page.keyboard.press('a');
			await page.keyboard.press('w');
			assert.ok((await drawn()) < 15, `${model} as wireframe`);
			await page.close();
		}
	});

	test('the picture follows the size of the page, and the controls stay apart', async () => {
		const page = await open('box');
		await page.setViewportSize({ width: 320, height: 500 });
		await page.keyboard.press('1');
		await page.waitForFunction('document.querySelector("canvas").width === 320');
		assert.deepEqual(await sidesAt(page, [[0.5, 0.45]]), ['top']);
		const [toolbar, cube] = await Promise.all(['.toolbar', '.view-cube'].map((selector) => page.locator(selector).boundingBox()));
		assert.ok(toolbar && cube && toolbar.x + toolbar.width <= cube.x, JSON.stringify([toolbar, cube]));
	});

	test('every control has a tooltip and works with the keyboard', async () => {
		const page = await open('box');
		const titles = await page.evaluate<string[]>('[...document.querySelectorAll("button")].map((button) => button.title)');
		assert.equal(titles.length, 13 + 6);
		assert.ok(titles.every((title) => title.length > 5));
		const reached: string[] = [];
		for (let i = 0; i < 14; i++) {
			await page.keyboard.press('Tab');
			reached.push(await page.evaluate('document.activeElement.textContent || document.activeElement.localName'));
		}
		assert.deepEqual(reached, ['canvas', 'Iso', 'Top', 'Bottom', 'Front', 'Back', 'Left', 'Right', 'Fit', 'Perspective', 'Grid', 'Axes', 'Edges', 'Wireframe']);
		await page.keyboard.press('Enter');
		assert.equal(await button(page, 'Wireframe').getAttribute('aria-pressed'), 'true');
	});
});
