// The one description of a model that every parser produces and that viewer, notes and
// agent tools read.
//
// Rules for everything in a `ModelDoc` (`test/helpers/check-model.ts` checks them):
// - Plain data only: JSON values and typed arrays. VS Code sends messages to a webview
//   as JSON plus the complete buffer of each typed array, so there is no Map, NaN or
//   Infinity, and each typed array owns its whole buffer.
// - A `Shape` is geometry in its own coordinates. A `Body` puts it into the world. A
//   part that is used several times is one shape with several bodies.
// - Everything shown to users and agents is in world coordinates. Use `placePoint` and
//   `placeDirection`.
// - Angles are in degrees. Directions have length 1. Colours are sRGB, as in CSS.
import type { ModelFormat } from '../shared/formats.ts';

export type Vec3 = readonly [x: number, y: number, z: number];

export type Units = 'um' | 'mm' | 'cm' | 'dm' | 'm' | 'km' | 'mil' | 'in' | 'ft' | 'yd' | 'mi' | 'unknown';

export type UpAxis = '+Y' | '+Z';

export interface Bounds {
	min: Vec3;
	max: Vec3;
}

/** A model with at least one body. A file without any geometry is an error, not an empty model. */
export interface ModelDoc {
	format: ModelFormat;
	/** The unit of all coordinates. They stay as they are in the file (STEP is always in mm). */
	units: Units;
	up: UpAxis;
	bounds: Bounds;
	shapes: Shape[];
	bodies: Body[];
	/** The part structure. Every body belongs to exactly one node. */
	tree: PartNode[];
	/** Layers of a drawing. Empty for all other models. */
	layers: Layer[];
	/**
	 * Other files that belong to the model (`.mtl`, `.bin`), as named in it. A change in them
	 * changes the model. A file that is missing is listed too, because it may appear later.
	 */
	companions: string[];
	/** What was left out or guessed, in words for the user. */
	warnings: string[];
}

export interface PartNode {
	name: string;
	children: PartNode[];
	/** Indices into `ModelDoc.bodies`. */
	bodies: number[];
}

export interface Layer {
	name: string;
	/** False if the file switches the layer off. */
	visible: boolean;
	color?: string;
}

/** A shape at one place in the world. */
export interface Body {
	name: string;
	/** Index into `ModelDoc.shapes`. */
	shape: number;
	placement: Placement;
	/** `#rrggbb`. Without it, the viewer uses the colour of its scheme. */
	color?: string;
	/** From 0 (invisible) to 1. Missing means 1. */
	opacity?: number;
	/** The numbers of this body's first face, edge and corner, see `refOf`. Set by `numberBodies`. */
	first: { face: number; edge: number; corner: number };
}

/**
 * A 4 × 4 matrix, column by column, as in three.js and glTF: elements 12 to 14 are the
 * position. It only turns and moves. A parser applies scaling and mirroring to the shape
 * itself, so that lengths, radii and areas are the same in both coordinate systems.
 */
export type Placement = readonly number[];

export const IDENTITY: Placement = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * Geometry in its own coordinates.
 *
 * The typed arrays have 32-bit floats, about seven digits. A shape that is far from zero
 * compared with its size (more than 100 times, for example map data) is moved near zero,
 * and the offset goes into the placement of its bodies, which has 64 bits.
 */
export interface Shape {
	/** Three values for each vertex. */
	positions: Float32Array;
	/** One outward direction for each vertex. Without them the viewer shades every triangle flat. */
	normals?: Float32Array;
	/** Three vertices for each triangle, counterclockwise when seen from outside. */
	indices: Uint32Array;
	/** The points of all edges, three values for each point. */
	linePositions: Float32Array;
	/**
	 * Together they cover all triangles in order, without gaps. Empty for a mesh whose
	 * faces were not recognised, and for drawings.
	 */
	faces: Face[];
	/** Together they cover all points of `linePositions` in order, without gaps. */
	edges: Edge[];
	corners: Corner[];
	texts: Text[];
}

/** Marks results that were recognised in a mesh and not read from the file. */
export interface Recognised {
	inferred?: true;
	/** Largest distance between the mesh and the recognised geometry. Present if `inferred` is. */
	error?: number;
}

export interface Face extends Recognised {
	firstTriangle: number;
	triangleCount: number;
	surface: Surface;
	area: number;
	/** Centre of the area. For a round hole, this is the middle of its axis. */
	center: Vec3;
	color?: string;
}

export interface Edge extends Recognised {
	/** The edge is drawn as one line through these points of `Shape.linePositions`. */
	firstPoint: number;
	pointCount: number;
	curve: Curve;
	length: number;
	/** The point on the curve at half its length. */
	midpoint: Vec3;
	/** Adjoining faces: two in a closed solid, none in a drawing. */
	faces: number[];
	/** Start and end, or empty if the edge is closed. */
	corners: [start: number, end: number] | [];
	/** True for an outside edge, false for an inside edge. Missing if the faces meet smoothly or it is unknown. */
	convex?: boolean;
	/** Index into `ModelDoc.layers`. */
	layer?: number;
	color?: string;
}

export interface Corner {
	point: Vec3;
	/** All edges that start or end here. */
	edges: number[];
	layer?: number;
}

