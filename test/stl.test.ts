import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelError } from '../src/core/parsers/input.ts';
import { areaOf, assertBounds, assertFails, fixture, fixtureJson, parse, trianglesOf, volumeOf } from './helpers/parse.ts';

const triangle = (...corners: number[][]) => `facet normal 0 0 0\nouter loop\n${corners.map((c) => `vertex ${c.join(' ')}`).join('\n')}\nendloop\nendfacet\n`;
const ONE = triangle([0, 0, 0], [1, 0, 0], [0, 1, 0]);

/** Binary STL with one triangle for each list of nine coordinates. */
function binary(header: string, triangles: number[][], attribute = 0): Uint8Array {
	const bytes = new Uint8Array(84 + triangles.length * 50);
	const view = new DataView(bytes.buffer);
	bytes.set(new TextEncoder().encode(header));
	view.setUint32(80, triangles.length, true);
	triangles.forEach((corners, i) => {
		corners.forEach((value, k) => view.setFloat32(84 + i * 50 + 12 + k * 4, value, true));
		view.setUint16(84 + i * 50 + 48, attribute, true);
	});
	return bytes;
}

test('reads a text STL', async () => {
	const { units, triangles, boundingBox } = (await fixtureJson('others.json'))['box-ascii.stl'];
	const model = await parse({ 'box-ascii.stl': await fixture('box-ascii.stl') });
	assert.equal(model.units, units);
	assert.equal(trianglesOf(model), triangles);
	assertBounds(model, boundingBox);
	assert.ok(Math.abs(volumeOf(model) - 40 * 20 * 10) < 0.01);
});

test('reads binary STLs of the bracket', async () => {
	const { boundingBox, volume, meshes } = await fixtureJson('bracket.json');
	for (const [name, { deflection }] of Object.entries<any>(meshes)) {
		const bytes = await fixture(name);
		const model = await parse({ [name]: bytes });
		assert.equal(trianglesOf(model), (bytes.length - 84) / 50);
		assertBounds(model, boundingBox);
		// The facets cut the round holes and the fillet by at most the deflection.
		const roundArea = 2 * Math.PI * (4 + 4 + 6) * 8 + (Math.PI / 2) * 5 * 8;
		assert.ok(Math.abs(volumeOf(model) - volume) < roundArea * deflection, `${name}: ${volumeOf(model)}`);
		assert.deepEqual(model.tree, [{ name: name.replace('.stl', ''), children: [], bodies: [0] }]);
	}
});

test('a binary file may start with the word solid', async () => {
	const model = await parse({ 'a.stl': binary('solid facet', [[0, 0, 0, 2, 0, 0, 0, 3, 0]]) });
	assert.equal(trianglesOf(model), 1);
	assertBounds(model, { min: [0, 0, 0], max: [2, 3, 0] });
});

test('every solid of a text file becomes a part with its name', async () => {
	const model = await parse({ 'a.stl': `solid left arm\r\n${ONE}endsolid left arm\r\nSOLID\r\n${ONE.toUpperCase()}ENDSOLID\r\n` });
	assert.deepEqual(model.bodies.map((body) => body.name), ['left arm', 'a']);
});

test('coordinates far from zero keep their precision', async () => {
	const x = 4_500_000;
	const model = await parse({ 'a.stl': `solid\n${triangle([x, 0, 0], [x + 2, 0, 0], [x, 3, 0])}endsolid` });
	assert.deepEqual(model.bounds, { min: [x, 0, 0], max: [x + 2, 3, 0] });
	assert.ok(model.shapes[0]?.positions.every((value) => Math.abs(value) < 4));
});

test('text files keep the digits that 32 bits would lose', async () => {
	const x = 4_500_000;
	const model = await parse({ 'a.stl': `solid\n${triangle([x + 0.01, 0, 0], [x + 0.03, 0, 0], [x + 0.01, 0.04, 0])}endsolid` });
	assertBounds(model, { min: [x + 0.01, 0, 0], max: [x + 0.03, 0.04, 0] }, 1e-8);
});

