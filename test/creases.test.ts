import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creasesOf } from '../src/core/creases.ts';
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
