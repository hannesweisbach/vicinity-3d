// Checks the rules of `src/core/model.ts`. Every parser test runs its results through this.
import type { Body, Face, ModelDoc, PartNode, Shape, Vec3 } from '../../src/core/model.ts';
import { placePoint } from '../../src/core/model.ts';

/** How far a shape may be from zero, compared with its size. Keeps the 32-bit error below 1/100,000 of the size. */
const MAX_OFFSET = 100;

const COLOR = /^#[0-9a-f]{6}$/;

/** Fields that hold a direction of length 1. */
const DIRECTIONS = new Set(['normal', 'axis', 'direction', 'majorDirection']);

/** Returns every rule that the model breaks, in words. An empty list means that the model is valid. */
export function modelProblems(model: ModelDoc): string[] {
	return [
		...plainDataProblems(model, 'model'),
		...model.shapes.flatMap((shape, i) => shapeProblems(shape, model.layers.length).map((text) => `shape ${i}: ${text}`)),
		...bodyProblems(model),
		...treeProblems(model),
		...boundsProblems(model),
	];
}

function plainDataProblems(value: unknown, path: string): string[] {
	if (typeof value === 'number') {
		return Number.isFinite(value) ? [] : [`${path} is ${value}`];
	}
	if (ArrayBuffer.isView(value)) {
		const array = value as Float32Array | Uint32Array;
		return [
			...(array.byteLength === array.buffer.byteLength ? [] : [`${path} does not own its buffer`]),
			...(array.every((number) => Number.isFinite(number)) ? [] : [`${path} has a value that is not finite`]),
		];
	}
	if (Array.isArray(value) || (typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype)) {
		return Object.entries(value).flatMap(([key, item]) => {
			const isColor = key !== 'color' || item === undefined || COLOR.test(String(item));
			const isDirection = !DIRECTIONS.has(key) || item === undefined || near(Math.hypot(...(item as Vec3)), 1, 1e-6);
			return [
				...plainDataProblems(item, `${path}.${key}`),
				...(isColor ? [] : [`${path}.${key} is not #rrggbb`]),
				...(isDirection ? [] : [`${path}.${key} does not have length 1`]),
			];
		});
	}
	return ['string', 'boolean', 'undefined'].includes(typeof value) ? [] : [`${path} is not plain data`];
}

function shapeProblems(shape: Shape, layerCount: number): string[] {
	const { positions, normals, indices, linePositions, faces, edges, outlines, corners, texts } = shape;
	const problems: string[] = [];
	const check = (valid: boolean, text: string) => {
		if (!valid) {
			problems.push(text);
		}
	};
	const vertexCount = positions.length / 3;
	const triangleCount = indices.length / 3;

	check(Number.isInteger(vertexCount), 'positions are not in groups of three');
	check(Number.isInteger(triangleCount), 'indices are not in groups of three');
	check(Number.isInteger(linePositions.length / 3), 'line positions are not in groups of three');
	check(!normals || normals.length === positions.length, 'there is not one normal for each vertex');
	check(indices.every((vertex) => vertex < vertexCount), 'a triangle uses a vertex that does not exist');
	check(!outlines || (outlines.length % 2 === 0 && outlines.every((vertex) => vertex < vertexCount)), 'an outline does not have two vertices that exist');
	check(!outlines || edges.length === 0, 'the shape has edges and outlines');
	check(isNearZero(shape), 'the shape is far from zero, move the offset into the placement');
	if (problems.length > 0) {
		return problems;
	}

	check(
		faces.length === 0 || covers(faces.map((face) => [face.firstTriangle, face.triangleCount]), triangleCount),
		'the faces do not cover all triangles in order',
	);
	check(
		covers(edges.map((edge) => [edge.firstPoint, edge.pointCount]), linePositions.length / 3),
		'the edges do not cover all line points in order',
	);
	if (normals) {
		check(turnedTriangles(positions, normals, indices) === 0, 'a triangle is not counterclockwise when seen from outside');
	}
	for (const [i, face] of faces.entries()) {
		check((face.inferred === undefined) === (face.error === undefined), `face ${i}: inferred and error belong together`);
		check(near(meshArea(shape, face), face.area, face.area * 0.1), `face ${i}: the area does not match its triangles`);
		check(facesOutwards(shape, face), `face ${i}: the surface does not face the same way as its triangles`);
	}
	for (const [i, edge] of edges.entries()) {
		check((edge.inferred === undefined) === (edge.error === undefined), `edge ${i}: inferred and error belong together`);
		check(edge.pointCount >= 2, `edge ${i}: has less than two points`);
		check(edge.faces.every((face) => face in faces), `edge ${i}: a face does not exist`);
		check(edge.layer === undefined || edge.layer < layerCount, `edge ${i}: the layer does not exist`);
		const line = Array.from({ length: edge.pointCount }, (_, k) => vectorAt(linePositions, edge.firstPoint + k));
		const drawn = line.slice(1).reduce((sum, point, k) => sum + distance(point, line[k] as Vec3), 0);
		check(near(drawn, edge.length, edge.length * 0.1), `edge ${i}: the length does not match its line`);
		const offset = Math.min(...line.slice(1).map((point, k) => distanceToSegment(edge.midpoint, line[k] as Vec3, point)));
		check(offset <= edge.length * 0.05, `edge ${i}: the midpoint is not on the line`);
		const ends = edge.corners.map((corner) => corners[corner]);
		const drawnEnds = [line[0] as Vec3, line.at(-1) as Vec3];
		const slack = edge.length * 1e-3;
		if (ends.length === 0) {
			check(distance(...(drawnEnds as [Vec3, Vec3])) <= slack, `edge ${i}: is open but has no corners`);
		}
		for (const [k, corner] of ends.entries()) {
			check(corner?.edges.includes(i) ?? false, `edge ${i}: its corner does not list it`);
			check(!!corner && distance(corner.point, drawnEnds[k] as Vec3) <= slack, `edge ${i}: the line does not end at its corner`);
		}
	}
	for (const [i, corner] of corners.entries()) {
		check(
			corner.edges.every((edge) => (edges[edge]?.corners as number[] | undefined)?.includes(i)),
			`corner ${i}: an edge does not start or end here`,
		);
		check(corner.layer === undefined || corner.layer < layerCount, `corner ${i}: the layer does not exist`);
	}
	for (const [i, text] of texts.entries()) {
		check(text.layer === undefined || text.layer < layerCount, `text ${i}: the layer does not exist`);
	}
	return problems;
}