test('text files may leave out the lines around a solid', async () => {
	const unfinished = await parse({ 'a.stl': `solid left\n${ONE}solid right\n${ONE}${ONE}endsolid right\n` });
	assert.deepEqual(unfinished.bodies.map((body) => body.name), ['left', 'right']);
	assert.equal(trianglesOf(unfinished), 3);
	const outside = await parse({ 'a.stl': `solid left\n${ONE}endsolid left\n${ONE}${ONE}` });
	assert.deepEqual(outside.bodies.map((body) => body.name), ['left', 'a']);
	assert.equal(trianglesOf(outside), 3);
	const alone = await parse({ 'a.stl': ONE });
	assert.deepEqual([alone.bodies.map((body) => body.name), trianglesOf(alone), alone.warnings], [['a'], 1, []]);
	for (const lines of [1, 100]) {
		const commented = await parse({ 'a.stl': `${'# made by a script\n'.repeat(lines)}solid b\n${ONE}endsolid b\n` });
		assert.deepEqual([commented.bodies.map((body) => body.name), trianglesOf(commented)], [['b'], 1]);
		assert.deepEqual(commented.warnings, [`${lines} lines of the file were not understood and were ignored. The first one is line 1.`]);
	}
});

test('a text file that is cut off never shows a wrong triangle', async () => {
	const corners = [[0, 0, 0], [1.25, 0, 0], [0, 1.25, 0.125]];
	const text = `solid a\n${triangle(...corners)}endsolid a\n${triangle(...corners)}${triangle(...corners)}`;
	const area = areaOf(await parse({ 'a.stl': text })) / 3;
	for (let length = 1; length <= text.length; length++) {
		const model = await parse({ 'a.stl': text.slice(0, length) }).catch((error) => (assert.ok(error instanceof ModelError, String(error)), undefined));
		if (model) {
			assertBounds(model, { min: [0, 0, 0], max: [1.25, 1.25, 0.125] });
			assert.ok(Math.abs(areaOf(model) / trianglesOf(model) - area) < 1e-6, text.slice(0, length));
		}
	}
	// All three corners are complete here, or seem to be.
	for (const end of ['.125', 'endloop', 'endfacet']) {
		await assertFails({ 'a.stl': text.slice(0, text.lastIndexOf(end) + end.length - 1) }, /cut off: the line “endfacet” is missing/);
	}
	assert.equal(trianglesOf(await parse({ 'a.stl': text.slice(0, text.lastIndexOf('facet normal')) })), 2);
});

test('comments in text files do not matter', async () => {
	const texts = [
		`# 12 triangles, 8 vertex positions, one solid\nsolid a\n${ONE}endsolid a\n`,
		`solid a\n${ONE.replaceAll('0\n', '0 # vertex of a facet\n')}endsolid a # end of the solid\n`,
	];
	for (const text of texts) {
		const model = await parse({ 'a.stl': text });
		assert.deepEqual(model.bodies.map((body) => body.name), ['a']);
		assert.equal(trianglesOf(model), 1);
		assertBounds(model, { min: [0, 0, 0], max: [1, 1, 0] });
	}
});

test('a text file without its last line is shown with a warning', async () => {
	const text = new TextDecoder().decode(await fixture('box-ascii.stl'));
	const warning = 'The file does not end with “endsolid”. It may be cut off, and parts can be missing.';
	for (const end of ['', 'end', 'endsoli']) {
		const model = await parse({ 'a.stl': text.slice(0, text.lastIndexOf('endsolid')) + end });
		assert.equal(trianglesOf(model), 12);
		assert.equal(model.warnings.at(-1), warning, end);
		assert.ok(model.mayBeCutOff);
	}
	assert.equal((await parse({ 'a.stl': text })).mayBeCutOff, false);
	assert.deepEqual((await parse({ 'a.stl': `solid a\n${ONE}endsolid a\nsolid b\n${ONE}` })).warnings, [warning]);
	await assertFails({ 'a.stl': 'solid a\n' }, /no triangles/);
});

test('text from older programs is read', async () => {
	const names = async (text: Uint8Array) => (await parse({ 'a.stl': text })).bodies.map(({ name }) => name);
	const windows = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
	assert.deepEqual(await names(windows(`solid Gr\u00fcn\n${ONE}endsolid\nsolid Gr\u00e4n\n${ONE}endsolid\n`)), ['Grün', 'Grän']);
	assert.deepEqual(await names(new TextEncoder().encode(`\ufeffsolid Grün\n${ONE}endsolid\n`)), ['Grün']);
	for (const [first, second] of [['\r', '\n'], ['\r\n', '\r']] as const) {
		let i = 0;
		const text = `solid a\n${ONE}wrong\nendsolid`.replaceAll('\n', () => (i++ % 2 ? first : second));
		const model = await parse({ 'a.stl': text });
		assert.deepEqual([trianglesOf(model), model.warnings], [1, ['1 lines of the file were not understood and were ignored. The first one is line 9.']]);
	}
});

