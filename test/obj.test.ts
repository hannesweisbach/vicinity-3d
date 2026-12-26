import assert from 'node:assert/strict';
import { test } from 'node:test';
import { srgbToHex } from '../src/core/color.ts';
import type { ModelDoc } from '../src/core/model.ts';
import { areaOf, assertBounds, assertFails, fixture, fixtureJson, parse, trianglesOf, volumeOf } from './helpers/parse.ts';

const SQUARE = 'v 0 0 0\nv 2 0 0\nv 2 3 0\nv 0 3 0\n';

test('reads the box with its colour and its known size', async () => {
	const { units, triangles, color, boundingBox } = (await fixtureJson('others.json'))['box.obj'];
	const model = await parse({ 'box.obj': await fixture('box.obj'), 'box.mtl': await fixture('box.mtl') });
	assert.equal(model.units, units);
	assert.equal(trianglesOf(model), triangles);
	assertBounds(model, boundingBox);
	assert.equal(volumeOf(model), 40 * 20 * 10);
	assert.deepEqual(model.companions, ['box.mtl']);
	assert.deepEqual(model.warnings, []);
	// The two groups are regions of one object, so the box stays in one piece.
	assert.deepEqual(model.bodies.map((body) => [body.name, body.color]), [['Box', srgbToHex(color)]]);
	assert.equal(srgbToHex(color), '#ff8000');
});

test('objects are parts, and each material is a body', async () => {
	const model = await parse({
		'a.obj': `mtllib my colours.mtl\n${SQUARE}o Plate\nusemtl red\nf 1 2 3\nusemtl glass\nf 1 3 4\no Lid\nusemtl red\nf 1 2 3 4\no Plate\nf 1 2 4\n`,
		'my colours.mtl': 'newmtl red\nKd 1 0 0\nnewmtl glass\nKd 0.5\nd 0.25\n',
	});
	assert.deepEqual(model.bodies.map(({ name, color, opacity }) => [name, color, opacity]), [
		['Plate (red)', '#ff0000', undefined],
		['Plate (glass)', '#808080', 0.25],
		['Lid', '#ff0000', undefined],
	]);
	assert.deepEqual(model.tree, [
		{ name: 'Plate', children: [], bodies: [0, 1] },
		{ name: 'Lid', children: [], bodies: [2] },
	]);
	assert.deepEqual(model.companions, ['my colours.mtl']);
});

test('groups are parts in files without objects', async () => {
	const model = await parse({ 'a.obj': `${SQUARE}f 1 2 3\ng left arm\nf 1 3 4\n` });
	assert.deepEqual(model.tree.map((node) => node.name), ['a', 'left arm']);
});

test('faces that are not convex are filled correctly', async () => {
	// An L of area 5, once in each main plane and once seen from the back.
	const outline = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]];
	const placed: [string, (u: number, v: number) => number[]][] = [
		['1 2 3 4 5 6', (u, v) => [u, v, 7]],
		['1 2 3 4 5 6', (u, v) => [7, u, v]],
		['1 2 3 4 5 6', (u, v) => [v, 7, u]],
		['6 5 4 3 2 1', (u, v) => [u, v, 7]],
	];
	for (const [face, place] of placed) {
		const model = await parse({ 'a.obj': `${outline.map(([u = 0, v = 0]) => `v ${place(u, v).join(' ')}`).join('\n')}\nf ${face}\n` });
		assert.equal(trianglesOf(model), 4);
		// The volume of the cone from zero to the face: area × distance / 3, negative from behind.
		assert.ok(Math.abs(volumeOf(model) - (face.startsWith('6') ? -1 : 1) * (5 * 7) / 3) < 1e-5);
	}
});

