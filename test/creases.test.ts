import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creasesOf } from '../src/core/creases.ts';
import { ModelBuilder } from '../src/core/parsers/modelBuilder.ts';
import { fixture, fixtureJson, parse } from './helpers/parse.ts';

type Line = [from: number[], to: number[]];

const linesOf = (positions: Float32Array, indices: Uint32Array): Line[] => {
	const point = (vertex: number) => [...positions.subarray(vertex * 3, vertex * 3 + 3)];
	const lines = creasesOf(positions, indices);
	return Array.from({ length: lines.length / 2 }, (_, i) => [point(lines[i * 2] ?? 0), point(lines[i * 2 + 1] ?? 0)]);
};
const lengthOf = ([a, b]: Line) => Math.hypot(...a.map((value, i) => value - (b[i] ?? 0)));
const total = (lines: Line[]) => lines.reduce((sum, line) => sum + lengthOf(line), 0);

async function outlinesOf(name: string): Promise<Line[]> {
	const { shapes } = await parse({ [name]: await fixture(name) });
	return shapes.flatMap(({ positions, indices }) => linesOf(positions, indices));
}

test('a box has 12 edges and no diagonals', async () => {
	const lines = await outlinesOf('box-ascii.stl');
	assert.equal(lines.length, 12);
	assert.ok(Math.abs(total(lines) - 4 * (40 + 20 + 10)) < 1e-3);
	const { shapes } = await parse({ 'box-ascii.stl': await fixture('box-ascii.stl') });
	assert.equal(shapes[0]?.outlines?.length, 2 * 12, 'a model contains them already');
});

test('the outlines of the bracket are those of its faces', async () => {
	const { gussets, holes, chamfer, upright } = await fixtureJson('bracket.json');
	const lines = await outlinesOf('bracket-fine.stl');
	/** Length of all outlines whose ends both pass the test. */
	const length = (isWanted: (point: number[]) => boolean) => total(lines.filter((line) => line.every(isWanted)));
	const isNear = (a: number | undefined, b: number) => Math.abs((a ?? NaN) - b) < 0.01;

	// The slope of each gusset: two long sides, and one short side at each end.
	for (const x of gussets.centersX) {
		const slope = length(([px, py, pz]) => isNear(Math.abs((px ?? NaN) - x), gussets.thickness / 2) && isNear((pz ?? NaN) - 8 - ((py ?? NaN) - (22 - gussets.leg)), 0));
		assert.ok(Math.abs(slope - 2 * gussets.leg * Math.SQRT2 - 2 * gussets.thickness) < 0.05, `gusset at ${x}: ${slope}`);
	}
	// A round hole has two circles and no lines along its axis.
	for (const { center, radius } of [holes.baseLeft, holes.baseRight]) {
		const circles = length(([px, py]) => isNear(Math.hypot((px ?? NaN) - center[0], (py ?? NaN) - center[1]), radius));
		assert.ok(Math.abs(circles - 2 * 2 * Math.PI * radius) < 0.2, `${circles}`);
	}
	// Both long sides of the chamfer and both ends.
	const [, y, z] = chamfer.edgeMidpoint;
	const around = length(([, py, pz]) => (isNear(py, y) && isNear(pz, z - chamfer.size)) || (isNear(py, y + chamfer.size) && isNear(pz, z)));
	assert.ok(Math.abs(around - 2 * chamfer.length - 2 * chamfer.size * Math.SQRT2) < 0.01, `${around}`);
	// The rounded corner passes smoothly into its neighbours: no line where it begins.
	assert.equal(lines.filter((line) => line.every(([px, , pz]) => isNear(px, upright.min[0]) && isNear(pz, upright.max[2] - 5))).length, 0);
});

test('borders and lines with more than two triangles count, triangles without area do not', () => {
	// Four corners of a square, a point above its middle line, and a corner that is there twice.
	const positions = Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0.5, 0.5, 1, -0, 0, 0);
	const count = (...indices: number[]) => creasesOf(positions, Uint32Array.from(indices)).length / 2;
	assert.equal(count(0, 1, 2), 3);
	assert.equal(count(0, 1, 2, 5, 2, 3), 4, 'the diagonal of a flat square is no crease');
	assert.equal(count(0, 1, 2, 0, 3, 2), 4, 'also if one half is inside out');
	assert.equal(count(0, 1, 2, 5, 2, 3, 0, 2, 4), 4 + 1 + 2, 'three triangles at the diagonal');
	assert.equal(count(0, 1, 2, 0, 5, 2, 5, 2, 3), 4, 'a triangle whose corners are at two places');
	assert.equal(count(), 0);
});

