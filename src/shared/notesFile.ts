// The format of `<model>.notes.json`, the file next to a model that holds the user's
// annotations. `schemas/notes.schema.json` describes the same format for editors and for
// checking files; a change here needs the same change there. Coordinates are world
// coordinates in the unit of the model, angles are in degrees.
import type { CurveKind, SurfaceKind, Units, UpAxis, Vec3 } from '../core/model.ts';

export const NOTES_SUFFIX = '.notes.json';
export const NOTES_SCHEMA = 'vicinity-3d/notes@1';
export const NOTES_ABOUT =
	'Points are approximate. Use the instruction to decide which nearby candidate is meant; ask if unclear.';

export interface NotesFile {
	schema: typeof NOTES_SCHEMA;
	/** Explains the file to an agent that reads it directly. */
	about: string;
	model: { file: string; units: Units; up: UpAxis };
	/** The file that the model is exported from. Agents edit this one, not the model. */
	source?: { file: string };
	annotations: Annotation[];
}

/** An agent sets `done`. Only the user sets `accepted`, or `open` again. */
export type AnnotationStatus = 'open' | 'done' | 'accepted';

export interface Annotation {
	/** Unique in this file and never used again. */
	id: string;
	status: AnnotationStatus;
	instruction: string;
	/** At least one. */
	pointers: Pointer[];
	/** What the user saw. */
	view?: Camera;
	/** Oldest first. If the last reply is from the agent and the status is `open`, it waits for an answer. */
	thread: Reply[];
	/** ISO 8601. */
	created?: string;
}

export interface Reply {
	from: 'user' | 'agent';
	text: string;
	/** ISO 8601. */
	time?: string;
}

/** A place on one version of the model. */
export interface Spot {
	point: Vec3;
	/** Outward direction of the surface at the point. Missing in drawings. */
	normal?: Vec3;
	/** Nearest first. The nearest edges and corners are included even if they are outside the radius. */
	candidates: Candidate[];
	/**
	 * The version of the model that `point` and all `ref` values belong to: SHA-256 of the
	 * model file, followed by its companion files, if it has any.
	 */
	sha256: string;
}

/** Where the user clicked. This never changes afterwards. */
export interface Pointer extends Spot {
	/** How exact the click is. Depends on the zoom level. */
	radius: number;
	/** Position within the bounding box in words, such as "top, right, rear". */
	where: string;
	/** The same place in a later version of the model. */
	match?: Match;
}

export type Match = ({ state: 'anchored' | 'moved' } & Spot) | { state: 'lost'; sha256: string };

/** What an agent learns about a face, an edge or a corner. */
export type ItemInfo = FaceInfo | EdgeInfo | CornerInfo;

/** Something near the point that the user may have meant. */
export type Candidate = ItemInfo & {
	/** From the point to the nearest place on the item. */
	distance: number;
	/** The user chose exactly this one. */
	pinned?: true;
};

interface BaseInfo {
	/** Only valid for the version of the model given in `sha256`. */
	ref: string;
	/** Name of the part, if the model has more than one. */
	part?: string;
	/** Recognised in a mesh, with this largest deviation, and not read from the file. */
	inferred?: true;
	error?: number;
}

export interface FaceInfo extends BaseInfo {
	kind: 'face';
	surface: SurfaceKind;
	area: number;
	center: Vec3;
	/** Of a plane, out of the material. */
	normal?: Vec3;
	/** Of a cylinder, cone or torus. */
	axis?: Vec3;
	/** Of a cylinder or sphere; the larger one of a torus; at `center` for a cone. */
	radius?: number;
	/** The smaller radius of a torus. */
	minorRadius?: number;
	/** Between the axis and the surface of a cone. */
	semiAngle?: number;
	/** True for a pin, false for a hole. Missing for flat and free surfaces. */
	convex?: boolean;
}

export interface EdgeInfo extends BaseInfo {
	kind: 'edge';
	curve: CurveKind;
	length: number;
	midpoint: Vec3;
	/** Of a line. */
	direction?: Vec3;
	/** Of a circle or ellipse. */
	center?: Vec3;
	axis?: Vec3;
	/** Of a circle; the larger one of an ellipse. */
	radius?: number;
	/** The smaller radius of an ellipse. */
	minorRadius?: number;
	/** Types of the adjoining faces. */
	between: SurfaceKind[];
	/** True for an outside edge, false for an inside edge. Missing if the faces meet smoothly or it is unknown. */
	convex?: boolean;
}

export interface CornerInfo extends BaseInfo {
	kind: 'corner';
	point: Vec3;
}

export interface Camera {
	position: Vec3;
	target: Vec3;
	up: Vec3;
	projection: 'perspective' | 'orthographic';
	/** Visible height at the target, in units of the model. In perspective, it gives the field of view. */
	height: number;
}

/** One change to a notes file, from the viewer or from an agent. */
export type NotesChange =
	| { action: 'add'; instruction: string; pointers: Pointer[]; view?: Camera }
	| { action: 'edit'; id: string; instruction: string }
	| { action: 'reply'; id: string; from: Reply['from']; text: string }
	| { action: 'setStatus'; id: string; status: AnnotationStatus }
	| { action: 'delete'; id: string };
