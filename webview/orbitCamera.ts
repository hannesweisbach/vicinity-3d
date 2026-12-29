import { Box3, MathUtils, Ray, Vector3 } from 'three';
import type { Bounds, ModelDoc, Vec3 } from '../src/core/model.ts';
import type { ViewName } from '../src/shared/messages.ts';
import type { Camera } from '../src/shared/notesFile.ts';

/** Vertical, in degrees. Small, so that parallel edges look almost parallel. */
export const FIELD_OF_VIEW = 35;

/** Visible height divided by distance. */
const SPREAD = 2 * Math.tan(MathUtils.degToRad(FIELD_OF_VIEW) / 2);

/** Free space around the model after `fit`. */
const MARGIN = 1.1;

/** Azimuth and elevation in degrees. The iso view shows front, right and top at the same angle. */
const VIEWS: Record<ViewName, readonly [azimuth: number, elevation: number]> = {
	iso: [45, MathUtils.radToDeg(Math.atan(Math.SQRT1_2))],
	top: [0, 90],
	bottom: [0, -90],
	front: [0, 0],
	back: [180, 0],
	left: [-90, 0],
	right: [90, 0],
};

export const VIEW_NAMES = Object.keys(VIEWS) as ViewName[];

/**
 * A camera that turns around a target and always keeps the up axis of the model upright.
 * All coordinates are world coordinates. It knows nothing about the page or the scene.
 */
export class OrbitCamera {
	projection: Camera['projection'] = 'perspective';
	/** The point in the middle of the picture. */
	readonly target = new Vector3();
	/** Visible height at the target. Smaller means closer. */
	height = 1;
	/** Degrees around the up axis. 0 looks at the front, 90 at the right side. */
	azimuth = VIEWS.iso[0];
	/** Degrees above the horizon, from -90 to 90. */
	elevation = VIEWS.iso[1];
	/** Of the model. Its size limits the zoom. */
	#bounds: Bounds = { min: [0, 0, 0], max: [1, 1, 1] };
	#front = new Vector3(0, -1, 0);
	#up = new Vector3(0, 0, 1);

	/**
	 * Does not move the camera. With Z up, the front looks towards -Y, as in CAD. With Y up it
	 * looks towards +Z, as glTF defines.
	 */
	setModel({ up, bounds }: Pick<ModelDoc, 'up' | 'bounds'>): void {
		this.#bounds = bounds;
		this.#front.set(...((up === '+Z' ? [0, -1, 0] : [0, 0, 1]) as [number, number, number]));
		this.#up.set(...((up === '+Z' ? [0, 0, 1] : [0, 1, 0]) as [number, number, number]));
	}

	/** Directions of the picture in the world: to the right, upwards, and towards the viewer. */
	get axes(): { right: Vector3; up: Vector3; back: Vector3 } {
		const azimuth = MathUtils.degToRad(this.azimuth);
		const elevation = MathUtils.degToRad(this.elevation);
		// In both systems, the right side of the model is at +X.
		const side = new Vector3(1, 0, 0);
		const right = side.clone().multiplyScalar(Math.cos(azimuth)).addScaledVector(this.#front, -Math.sin(azimuth));
		const level = this.#front.clone().multiplyScalar(Math.cos(azimuth)).addScaledVector(side, Math.sin(azimuth));
		const back = level.multiplyScalar(Math.cos(elevation)).addScaledVector(this.#up, Math.sin(elevation));
		return { right, up: back.clone().cross(right), back };
	}

	/** The zoom stops when the camera is so close to a surface. */
	get closest(): number {
		return this.#size * 2e-4;
	}

	get #size(): number {
		const { min, max } = this.#bounds;
		return Math.max(...max.map((value, axis) => value - (min[axis] ?? 0))) || 1;
	}

	get distance(): number {
		return this.height / SPREAD;
	}

	get position(): Vector3 {
		return this.target.clone().addScaledVector(this.axes.back, this.distance);
	}

	/** Turns the camera by angles in degrees. */
	orbit(azimuth: number, elevation: number): void {
		this.azimuth = MathUtils.euclideanModulo(this.azimuth + azimuth + 180, 360) - 180;
		this.elevation = MathUtils.clamp(this.elevation + elevation, -90, 90);
	}

	/**
	 * Moves the picture. 1 is the visible height. What is at the depth of the point moves exactly so far,
	 * unless the camera is almost past it.
	 */
	pan(right: number, up: number, point = this.target): void {
		const axes = this.axes;
		const way = this.#wayTo(point);
		const height = way > this.closest / 2 ? way * SPREAD : this.height;
		this.target.addScaledVector(axes.right, -right * height).addScaledVector(axes.up, -up * height);
	}

	/** From the camera to the depth of a point. In parallel projection, every depth looks like that of the target. */
	#wayTo(point: Vector3): number {
		return this.projection === 'perspective' ? this.position.sub(point).dot(this.axes.back) : this.distance;
	}