test('triangles without area do not hide an edge, and add none', () => {
	/** A square and a second one behind its upper side, turned upwards by an angle in degrees. */
	const outline = (angle: number, corners: number[], triangles: number[]) => {
		const [y, z] = [3 + 3 * Math.cos((angle * Math.PI) / 180), 3 * Math.sin((angle * Math.PI) / 180)];
		// 0 to 3 are the first square. 4 and 5 are the far side of the second one. The others lie on the side between them.
		const positions = [0, 0, 0, 3, 0, 0, 3, 3, 0, 0, 3, 0, 3, y, z, 0, y, z, ...corners.flatMap((x) => [x, 3, 0])];
		return total(linesOf(Float32Array.from(positions), Uint32Array.from(triangles)));
	};
	const first = [0, 1, 2, 0, 2, 3];
	// The second square has corners at 1 and 2 on the common side. Two triangles without area fill the gap.
	const second = [3, 6, 5, 6, 7, 5, 7, 2, 4, 7, 4, 5];
	const gap = [[3, 2, 6], [6, 2, 7]];
	for (const triangles of [[...first, ...second, ...gap.flat()], [...gap.toReversed().flat(), ...second, ...first]]) {
		assert.ok(Math.abs(outline(90, [1, 2], triangles) - 7 * 3) < 1e-5, 'a sharp edge');
		assert.ok(Math.abs(outline(0, [1, 2], triangles) - 6 * 3) < 1e-5, 'a flat surface');
	}
	// Both squares have a corner of their own on the common side, and two triangles without area share that side.
	const shared = [0, 1, 7, 0, 7, 3, 1, 2, 7, 3, 6, 5, 6, 4, 5, 6, 2, 4, 3, 7, 2, 3, 2, 6];
	assert.ok(Math.abs(outline(90, [1, 2], shared) - 7 * 3) < 1e-5, 'a sharp edge with a corner on each side');
	assert.ok(Math.abs(outline(0, [1, 2], shared) - 6 * 3) < 1e-5, 'a flat surface with a corner on each side');
});

test('an edge can end in the middle of the side of a triangle', () => {
	// A square, and behind its upper side from 0 to 3 a flat face up to 1 and an upright one after it.
	const positions = Float32Array.of(0, 0, 0, 3, 0, 0, 3, 3, 0, 0, 3, 0, 1, 3, 0, 2, 3, 0, 0, 6, 0, 1, 3, 3);
	const triangles = [[0, 1, 5], [1, 2, 5], [0, 5, 3], [3, 4, 6], [4, 2, 7]];
	// The square has a corner at 2. Two triangles without area share the whole side.
	const gap = [[3, 2, 4], [3, 5, 2]];
	for (const all of [[...triangles, ...gap], [...triangles, ...gap.toReversed()]]) {
		const lines = linesOf(positions, Uint32Array.from(all.flat())).filter((line) => line.every(([, y, z]) => y === 3 && z === 0));
		assert.deepEqual([total(lines), Math.min(...lines.flat().map(([x]) => x ?? NaN))], [2, 1]);
	}
});

test('a strip as thin as the rounding does not stop the search for other outlines', () => {
	for (const width of [0.001, 0.002, 0.01]) {
		// A flat plane: a plate below, the strip, a plate above, and a triangle whose lower side has 29 corners more.
		const positions = [0, -50, 100, -50, 0, 0, 100, 0, 0, width, 100, width, 0, 50, 100, 50, 40, 90, ...Array.from({ length: 29 }, (_, i) => [3 + i * 3.3, 50]).flat()];
		const row = [6, ...Array.from({ length: 29 }, (_, i) => 9 + i), 7];
		const triangles = [[0, 1, 3], [0, 3, 2], [2, 3, 5], [2, 5, 4], [4, 5, 7], [4, 7, 6]];
		row.slice(1).forEach((corner, i) => triangles.push([row[i] ?? 0, corner, 8]));
		row.slice(2).forEach((corner, i) => triangles.push([6, corner, row[i + 1] ?? 0]));
		const points = Float32Array.from({ length: (positions.length / 2) * 3 }, (_, i) => (i % 3 === 2 ? 5 : (positions[Math.trunc(i / 3) * 2 + (i % 3)] ?? 0) + 100));
		for (const all of [triangles, triangles.toReversed()]) {
			assert.equal(linesOf(points, Uint32Array.from(all.flat())).length, 9, `the border of the plane, strip ${width}`);
		}
	}
});