export interface Text {
	content: string;
	/** Left end of the base line. */
	position: Vec3;
	/** Reading direction. */
	direction: Vec3;
	/** Towards the reader. */
	normal: Vec3;
	height: number;
	layer?: number;
	color?: string;
}

/** Names follow `SurfaceData` of `occt-wasm`, but vectors are arrays and angles are in degrees. */
export type Surface =
	/** `normal` points out of the material. */
	| { kind: 'plane'; location: Vec3; normal: Vec3 }
	| ({ kind: 'cylinder'; radius: number; axis: Vec3 } & Round)
	/** `refRadius` is the radius at `location`; it grows in the direction of `axis`. */
	| ({ kind: 'cone'; refRadius: number; semiAngle: number; axis: Vec3 } & Round)
	| ({ kind: 'sphere'; radius: number } & Round)
	| ({ kind: 'torus'; majorRadius: number; minorRadius: number; axis: Vec3 } & Round)
	| { kind: 'bspline' | 'bezier' | 'revolution' | 'extrusion' | 'offset' | 'other' };

interface Round {
	/** A point on the axis, or the centre. */
	location: Vec3;
	/** True if the material is inside, as in a pin. False for a hole. */
	convex: boolean;
}

/** Names follow `CurveData` of `occt-wasm`. A `polyline` is a chain of straight pieces, for example a mesh border. */
export type Curve =
	| { kind: 'line'; direction: Vec3 }
	| { kind: 'circle'; center: Vec3; axis: Vec3; radius: number }
	| { kind: 'ellipse'; center: Vec3; axis: Vec3; majorDirection: Vec3; majorRadius: number; minorRadius: number }
	| { kind: 'hyperbola' | 'parabola' | 'bspline' | 'bezier' | 'offset' | 'polyline' | 'other' };

export type SurfaceKind = Surface['kind'];
export type CurveKind = Curve['kind'];

export type ItemKind = 'body' | 'face' | 'edge' | 'corner';

const REF_LETTERS = { body: 'b', face: 'f', edge: 'e', corner: 'c' } as const satisfies Record<ItemKind, string>;

/** Where an item is stored: `index` counts within the shape of the body. For a body, it is the body itself. */
export interface Item {
	kind: ItemKind;
	body: number;
	index: number;
}

/** Fills in `first`, so that every face, edge and corner of every body has its own number. */
export function numberBodies(shapes: readonly Shape[], bodies: readonly Omit<Body, 'first'>[]): Body[] {
	const next = { face: 0, edge: 0, corner: 0 };
	return bodies.map((body) => {
		const first = { ...next };
		const shape = shapes[body.shape];
		next.face += shape?.faces.length ?? 0;
		next.edge += shape?.edges.length ?? 0;
		next.corner += shape?.corners.length ?? 0;
		return { ...body, first };
	});
}

/** The short name of an item, such as `f12`. Unique in the model, but only valid for one version of the file. */
export function refOf(model: ModelDoc, { kind, body, index }: Item): string {
	const first = kind === 'body' ? 0 : (model.bodies[body]?.first[kind] ?? 0);
	return `${REF_LETTERS[kind]}${first + index}`;
}

/** The reverse of `refOf`. Undefined if the model has no such item. */
export function findItem(model: ModelDoc, ref: string): Item | undefined {
	const [, letter, digits] = /^([bfec])(\d+)$/.exec(ref) ?? [];
	const kind = (Object.keys(REF_LETTERS) as ItemKind[]).find((key) => REF_LETTERS[key] === letter);
	const number = Number(digits);
	if (kind === undefined) {
		return undefined;
	}
	if (kind === 'body') {
		return number < model.bodies.length ? { kind, body: number, index: number } : undefined;
	}
	const list = ({ face: 'faces', edge: 'edges', corner: 'corners' } as const)[kind];
	const body = model.bodies.findIndex((candidate) => {
		const count = model.shapes[candidate.shape]?.[list].length ?? 0;
		return number >= candidate.first[kind] && number < candidate.first[kind] + count;
	});
	const found = model.bodies[body];
	return found && { kind, body, index: number - found.first[kind] };
}

/** From the coordinates of a shape to world coordinates. */
export function placePoint(placement: Placement, point: Vec3): Vec3 {
	const [x, y, z] = placeDirection(placement, point);
	return [x + (placement[12] ?? 0), y + (placement[13] ?? 0), z + (placement[14] ?? 0)];
}

/** Like `placePoint`, for directions: turns, but does not move. */
export function placeDirection(placement: Placement, [x, y, z]: Vec3): Vec3 {
	const row = (i: number) => (placement[i] ?? 0) * x + (placement[i + 4] ?? 0) * y + (placement[i + 8] ?? 0) * z;
	return [row(0), row(1), row(2)];
}

/** Smaller buffers are copied. That takes about 25 µs at this size. */
const TRANSFER_BYTES = 16 * 1024;

/**
 * The large buffers, to hand over with `postMessage` from the worker instead of copying them.
 * The small ones are left out, because the time for handing over grows with the square of
 * their number: 240,000 buffers, from 60,000 small parts, took 20 s.
 */
export function transferables(model: ModelDoc): ArrayBuffer[] {
	return model.shapes
		.flatMap(({ positions, normals, indices, linePositions }) => [positions, normals, indices, linePositions])
		.flatMap((array) => (array && array.byteLength >= TRANSFER_BYTES ? [array.buffer as ArrayBuffer] : []));
}
