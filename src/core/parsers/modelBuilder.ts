import type { Body, Bounds, ModelDoc, PartNode, Placement, Shape, Units, UpAxis, Vec3 } from '../model.ts';
import { IDENTITY, numberBodies, placePoint } from '../model.ts';
import type { ModelFormat } from '../../shared/formats.ts';
import { creasesOf } from '../creases.ts';
import { ModelError } from './input.ts';

/** Triangles as they are in a file: vertices may be unused, damaged or far from zero. */
export interface RawMesh {
	/** 64 bits if the file has more digits than 32 bits can hold. */
	positions: Float32Array | Float64Array;
	/** One for each vertex, of any length. */
	normals?: Float32Array | undefined;
	indices: Uint32Array;
}

export interface NewBody {
	name: string;
	/** From `addMesh`. */
	shape: number;
	placement?: Placement;
	color?: string | undefined;
	opacity?: number | undefined;
}

/** The largest number that 32 bits can hold. Beyond it, a coordinate would become infinite. */
const LARGEST = 3.4028234663852886e38;

/** A shape farther from zero than this many times its size is moved. See `Shape` in `model.ts`. */
const MAX_OFFSET = 10;

/** Collects shapes and bodies and keeps the rules of `ModelDoc`, so that the parsers need not. */
export class ModelBuilder {
	readonly companions = new Set<string>();
	readonly #warnings = new Set<string>();
	readonly #shapes: Shape[] = [];
	/** How far each shape was moved towards zero. The placements of its bodies make up for it. */
	readonly #offsets: Vec3[] = [];
	readonly #bodies: Omit<Body, 'first'>[] = [];
	#damagedTriangles = 0;
	#mayBeCutOff = false;

	/** Repeated warnings appear once. */
	warn(text: string): void {
		this.#warnings.add(text);
	}

	/** The model is complete as far as one can see, but the file has no proper end. */
	warnCutOff(text: string): void {
		this.warn(text);
		this.#mayBeCutOff = true;
	}

