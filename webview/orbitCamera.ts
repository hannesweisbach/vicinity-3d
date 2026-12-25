import { MathUtils, Vector3 } from 'three';
import type { Bounds, UpAxis, Vec3 } from '../src/core/model.ts';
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
	/** Size of the model, which limits the zoom. */
	#size = 1;
	#front = new Vector3(0, -1, 0);
	#up = new Vector3(0, 0, 1);

	/** With Z up, the front looks towards -Y, as in CAD. With Y up it looks towards +Z, as glTF defines. */
	setUpAxis(up: UpAxis): void {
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

	/** Moves the picture. 1 is the visible height. */
	pan(right: number, up: number): void {
		const axes = this.axes;
		this.target.addScaledVector(axes.right, -right * this.height).addScaledVector(axes.up, -up * this.height);
	}

	/** Multiplies the visible height. The anchor stays at its place in the picture; without one, it is the middle. */
	zoom(factor: number, anchor?: Vector3): void {
		const height = MathUtils.clamp(this.height * factor, this.#size * 1e-5, this.#size * 100);
		if (anchor) {
			this.target.sub(anchor).multiplyScalar(height / this.height).add(anchor);
		}
		this.height = height;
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
	fit({ min, max }: Bounds, aspect: number): void {
		const low = new Vector3(...min);
		const half = new Vector3(...max).sub(low).multiplyScalar(0.5);
		const { right, up, back } = this.axes;
		this.#size = 2 * Math.max(half.x, half.y, half.z) || 1;
		this.target.copy(low).add(half);
		let height = 0;
		for (let corner = 0; corner < 8; corner++) {
			const offset = new Vector3(corner & 1 ? half.x : -half.x, corner & 2 ? half.y : -half.y, corner & 4 ? half.z : -half.z);
			const needed = MARGIN * 2 * Math.max(Math.abs(offset.dot(up)), Math.abs(offset.dot(right)) / aspect);
			// In perspective, corners in front of the target look larger.
			height = Math.max(height, this.projection === 'perspective' ? needed + offset.dot(back) * SPREAD : needed);
		}
		this.height = height || 1;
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
	 * straightened. The field of view is always the same; the height at the target decides
	 * how close the camera is.
	 */
	setCamera({ position, target, up, projection, height }: Camera): void {
		const back = vector(position).sub(vector(target)).normalize();
		const right = vector(up).cross(back);
		this.target.copy(vector(target));
		this.elevation = MathUtils.radToDeg(Math.atan2(back.dot(this.#up), back.clone().cross(this.#up).length()));
		this.azimuth = MathUtils.radToDeg(Math.atan2(-right.dot(this.#front), right.x));
		this.projection = projection;
		this.height = height;
	}
}

function vector([x, y, z]: Vec3): Vector3 {
	return new Vector3(x, y, z);
}
