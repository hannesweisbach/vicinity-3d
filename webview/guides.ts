import type { Vector3 } from 'three';
import { BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments } from 'three';
import type { Bounds, UpAxis } from '../src/core/model.ts';

/** Red, green and blue for X, Y and Z, bright enough for light and dark backgrounds. */
export const AXIS_COLORS = ['#e5484d', '#30a46c', '#3b82f6'] as const;

type Triple = [number, number, number];

/** Rounds down to 1, 2 or 5 times a power of ten. */
export function niceStep(value: number): number {
	const power = 10 ** Math.floor(Math.log10(value));
	const digit = value / power;
	return power * (digit >= 5 ? 5 : digit >= 2 ? 2 : 1);
}

function sizeOf({ min, max }: Bounds): number {
	return Math.max(...max.map((value, axis) => value - (min[axis] ?? 0))) || 1;
}

/** The distance between two grid lines: about a tenth of the model. */
export function gridStep(bounds: Bounds): number {
	return niceStep(sizeOf(bounds) / 10);
}

/** A grid below the model. Its lines are at multiples of the step in world coordinates. */
export function createGrid(bounds: Bounds, up: UpAxis, origin: Vector3, color: string): LineSegments {
	const step = gridStep(bounds);
	const upAxis = up === '+Z' ? 2 : 1;
	const [a, b] = up === '+Z' ? [0, 1] : [0, 2];
	const center = origin.toArray();
	// Two free cells around the model.
	const range = (axis: number) => {
		const first = Math.floor((bounds.min[axis] ?? 0) / step) - 2;
		const last = Math.ceil((bounds.max[axis] ?? 0) / step) + 2;
		return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
	};
	const [linesA, linesB] = [range(a as number), range(b as number)];
	const points: number[] = [];
	const add = (valueA: number, valueB: number) => {
		const point: Triple = [0, 0, 0];
		point[a as 0] = valueA;
		point[b as 0] = valueB;
		point[upAxis] = bounds.min[upAxis];
		points.push(...point.map((value, axis) => value - (center[axis] ?? 0)));
	};
	const ends = (values: number[]) => [values[0] ?? 0, values.at(-1) ?? 0];
	linesA.forEach((value) => ends(linesB).forEach((end) => add(value, end)));
	linesB.forEach((value) => ends(linesA).forEach((end) => add(end, value)));
	return lines(points, new LineBasicMaterial({ color, transparent: true, opacity: 0.25 }));
}

/** Where the axes start: at zero, or at the corner of the model if zero is far away. */
export function axesStart(bounds: Bounds): Triple {
	const reach = sizeOf(bounds) * 2;
	const isNear = bounds.min.every((value, axis) => value <= reach && (bounds.max[axis] ?? 0) >= -reach);
	return isNear ? [0, 0, 0] : [...bounds.min];
}

/** Ends of the three axes in world coordinates. They reach a little beyond the model. */
export function axesEnds(bounds: Bounds): [Triple, Triple, Triple] {
	const start = axesStart(bounds);
	const rest = sizeOf(bounds) * 0.15;
	return [0, 1, 2].map((axis) => {
		const end: Triple = [...start];
		end[axis as 0] = Math.max(start[axis as 0], bounds.max[axis as 0]) + rest;
		return end;
	}) as [Triple, Triple, Triple];
}

/** Inside the model, the axes are still faintly visible. */
export function createAxes(bounds: Bounds, origin: Vector3): LineSegments {
	const center = origin.toArray();
	const start = axesStart(bounds);
	const points = axesEnds(bounds).flatMap((end) => [start, end].flatMap((point) => point.map((value, axis) => value - (center[axis] ?? 0))));
	const axes = lines(points, new LineBasicMaterial({ vertexColors: true }));
	const colors = AXIS_COLORS.flatMap((color) => {
		const channels = [1, 3, 5].map((i) => (Number.parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2);
		return [...channels, ...channels];
	});
	axes.geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
	const hidden = new LineSegments(axes.geometry, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.35, depthTest: false }));
	hidden.renderOrder = 1;
	axes.add(hidden);
	return axes;
}

function lines(points: number[], material: LineBasicMaterial): LineSegments {
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
	return new LineSegments(geometry, material);
}