	/** Returns the number of the new shape, or undefined if the mesh has no usable triangle. */
	addMesh(mesh: RawMesh): number | undefined {
		const used = keepUsed(mesh);
		this.#damagedTriangles += used.damaged;
		if (used.indices.length === 0) {
			return undefined;
		}
		const { offset, rounding } = offsetOf(used.positions);
		const { positions, normals, indices, hasDamage } = withUsableNormals({ ...used, positions: moved(used.positions, offset) });
		if (hasDamage) {
			this.warn('Some normals in this file are missing, damaged or contradict their triangles. Those places are shown without smooth shading.');
		}
		this.#offsets.push(offset);
		return this.#shapes.push({
			positions,
			...(normals && { normals }),
			indices,
			// Here and not in the viewer, because it takes seconds in large meshes, and only this process can be stopped.
			outlines: creasesOf(positions, indices, rounding),
			linePositions: new Float32Array(),
			faces: [],
			edges: [],
			corners: [],
			texts: [],
		}) - 1;
	}

	/** Returns the number of the new body, for the tree. */
	addBody({ placement = IDENTITY, ...body }: NewBody): number {
		const position = placePoint(placement, this.#offsets[body.shape] ?? [0, 0, 0]);
		const { name, shape, color, opacity } = body;
		if (opacity !== undefined && opacity <= 0) {
			this.warn('Some parts are completely transparent and cannot be seen.');
		}
		return this.#bodies.push({
			name,
			shape,
			placement: [...placement.slice(0, 12), ...position, 1],
			...(color !== undefined && { color }),
			...(opacity !== undefined && opacity < 1 && { opacity: Math.max(0, opacity) }),
		}) - 1;
	}

	build({ format, units, up, tree }: { format: ModelFormat; units: Units; up: UpAxis; tree: PartNode[] }): ModelDoc {
		if (this.#damagedTriangles > 0) {
			this.warn(`${this.#damagedTriangles} triangles with invalid coordinates are not shown.`);
		}
		if (this.#bodies.length === 0) {
			throw new ModelError([`The file contains no ${this.#damagedTriangles > 0 ? 'usable ' : ''}triangles.`, ...this.#warnings].join(' '));
		}
		return {
			format,
			units,
			up,
			bounds: boundsOf(this.#shapes, this.#bodies),
			shapes: this.#shapes,
			bodies: numberBodies(this.#shapes, this.#bodies),
			tree,
			layers: [],
			companions: [...this.companions],
			warnings: [...this.#warnings],
			mayBeCutOff: this.#mayBeCutOff,
		};
	}
}

/**
 * Removes vertices that no triangle uses, and triangles with coordinates that are not
 * numbers or too large. This and the functions below run for millions of triangles, so they create no
 * objects in their loops.
 */
function keepUsed<P extends RawMesh['positions']>({ positions, normals, indices }: RawMesh & { positions: P }): RawMesh & { positions: P; damaged: number } {
	const vertexCount = positions.length / 3;
	const isUsable = (vertex: number) =>
		Math.abs(positions[vertex * 3] as number) <= LARGEST &&
		Math.abs(positions[vertex * 3 + 1] as number) <= LARGEST &&
		Math.abs(positions[vertex * 3 + 2] as number) <= LARGEST;
	const triangles = new Uint32Array(indices.length - (indices.length % 3));
	const newNumber = new Int32Array(vertexCount).fill(-1);
	const used = new Uint32Array(vertexCount);
	let usedCount = 0;
	let length = 0;
	for (let i = 0; i < triangles.length; i += 3) {
		const [a, b, c] = [indices[i] as number, indices[i + 1] as number, indices[i + 2] as number];
		if (a >= vertexCount || b >= vertexCount || c >= vertexCount) {
			throw new ModelError('The file is damaged: a triangle uses a corner that does not exist.');
		}
		if (!isUsable(a) || !isUsable(b) || !isUsable(c)) {
			continue;
		}
		for (let k = 0; k < 3; k++) {
			const vertex = indices[i + k] as number;
			if (newNumber[vertex] === -1) {
				newNumber[vertex] = usedCount;
				used[usedCount++] = vertex;
			}
			triangles[length++] = newNumber[vertex] as number;
		}
	}
	const pick = <T extends Float32Array | Float64Array>(source: T, target: T): T => {
		for (let i = 0; i < target.length; i++) {
			target[i] = source[(used[Math.trunc(i / 3)] as number) * 3 + (i % 3)] as number;
		}
		return target;
	};
	const size = usedCount * 3;
	return {
		positions: pick(positions, (positions instanceof Float64Array ? new Float64Array(size) : new Float32Array(size)) as P),
		normals: normals && pick(normals, new Float32Array(size)),
		indices: length === triangles.length ? triangles : triangles.slice(0, length),
		damaged: (triangles.length - length) / 3,
	};
}

/** Subtracts the offset before the numbers lose their last digits in 32 bits. */
function moved(positions: Float32Array | Float64Array, offset: Vec3): Float32Array {
	const result = new Float32Array(positions.length);
	for (let i = 0; i < positions.length; i++) {
		result[i] = (positions[i] as number) - (offset[i % 3] as number);
	}
	return result;
}

/** `rounding` is for `creasesOf`. */
function offsetOf(positions: Float32Array | Float64Array): { offset: Vec3; rounding: number } {
	const { min, max } = extentOf(positions);
	const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
	const farthest = Math.max(...min.map(Math.abs), ...max.map(Math.abs));
	return farthest > size * MAX_OFFSET
		? { offset: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], rounding: roundingOf(positions, farthest) }
		: { offset: [0, 0, 0], rounding: 0 };
}

/**
 * How thin a triangle can be only because the coordinates of the file are rounded: four times the
 * largest error of a coordinate. Text files have six digits or more, binary files 24 bits. Whole
 * numbers and those that all have fewer digits are not rounded, but were chosen by somebody.
 */
function roundingOf(positions: Float32Array | Float64Array, farthest: number): number {
	const isSingle = positions instanceof Float32Array;
	let digits = 1;
	let isWhole = true;
	// About 3000 of them are enough. The step takes all three axes in turn.
	const step = Math.floor(positions.length / 9000) * 3 + 1;
	for (let i = 0; i < positions.length; i += step) {
		const value = positions[i] as number;
		const rounded = () => Number(value.toPrecision(digits));
		while (digits < 17 && (isSingle ? Math.fround(rounded()) : rounded()) !== value) {
			digits++;
		}
		isWhole &&= Number.isInteger(value);
	}
	const isRounded = digits >= 6 && !isWhole;
	return Math.max(isRounded ? 2 * 10 ** (Math.floor(Math.log10(farthest)) + 1 - digits) : 0, isSingle ? 2 ** (Math.floor(Math.log2(farthest)) - 22) : 0);
}

function extentOf(positions: ArrayLike<number>, placement: Placement = IDENTITY): Bounds {
	const extent = [0, 1, 2].map((axis) => {
		const [mx = 0, my = 0, mz = 0, offset = 0] = [placement[axis], placement[axis + 4], placement[axis + 8], placement[axis + 12]];
		let min = Infinity;
		let max = -Infinity;
		for (let i = 0; i < positions.length; i += 3) {
			const value = mx * (positions[i] as number) + my * (positions[i + 1] as number) + mz * (positions[i + 2] as number) + offset;
			min = value < min ? value : min;
			max = value > max ? value : max;
		}
		return { min, max };
	}) as [Side, Side, Side];
	const [x, y, z] = extent;
	return { min: [x.min, y.min, z.min], max: [x.max, y.max, z.max] };
}

interface Side {
	min: number;
	max: number;
}

function boundsOf(shapes: Shape[], bodies: Omit<Body, 'first'>[]): Bounds {
	const extents = bodies.map((body) => extentOf(shapes[body.shape]?.positions ?? [], body.placement));
	const side = (pick: (a: number, b: number) => number, key: 'min' | 'max'): Vec3 =>
		extents.map((extent) => extent[key]).reduce((a, b) => [pick(a[0], b[0]), pick(a[1], b[1]), pick(a[2], b[2])]);
	return { min: side(Math.min, 'min'), max: side(Math.max, 'max') };
}

/** Triangles with bad normals that cover less of the surface than this are too small to be seen. */
const VISIBLE_SHARE = 1e-3;

/**
 * Gives the normals length 1. A triangle with a normal that is unusable or points to its back
 * gets three vertices of its own and is shaded flat, so that one bad place does not spoil the
 * whole part. Very thin triangles are often such places, because rounding turns them around.
 * If most of the surface is affected, the normals are of no use and are left out.
 */
function withUsableNormals({ positions, normals, indices }: RawMesh & { positions: Float32Array }): {
	positions: Float32Array;
	normals?: Float32Array;
	indices: Uint32Array;
	hasDamage: boolean;
} {
	if (!normals) {
		return { positions, indices, hasDamage: false };
	}
	const directions = new Float32Array(normals.length);
	const isUnusable = new Uint8Array(normals.length / 3);
	for (let i = 0; i < normals.length; i += 3) {
		const length = Math.hypot(normals[i] as number, normals[i + 1] as number, normals[i + 2] as number);
		if (length > 0 && length < Infinity) {
			for (let axis = 0; axis < 3; axis++) {
				directions[i + axis] = (normals[i + axis] as number) / length;
			}
		} else {
			isUnusable[i / 3] = 1;
		}
	}

	const at = (array: Float32Array, vertex: number, axis: number) => array[vertex * 3 + axis] as number;
	const front = new Float64Array(3);
	/** Sets `front` to the outward direction of a triangle. Its length is twice the area. */
	const measure = (i: number) => {
		const [a, b, c] = [indices[i] as number, indices[i + 1] as number, indices[i + 2] as number];
		for (let axis = 0; axis < 3; axis++) {
			const [next, last] = [(axis + 1) % 3, (axis + 2) % 3];
			front[axis] =
				(at(positions, b, next) - at(positions, a, next)) * (at(positions, c, last) - at(positions, a, last)) -
				(at(positions, b, last) - at(positions, a, last)) * (at(positions, c, next) - at(positions, a, next));
		}
		return Math.hypot(front[0] as number, front[1] as number, front[2] as number);
	};
	const isBad = new Uint8Array(indices.length / 3);
	let badCount = 0;
	let badArea = 0;
	let area = 0;
	let hasUnusable = false;
	for (let i = 0; i < indices.length; i += 3) {
		const [a, b, c] = [indices[i] as number, indices[i + 1] as number, indices[i + 2] as number];
		const size = measure(i);
		let agreement = 0;
		for (let axis = 0; axis < 3; axis++) {
			agreement += (front[axis] as number) * (at(directions, a, axis) + at(directions, b, axis) + at(directions, c, axis));
		}
		const isIncomplete = isUnusable[a] === 1 || isUnusable[b] === 1 || isUnusable[c] === 1;
		hasUnusable ||= isIncomplete;
		area += size;
		if (isIncomplete || agreement < 0) {
			isBad[i / 3] = 1;
			badCount++;
			badArea += size;
		}
	}
	if (badCount === 0) {
		return { positions, normals: directions, indices, hasDamage: false };
	}
	if (badArea > area / 2 || badCount === isBad.length) {
		return { positions, indices, hasDamage: true };
	}

	const result = {
		positions: new Float32Array(positions.length + badCount * 9),
		normals: new Float32Array(positions.length + badCount * 9),
		indices: indices.slice(),
	};
	result.positions.set(positions);
	result.normals.set(directions);
	let vertex = positions.length / 3;
	for (let i = 0; i < indices.length; i += 3) {
		if (isBad[i / 3] === 0) {
			continue;
		}
		const size = measure(i);
		for (let corner = i; corner < i + 3; corner++) {
			for (let axis = 0; axis < 3; axis++) {
				result.positions[vertex * 3 + axis] = at(positions, indices[corner] as number, axis);
				// A triangle without an area has no direction and cannot be seen. Any will do.
				result.normals[vertex * 3 + axis] = size > 0 ? (front[axis] as number) / size : axis === 2 ? 1 : 0;
			}
			result.indices[corner] = vertex++;
		}
	}
	return { ...keepUsed(result), hasDamage: hasUnusable || badArea > area * VISIBLE_SHARE };
}
