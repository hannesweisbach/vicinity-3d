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
		// One after the other: without a browser, a server that is still starting would never be stopped.
		browser = await startBrowser();
		server = await startDevPage();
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

	test('edges separate the faces and can be switched off', async () => {
		const page = await open('box');
		await page.keyboard.press('g');
		await page.keyboard.press('a');
		// Between the front and the top, and in the middle of the top.
		const [edge, plain]: [Vec3, Vec3] = [[21, 0, 10], [21, 9, 10]];
		const brightnessAround = async (point: Vec3) => {
			const [x, y] = placeOf(await cameraOf(page), point);
			const around = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [x + dx / WIDTH, y + dy / HEIGHT]));
			return (await pixels(page, around)).map((color) => Math.max(...color.slice(0, 3)));
		};
		assert.ok(Math.min(...(await brightnessAround(edge))) < 60);
		assert.ok(Math.min(...(await brightnessAround(plain))) > 100);
		await button(page, 'Edges').click();
		assert.ok(Math.min(...(await brightnessAround(edge))) > 80);
		// In a wireframe they are bright, because the background is dark.
		await page.keyboard.press('w');
		assert.ok(Math.max(...(await brightnessAround(edge))) > 150);
	});

	test('outlines separate the faces of a mesh', async () => {
		const page = await open('bracket-fine.stl');
		await page.keyboard.press('g');
		await page.keyboard.press('a');
		// Between the slope of a gusset and its side, and in the middle of the base.
		const [edge, plain]: [Vec3, Vec3] = [[33, 9.5, 20.5], [12, -22, 8]];
		const darkestAround = async (point: Vec3) => {
			const [x, y] = placeOf(await cameraOf(page), point);
			const around = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [x + dx / WIDTH, y + dy / HEIGHT]));
			return Math.min(...(await pixels(page, around)).map((color) => Math.max(...color.slice(0, 3))));
		};
		assert.ok((await darkestAround(edge)) < 60);
		assert.ok((await darkestAround(plain)) > 100);
		await button(page, 'Edges').click();
		assert.ok((await darkestAround(edge)) > 80);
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
			// A corner of the front side, where the drag begins.
			const [before, after] = [placeOf(start, [40, 0, 10]), placeOf(end, [40, 0, 10])];
			assert.ok(Math.hypot((after[0] - before[0]) * WIDTH - 100, (after[1] - before[1]) * HEIGHT) < 0.01, `${name}: ${before} to ${after}`);
			assert.deepEqual(end.up, start.up);
		}
	});

	test('long parts that are seen from their end keep their size and follow the pointer', async () => {
		const page = await open('box');
		// 40 wide, 10 high and 500 long.
		await page.evaluate(`load('box').then((model) => {
			const long = (values) => Float32Array.from(values, (value, i) => (i % 3 === 1 ? value * 25 : value));
			const [shape] = model.shapes;
			viewer.setModel({ ...model, bounds: { min: [0, 0, 0], max: [40, 500, 10] }, shapes: [{ ...shape, positions: long(shape.positions), linePositions: long(shape.linePositions) }] });
			viewer.setView('front');
		})`);
		const corner: Vec3 = [40, 0, 10];
		for (const zoom of [1, 0.2]) {
			await page.evaluate(`viewer.zoomAt(${zoom}, ${WIDTH / 2}, ${HEIGHT / 2})`);
			const start = placeOf(await cameraOf(page), corner);
			for (const projection of ['orthographic', 'perspective']) {
				await page.keyboard.press('p');
				const camera = await cameraOf(page);
				assert.equal(camera.projection, projection);
				placeOf(camera, corner).forEach((value, i) => assert.ok(Math.abs(value / (start[i] ?? 0) - 1) < 0.02, `${projection}: ${value} instead of ${start[i]}`));
			}
			// At the end of the rod, and beside it.
			for (const [x, y] of [[WIDTH / 2 + 8, HEIGHT / 2 + 7], [WIDTH / 2, HEIGHT - 10]] as const) {
				const [column, row] = placeOf(await cameraOf(page), corner);
				await page.mouse.move(x, y);
				await page.mouse.down({ button: 'right' });
				await page.mouse.move(x + 12, y - 6);
				await page.mouse.move(x + 20, y - 10);
				await page.mouse.up({ button: 'right' });
				const moved = placeOf(await cameraOf(page), corner);
				assert.ok(Math.hypot((moved[0] - column) * WIDTH - 20, (moved[1] - row) * HEIGHT + 10) < 0.01, `${(moved[0] - column) * WIDTH}, ${(moved[1] - row) * HEIGHT}`);
			}
			const before = placeOf(await cameraOf(page), corner);
			await page.keyboard.press('Shift+ArrowLeft');
			assert.ok(Math.abs((placeOf(await cameraOf(page), corner)[0] - before[0]) * WIDTH - 0.1 * HEIGHT) < 0.01, 'Shift and arrow');
		}
		// The zoom has moved the target out of the model. It still turns around its middle.
		await page.keyboard.press('f');
		await page.evaluate(`viewer.zoomAt(8, ${WIDTH / 2 + 8}, ${HEIGHT / 2 + 7})`);
		for (let i = 0; i < 12; i++) {
			await page.keyboard.press('ArrowRight');
			const camera = await cameraOf(page);
			const places = [0, 500].flatMap((y) => placeOf(camera, [20, y, 5]));
			assert.ok(places.every((value) => value > 0 && value < 1), `after ${i + 1} turns, the ends are at ${places}`);
		}
		// Beside the middle, where nothing is. The part does not swing out of the picture.
		await page.keyboard.press('4');
		await page.evaluate('viewer.moveCamera((camera) => camera.pan(0, 0.3, camera.nearestCorner))');
		assert.equal(await page.evaluate('viewer.camera.projection'), 'perspective');
		for (let i = 0; i < 12; i++) {
			await page.keyboard.press('ArrowRight');
			const places = placeOf(await cameraOf(page), [20, 250, 5]);
			assert.ok(places.every((value) => value > 0 && value < 1), `after ${i + 1} turns, the middle is at ${places}`);
		}
		// Close to the end, a turn does not bring the camera inside. The end is still in the middle.
		await page.keyboard.press('4');
		await page.evaluate(`viewer.zoomAt(0.1, ${WIDTH / 2}, ${HEIGHT / 2})`);
		await page.mouse.move(100, 200);
		await page.mouse.down();
		await page.mouse.move(200, 200);
		await page.mouse.up();
		assert.ok((await cameraOf(page)).position[1] < 0);
		assert.ok(Math.abs((await cameraOf(page)).target[1]) < 1e-6);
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

	test('one step of the wheel zooms the same, whether the mouse reports pixels, lines or pages', async () => {
		const page = await open('box');
		for (const [name, deltaMode, deltaY] of [['pixels', 0, 100], ['lines', 1, 3], ['pages', 2, 1]] as const) {
			const before = await cameraOf(page);
			await page.evaluate(`document.querySelector('canvas').dispatchEvent(new WheelEvent('wheel', { deltaMode: ${deltaMode}, deltaY: ${deltaY}, clientX: 300, clientY: 200 }))`);
			const factor = (await cameraOf(page)).height / before.height;
			assert.ok(factor > 1.15 && factor < 1.17, `${name}: ${factor}`);
		}
	});

	test('no zoom goes through the surface, and it stays visible', async () => {
		const page = await open('box');
		// Beside the middle. The events are sent by the page, because hundreds from outside take long.
		const [x, y] = [WIDTH / 2 + 8, HEIGHT / 2 + 7];
		await page.evaluate(`{
			const canvas = document.querySelector('canvas');
			canvas.setPointerCapture = () => {};
			const finger = (type, pointerId, clientX) => canvas.dispatchEvent(new PointerEvent(type, { pointerId, clientX, clientY: ${y}, buttons: 1 }));
			window.zooms = {
				keys: () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })),
				wheel: () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, clientX: ${x}, clientY: ${y} })),
				// Two fingers move apart.
				fingers: () => {
					finger('pointerdown', 1, ${x} - 10);
					finger('pointerdown', 2, ${x} + 10);
					for (let i = 1; i <= 10; i++) {
						finger('pointermove', 1, ${x} - 10 - i * 5);
						finger('pointermove', 2, ${x} + 10 + i * 5);
					}
					finger('pointerup', 1, 0);
					finger('pointerup', 2, 0);
				},
			};
		}`);
		for (const name of ['keys', 'wheel', 'fingers']) {
			for (const projection of ['perspective', 'orthographic']) {
				await page.keyboard.press('4');
				const { height } = await cameraOf(page);
				await page.evaluate(`for (let i = 0; i < 45; i++) zooms.${name}()`);
				const camera = await cameraOf(page);
				assert.equal(camera.projection, projection);
				assert.ok(camera.height < height / 1000, `${name}: ${camera.height}`);
				assert.ok(camera.position[1] < 0, `${name}, ${projection}: the camera is at ${camera.position}`);
				assert.equal(await sideInFront(page), 'front', `${name}, ${projection}`);
				await page.keyboard.press('p');
			}
		}
	});

	test('the change to perspective stays outside the model and keeps the size of what is in the middle', async () => {
		const page = await open('bracket-fine.stl');
		await page.evaluate("viewer.setOption('perspective', false); viewer.setView('top')");
		// The zoom goes to the base. Then the picture is moved to the upright, which is 50 higher.
		await page.evaluate(`{
			const [x, y] = ${JSON.stringify(placeOf(await cameraOf(page), [30, -10, 8]))};
			viewer.zoomAt(0.15, x * ${WIDTH}, y * ${HEIGHT});
		}`);
		const [left, top] = placeOf(await cameraOf(page), [30, 26, 0]);
		await page.evaluate(`viewer.moveCamera((camera) => camera.pan((0.5 - ${left}) * ${WIDTH / HEIGHT}, ${top} - 0.5))`);
		const beside: Vec3 = [34, 28, 58];
		const before = placeOf(await cameraOf(page), beside);
		await page.keyboard.press('p');
		const camera = await cameraOf(page);
		assert.equal(camera.projection, 'perspective');
		assert.ok(camera.position[2] > 58, `the camera is at ${camera.position}`);
		placeOf(camera, beside).forEach((value, i) => assert.ok(Math.abs(value - (before[i] ?? 0)) < 1e-3, `${value} instead of ${before[i]}`));
		// Restoring a camera does not move it.
		const stored = { position: [0, 0, 30], target: [0, 0, 20], up: [0, 1, 0], projection: 'perspective', height: 6 };
		await page.evaluate(`viewer.setOption('perspective', false); viewer.camera = ${JSON.stringify(stored)}`);
		assert.deepEqual((await cameraOf(page)).target, stored.target);
	});

	test('what is in the middle stays there when the user turns the model', async () => {
		const page = await open('bracket-fine.stl');
		// The base, the same in parallel projection, and there the upright. It is 50 higher, but the zoom went to the base.
		// The last factor is more than the zoom allows.
		for (const [projection, x, y, z, factor] of [['perspective', 30, -10, 8, 0.1], ['orthographic', 30, -10, 8, 0.1], ['orthographic', 30, 26, 58, 0.1], ['perspective', 30, -10, 8, 1e-9], ['orthographic', 30, -10, 8, 1e-9]] as const) {
			await page.evaluate(`viewer.setOption('perspective', ${projection === 'perspective'}); viewer.setView('top')`);
			const [left, top] = placeOf(await cameraOf(page), [30, -10, 8]);
			await page.evaluate(`viewer.zoomAt(${factor}, ${left * WIDTH}, ${top * HEIGHT}); viewer.moveCamera(({ target }) => { target.x = ${x}; target.y = ${y}; })`);
			await page.keyboard.press('ArrowDown');
			placeOf(await cameraOf(page), [x, y, z]).forEach((value) => assert.ok(Math.abs(value - 0.5) < 1e-6, `${projection}, height ${z}, zoom ${factor}: ${value}`));
		}
	});

	test('nothing of the front is cut away, also in a wide and low window', async () => {
		const page = await open('box');
		// Lines have other colours than the sides.
		await page.evaluate("['grid', 'axes', 'edges'].forEach((name) => viewer.setOption(name, false))");
		const places = Array.from({ length: 800 }, (_, i) => [((i % 50) + 0.5) / 50, (Math.floor(i / 50) + 0.5) / 16]);
		for (const [width, height] of [[1400, 450], [2400, 300], [450, 800]] as const) {
			await page.setViewportSize({ width, height });
			await page.waitForFunction(`document.querySelector('canvas').width === ${width}`);
			for (const [x, y] of [[0.5, 0.5], [0.1, 0.9], [0.95, 0.2]] as const) {
				await page.keyboard.press('1');
				for (let step = 0; step < 8; step++) {
					await page.evaluate(`viewer.zoomAt(0.75, ${x * width}, ${y * height})`);
					const [cx, cy, cz] = (await cameraOf(page)).position;
					const visible: Record<Side, boolean> = { front: cy < 0, back: cy > 20, left: cx < 0, right: cx > 40, bottom: cz < 0, top: cz > 10 };
					// Where two sides meet, their colours mix, and that can look like another side.
					const inside = (await sidesAt(page, places)).filter((side) => side && !visible[side]).length;
					assert.ok(inside < places.length / 100, `${width} × ${height}, towards ${x}, ${y}, after ${step + 1} steps: the inside is visible at ${inside} of ${places.length} places`);
				}
			}
		}
	});

	test('a surface that is seen at a flat angle stays visible up to the closest zoom', async () => {
		const page = await open('box');
		// A second box behind the first one and higher. So the top of the first one is inside the bounds of the model.
		await page.evaluate(`load('box').then((model) => {
			const [body] = model.bodies;
			viewer.setModel({ ...model, bounds: { min: [0, 0, 0], max: [40, 40, 20] }, bodies: [body, { ...body, placement: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 20, 10, 1] }] });
		})`);
		const places = Array.from({ length: 100 }, (_, i) => [((i % 10) + 0.5) / 10, 0.55 + Math.floor(i / 10) * 0.045]);
		for (const elevation of [2, 4, 8, 12, 20]) {
			await page.keyboard.press('4');
			await page.evaluate(`viewer.moveCamera((camera) => { camera.elevation = ${elevation}; })`);
			const [x, y] = placeOf(await cameraOf(page), [12, 6, 10]);
			await page.evaluate(`viewer.zoomAt(1e-9, ${x * WIDTH}, ${y * HEIGHT}); viewer.moveCamera((camera) => camera.pan(${(0.5 - x) * (WIDTH / HEIGHT)}, ${y - 0.5}, viewer.pointUnder(${x * WIDTH}, ${y * HEIGHT})))`);
			const wrong = (await sidesAt(page, places)).filter((side) => side !== 'top').length;
			assert.equal(wrong, 0, `from ${elevation} degrees, ${wrong} of ${places.length} places do not show the top`);
		}
	});

	test('sides that are hidden stay hidden between the parts of a model', async () => {
		const page = await open('box');
		// Two boxes with space between them. After a quarter turn, the camera is there, exactly as far in front as the parts.
		await page.evaluate(`load('box').then((model) => {
			const [body] = model.bodies;
			viewer.setModel({ ...model, bounds: { min: [0, 0, 0], max: [100, 20, 10] }, bodies: [body, { ...body, placement: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 60, 0, 0, 1] }] });
			['grid', 'axes', 'edges'].forEach((name) => viewer.setOption(name, false));
		})`);
		const places = Array.from({ length: 200 }, (_, i) => [((i % 20) + 0.5) / 20, (Math.floor(i / 20) + 0.5) / 10]);
		for (const x of [36, 37.3, 38, 39.1]) {
			for (const factor of [0.05, 0.07, 0.1, 0.13]) {
				await page.keyboard.press('4');
				const [column, row] = placeOf(await cameraOf(page), [x, 0, 5]);
				await page.evaluate(`viewer.zoomAt(${factor}, ${column * WIDTH}, ${row * HEIGHT}); viewer.moveCamera((camera) => { camera.target.x = ${x}; })`);
				for (let i = 0; i < 6; i++) {
					await page.keyboard.press('ArrowRight');
				}
				const { position } = await cameraOf(page);
				assert.ok(position[0] > 40 && position[0] < 60 && Math.abs(position[1]) < 1e-9, `between the parts: ${position}`);
				const seen = await sidesAt(page, places);
				const wrong = seen.filter((side) => side && side !== 'right').length;
				assert.ok(wrong < places.length / 100 && seen.includes('right'), `${wrong} of ${places.length} places show a hidden side, camera at ${position}`);
			}
		}
	});

	test('thin layers stay visible from near and far', async () => {
		const page = await open('box');
		// A circuit board of 100 × 70 × 1.6 with copper that is 0.035 thick. The copper is drawn first.
		await page.evaluate(`{
			const model = boxModel();
			const [shape] = model.shapes;
			const [body] = model.bodies;
			const plate = (width, depth, bottom, top, color, start) => ({
				...shape, edges: [], linePositions: new Float32Array(), corners: [], faces: shape.faces.map((face) => ({ ...face, color })),
				positions: Float32Array.from(shape.positions, (value, i) => [start + (value * width) / 40, start + (value * depth) / 20, bottom + (value * (top - bottom)) / 10][i % 3]),
			});
			viewer.setModel({ ...model, bounds: { min: [0, 0, 0], max: [100, 70, 1.635] }, shapes: [plate(60, 40, 1.6, 1.635, '#0000ff', 15), plate(100, 70, 0, 1.6, '#ff0000', 0)], bodies: [body, { ...body, shape: 1 }] });
			viewer.setView('top');
		}`);
		// On the copper, beside the lines of the axes. The grid is below the board.
		const places = Array.from({ length: 100 }, (_, i) => [0.46 + (i % 10) * 0.008, 0.46 + Math.floor(i / 10) * 0.008]);
		for (let step = 0; step < 30; step++) {
			const hidden = (await pixels(page, places)).filter(([red = 0, , blue = 0]) => blue <= red).length;
			assert.equal(hidden, 0, `after ${step} steps`);
			await page.evaluate(`viewer.zoomAt(0.8, ${WIDTH / 2}, ${HEIGHT / 2})`);
		}
	});

	test('the point under the pointer is on the visible side', async () => {
		const page = await open('box');
		const point = (x = WIDTH / 2 + 8, y = HEIGHT / 2 + 7) => page.evaluate<Vec3>(`viewer.pointUnder(${x}, ${y}).toArray()`);
		await page.keyboard.press('4');
		assert.ok(Math.abs((await point())[1]) < 1e-6);
		// Close to the model, a parallel projection also shows what is behind the camera.
		await page.evaluate("viewer.setOption('perspective', false); viewer.moveCamera((camera) => { camera.height = 1; })");
		assert.ok((await cameraOf(page)).position[1] > 0);
		assert.ok(Math.abs((await point())[1]) < 1e-6);
		// In a new model, before its first picture, and with all triangles turned around.
		const places = await page.evaluate<Vec3[]>(`load('box-ascii.stl').then((model) => {
			const turned = { ...model, shapes: model.shapes.map((shape) => ({ ...shape, normals: undefined, indices: shape.indices.toReversed() })) };
			return [false, true].map((isWireframe) => {
				viewer.setOption('wireframe', isWireframe);
				viewer.setModel(turned);
				return viewer.pointUnder(${WIDTH / 2 + 8}, ${HEIGHT / 2 + 7}).toArray();
			});
		})`);
		places.forEach(([, y]) => assert.ok(Math.abs(y) < 1e-6, `${y}`));
		// After a change of the projection or the size, the wheel looks for its point again.
		await page.evaluate("viewer.setOption('wireframe', false); viewer.setOption('perspective', true); viewer.setView('iso')");
		const zoomPoint = async () => {
			const before = await cameraOf(page);
			await page.evaluate('viewer.zoomAt(0.5, 200, 150)');
			const after = await cameraOf(page);
			// The only point that the zoom does not move.
			return after.target.map((value, axis) => 2 * value - (before.target[axis] ?? 0));
		};
		for (const [change, width] of [["viewer.setOption('perspective', false)", WIDTH], ["document.querySelector('#app').style.width = '500px'", 500]] as const) {
			await page.evaluate('viewer.fit(); viewer.zoomAt(1, 200, 150)');
			await page.evaluate(change);
			await page.waitForFunction(`document.querySelector('canvas').width === ${width}`);
			const expected = await point(200, 150);
			(await zoomPoint()).forEach((value, axis) => assert.ok(Math.abs(value - (expected[axis] ?? 0)) < 1e-6, `${change}: ${value} instead of ${expected[axis]}`));
		}
	});

	test('a wireframe can be zoomed to lines behind other parts', async () => {
		for (const model of ['box', 'box-ascii.stl']) {
			const page = await open(model);
			const point = async ([x, y]: [number, number]) => page.evaluate<Vec3>(`viewer.pointUnder(${Math.round(x * WIDTH)}, ${Math.round(y * HEIGHT)}).toArray()`);
			// On the edge at the back, which the box hides.
			const place = placeOf(await cameraOf(page), [0, 20, 4]);
			assert.ok(Math.hypot((await point(place))[0], (await point(place))[1] - 20) > 5, 'the surface in front');
			await page.keyboard.press('w');
			const found = await point(place);
			assert.ok(Math.hypot(found[0], found[1] - 20) < 1e-4, `${model}: ${found}`);
			await page.evaluate(`for (let i = 0; i < 40; i++) viewer.zoomAt(0.8, ${Math.round(place[0] * WIDTH)}, ${Math.round(place[1] * HEIGHT)})`);
			assert.ok((await cameraOf(page)).height < 0.05);
			placeOf(await cameraOf(page), found).forEach((value, i) => assert.ok(Math.abs(value - (place[i] ?? 0)) < 0.01, `${model}: the line is at ${value}`));
			// Without a graphics card, the browser leaves out the thin lines of a mesh when they are much longer than the window.
			assert.ok(model !== 'box' || await isDrawnAt(page, found), 'the edge is still in the picture');
			// Of two lines that cover each other, it is the one in front.
			await page.evaluate("viewer.setOption('perspective', false); viewer.setView('front')");
			const front = await point(placeOf(await cameraOf(page), [15, 0, 9.8]));
			assert.ok(Math.hypot(front[1], front[2] - 10) < 1e-4, `${model}: ${front}`);
			// Between the lines: a mesh has a triangle there, other parts show nothing.
			const middle = await point([0.513, 0.517]);
			assert.ok(Math.abs(middle[1] - (model === 'box' ? 10 : 0)) < 1e-4, `${model}: ${middle}`);
			await page.close();
		}
	});

	test('the model does not follow the mouse after the release of the button was missed', async () => {
		const page = await open('box');
		const [before, after] = await page.evaluate<[Camera, Camera][]>(`{
			const canvas = document.querySelector('canvas');
			canvas.setPointerCapture = () => {};
			const mouse = (type, clientX, buttons) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, clientY: 200, buttons }));
			// The browser reports either a movement without a button, or that the pointer is no longer its own.
			[['pointermove', 0], ['lostpointercapture', 0]].map(([type, buttons]) => {
				mouse('pointerdown', 200, 1);
				mouse('pointermove', 220, 1);
				const start = viewer.camera;
				mouse(type, 260, buttons);
				mouse('pointermove', 300, 1);
				mouse('pointermove', 340, 0);
				return [start, viewer.camera];
			});
		}`);
		for (const [start, end] of [before, after] as [Camera, Camera][]) {
			assert.deepEqual(end, start);
		}
	});

	test('each turn and each movement chooses its point again', async () => {
		const page = await open('box');
		const run = (code: string) => page.evaluate<Camera>(`{
			const canvas = document.querySelector('canvas');
			canvas.setPointerCapture = () => {};
			const mouse = (type, clientX, buttons = 1) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, clientY: 200, buttons }));
			const wheel = (deltaY) => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: 300, clientY: 200 }));
			const key = (key, options) => canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
			viewer.setView('right');
			${code};
			viewer.camera;
		}`);
		const isInside = ({ position: [x, y, z] }: Camera) => x > 0 && x < 40 && y > 0 && y < 20 && z > 0 && z < 10;
		// The long side of the box goes away from the camera. A turn by 70 degrees, and before that a zoom while the button is down.
		const zooms = { wheel: 'for (let i = 0; i < 8; i++) wheel(-150)', keys: "for (let i = 0; i < 8; i++) key('+')" };
		for (const [name, zoom] of Object.entries(zooms)) {
			const camera = await run(`mouse('pointerdown', 300); mouse('pointermove', 299); ${zoom}; for (let i = 1; i <= 35; i++) mouse('pointermove', 299 - i * 5); mouse('pointerup', 124, 0)`);
			assert.ok(!isInside(camera), `${name}: the camera is at ${camera.position}`);
		}
		// While an arrow key is held down, Shift is pressed, and later released. Before that, the front was moved.
		const shifted = await run("key('4'); key('ArrowLeft', { shiftKey: true }); key('7'); for (let i = 0; i < 8; i++) key('+'); key('ArrowUp'); key('ArrowUp', { repeat: true }); window.middle = viewer.pointUnder(300, 200).toArray(); key('ArrowLeft', { shiftKey: true, repeat: true })");
		const moved = Math.abs(placeOf(shifted, await page.evaluate<Vec3>('window.middle'))[0] - 0.5) * (WIDTH / HEIGHT);
		assert.ok(Math.abs(moved - 0.1) < 1e-6, `one step moves the picture by ${moved} of its height`);
		const turned = await run(`${zooms.keys}; key('ArrowLeft', { shiftKey: true }); key('ArrowRight', { shiftKey: true, repeat: true }); for (let i = 0; i < 5; i++) key('ArrowRight', { repeat: true })`);
		assert.ok(!isInside(turned), `the camera is at ${turned.position}`);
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
		const status = page.locator('.viewer-status');
		await page.keyboard.press('g');
		assert.match(await status.innerText(), /^The graphics card has stopped/);
		await page.evaluate('window.count = 0; loss.restoreContext()');
		// Without any action of the user.
		await page.waitForFunction('count > 0');
		assert.match(await status.innerText(), /^Size/);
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

	test('a much larger version of the model does not disappear in front of a close camera', async () => {
		const page = await open('box');
		// Seen from the front, the second box is a long rod. The middle of the model is far behind its front then.
		for (const depth of [1, 30]) {
			await page.evaluate(`load('box').then((model) => {
				window.scaled = (width, depth, height) => {
					const scale = (values) => values.map((value, i) => value * [width, depth, height][i % 3]);
					const [shape] = model.shapes;
					const { min, max } = model.bounds;
					return { ...model, bounds: { min: scale(min), max: scale(max) }, shapes: [{ ...shape, positions: Float32Array.from(scale([...shape.positions])), linePositions: Float32Array.from(scale([...shape.linePositions])) }] };
				};
				viewer.setModel(scaled(1, ${depth}, 1));
				viewer.setView('front');
				for (let i = 0; i < 80; i++) viewer.zoomAt(0.8, ${WIDTH / 2 + 8}, ${HEIGHT / 2 + 7});
			})`);
			const camera = await cameraOf(page);
			assert.equal(await sideInFront(page), 'front');
			await page.evaluate(`viewer.setModel(scaled(${6 * depth}, ${6 * depth}, ${6 * depth}))`);
			assert.deepEqual(await cameraOf(page), camera);
			assert.equal(await sideInFront(page), 'front', `the larger version, depth ${depth}`);
		}
	});

	test('a model that cannot be drawn changes nothing', async () => {
		const page = await open('box');
		await page.keyboard.press('4');
		const camera = await cameraOf(page);
		const messages = await page.evaluate<string[]>(`{
			const tryModel = (viewer, model) => { try { viewer.setModel(model); return 'shown'; } catch (error) { return error.name; } };
			window.damaged = { ...boxModel(), bounds: { min: [0, 0, 0], max: [9, 9, 9] }, shapes: [{ ...boxModel().shapes[0], edges: undefined }] };
			// The same for the first model of a viewer.
			const element = document.createElement('div');
			element.style.cssText = 'width: ${WIDTH}px; height: ${HEIGHT}px';
			document.body.append(element);
			window.second = new viewer.constructor(element);
			[tryModel(viewer, damaged), tryModel(second, damaged), tryModel(second, boxModel())];
		}`);
		assert.deepEqual(messages, ['TypeError', 'TypeError', 'shown']);
		assert.deepEqual(await cameraOf(page), camera);
		assert.equal(await sideInFront(page), 'front');
		assert.match(await page.locator('.viewer-status').first().innerText(), /^Size 40 × 20 × 10/);
		await page.evaluate("second.setView('front')");
		const fitted = await page.evaluate<Camera>('second.camera');
		assert.ok(Math.abs(fitted.height - camera.height) < 1e-9);
		await page.evaluate("second.fit = () => { throw new Error('The camera stays.'); }; second.setModel(boxModel())");
	});

	test('a camera that is restored in a hidden tab is kept', async () => {
		const page = await open('box');
		const camera = await cameraOf(page);
		const restored = { ...camera, height: camera.height / 3 };
		await page.evaluate(`document.querySelector('#app').style.display = 'none'; viewer.fit(); viewer.camera = ${JSON.stringify(restored)}`);
		await page.waitForTimeout(100);
		await page.evaluate("document.querySelector('#app').style.display = ''");
		await page.waitForTimeout(100);
		assert.ok(Math.abs((await cameraOf(page)).height - restored.height) < 1e-9);
	});

	test('nothing moves the camera while the viewer has no height', async () => {
		const page = await open('box');
		const camera = await cameraOf(page);
		await page.evaluate(`{
			const canvas = document.querySelector('canvas');
			canvas.setPointerCapture = () => {};
			const mouse = (type, clientX) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, clientY: 0, buttons: 2 }));
			document.querySelector('#app').style.height = '0';
			for (const key of ['+', '-']) canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
			canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, clientX: 100, clientY: 0 }));
			mouse('pointerdown', 100);
			mouse('pointermove', 150);
			mouse('pointerup', 150);
		}`);
		assert.deepEqual(await cameraOf(page), camera);
		await page.evaluate("document.querySelector('#app').style.height = ''");
		await page.keyboard.press('+');
		assert.ok((await cameraOf(page)).height < camera.height);
	});

	test('models without edges and in other units are shown', async () => {
		for (const [model, status] of [['bracket-fine.stl', /80 × 60 × 58/], ['box-m', /^Size 0.04 × 0.02 × 0.01 m · Grid 0.002 m · Axes start at 0.1, 0, 0$/], ['box-ascii.stl', /40 × 20 × 10/]] as const) {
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

	test('invisible parts have no edges and do not stop the zoom', async () => {
		const page = await open('box');
		await page.keyboard.press('4');
		await page.evaluate(`{
			const model = boxModel();
			// The second box is in front of the first one, moved to the side by half of its length.
			const [body] = model.bodies;
			viewer.setModel({ ...model, bodies: [body, { ...body, opacity: 0, placement: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, -20, 0, 1] }] });
			viewer.setOption('grid', false);
			viewer.setOption('axes', false);
		}`);
		const place = placeOf(await cameraOf(page), [30, 0, 5]);
		const point = await page.evaluate<Vec3>(`viewer.pointUnder(${place[0] * WIDTH}, ${place[1] * HEIGHT}).toArray()`);
		assert.ok(Math.abs(point[1]) < 1e-6, `${point}`);
		assert.equal(await isDrawnAt(page, [40, 0, 5]), true);
		assert.equal(await isDrawnAt(page, [60, -20, 5]), false);
	});

	test('the start of the axes is exact far from zero', async () => {
		const page = await open('box');
		await page.evaluate(`{
			const model = boxModel();
			const start = [4567891.25, 0, 120];
			const [body] = model.bodies;
			viewer.setModel({ ...model, bounds: { min: start, max: [4567931.25, 20, 130] }, bodies: [{ ...body, placement: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...start, 1] }] });
		}`);
		assert.match(await page.locator('.viewer-status').innerText(), /^Size 40 × 20 × 10.* · Axes start at 4567891\.25, 0, 120$/);
	});

	test('the picture stays sharp on another screen', async () => {
		const page = await open('box');
		const session = await page.context().newCDPSession(page);
		for (const deviceScaleFactor of [2, 1]) {
			await session.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor, mobile: false });
			// The browser reports a real change of the screen, but not this one. So something has to be drawn.
			await page.keyboard.press('ArrowLeft');
			await page.waitForFunction(`document.querySelector('canvas').width === ${WIDTH * deviceScaleFactor}`);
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
