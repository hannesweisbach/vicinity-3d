import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Edge, ItemKind, ModelDoc, Placement, Shape } from '../src/core/model.ts';
import { IDENTITY, findItem, numberBodies, placeDirection, placePoint, refOf, transferables } from '../src/core/model.ts';
import { BOX_FACES, boxModel } from './helpers/box.ts';
import { modelProblems } from './helpers/check-model.ts';

/** A quarter turn around Z, then moved by 100 along X. */
const TURNED: Placement = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1];

function shapeOf(model: ModelDoc): Shape {
	return model.shapes[0] as Shape;
}

function drawing(offset: number, placement: Placement): ModelDoc {
	const line: Edge = {
		firstPoint: 0,
		pointCount: 2,
		curve: { kind: 'line', direction: [1, 0, 0] },
		length: 8,
		midpoint: [offset + 4, 0, 0],
		faces: [],
		corners: [0, 1],
		layer: 0,
	};
	const shapes: Shape[] = [
		{
			positions: new Float32Array(),
			indices: new Uint32Array(),
			linePositions: new Float32Array([offset, 0, 0, offset + 8, 0, 0]),
			faces: [],
			edges: [line],
			corners: [
				{ point: [offset, 0, 0], edges: [0] },
				{ point: [offset + 8, 0, 0], edges: [0] },
			],
			texts: [],
		},
	];
	return {
		format: 'dxf',
		units: 'unknown',
		up: '+Z',
		bounds: { min: placePoint(placement, [offset, 0, 0]), max: placePoint(placement, [offset + 8, 0, 0]) },
		shapes,
		bodies: numberBodies(shapes, [{ name: 'Drawing', shape: 0, placement }]),
		tree: [{ name: 'Drawing', children: [], bodies: [0] }],
		layers: [{ name: '0', visible: true, color: '#ff0000' }],
		companions: [],
		warnings: [],
	};
}

test('the box is a valid closed solid with its known dimensions', () => {
	const model = boxModel();
	const { faces, edges, corners } = shapeOf(model);
	assert.deepEqual(modelProblems(model), []);
	assert.deepEqual([faces.length, edges.length, corners.length], [6, 12, 8]);
	assert.ok(edges.every((edge) => new Set(edge.faces).size === 2));
	assert.ok(corners.every((corner) => corner.edges.length === 3));
	assert.equal(faces.reduce((sum, face) => sum + face.area, 0), 2 * (40 * 20 + 40 * 10 + 20 * 10));
	assert.equal(edges.reduce((sum, edge) => sum + edge.length, 0), 4 * (40 + 20 + 10));
	assert.deepEqual(model.bounds, { min: [0, 0, 0], max: [40, 20, 10] });
});

test('every item of every body has its own ref that leads back to it', () => {
	const model = boxModel([IDENTITY, TURNED]);
	const counts: [ItemKind, number][] = [['face', 6], ['edge', 12], ['corner', 8]];
	const items = model.bodies.flatMap((_, body) => [
		{ kind: 'body' as const, body, index: body },
		...counts.flatMap(([kind, count]) => Array.from({ length: count }, (_, index) => ({ kind, body, index }))),
	]);
	const refs = items.map((item) => refOf(model, item));
	assert.deepEqual(modelProblems(model), []);
	assert.equal(new Set(refs).size, 2 * (1 + 6 + 12 + 8));
	assert.deepEqual(refs.map((ref) => findItem(model, ref)), items);
	assert.equal(refOf(model, { kind: 'face', body: 1, index: BOX_FACES.top }), 'f11');
	for (const missing of ['f12', 'e24', 'c16', 'b2', 'x1', 'f', 'f-1', '']) {
		assert.equal(findItem(model, missing), undefined, missing);
	}
});

test('a placement turns and moves points, and only turns directions', () => {
	assert.deepEqual(placePoint(TURNED, [40, 20, 10]), [80, 40, 10]);
	assert.deepEqual(placeDirection(TURNED, [1, 0, 0]), [0, 1, 0]);
	assert.deepEqual(boxModel([TURNED]).bounds, { min: [80, 0, 0], max: [100, 40, 10] });
});

test('a model can be handed over without copying its geometry', () => {
	const large = () => {
		const model = boxModel();
		shapeOf(model).positions = Float32Array.from({ length: 30_000 }, (_, i) => i);
		return model;
	};
	const model = large();
	const { indices } = shapeOf(model);
	assert.deepEqual(structuredClone(model, { transfer: transferables(model) }), large());
	assert.equal(shapeOf(model).positions.length, 0);
	// Handing over many small buffers takes much longer than copying them.
	assert.equal(shapeOf(model).indices.length, indices.length);
	assert.deepEqual(transferables(boxModel()), []);
});

