// The viewer in a plain browser page, for development and for the browser tests:
//
//   npm run dev
//
// The address chooses what is shown: ?model=box, ?model=box-y (Y up), ?model=box-m (in metres,
// without edges), or a file from test/fixtures such as ?model=bracket-fine.stl. Add &theme=light for light colours.
import type { ModelDoc } from '../../src/core/model.ts';
import { parseModel } from '../../src/core/parsers/index.ts';
import { formatOf } from '../../src/shared/formats.ts';
import { BOX_FACES, boxModel } from '../../test/helpers/box.ts';
import { Viewer } from '../viewer.ts';

/** One colour for each side, so that tests can see which one they look at. */
export const SIDE_COLORS: Record<keyof typeof BOX_FACES, string> = {
	front: '#ff0000',
	right: '#00ff00',
	back: '#00ffff',
	left: '#ff00ff',
	bottom: '#ffff00',
	top: '#0000ff',
};

function colorfulBox(up: ModelDoc['up']): ModelDoc {
	const model = { ...boxModel(), up };
	// With Y up, the sides have other names: +Z is the front and +Y the top.
	const sideOf = up === '+Z' ? BOX_FACES : { front: BOX_FACES.top, right: BOX_FACES.right, back: BOX_FACES.bottom, left: BOX_FACES.left, bottom: BOX_FACES.front, top: BOX_FACES.back };
	for (const [side, face] of Object.entries(sideOf)) {
		Object.assign(model.shapes[0]?.faces[face] ?? {}, { color: SIDE_COLORS[side as keyof typeof BOX_FACES] });
	}
	return model;
}

async function read(path: string): Promise<Uint8Array | undefined> {
	const response = await fetch(`/test/fixtures/${path}`);
	return response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined;
}

/** As glTF files describe it: in metres, with Y up, without edges, and not at zero. */
async function boxInMetres(): Promise<ModelDoc> {
	const text = new TextDecoder().decode(await read('box-ascii.stl'));
	const small = text.replace(/vertex (\S+) (\S+) (\S+)/g, (_, ...point) => `vertex ${point.slice(0, 3).map((value, i) => value / 1000 + (i === 0 ? 0.1 : 0)).join(' ')}`);
	const model = await parseModel('stl', { name: 'box-m', bytes: new TextEncoder().encode(small), readCompanion: read });
	return { ...model, units: 'm', up: '+Y' };
}

async function load(name: string): Promise<ModelDoc> {
	if (name === 'box' || name === 'box-y') {
		return colorfulBox(name === 'box' ? '+Z' : '+Y');
	}
	if (name === 'box-m') {
		return boxInMetres();
	}
	const format = formatOf(name);
	const bytes = await read(name);
	if (!format || !bytes) {
		throw new Error(`There is no fixture ${name}.`);
	}
	return parseModel(format, { name, bytes, readCompanion: read });
}

const app = document.querySelector<HTMLElement>('#app') as HTMLElement;
const parameters = new URLSearchParams(location.search);
document.documentElement.classList.toggle('light', parameters.get('theme') === 'light');

const viewer = new Viewer(app);

/** Red, green, blue and opacity at places in the picture, given as parts of its width and height. */
async function pixels(places: [number, number][]): Promise<number[][]> {
	const canvas = app.querySelector('canvas') as HTMLCanvasElement;
	const context = canvas.getContext('webgl2') as WebGL2RenderingContext;
	const all = new Uint8Array(canvas.width * canvas.height * 4);
	const read = () => {
		// The picture is only available until the browser shows it.
		viewer.render();
		context.readPixels(0, 0, canvas.width, canvas.height, context.RGBA, context.UNSIGNED_BYTE, all);
		return !context.isContextLost();
	};
	// Chrome on Windows loses the graphics memory shortly after its start, and gets it back a second later.
	for (const start = performance.now(); !read(); ) {
		if (performance.now() - start > 10_000) {
			throw new Error('The browser lost the graphics memory and did not get it back.');
		}
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return places.map(([x, y]) => {
		// The rows start at the bottom.
		const [column, row] = [Math.floor(x * canvas.width), canvas.height - 1 - Math.floor(y * canvas.height)];
		const isInside = column >= 0 && column < canvas.width && row >= 0 && row < canvas.height;
		const start = (row * canvas.width + column) * 4;
		return isInside ? [...all.subarray(start, start + 4)] : [0, 0, 0, 0];
	});
}

try {
	viewer.setModel(await load(parameters.get('model') ?? 'box'));
	// For the browser console and the tests.
	Object.assign(window, { viewer, pixels, load, boxModel });
} catch (error) {
	app.textContent = String(error);
}