function bodyProblems({ shapes, bodies }: ModelDoc): string[] {
	const problems = bodies.length > 0 ? [] : ['the model has no body'];
	const next = { face: 0, edge: 0, corner: 0 };
	for (const [i, { shape: shapeIndex, placement, first }] of bodies.entries()) {
		const shape = shapes[shapeIndex];
		if (!shape) {
			problems.push(`body ${i}: the shape does not exist`);
			continue;
		}
		if (!isRigid(placement)) {
			problems.push(`body ${i}: the placement does more than turn and move`);
		}
		if (first.face !== next.face || first.edge !== next.edge || first.corner !== next.corner) {
			problems.push(`body ${i}: its faces, edges and corners are not numbered in order`);
		}
		next.face += shape.faces.length;
		next.edge += shape.edges.length;
		next.corner += shape.corners.length;
	}
	return problems;
}

function treeProblems({ tree, bodies }: ModelDoc): string[] {
	const collect = (node: PartNode): number[] => [...node.bodies, ...node.children.flatMap(collect)];
	const found = tree.flatMap(collect).toSorted((a, b) => a - b);
	const complete = found.length === bodies.length && found.every((body, i) => body === i);
	return complete ? [] : ['the tree does not contain every body exactly once'];
}

function boundsProblems({ shapes, bodies, bounds }: ModelDoc): string[] {
	const points = bodies.flatMap((body) => placedPoints(shapes[body.shape], body));
	if (points.length === 0) {
		return ['the model has no geometry'];
	}
	const slack = distance(bounds.min, bounds.max) * 0.01;
	const matches = ([0, 1, 2] as const).every((axis) => {
		const low = points.reduce((value, point) => Math.min(value, point[axis]), Infinity);
		const high = points.reduce((value, point) => Math.max(value, point[axis]), -Infinity);
		return near(low, bounds.min[axis], slack) && near(high, bounds.max[axis], slack);
	});
	return matches ? [] : ['the bounds do not match the geometry'];
}

function placedPoints(shape: Shape | undefined, { placement }: Body): Vec3[] {
	return shape ? localPoints(shape).map((point) => placePoint(placement, point)) : [];
}

function localPoints({ positions, linePositions, corners, texts }: Shape): Vec3[] {
	const read = (array: Float32Array) => Array.from({ length: Math.floor(array.length / 3) }, (_, i) => vectorAt(array, i));
	return [...read(positions), ...read(linePositions), ...corners.map(({ point }) => point), ...texts.map(({ position }) => position)];
}