test('a face that crosses itself is shown completely and reported', async () => {
	// Two halves like a bow tie, once with the same area and once not, in several planes.
	const outlines = { even: [[0, 0], [2, 2], [2, 0], [0, 2]], uneven: [[0, 0], [4, 4], [4, 0], [0, 2]] };
	for (const [name, outline] of Object.entries(outlines)) {
		for (const place of [(u: number, v: number) => [u, v, 1], (u: number, v: number) => [1, u, v], (u: number, v: number) => [v, u, u + v]]) {
			const model = await parse({ 'a.obj': `${outline.map(([u = 0, v = 0]) => `v ${place(u, v).join(' ')}`).join('\n')}\nf 1 2 3 4\n` });
			assert.equal(trianglesOf(model), 2, name);
			// All four corners are in use, so no half is missing.
			assert.equal(model.shapes[0]?.positions.length, 12, name);
			assert.deepEqual(model.warnings, ['1 faces cross themselves and are only shown approximately. The first one is in line 5.']);
		}
	}
	// A small loop at the rim of a large face changes nothing else.
	const model = await parse({ 'a.obj': 'v 0 0 0\nv 9 0 0\nv 9 1 0\nv 1 1 0\nv 1 9 0\nv 0 9 0\nv 0.01 8.99 0\nv -0.01 8.98 0\nf 1 2 3 4 5 6 7 8\n' });
	assert.ok(Math.abs(areaOf(model) - 17) < 0.2, `${areaOf(model)}`);
	assert.deepEqual(model.warnings, []);
});

test('faces with all corners on a line do no harm', async () => {
	for (let k = 0; k < 200; k++) {
		const [y, z] = [(k / 7).toFixed(6), (k / 3).toFixed(6)];
		const line = [0, 1.1, 2.3, 3.7].map((t) => `v ${(t + Math.sin(k)).toFixed(6)} ${y} ${z}\n`).join('');
		const slanted = [0, 1.1, 2.3, 3.7].map((t) => `v ${(t * Math.sin(k)).toFixed(6)} ${(t * Math.cos(k)).toFixed(6)} ${t}\n`).join('');
		const model = await parse({ 'a.obj': `${SQUARE}${line}${slanted}f 1 2 3 4\nf 5 6 7 8\nf 9 10 11 12\n` });
		assert.ok(Math.abs(areaOf(model) - 6) < 1e-4);
		assert.deepEqual(model.warnings, []);
	}
});

test('a damaged normal is no reason to refuse the file', async () => {
	for (const damaged of ['nan nan nan', '0 0', 'x 0 1']) {
		const model = await parse({ 'a.obj': `${SQUARE}vn 1 0 1\nvn ${damaged}\nf 1//1 2//1 3//1\nf 1//2 3//2 4//2\n` });
		assert.equal(trianglesOf(model), 2);
		assert.ok(model.shapes[0]?.normals);
		assert.match(model.warnings.join(), /normals in this file are damaged/);
	}
});

test('normals may follow after the faces', async () => {
	const model = await parse({ 'a.obj': `${SQUARE}f 1//1 2//1 3//2\nvn 1 0 1\nvn 0 0 1\n` });
	assert.equal(model.shapes[0]?.normals?.length, 9);
	assert.deepEqual(model.warnings, []);
});

test('a wrong reference to a normal only affects its triangle', async () => {
	for (const wrong of ['9', '-9', '0', 'x', '1.5']) {
		const model = await parse({ 'a.obj': `${SQUARE}vn 1 0 1\nf 1//1 2//1 3//1\nf 1//1 3//1 4//${wrong}\n` });
		assert.equal(trianglesOf(model), 2);
		assert.ok(model.shapes[0]?.normals, wrong);
		assert.match(model.warnings.join(), /^Some normals in this file are damaged/, wrong);
	}
	const none = await parse({ 'a.obj': `${SQUARE}f 1//1 2//2 3//3\n` });
	assert.equal(none.shapes[0]?.normals, undefined);
	assert.equal(none.warnings.length, 1);
});

