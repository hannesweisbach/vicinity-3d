import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelDoc, Shape } from '../src/core/model.ts';
import type { RawMesh } from '../src/core/parsers/modelBuilder.ts';
import { ModelBuilder } from '../src/core/parsers/modelBuilder.ts';
import { modelProblems } from './helpers/check-model.ts';

/** Two triangles that form a 2 × 3 rectangle, seen from above, with normals that lean outwards. */
const SQUARE = [0, 0, 0, 2, 0, 0, 2, 3, 0, 0, 3, 0];
const LEANING = [-1, -1, 2, 1, -1, 2, 1, 1, 2, -1, 1, 2];

function build(positions: number[], normals: number[], indices: number[]): { model: ModelDoc; shape: Shape } {
	const builder = new ModelBuilder();
	const mesh: RawMesh = { positions: Float64Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(indices) };
	const shape = builder.addMesh(mesh) ?? assert.fail('no triangles');
	const body = builder.addBody({ name: 'Part', shape });
	const model = builder.build({ format: 'obj', units: 'unknown', up: '+Z', tree: [{ name: 'Part', children: [], bodies: [body] }] });
	assert.deepEqual(modelProblems(model), []);
	return { model, shape: model.shapes[0] as Shape };
}

/** The normal at each corner of each triangle, rounded. */
function normalsAt({ normals, indices }: Shape, triangle: number): number[][] {
	return [0, 1, 2].map((k) => {
		const vertex = indices[triangle * 3 + k] as number;
		return [...(normals ?? []).slice(vertex * 3, vertex * 3 + 3)].map((value) => Math.round(value * 1000) / 1000);
	});
}

const lean = [[-1, -1, 2], [1, -1, 2], [1, 1, 2], [-1, 1, 2]].map((v) => v.map((value) => Math.round((value / Math.sqrt(6)) * 1000) / 1000));
const UP = [0, 0, 1];

test('a very thin triangle that rounding has turned around does not spoil the shading', () => {
	// Vertex 4 should be in the middle of the line from 0 to 2, but is a little to the right of it.
	const { model, shape } = build([...SQUARE, 1.000001, 1.5, 0], [...LEANING, 0, 0, 1], [0, 1, 2, 0, 2, 3, 0, 2, 4]);
	assert.equal(shape.indices.length, 9);
	assert.deepEqual(normalsAt(shape, 0), [lean[0], lean[1], lean[2]]);
	assert.deepEqual(normalsAt(shape, 1), [lean[0], lean[2], lean[3]]);
	assert.deepEqual(normalsAt(shape, 2), [[0, 0, -1], [0, 0, -1], [0, 0, -1]]);
	assert.deepEqual(model.warnings, []);
});

test('a damaged normal only affects the triangles at its vertex', () => {
	for (const damaged of [[NaN, NaN, NaN], [0, 0, 0], [Infinity, 0, 0]]) {
		const { model, shape } = build(SQUARE, LEANING.toSpliced(9, 3, ...damaged), [0, 1, 2, 0, 2, 3]);
		assert.deepEqual(normalsAt(shape, 0), [lean[0], lean[1], lean[2]]);
		assert.deepEqual(normalsAt(shape, 1), [UP, UP, UP]);
		// Vertex 3 is not used any more, and the second triangle has three of its own.
		assert.equal(shape.positions.length / 3, 3 + 3);
		assert.match(model.warnings.join(), /Some normals in this file are missing, damaged/);
	}
});

test('normals that are wrong nearly everywhere are left out', () => {
	const { model, shape } = build(SQUARE, LEANING.map((value) => -value), [0, 1, 2, 0, 2, 3]);
	assert.equal(shape.normals, undefined);
	assert.equal(shape.positions.length / 3, 4);
	assert.match(model.warnings.join(), /contradict their triangles/);
});

test('a triangle without an area may have a damaged normal', () => {
	const { shape } = build([...SQUARE, 1, 0, 0], [...LEANING, 0, 0, 0], [0, 1, 2, 0, 2, 3, 0, 4, 1]);
	assert.deepEqual(normalsAt(shape, 0), [lean[0], lean[1], lean[2]]);
	assert.equal(shape.indices.length, 9);
});
