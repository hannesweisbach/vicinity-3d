import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { Bounds, UpAxis, Vec3 } from '../src/core/model.ts';
import type { ViewName } from '../src/shared/messages.ts';
import { FIELD_OF_VIEW, OrbitCamera, VIEW_NAMES } from '../webview/orbitCamera.ts';

const BOX: Bounds = { min: [0, 0, 0], max: [40, 20, 10] };

function cameraFor(up: UpAxis = '+Z', bounds = BOX): OrbitCamera {
	const camera = new OrbitCamera();
	camera.setModel({ up, bounds });
	return camera;
}

function near(actual: Vector3 | number[], expected: readonly number[], what: string, tolerance = 1e-9): void {
	const values = Array.isArray(actual) ? actual : actual.toArray();
	assert.ok(values.every((value, i) => Math.abs(value - (expected[i] ?? NaN)) < tolerance), `${what}: ${values} instead of ${expected}`);
}

/** Where a point appears in the picture. The visible part goes from -1 to 1 in both directions. */
function project(camera: OrbitCamera, point: readonly number[], aspect: number): [number, number] {
	const { right, up, back } = camera.axes;
	const offset = new Vector3(...point).sub(camera.position);
	const depth = -offset.dot(back);
	const half = camera.projection === 'perspective' ? depth * Math.tan((FIELD_OF_VIEW * Math.PI) / 360) : camera.height / 2;
	return [offset.dot(right) / half / aspect, offset.dot(up) / half];
}