test('a mesh without faces and a drawing without triangles are valid', () => {
	const mesh = boxModel();
	Object.assign(shapeOf(mesh), { normals: undefined, linePositions: new Float32Array(), faces: [], edges: [], corners: [] });
	assert.deepEqual(modelProblems(mesh), []);
	assert.deepEqual(modelProblems(drawing(0, IDENTITY)), []);
});

test('the check knows a pin from a hole', () => {
	// The right side of the box, taken for a piece of a cylinder around the Z axis.
	const pin = { kind: 'cylinder', location: [0, 10, 0], axis: [0, 0, 1], radius: 40, convex: true };
	for (const [surface, problems] of [[pin, 0], [{ ...pin, convex: false }, 1]] as const) {
		const model = boxModel();
		Object.assign(shapeOf(model).faces[BOX_FACES.right] ?? {}, { surface });
		assert.equal(modelProblems(model).length, problems);
	}
});

test('large coordinates belong into the placement', () => {
	const moved: Placement = [...IDENTITY.slice(0, 12), 4_500_000.125, 5_600_000, 0, 1];
	const model = drawing(0, moved);
	assert.deepEqual(modelProblems(model), []);
	assert.deepEqual(model.bounds.min, [4_500_000.125, 5_600_000, 0]);
	assert.match(modelProblems(drawing(4_500_000, IDENTITY)).join(), /far from zero/);
});

test('the check finds broken models', () => {
	const faults: [RegExp, (model: ModelDoc, shape: Shape) => void][] = [
		[/cover all triangles/, (_, shape) => shape.faces.pop()],
		[/cover all triangles/, (_, shape) => shape.faces.reverse()],
		[/cover all line points/, (_, shape) => shape.edges.pop()],
		[/vertex that does not exist/, (_, shape) => shape.indices.fill(24, 0, 1)],
		[/not finite/, (_, shape) => shape.positions.fill(NaN, 0, 1)],
		[/own its buffer/, (_, shape) => (shape.indices = new Uint32Array([...shape.indices, 0]).subarray(0, 36))],
		[/counterclockwise/, (_, shape) => shape.indices.reverse()],
		[/area does not match/, (_, shape) => Object.assign(shape.faces[0] ?? {}, { area: 500 })],
		[/face the same way/, (_, shape) => Object.assign(shape.faces[0]?.surface ?? {}, { normal: [0, 1, 0] })],
		[/length 1/, (_, shape) => Object.assign(shape.edges[0]?.curve ?? {}, { direction: [2, 0, 0] })],
		[/belong together/, (_, shape) => Object.assign(shape.faces[0] ?? {}, { inferred: true })],
		[/length does not match/, (_, shape) => Object.assign(shape.edges[0] ?? {}, { length: 50 })],
		[/midpoint is not on/, (_, shape) => Object.assign(shape.edges[0] ?? {}, { midpoint: [20, 5, 0] })],
		[/open but has no corners/, (_, shape) => Object.assign(shape.edges[0] ?? {}, { corners: [] })],
		[/does not end at its corner/, (_, shape) => Object.assign(shape.corners[0] ?? {}, { point: [1, 0, 0] })],
		[/a face does not exist/, (_, shape) => shape.edges[0]?.faces.push(6)],
		[/not start or end here/, (_, shape) => shape.corners[0]?.edges.push(5)],
		[/more than turn and move/, (model) => Object.assign(model.bodies[0] ?? {}, { placement: IDENTITY.map((n) => n * 2) })],
		[/not numbered in order/, (model) => Object.assign(model.bodies[0] ?? {}, { first: { face: 1, edge: 0, corner: 0 } })],
		[/every body exactly once/, (model) => model.tree.push(...model.tree)],
		[/bounds do not match/, (model) => Object.assign(model.bounds, { max: [40, 20, 20] })],
		[/not #rrggbb/, (model) => Object.assign(model.bodies[0] ?? {}, { color: 'red' })],
		[/not plain data/, (model) => Object.assign(model, { layers: new Map() })],
		[/has no body/, (model) => model.bodies.pop()],
	];
	for (const [message, breakIt] of faults) {
		const model = boxModel();
		breakIt(model, shapeOf(model));
		assert.match(modelProblems(model).join('\n'), message);
	}
});