function isNearZero(shape: Shape): boolean {
	const points = localPoints(shape);
	const extent = (pick: (a: number, b: number) => number, start: number) =>
		([0, 1, 2] as const).map((axis) => points.reduce((value, point) => pick(value, point[axis]), start));
	const low = extent(Math.min, Infinity);
	const high = extent(Math.max, -Infinity);
	const size = Math.max(...high.map((value, axis) => value - (low[axis] ?? 0)));
	return size <= 0 || Math.max(...low.map(Math.abs), ...high.map(Math.abs)) <= size * MAX_OFFSET;
}

function covers(ranges: [first: number, count: number][], total: number): boolean {
	let next = 0;
	for (const [first, count] of ranges) {
		if (first !== next || count < 1) {
			return false;
		}
		next += count;
	}
	return next === total;
}

function meshArea({ positions, indices }: Shape, { firstTriangle, triangleCount }: Face): number {
	let area = 0;
	for (let triangle = firstTriangle; triangle < firstTriangle + triangleCount; triangle++) {
		area += Math.hypot(...triangleNormal(positions, indices, triangle)) / 2;
	}
	return area;
}

/** Compares `normal` or `convex` with the first triangle of the face. A torus and free surfaces are not checked. */
function facesOutwards({ positions, indices }: Shape, { firstTriangle, surface }: Face): boolean {
	const outward = triangleNormal(positions, indices, firstTriangle);
	if (surface.kind === 'plane') {
		return dot(outward, surface.normal) > 0;
	}
	if (surface.kind !== 'cylinder' && surface.kind !== 'cone' && surface.kind !== 'sphere') {
		return true;
	}
	const fromCenter = subtract(vectorAt(positions, indices[firstTriangle * 3] ?? 0), surface.location);
	const along = surface.kind === 'sphere' ? 0 : dot(fromCenter, surface.axis);
	const axis = surface.kind === 'sphere' ? ([0, 0, 0] as const) : surface.axis;
	const away = subtract(fromCenter, [axis[0] * along, axis[1] * along, axis[2] * along]);
	return dot(outward, away) > 0 === surface.convex;
}

function turnedTriangles(positions: Float32Array, normals: Float32Array, indices: Uint32Array): number {
	let count = 0;
	for (let triangle = 0; triangle < indices.length / 3; triangle++) {
		const normal = triangleNormal(positions, indices, triangle);
		const average = [0, 1, 2].reduce<Vec3>((sum, k) => add(sum, vectorAt(normals, indices[triangle * 3 + k] ?? 0)), [0, 0, 0]);
		count += dot(normal, average) < 0 ? 1 : 0;
	}
	return count;
}

/** Points outwards; its length is twice the area. */
function triangleNormal(positions: Float32Array, indices: Uint32Array, triangle: number): Vec3 {
	const [a, b, c] = [0, 1, 2].map((k) => vectorAt(positions, indices[triangle * 3 + k] ?? 0)) as [Vec3, Vec3, Vec3];
	const [ux, uy, uz] = subtract(b, a);
	const [vx, vy, vz] = subtract(c, a);
	return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

function isRigid(placement: readonly number[]): boolean {
	const column = (i: number): Vec3 => [placement[i] ?? NaN, placement[i + 1] ?? NaN, placement[i + 2] ?? NaN];
	const [x, y, z] = [column(0), column(4), column(8)];
	const cross: Vec3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
	const products: [number, number][] = [[dot(x, x), 1], [dot(y, y), 1], [dot(z, z), 1], [dot(x, y), 0], [dot(cross, z), 1]];
	const lastRow = [placement[3], placement[7], placement[11], placement[15]];
	return placement.length === 16 && products.every(([is, expected]) => near(is, expected, 1e-6)) && lastRow.join() === '0,0,0,1';
}

function vectorAt(array: Float32Array, index: number): Vec3 {
	return [array[index * 3] ?? NaN, array[index * 3 + 1] ?? NaN, array[index * 3 + 2] ?? NaN];
}

function distanceToSegment(point: Vec3, start: Vec3, end: Vec3): number {
	const along = subtract(end, start);
	const lengthSquared = dot(along, along);
	const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, dot(subtract(point, start), along) / lengthSquared));
	return distance(point, add(start, [along[0] * t, along[1] * t, along[2] * t]));
}

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const distance = (a: Vec3, b: Vec3) => Math.hypot(...subtract(a, b));