function cornersOf({ min, max }: Bounds): number[][] {
	return Array.from({ length: 8 }, (_, i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);
}

test('each view looks at its side with the right direction upwards', () => {
	// Towards the viewer, and upwards in the picture.
	const expected: Record<UpAxis, Record<Exclude<ViewName, 'iso'>, [Vec3, Vec3]>> = {
		'+Z': {
			front: [[0, -1, 0], [0, 0, 1]],
			back: [[0, 1, 0], [0, 0, 1]],
			left: [[-1, 0, 0], [0, 0, 1]],
			right: [[1, 0, 0], [0, 0, 1]],
			top: [[0, 0, 1], [0, 1, 0]],
			bottom: [[0, 0, -1], [0, -1, 0]],
		},
		'+Y': {
			front: [[0, 0, 1], [0, 1, 0]],
			back: [[0, 0, -1], [0, 1, 0]],
			left: [[-1, 0, 0], [0, 1, 0]],
			right: [[1, 0, 0], [0, 1, 0]],
			top: [[0, 1, 0], [0, 0, -1]],
			bottom: [[0, -1, 0], [0, 0, 1]],
		},
	};
	for (const [up, views] of Object.entries(expected)) {
		const camera = cameraFor(up as UpAxis);
		for (const [name, [back, upwards]] of Object.entries(views)) {
			camera.setView(name as ViewName);
			near(camera.axes.back, back, `${up} ${name}`);
			near(camera.axes.up, upwards, `${up} ${name}`);
		}
		camera.setView('iso');
		const third = Math.sqrt(1 / 3);
		near(camera.axes.back, up === '+Z' ? [third, -third, third] : [third, third, third], `${up} iso`);
	}
});

test('fit shows the whole model and uses the space', () => {
	for (const projection of ['perspective', 'orthographic'] as const) {
		for (const aspect of [0.5, 1, 3]) {
			for (const view of VIEW_NAMES) {
				const camera = cameraFor();
				camera.projection = projection;
				camera.setView(view);
				camera.fit(aspect);
				const farthest = Math.max(...cornersOf(BOX).flatMap((corner) => project(camera, corner, aspect).map(Math.abs)));
				assert.ok(farthest < 0.95 && farthest > 0.8, `${projection} ${aspect} ${view}: ${farthest}`);
			}
		}
	}
});

test('a zoom keeps the point under the pointer in place', () => {
	for (const projection of ['perspective', 'orthographic'] as const) {
		const camera = cameraFor();
		camera.projection = projection;
		camera.fit(1.5);
		const corner = new Vector3(40, 0, 10);
		const before = project(camera, corner.toArray(), 1.5);
		const height = camera.height;
		camera.zoom(0.25, corner);
		near(project(camera, corner.toArray(), 1.5), before, projection);
		assert.equal(camera.height, height / 4);
		const free = camera.pointAt(0.3, -0.7, 1.5);
		near(project(camera, free.toArray(), 1.5), [0.3, -0.7], 'point at the depth of the target');
	}
});

test('a zoom without a point keeps the middle of the picture', () => {
	const camera = cameraFor();
	camera.fit(1);
	camera.zoom(0.5);
	near(camera.target, [20, 10, 5], 'target');
});

test('the zoom has limits, and the camera cannot turn over', () => {
	const camera = cameraFor();
	camera.fit(1);
	camera.zoom(1e-20);
	assert.ok(camera.height > 0);
	camera.zoom(1e40);
	assert.ok(camera.height < 1e5);
	camera.orbit(350, 500);
	assert.equal(camera.elevation, 90);
	assert.ok(Math.abs(camera.azimuth - 35) < 1e-9);
});

test('the zoom stops in front of a surface, also far from the target', () => {
	const camera = cameraFor();
	camera.setView('front');
	camera.fit(1.5);
	// On the front side, 10 in front of the target.
	const corner = new Vector3(39, 0, 9);
	const place = project(camera, corner.toArray(), 1.5);
	for (let i = 0; i < 100; i++) {
		camera.zoom(0.8, corner);
	}
	assert.ok(Math.abs(corner.y - camera.position.y - camera.closest) < 1e-9, `${camera.position.y}`);
	assert.ok(camera.closest < 40 / 1000);
	near(project(camera, corner.toArray(), 1.5), place, 'the point stays in place', 1e-6);
	const { height } = camera;
	camera.zoom(2, corner);
	assert.ok(Math.abs(camera.height - 2 * height) < 1e-12, 'the way back is free');
});

test('a new version of the model has its own zoom limits', () => {
	const camera = cameraFor();
	camera.fit(1);
	camera.setModel({ up: '+Z', bounds: { min: [0, 0, 0], max: [40_000, 20_000, 10_000] } });
	const { height } = camera;
	camera.zoom(1000);
	assert.ok(Math.abs(camera.height - 1000 * height) < 1e-6);
});

test('pan moves the picture by parts of its height', () => {
	const camera = cameraFor();
	camera.projection = 'orthographic';
	camera.fit(2);
	const [x, y] = project(camera, [0, 0, 0], 2);
	camera.pan(0.25, -0.1);
	near(project(camera, [0, 0, 0], 2), [x + 0.25, y - 0.2], 'moved');
});

/** A rod that is seen from its end: the middle is far behind the surface. */
const ROD: Bounds = { min: [0, 0, 0], max: [10, 1000, 10] };

test('a drag moves what is at the depth of a point as far as the pointer', () => {
	for (const projection of ['perspective', 'orthographic'] as const) {
		const camera = cameraFor('+Z', ROD);
		camera.projection = projection;
		camera.setView('front');
		camera.fit(1.5);
		const front = [4, 0, 3];
		const [x, y] = project(camera, front, 1.5);
		camera.pan(0.1, -0.05, new Vector3(...front));
		near(project(camera, front, 1.5), [x + 0.2 / 1.5, y - 0.1], projection);
	}
});

test('aiming at a point moves only the target, and then both projections show the point the same', () => {
	for (const projection of ['perspective', 'orthographic'] as const) {
		const camera = cameraFor('+Z', ROD);
		camera.projection = projection;
		camera.setView('front');
		camera.fit(1.5);
		camera.zoom(0.1, new Vector3(5, 0, 5));
		const beside = [5.1, 0, 5.2];
		const [place, position] = [project(camera, beside, 1.5), camera.position];
		camera.aimAt(new Vector3(9, 0, 1));
		assert.ok(Math.abs(camera.target.y) < 1e-9);
		near(project(camera, beside, 1.5), place, 'the picture');
		if (projection === 'perspective') {
			near(camera.position, position.toArray(), 'the camera');
		}
		camera.projection = projection === 'perspective' ? 'orthographic' : 'perspective';
		near(project(camera, beside, 1.5), place, 'the other projection');
	}
});

test('the whole model can be turned if the camera stays outside', () => {
	const isInside = ({ position }: OrbitCamera, size: Vec3) => position.toArray().every((value, axis) => value > 0 && value < (size[axis] ?? 0));
	for (const size of [[40, 40, 40], [40, 500, 40], [100, 100, 2]] satisfies Vec3[]) {
		const camera = cameraFor('+Z', { min: [0, 0, 0], max: size });
		camera.setView('front');
		camera.fit(1.5);
		assert.ok(camera.canTurnModel, `${size}`);
		// Towards the front, where the target is not.
		const surface = new Vector3(size[0] / 2, 0, size[2] / 2);
		let steps = 0;
		for (; camera.canTurnModel; steps++) {
			const { azimuth } = camera;
			camera.aimAt(camera.modelCenter);
			for (let angle = 0; angle < 360; angle++) {
				camera.orbit(1, 0);
				assert.ok(!isInside(camera, size), `${size}: inside after ${steps} steps and ${angle} degrees`);
			}
			camera.azimuth = azimuth;
			camera.zoom(0.9, surface);
		}
		assert.ok(steps > 1, `${size}: ${steps}`);
		// Closer, around the surface: as far as its other side is not turned to the front.
		camera.aimAt(surface);
		for (let angle = 0; angle < 85; angle++) {
			camera.orbit(1, 0);
			assert.ok(!isInside(camera, size), `${size}: inside after ${angle} degrees around the surface`);
		}
	}
});

test('the middle of the picture is as deep as the middle of the model, wherever the target is', () => {
	const camera = cameraFor('+Z', ROD);
	camera.setView('front');
	camera.fit(1.5);
	const { x, z } = camera.target;
	camera.target.y = -300;
	near(camera.modelCenter, [x, 500, z], 'the middle');
});

test('the middle of the picture meets the box around the model, or nothing', () => {
	for (const projection of ['perspective', 'orthographic'] as const) {
		const camera = cameraFor('+Z', ROD);
		camera.projection = projection;
		camera.setView('front');
		camera.fit(1.5);
		assert.deepEqual(camera.pointOnBox?.toArray().map(Math.round), [5, 0, 5], projection);
		camera.target.x = 11;
		assert.equal(camera.pointOnBox, undefined, projection);
	}
});

test('a point behind the camera does not move the target', () => {
	const camera = cameraFor('+Z', ROD);
	camera.setCamera({ position: [5, 100, 5], target: [5, 110, 5], up: [0, 0, 1], projection: 'perspective', height: 6.3 });
	const { height } = camera;
	camera.aimAt(new Vector3(5, 0, 5));
	near(camera.target, [5, 110, 5], 'the target');
	assert.equal(camera.height, height);
});

test('a stored camera gives the same picture again', () => {
	for (const up of ['+Z', '+Y'] as const) {
		for (const [azimuth, elevation] of [[30, 20], [-170, -60], [90, 90], [-45, -90]] as const) {
			const camera = cameraFor(up);
			camera.fit(1);
			Object.assign(camera, { azimuth, elevation });
			camera.zoom(0.3, new Vector3(1, 2, 3));
			const restored = cameraFor(up);
			restored.setCamera(structuredClone(camera.toCamera()));
			near(restored.position, camera.position.toArray(), 'position');
			near(restored.axes.up, camera.axes.up.toArray(), 'up', 1e-7);
			near(restored.axes.right, camera.axes.right.toArray(), 'right', 1e-7);
		}
	}
});

test('a stored camera that is tilted sideways keeps its direction', () => {
	const directions: Vec3[] = [[1, -2, 1], [-3, 1, -1], [0, -1, 0], [2, 3, 0.1]];
	for (const up of ['+Z', '+Y'] as const) {
		for (const [x, y, z] of directions) {
			for (const tilted of [[0, 0, 1], [0, 1, 0], [1, 0, 0], [1, 1, 1]] satisfies Vec3[]) {
				const camera = cameraFor(up);
				camera.setCamera({ position: [5 + x, 6 + y, 7 + z], target: [5, 6, 7], up: tilted, projection: 'perspective', height: 3 });
				near(camera.axes.back, new Vector3(x, y, z).normalize().toArray(), `${up} from ${[x, y, z]}, tilted ${tilted}`);
			}
		}
	}
	// From above, the upward direction tells how the picture is turned. If it says nothing, it is the usual top view.
	for (const [axis, position] of [['+Z', [0, 0, 9]], ['+Z', [0, 0, -9]], ['+Y', [0, 9, 0]], ['+Y', [0, -9, 0]]] satisfies [UpAxis, Vec3][]) {
		const usual = cameraFor(axis);
		usual.setView(Math.max(...position) > 0 ? 'top' : 'bottom');
		const upwards: Vec3 = axis === '+Z' ? [0, 0, 1] : [0, 1, 0];
		const opposite: Vec3 = [0, -upwards[1], -upwards[2]];
		for (const [up, expected] of [[[1, 0, 0], [1, 0, 0]], [upwards, usual.axes.up.toArray()], [opposite, usual.axes.up.toArray()]] satisfies [Vec3, Vec3][]) {
			const camera = cameraFor(axis);
			camera.setCamera({ position, target: [0, 0, 0], up, projection: 'perspective', height: 3 });
			near(camera.axes.up, expected, `${axis} from ${position}, up ${up}`);
			near(camera.axes.back, usual.axes.back.toArray(), `${axis} from ${position}, up ${up}`);
		}
	}
});