test('normals are used if every corner has a sensible one', async () => {
	const normals = 'vn 0 0 5\nvn 0 0 -1\nvn 0 0 0\n';
	const smooth = await parse({ 'a.obj': `${SQUARE}${normals}f 1//1 2//1 3//1 4//1\n` });
	assert.deepEqual([...(smooth.shapes[0]?.normals ?? [])], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
	for (const [face, warnings] of [['1//1 2//1 3', 0], ['1//2 2//2 3//2', 1], ['1//3 2//3 3//3', 1]] as const) {
		const flat = await parse({ 'a.obj': `${SQUARE}${normals}f ${face}\n` });
		assert.equal(flat.shapes[0]?.normals, undefined);
		assert.equal(flat.warnings.length, warnings);
	}
});

test('a face without normals is flat, and the others keep theirs', async () => {
	// The step at the end is upright, so its flat normal differs from those of the file.
	const vertices = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 1 0 5\nv 1 1 5\nvn 1 0 1\n';
	const smooth = 'f 1//1 2//1 3//1 4//1\n';
	const normalsOf = (model: ModelDoc) => {
		const { normals = [], indices = [] } = model.shapes[0] ?? {};
		return Array.from(indices, (vertex) => [0, 1, 2].map((axis) => Math.round((normals[vertex * 3 + axis] ?? NaN) * 1000) / 1000));
	};
	const [slanted, flat] = [[0.707, 0, 0.707], [1, 0, 0]];
	for (const step of ['f 2 3 6 5\n', 'f 2//1 3//1 6//1 5\n', 'f 2/ 3/ 6/ 5/\n']) {
		const model = await parse({ 'a.obj': `${vertices}${smooth}${step}` });
		assert.deepEqual(normalsOf(model), [...Array(6).fill(slanted), ...Array(6).fill(flat)], step);
		assert.deepEqual(model.warnings, []);
	}
	// This also holds if most of the part has no normals, or if a face has no area.
	const mostly = await parse({ 'a.obj': `${vertices}f 2 3 6 5\nf 1 1 2\n${smooth}` });
	assert.deepEqual(normalsOf(mostly), [...Array(6).fill(flat), ...Array(3).fill([0, 0, 1]), ...Array(6).fill(slanted)]);
	assert.deepEqual(mostly.warnings, []);
});

test('large coordinates keep the digits that 32 bits would lose', async () => {
	const model = await parse({ 'a.obj': 'v 4500000.01 5600000 0\nv 4500000.03 5600000 0\nv 4500000.01 5600000.04 0\nf 1 2 3\n' });
	assertBounds(model, { min: [4500000.01, 5600000, 0], max: [4500000.03, 5600000.04, 0] }, 1e-8);
});

test('names in the encoding of older Windows programs stay different', async () => {
	// ü and ä in Windows-1252. “€” is different from Latin-1, which is otherwise the same.
	const bytes = (text: string) => Uint8Array.from(text, (letter) => (letter === '€' ? 0x80 : letter.charCodeAt(0)));
	const obj = `mtllib a.mtl\n${SQUARE}o Grün\nusemtl Grün\nf 1 2 3\no Grän €\nusemtl Grän\nf 1 3 4\n`;
	const mtl = 'newmtl Grün\nKd 0 1 0\nnewmtl Grän\nKd 1 0 0\n';
	const encoder = new TextEncoder();
	for (const files of [{ 'a.obj': bytes(obj), 'a.mtl': bytes(mtl) }, { 'a.obj': encoder.encode(obj), 'a.mtl': bytes(mtl) }]) {
		const model = await parse(files);
		assert.deepEqual(model.bodies.map(({ name, color }) => [name, color]), [['Grün', '#00ff00'], ['Grän €', '#ff0000']]);
	}
});

test('numbers that Windows programs write with a # are not cut off', async () => {
	const square = (z: string) => `v 0 0 0\nv 1 0 0\nv 1 1 ${z}\nv 0 1 0\nf 1 2 3 4\n`;
	const invalid = ['1.#QNAN0', '-1.#IND00', '1.#INF', '-1.#INF000', '1.#SNAN', '1.#QNAN0e+000', '1.#QNB', '1.#QO', '1.#R', '1.#IO', '-1.#J'];
	for (const number of invalid) {
		await assertFails({ 'a.obj': square(number) }, new RegExp(`Line 3: “${number.replace('+', '\\+')}” is not a number`));
	}
	for (const number of ['0.# comment', '0.#', '0.#IND', '0# 1.#INF', '0 # 1.#INF', '0 #IND']) {
		assertBounds(await parse({ 'a.obj': square(number) }), { min: [0, 0, 0], max: [1, 1, 0] });
	}
	const files = { 'a.obj': `mtllib a.mtl\nusemtl red\n${square('0')}`, 'a.mtl': 'newmtl red\nKd 1.#QNAN 0 0\n' };
	const model = await parse(files);
	assert.equal(model.bodies[0]?.color, undefined);
	assert.match(model.warnings.join(), /Line 2: “1.#QNAN” is not a number/);
});

test('comments can stand anywhere and never continue on the next line', async () => {
	const model = await parse({
		'a.obj': `mtllib a.mtl # colours\n# C:\\models\\\nv 9 9 9 # first\n${SQUARE}usemtl red # paint\nf 2 3 4 5# top \\\nf 1 3 5\n`,
		'a.mtl': 'newmtl red # warm\nKd 1 0 0 # red\nd 0.5 # half\n',
	});
	assert.equal(trianglesOf(model), 3);
	assertBounds(model, { min: [0, 0, 0], max: [9, 9, 9] });
	assert.deepEqual(model.bodies.map(({ name, color, opacity }) => [name, color, opacity]), [['a', '#ff0000', 0.5]]);
	assert.deepEqual(model.warnings, []);
});

test('file names with spaces are found and, if they are missing, listed as they are', async () => {
	const red = 'newmtl red\nKd 1 0 0\n';
	const green = 'newmtl green\nKd 0 1 0\n';
	const cases: [line: string, files: Record<string, string>, companions: string[], missing: number][] = [
		['my colours.mtl', {}, ['my colours.mtl'], 1],
		['my colours.mtl', { 'my colours.mtl': red }, ['my colours.mtl'], 0],
		['a.mtl my colours.MTL', { 'my colours.MTL': red }, ['a.mtl', 'my colours.MTL'], 1],
		['a.mtl b.mtl', { 'a.mtl': green, 'b.mtl': red }, ['a.mtl', 'b.mtl'], 0],
		['part #3.mtl', { 'part #3.mtl': red }, ['part #3.mtl'], 0],
		['part #3.mtl', {}, ['part #3.mtl'], 1],
		['a.mtl # see b.mtl', { 'a.mtl': red }, ['a.mtl'], 0],
		['colours.txt', {}, ['colours.txt'], 1],
	];
	for (const [line, files, companions, missing] of cases) {
		const model = await parse({ 'a.obj': `mtllib ${line}\n${SQUARE}usemtl red\nf 1 2 3\n`, ...files });
		assert.deepEqual(model.companions, companions, line);
		assert.equal(model.warnings.length, missing, line);
		assert.equal(model.bodies[0]?.color, Object.values(files).includes(red) ? '#ff0000' : undefined, line);
	}
});

test('d decides about transparency, and Tr only without it', async () => {
	const opacities: [string, number | undefined][] = [['d 1.0\nTr 1.0', undefined], ['Tr 1.0\nd 1.0', undefined], ['d 0.25\nTr 0.75', 0.25], ['Tr 0.75', 0.25], ['Tr 0', undefined], ['Tr 1.0', undefined]];
	for (const [lines, opacity] of opacities) {
		// The first material must not have an effect on the second.
		const mtl = `newmtl first\nd 0.1\nnewmtl red\n${lines}\n`;
		const model = await parse({ 'a.obj': `mtllib a.mtl\n${SQUARE}usemtl red\nf 1 2 3\n`, 'a.mtl': mtl });
		assert.equal(model.bodies[0]?.opacity, opacity, lines);
	}
});

test('parts that cannot be seen are reported', async () => {
	const model = await parse({ 'a.obj': `mtllib a.mtl\n${SQUARE}usemtl red\nf 1 2 3\n`, 'a.mtl': 'newmtl red\nd 0\n' });
	assert.equal(model.bodies[0]?.opacity, 0);
	assert.deepEqual(model.warnings, ['Some parts are completely transparent and cannot be seen.']);
});

test('colours that do not exist are reported', async () => {
	const used = `${SQUARE}usemtl red\nf 1 2 3\n`;
	assert.deepEqual((await parse({ 'a.obj': `mtllib a.mtl\n${used}`, 'a.mtl': 'newmtl rad\nKd 1 0 0\n' })).warnings, ['Some parts use a colour that does not exist in the colour files.']);
	// Without a colour file, it is just a name.
	assert.deepEqual((await parse({ 'a.obj': used })).warnings, []);
	assert.match((await parse({ 'a.obj': `mtllib a.mtl\n${used}`, 'a.mtl': 'newmtl red\nKd 1 0\n' })).warnings.join(), /Line 2: a number is missing/);
});

test('lines that are not understood are reported', async () => {
	const model = await parse({ 'a.obj': `${SQUARE}s off\ng top\nvt 0 0\n\nxf 1 2 3\nf 1 2 3\nwrong\n` });
	assert.deepEqual(model.warnings, ['2 lines of the file were not understood and were ignored. The first one is line 9.']);
});

test('a byte order mark does not hide the first line', async () => {
	const mark = [0xef, 0xbb, 0xbf];
	const text = [...new TextEncoder().encode('v 5 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 2 3 4\n# ')];
	// The last byte is not valid in UTF-8.
	for (const end of [[], [0xfc]]) {
		const model = await parse({ 'a.obj': new Uint8Array([...mark, ...text, ...end]) });
		assertBounds(model, { min: [0, 0, 0], max: [1, 1, 0] });
		assert.deepEqual(model.warnings, []);
	}
});

test('one damaged colour does not affect the others', async () => {
	const model = await parse({
		'a.obj': `mtllib a.mtl\n${SQUARE}usemtl red\nf 1 2 3\nusemtl green\nf 1 3 4\nusemtl blue\nf 1 2 4\n`,
		'a.mtl': 'newmtl red\nKd 1,0 0 0\nd 0.5\nnewmtl green\nKd 0 1 0\nd half\nnewmtl blue\nKd 0 0 1\n',
	});
	assert.deepEqual(model.bodies.map(({ color, opacity }) => [color, opacity]), [[undefined, 0.5], ['#00ff00', undefined], ['#0000ff', undefined]]);
	assert.deepEqual(model.warnings, ['The colours in a.mtl could not be read completely. Line 2: “1,0” is not a number. There are 2 such lines.']);
});

test('names keep all their spaces', async () => {
	const files = { 'my  colours.mtl': 'newmtl dark  red\nKd 0.5 0 0\nnewmtl dark red\nKd 1 0 0\n' };
	const obj = `mtllib gone.mtl  my  colours.mtl\n${SQUARE}o Bolt  1\nusemtl dark  red\nf 1 2 3\no Bolt 1\nusemtl dark red\nf 1 3 4\n`;
	const model = await parse({ 'a.obj': obj, ...files });
	assert.deepEqual(model.bodies.map(({ name, color }) => [name, color]), [['Bolt  1', '#800000'], ['Bolt 1', '#ff0000']]);
	assert.deepEqual(model.companions, ['gone.mtl', 'my  colours.mtl']);
	assert.deepEqual((await parse({ 'a.obj': obj.replace('gone.mtl  ', ''), ...files })).companions, ['my  colours.mtl']);
});

test('a # can be a part of a name', async () => {
	const model = await parse({
		'a.obj': `mtllib a.mtl\n${SQUARE}o Bolt #1\nusemtl Material #25\nf 1 2 3\no Bolt #2\nusemtl Material #26\nf 1 3 4\no Bolt #3\nusemtl Material #27\nf 1 2 4\n`,
		'a.mtl': 'newmtl Material #25\nKd 1 0 0\nnewmtl Material #26\nKd 0 1 0\n',
	});
	// The third material does not exist and must not get the colour of another one.
	assert.deepEqual(model.bodies.map(({ name, color }) => [name, color]), [['Bolt #1', '#ff0000'], ['Bolt #2', '#00ff00'], ['Bolt #3', undefined]]);
});

test('the place of a colour file does not matter', async () => {
	const files = { 'a.mtl': 'newmtl red\nKd 1 0 0\n', 'b.mtl': 'newmtl red #1\nKd 0 0 1\n' };
	const faces = 'usemtl red #1\nf 1 2 3\nusemtl red # as before\nf 1 3 4\nusemtl red\nf 1 2 4\n';
	for (const obj of [`mtllib a.mtl\n${SQUARE}${faces}mtllib b.mtl\n`, `${SQUARE}${faces}mtllib a.mtl \\\nb.mtl`, `mtllib b.mtl a.mtl\n${SQUARE}${faces}`]) {
		const model = await parse({ 'a.obj': obj, ...files });
		assert.deepEqual(model.bodies.map(({ name, color }) => [name, color]), [['a (red #1)', '#0000ff'], ['a (red)', '#ff0000']]);
		assert.equal(trianglesOf(model), 3);
		assert.deepEqual(model.warnings, []);
	}
});

test('a file may mix all kinds of line ends', async () => {
	for (const ends of ['\r\r\r\r\n\r', '\n\n\n\r\n\n', '\r\n\r\n\n\r\r\n']) {
		const separators = ends.match(/\r\n|\r|\n/g) ?? [];
		const text = ['v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'f 1 2 3', 'wrong', 'f 1 2 9'].map((line, i) => line + (separators[i % separators.length] as string)).join('');
		await assertFails({ 'a.obj': text }, /Line 6: this face uses element 9/);
		const model = await parse({ 'a.obj': text.replace('f 1 2 9', '') });
		assert.equal(trianglesOf(model), 1);
		assert.match(model.warnings.join(), /The first one is line 5/);
	}
});

test('a comment can follow a name with a #', async () => {
	const colours = 'newmtl Material\nKd 0 0 1\nnewmtl Material #25\nKd 1 0 0\n';
	const expected = [['Material #25', '#ff0000'], ['Material #25 # old', '#ff0000'], ['Material #25 #old # x', '#ff0000'], ['Material #26 # old', '#0000ff'], ['Material ##25', '#0000ff'], ['Mat #25 # old', undefined]] as const;
	for (const [name, color] of expected) {
		const model = await parse({ 'a.obj': `mtllib a.mtl\n${SQUARE}usemtl ${name}\nf 1 2 3\n`, 'a.mtl': colours });
		assert.equal(model.bodies[0]?.color, color, name);
		assert.equal(model.warnings.length, color ? 0 : 1, name);
	}
});

test('a colour file without any colour is reported', async () => {
	const obj = `mtllib a.mtl\n${SQUARE}usemtl red\nf 1 2 3\n`;
	const utf16 = new Uint8Array([...'\ufeffnewmtl red\nKd 1 0 0\n'].flatMap((letter) => [letter.charCodeAt(0) & 0xff, letter.charCodeAt(0) >> 8]));
	for (const content of ['', '# nothing\n', utf16]) {
		assert.match((await parse({ 'a.obj': obj, 'a.mtl': content })).warnings.join(), /colour that does not exist in the colour files/);
		assert.deepEqual((await parse({ 'a.obj': obj.replace('usemtl red\n', ''), 'a.mtl': content })).warnings, []);
	}
	// Without a colour file, there is nothing that could be missing in it.
	assert.deepEqual((await parse({ 'a.obj': obj })).warnings, ['The file a.mtl with the colours cannot be read.']);
	assert.deepEqual((await parse({ 'a.obj': obj.replace('mtllib a.mtl\n', '') })).warnings, []);
});

test('blank lines take no noticeable time', async () => {
	const start = performance.now();
	await parse({ 'a.obj': `${SQUARE}${'\n'.repeat(1_000_000)}f 1 2 3\n` });
	// It took minutes when the search for objects went through all blank lines again and again.
	assert.ok(performance.now() - start < 10_000);
});

test('long lines with names take no noticeable time', async () => {
	const start = performance.now();
	const files: [names: string, colours: string][] = [
		[`usemtl red${' '.repeat(200_000)}x`, 'newmtl red'],
		[`usemtl red${' #'.repeat(10_000)}\n`.repeat(100), 'newmtl red'],
		['usemtl red', `newmtl red${' # '.repeat(100_000)}\u2028x`],
	];
	for (const [names, colours] of files) {
		const model = await parse({ 'a.obj': `mtllib a.mtl\n${SQUARE}${names}\nf 1 2 3\n`, 'a.mtl': `${colours}\nKd 1 0 0\n` });
		assert.equal(model.bodies[0]?.color, names.endsWith('x') ? undefined : '#ff0000');
	}
	// Each of them took more than ten seconds when parts of a line were searched again and again.
	assert.ok(performance.now() - start < 10_000);
});

test('coordinates beyond 32 bits are left out and reported', async () => {
	const model = await parse({ 'a.obj': `${SQUARE}v 1e39 0 0\nf 1 2 3\nf 1 2 5\n` });
	assertBounds(model, { min: [0, 0, 0], max: [2, 3, 0] });
	assert.deepEqual(model.warnings, ['1 triangles with invalid coordinates are not shown.']);
	await assertFails({ 'a.obj': `${SQUARE}v 0 0 -1e200\nf 1 2 5\n` }, /no usable triangles/);
});

test('long lines may be continued, and what is left out is reported', async () => {
	const model = await parse({ 'a.obj': `mtllib gone.mtl\n${SQUARE}f 1 2 \\\n3 4\nl 1 2\nl 2 3\np 1\n` });
	assert.equal(trianglesOf(model), 2);
	assert.deepEqual(model.companions, ['gone.mtl']);
	assert.deepEqual(model.warnings, ['The file gone.mtl with the colours cannot be read.', 'Not shown: 2 lines.', 'Not shown: 1 points.']);
	const unfinished = await parse({ 'a.obj': `${SQUARE}f 1 2 3\nf 1 3 \\\n4 \\` });
	assert.equal(trianglesOf(unfinished), 2);
	const textured = await parse({ 'a.obj': `mtllib a.mtl\n${SQUARE}usemtl wood\nf 1 2 3\n`, 'a.mtl': 'newmtl wood\nmap_Kd wood.png\n' });
	assert.deepEqual(textured.warnings, ['Textures are not shown.']);
	const damaged = await parse({ 'a.obj': `mtllib a.mtl\n${SQUARE}f 1 2 3\n`, 'a.mtl': 'newmtl red\nKd red\n' });
	assert.match(damaged.warnings.join(), /colours in a.mtl .* Line 2: “red” is not a number/);
});

test('a file that may be cut off inside a face is reported', async () => {
	const text = `${Array.from({ length: 30 }, (_, i) => `v ${i} ${i * i} 0\n`).join('')}f 1 2 3\n`;
	for (const end of ['f 10 20 3', 'f 10 20 30', 'f 10 20 30 ', 'f 10 20 30 \\\n', 'f 10//1 20//1 3/']) {
		const { warnings } = await parse({ 'a.obj': text + end });
		assert.deepEqual(warnings, ['Line 32 has no line end, so the file may be cut off there. In that case, the last face is wrong.'], end);
	}
	// A line that ends is complete. Without its end, a line of another kind cannot change a face before it.
	for (const end of ['', 'f 10 20 30\n', 'f 10 20 30\r', 'f 10 20 30\r\n', 'f 10 20 30\n  ', 'f 10 20 30\n# end', 'f 10 20 30\nv 1 2 3']) {
		assert.deepEqual((await parse({ 'a.obj': text + end })).warnings, [], end);
	}
});

test('broken files name the problem', async () => {
	await assertFails({ 'a.obj': '' }, /empty/);
	await assertFails({ 'a.obj': new Uint8Array([0x64, 0x86, 3, 0, 0, 0]) }, /compiled object file/);
	await assertFails({ 'a.obj': 'Dear reader,\nthis is not a model.\n' }, /no triangles/);
	await assertFails({ 'a.obj': SQUARE }, /no triangles/);
	await assertFails({ 'a.obj': `${SQUARE}f 1 2` }, /Line 5: a face needs at least three corners/);
	await assertFails({ 'a.obj': `${SQUARE}f 1 2 5` }, /Line 5: this face uses element 5, but the file has only 4/);
	await assertFails({ 'a.obj': `${SQUARE}f 1 2 -5` }, /element -5/);
	await assertFails({ 'a.obj': 'v 0 0' }, /Line 1: a number is missing/);
	await assertFails({ 'a.obj': 'v 0 0 nan' }, /Line 1: “nan” is not a number/);
	await assertFails({ 'a.obj': `${SQUARE}f 1 2 \\\n3 \\\n9` }, /Line 7: this face uses element 9/);
});