	/**
	 * Multiplies the visible height. The anchor stays at its place in the picture; without one, it is
	 * the middle. The camera never passes the anchor.
	 */
	zoom(factor: number, anchor = this.target.clone()): void {
		// The way from the camera to the anchor becomes shorter by the same factor.
		const way = this.#wayTo(anchor);
		const smallest = Math.min(1, this.closest / Math.max(way, this.closest));
		const largest = Math.max(1, (this.#size * 100) / this.height);
		const applied = MathUtils.clamp(factor, smallest, largest);
		this.target.sub(anchor).multiplyScalar(applied).add(anchor);
		this.height *= applied;
	}

	/** The middle of the picture, as deep as the middle of the model. */
	get modelCenter(): Vector3 {
		const { min, max } = this.#bounds;
		const { back } = this.axes;
		return this.target.clone().addScaledVector(back, new Vector3(...min).add(new Vector3(...max)).multiplyScalar(0.5).sub(this.target).dot(back));
	}

	/** Whether the camera stays outside, with some space, when it turns around `modelCenter`. */
	get canTurnModel(): boolean {
		const center = this.modelCenter;
		const way = this.position.sub(center).dot(this.axes.back);
		return this.#corners().every((corner) => corner.add(this.target).distanceTo(center) * 1.2 < way);
	}

	/** Where the line through the middle of the picture meets the box around the model. */
	get pointOnBox(): Vector3 | undefined {
		const { min, max } = this.#bounds;
		const { back } = this.axes;
		// A parallel projection also shows what is behind the place of the camera.
		const start = this.projection === 'perspective' ? this.position : this.modelCenter.addScaledVector(back, 2 * this.#size);
		return new Ray(start, back.negate()).intersectBox(new Box3(new Vector3(...min), new Vector3(...max)), new Vector3()) ?? undefined;
	}

	/** Moves the target to the depth of a point, unless the camera is already past it. The picture stays the same. */
	aimAt(point: Vector3): void {
		const { back } = this.axes;
		const way = this.#wayTo(point);
		if (way > 0) {
			this.target.addScaledVector(back, point.clone().sub(this.target).dot(back));
			if (this.projection === 'perspective') {
				this.height = way * SPREAD;
			}
		}
	}

	/** Whether the whole model is in the picture. */
	showsAll(aspect: number): boolean {
		return this.height >= this.#heightFor(aspect, 1);
	}

	/** The point at the depth of the target that is seen at x and y, both from -1 to 1. */
	pointAt(x: number, y: number, aspect: number): Vector3 {
		const { right, up } = this.axes;
		return this.target.clone().addScaledVector(right, (x * aspect * this.height) / 2).addScaledVector(up, (y * this.height) / 2);
	}

	setView(view: ViewName): void {
		[this.azimuth, this.elevation] = VIEWS[view];
	}

	/** Shows the whole model without turning the camera. */
	fit(aspect: number): void {
		const { min, max } = this.#bounds;
		this.target.set(...min).add(new Vector3(...max)).multiplyScalar(0.5);
		this.height = this.#heightFor(aspect, MARGIN) || 1;
	}

	/** The corner of the box around the model that is closest to the camera, or that the camera has passed first. */
	get nearestCorner(): Vector3 {
		const { back } = this.axes;
		return this.#corners().reduce((nearest, corner) => (corner.dot(back) > nearest.dot(back) ? corner : nearest)).add(this.target);
	}

	/** Of the box around the model, relative to the target. */
	#corners(): Vector3[] {
		const { min, max } = this.#bounds;
		return Array.from({ length: 8 }, (_, i) => new Vector3(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]).sub(this.target));
	}

	/** The visible height that the whole model needs. */
	#heightFor(aspect: number, margin: number): number {
		const { right, up, back } = this.axes;
		return Math.max(...this.#corners().map((corner) => {
			const needed = margin * 2 * Math.max(Math.abs(corner.dot(up)), Math.abs(corner.dot(right)) / aspect);
			// In perspective, corners in front of the target look larger.
			return this.projection === 'perspective' ? needed + corner.dot(back) * SPREAD : needed;
		}));
	}

	toCamera(): Camera {
		return {
			position: this.position.toArray(),
			target: this.target.toArray(),
			up: this.axes.up.toArray(),
			projection: this.projection,
			height: this.height,
		};
	}

	/**
	 * Restores a view. The model stays upright, so a camera that is tilted sideways is
	 * straightened, without changing the direction in which it looks. The field of view is always
	 * the same; the height at the target decides how close the camera is.
	 */
	setCamera({ position, target, up, projection, height }: Camera): void {
		const back = vector(position).sub(vector(target)).normalize();
		const rise = back.dot(this.#up);
		const levelPart = (direction: Vector3) => direction.clone().addScaledVector(this.#up, -direction.dot(this.#up));
		const level = levelPart(back);
		// Looking straight down or up, only the upward direction of the picture tells how the camera is turned.
		const side = level.length() > 1e-6 ? level : levelPart(vector(up)).multiplyScalar(-Math.sign(rise));
		this.target.copy(vector(target));
		this.elevation = MathUtils.radToDeg(Math.atan2(rise, level.length()));
		// If that says nothing either, it is the same as in the named views.
		this.azimuth = side.length() > 1e-6 ? MathUtils.radToDeg(Math.atan2(side.x, side.dot(this.#front))) : 0;
		this.projection = projection;
		this.height = height;
	}
}

function vector([x, y, z]: Vec3): Vector3 {
	return new Vector3(x, y, z);
}
