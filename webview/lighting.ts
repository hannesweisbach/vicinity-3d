import type { Vector3 } from 'three';
import { Color, Group, HemisphereLight } from 'three';

/** Brightness of a surface that faces away from the light, and of one that faces it. */
const DARK = 0.12;
const BRIGHT = 1.08;

/** How much warmer the left side is, and how much cooler the right one. */
const TINT = 0.09;

/** The light comes from above and a little from the left, in degrees from the vertical. */
const ANGLE = 14;

/**
 * Light that moves with the camera and shows every direction of a surface in its own shade.
 *
 * With one lamp, all surfaces that are inclined by the same angle to its light look the
 * same, whatever their direction. Here, the brightness changes evenly from the top to the
 * bottom of the picture, and the tint from left to right. Two surfaces that the user can see
 * are only the same in both if they face the same way.
 */
export class Lighting {
	readonly group = new Group();
	readonly #brightness = gradient([DARK - TINT, DARK - TINT, DARK - TINT], [BRIGHT - TINT, BRIGHT - TINT, BRIGHT - TINT]);
	readonly #tint = gradient([0, TINT, 2 * TINT], [2 * TINT, TINT, 0]);

	constructor() {
		this.group.add(this.#brightness, this.#tint);
	}

	/** @param axes Directions of the camera in the world. */
	update({ right, up }: { right: Vector3; up: Vector3 }): void {
		const [sine, cosine] = [Math.sin((ANGLE * Math.PI) / 180), Math.cos((ANGLE * Math.PI) / 180)];
		this.#brightness.position.copy(up).multiplyScalar(cosine).addScaledVector(right, -sine);
		this.#tint.position.copy(right).multiplyScalar(-cosine).addScaledVector(up, -sine);
	}
}

type Rgb = [red: number, green: number, blue: number];

/** Changes evenly from one side to the opposite one, without a limit where it begins. A value of 1 shows the plain colour of a surface. */
function gradient(from: Rgb, to: Rgb): HemisphereLight {
	const color = (values: Rgb) => new Color().setRGB(...values);
	// A matt surface sends back the light divided by π.
	return new HemisphereLight(color(to), color(from), Math.PI);
}