test('several statements in one line are not supported and never show a wrong model', async () => {
	const words = ONE.replaceAll('\n', ' ').trim();
	const corners = ONE.replaceAll('\nvertex', ' vertex');
	for (const text of [`solid a\n${words}\n${words}\nendsolid a`, `solid a\n${ONE}${words}\n${ONE}endsolid a`, `solid a\n${corners}endsolid a`]) {
		await assertFails({ 'a.stl': text }, /this facet has [01] instead of three corners/);
	}
	await assertFails({ 'a.stl': `solid a ${words} endsolid a` }, /no triangles/);
});

test('every facet of a text file has exactly three corners', async () => {
	const corner = 'vertex 1 1 1\n';
	for (const [count, corners] of [[0, ''], [2, corner.repeat(2)], [4, corner.repeat(4)], [6, corner.repeat(6)]] as const) {
		await assertFails({ 'a.stl': `solid a\n${ONE}facet normal 0 0 1\nouter loop\n${corners}endloop\nendfacet\nendsolid a` }, new RegExp(`this facet has ${count} instead of three corners`));
	}
	// Two damaged facets that have three corners together.
	await assertFails({ 'a.stl': `solid a\nfacet normal 0 0 1\nouter loop\n${corner}facet normal 0 0 1\nouter loop\n${corner.repeat(2)}endloop\nendfacet\nendsolid a` }, /Line 5: this facet has 1/);
});

test('what is left out is reported', async () => {
	const good = [0, 0, 0, 1, 0, 0, 0, 1, 0];
	const damaged = await parse({ 'a.stl': binary('', [good, [0, 0, NaN, 1, 0, 0, 0, 1, 0]]) });
	assert.equal(trianglesOf(damaged), 1);
	assert.match(damaged.warnings.join(), /1 triangles with invalid coordinates/);
	assert.match((await parse({ 'a.stl': binary('', [good], 0x801f) })).warnings.join(), /colours/);
	assert.match((await parse({ 'a.stl': new Uint8Array([...binary('', [good]), 1, 2, 3]) })).warnings.join(), /last 3 bytes/);
	assert.match((await parse({ 'a.stl': `solid\ncolor 1 0 0\n${ONE}endsolid` })).warnings.join(), /1 lines/);
	assert.deepEqual((await parse({ 'a.stl': binary('', [good]) })).warnings, []);
});

test('broken files name the problem', async () => {
	const bracket = await fixture('bracket-coarse.stl');
	const text = new TextDecoder().decode(await fixture('box-ascii.stl'));
	await assertFails({ 'a.stl': '' }, /empty/);
	await assertFails({ 'a.stl': bracket.subarray(0, 10_000) }, /cut off: it has 10000 of 20684 bytes/);
	await assertFails({ 'a.stl': new Uint8Array(50) }, /cut off: it has 50 of at least 84/);
	// Only a part of the header, which looks like any text.
	await assertFails({ 'a.stl': bracket.subarray(0, 50) }, /or it is cut off\.$/);
	await assertFails({ 'a.stl': text.slice(0, text.lastIndexOf('endfacet')) }, /cut off: the line “endfacet” is missing/);
	await assertFails({ 'a.stl': text.slice(0, text.lastIndexOf('vertex') + 8) }, /number/);
	for (const length of [1, 10]) {
		await assertFails({ 'a.stl': 'This is a letter and not a model. '.repeat(length) }, /^This is not an STL file, or it is cut off\.$/);
	}
	await assertFails({ 'a.stl': binary('', []) }, /no triangles/);
	await assertFails({ 'a.stl': binary('', [Array(9).fill(NaN), Array(9).fill(Infinity)]) }, /no usable triangles\. 2 triangles with invalid coordinates/);
	await assertFails({ 'a.stl': 'solid empty\nendsolid empty' }, /no triangles/);
	await assertFails({ 'a.stl': `solid\n${ONE.replace('vertex 1 0 0', 'vertex 1,5 0 0')}endsolid` }, /Line 5: “1,5” is not a number/);
	await assertFails({ 'a.stl': `solid\n${ONE.replace('vertex 1 0 0', 'vertex 1 0')}endsolid` }, /Line 5: a number is missing/);
	await assertFails({ 'a.stl': `solid\n${ONE.replace('vertex 1 0 0\n', '')}endsolid` }, /three corners/);
	const noEnd = 'facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\n';
	for (const rest of ['endsolid', 'solid b\nendsolid b']) {
		await assertFails({ 'a.stl': `solid a\n${ONE}${noEnd}${rest}` }, /three corners/);
	}
	await assertFails({ 'a.stl': `solid a\n${ONE}endsolid a\n${noEnd}` }, /cut off: the line “endfacet” is missing/);
});
