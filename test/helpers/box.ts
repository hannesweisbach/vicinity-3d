// A box of 40 × 20 × 10 with one corner at zero, written by hand, so that tests do not
// depend on any parser. Its corners are numbered as in `test/fixtures/box.obj`.
import type { Bounds, ModelDoc, Placement, Shape, Vec3 } from '../../src/core/model.ts';
import { IDENTITY, numberBodies, placePoint } from '../../src/core/model.ts';

const CORNERS: Vec3[] = [
	[0, 0, 0],
	[40, 0, 0],
	[40, 20, 0],
	[0, 20, 0],
	[0, 0, 10],
	[40, 0, 10],
	[40, 20, 10],
	[0, 20, 10],
];

/** The place of each face in the list of faces. */
export const BOX_FACES = { front: 0, right: 1, back: 2, left: 3, bottom: 4, top: 5 } as const;

const { front, right, back, left, bottom, top } = BOX_FACES;

/** Corners counterclockwise when seen from outside. */
const FACES: { corners: number[]; normal: Vec3; area: number; center: Vec3 }[] = [
	{ corners: [0, 1, 5, 4], normal: [0, -1, 0], area: 400, center: [20, 0, 5] },
	{ corners: [1, 2, 6, 5], normal: [1, 0, 0], area: 200, center: [40, 10, 5] },
	{ corners: [2, 3, 7, 6], normal: [0, 1, 0], area: 400, center: [20, 20, 5] },
	{ corners: [3, 0, 4, 7], normal: [-1, 0, 0], area: 200, center: [0, 10, 5] },
	{ corners: [3, 2, 1, 0], normal: [0, 0, -1], area: 800, center: [20, 10, 0] },
	{ corners: [4, 5, 6, 7], normal: [0, 0, 1], area: 800, center: [20, 10, 10] },
];

const EDGES: { corners: [number, number]; faces: [number, number]; direction: Vec3; length: number; midpoint: Vec3 }[] = [
	{ corners: [0, 1], faces: [front, bottom], direction: [1, 0, 0], length: 40, midpoint: [20, 0, 0] },
	{ corners: [1, 2], faces: [right, bottom], direction: [0, 1, 0], length: 20, midpoint: [40, 10, 0] },
	{ corners: [2, 3], faces: [back, bottom], direction: [-1, 0, 0], length: 40, midpoint: [20, 20, 0] },
	{ corners: [3, 0], faces: [left, bottom], direction: [0, -1, 0], length: 20, midpoint: [0, 10, 0] },
	{ corners: [4, 5], faces: [front, top], direction: [1, 0, 0], length: 40, midpoint: [20, 0, 10] },
	{ corners: [5, 6], faces: [right, top], direction: [0, 1, 0], length: 20, midpoint: [40, 10, 10] },
	{ corners: [6, 7], faces: [back, top], direction: [-1, 0, 0], length: 40, midpoint: [20, 20, 10] },
	{ corners: [7, 4], faces: [left, top], direction: [0, -1, 0], length: 20, midpoint: [0, 10, 10] },
	{ corners: [0, 4], faces: [front, left], direction: [0, 0, 1], length: 10, midpoint: [0, 0, 5] },
	{ corners: [1, 5], faces: [front, right], direction: [0, 0, 1], length: 10, midpoint: [40, 0, 5] },
	{ corners: [2, 6], faces: [back, right], direction: [0, 0, 1], length: 10, midpoint: [40, 20, 5] },
	{ corners: [3, 7], faces: [back, left], direction: [0, 0, 1], length: 10, midpoint: [0, 20, 5] },
];

function pointsOf(corners: number[]): Vec3[] {
	return corners.map((corner) => CORNERS[corner] as Vec3);
}

function boxShape(): Shape {
	return {
		positions: new Float32Array(FACES.flatMap(({ corners }) => pointsOf(corners).flat())),
		normals: new Float32Array(FACES.flatMap(({ corners, normal }) => corners.flatMap(() => normal))),
		indices: new Uint32Array(FACES.flatMap((_, face) => [0, 1, 2, 0, 2, 3].map((vertex) => face * 4 + vertex))),
		linePositions: new Float32Array(EDGES.flatMap(({ corners }) => pointsOf(corners).flat())),
		faces: FACES.map(({ normal, area, center }, face) => ({
			firstTriangle: face * 2,
			triangleCount: 2,
			surface: { kind: 'plane', location: center, normal },
			area,
			center,
		})),
		edges: EDGES.map(({ corners, faces, direction, length, midpoint }, edge) => ({
			firstPoint: edge * 2,
			pointCount: 2,
			curve: { kind: 'line', direction },
			length,
			midpoint,
			faces: [...faces],
			corners: [...corners],
			convex: true,
		})),
		corners: CORNERS.map((point, corner) => ({
			point,
			edges: EDGES.flatMap(({ corners }, edge) => (corners.includes(corner) ? [edge] : [])),
		})),
		texts: [],
	};
}

function boundsOf(points: Vec3[]): Bounds {
	const side = (pick: (...values: number[]) => number): Vec3 => [
		pick(...points.map(([x]) => x)),
		pick(...points.map(([, y]) => y)),
		pick(...points.map(([, , z]) => z)),
	];
	return { min: side(Math.min), max: side(Math.max) };
}

/** A new model with one box for each placement. All boxes share one shape. */
export function boxModel(placements: Placement[] = [IDENTITY]): ModelDoc {
	const shapes = [boxShape()];
	const name = (index: number) => (index === 0 ? 'Box' : `Box ${index + 1}`);
	return {
		format: 'step',
		units: 'mm',
		up: '+Z',
		bounds: boundsOf(placements.flatMap((placement) => CORNERS.map((corner) => placePoint(placement, corner)))),
		shapes,
		bodies: numberBodies(
			shapes,
			placements.map((placement, index) => ({ name: name(index), shape: 0, placement })),
		),
		tree: placements.map((_, index) => ({ name: name(index), children: [], bodies: [index] })),
		layers: [],
		companions: [],
		warnings: [],
		mayBeCutOff: false,
	};
}