test('rounding in a text file adds no lines, near zero and far from it', async () => {
	// A flat plate, with a row of corners on the line through its middle. X is rounded most, and points out of the plate.
	const row = [0, 0.13, 0.31, 0.47, 0.83, 1];
	const plate = (shift: number, digits: number) => {
		const place = (x: number, y: number) => [120 + shift + 5.4321 * x - 3.1234 * y, 45 + 80.5678 * x - 30.9876 * y, 10 + 20.2468 * x + 65.1357 * y].map((value) => value.toPrecision(digits)).join(' ');
		return [place(0, 1), place(1, 1), place(0, -1), place(1, -1), ...row.map((x) => place(x, 0))];
	};
	const [first, last] = [4, 4 + row.length - 1];
	const triangles = [0, first, last, 0, last, 1];
	for (let i = first; i < last; i++) {
		triangles.push(i + 1, i, 2);
		if (i > first) {
			triangles.push(first, i, i + 1);
		}
	}
	triangles.push(last, 2, 3);
	for (const [digits, distances] of [[6, [0, 1420, 1540, 5000, 90_000]], [7, [9900, 90_000]], [9, [90_000]]] as const) {
		for (const distance of distances) {
			for (let shift = distance; shift < distance + 100; shift += 7.31) {
				const corners = triangles.map((corner) => `vertex ${plate(shift, digits)[corner]}`);
				const facets = Array.from({ length: corners.length / 3 }, (_, i) => `facet normal 0 0 0\nouter loop\n${corners.slice(i * 3, i * 3 + 3).join('\n')}\nendloop\nendfacet\n`);
				const { shapes } = await parse({ 'plate.stl': `solid plate\n${facets.join('')}endsolid plate\n` });
				assert.equal(shapes[0]?.outlines?.length, 2 * 6, `${digits} digits at ${shift}: the four sides, two of them with a corner of the row`);
			}
		}
	}
});

test('a thin plate far from zero has all its edges if its coordinates are exact enough', async () => {
	const { shapes } = await parse({ 'box-ascii.stl': await fixture('box-ascii.stl') });
	for (const { positions, indices } of shapes) {
		// 0.2 thick, 100,000 from zero. Binary files have steps of 0.008 there.
		const exact = Float64Array.from(positions, (value, i) => (i % 3 === 2 ? value / 50 : value * 5) + 100_000.123);
		for (const values of [exact, Float32Array.from(exact)]) {
			const model = new ModelBuilder();
			model.addBody({ name: 'plate', shape: model.addMesh({ positions: values, indices }) ?? NaN });
			const { shapes: [plate] } = model.build({ format: 'stl', units: 'unknown', up: '+Z', tree: [] });
			assert.equal(plate?.outlines?.length, 2 * 12);
		}
	}
});

test('a thin plate with round coordinates far from zero has all its edges', async () => {
	const { shapes } = await parse({ 'box-ascii.stl': await fixture('box-ascii.stl') });
	// 1000 × 500 × 1. Whole numbers, whole numbers with six digits, and metres.
	for (const [offset, scale] of [[[100_000, 200_000, 0], 1], [[100_001, 200_003, 7], 1], [[100, 200, 0], 0.001]] as const) {
		for (const { positions, indices } of shapes) {
			const exact = Float64Array.from(positions, (value, i) => Number(((value / ([40, 20, 10][i % 3] ?? 1)) * ([1000, 500, 1][i % 3] ?? 1) * scale + (offset[i % 3] ?? 0)).toFixed(3)));
			for (const values of [exact, Float32Array.from(exact)]) {
				const model = new ModelBuilder();
				model.addBody({ name: 'plate', shape: model.addMesh({ positions: values, indices }) ?? NaN });
				const { shapes: [plate] } = model.build({ format: 'stl', units: 'unknown', up: '+Z', tree: [] });
				assert.equal(plate?.outlines?.length, 2 * 12, `${offset}`);
			}
		}
	}
});

test('one triangle far away does not change the other outlines', async () => {
	const { shapes } = await parse({ 'bracket-fine.stl': await fixture('bracket-fine.stl') });
	for (const { positions, indices } of shapes) {
		const far = Float32Array.of(...positions, 1e8, 0, 0, 1e8, 1e6, 0, 1e8, 0, 1e6);
		const next = positions.length / 3;
		assert.equal(linesOf(far, Uint32Array.of(...indices, next, next + 1, next + 2)).length, linesOf(positions, indices).length + 3);
	}
});

test('a mesh that contains its triangles twice has the same outlines', async () => {
	const { shapes } = await parse({ 'box-ascii.stl': await fixture('box-ascii.stl') });
	for (const { positions, indices } of shapes) {
		const triangles = Array.from({ length: indices.length / 3 }, (_, i) => [...indices.subarray(i * 3, i * 3 + 3)]);
		const turned = triangles.map((triangle) => triangle.toReversed());
		for (const all of [[...triangles, ...triangles], [...triangles, ...turned], triangles.flatMap((triangle, i) => [triangle, turned[i] ?? []])]) {
			assert.equal(linesOf(positions, Uint32Array.from(all.flat())).length, 12);
		}
	}
});
