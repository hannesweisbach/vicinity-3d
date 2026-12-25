import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { Bounds, UpAxis, Vec3 } from '../src/core/model.ts';
import type { ViewName } from '../src/shared/messages.ts';
import { FIELD_OF_VIEW, OrbitCamera, VIEW_NAMES } from '../webview/orbitCamera.ts';

const BOX: Bounds = { min: [0, 0, 0], max: [40, 20, 10] };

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
		const camera = new OrbitCamera();
		camera.setUpAxis(up as UpAxis);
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
				const camera = new OrbitCamera();
				camera.projection = projection;
				camera.setView(view);
				camera.fit(BOX, aspect);
				const farthest = Math.max(...cornersOf(BOX).flatMap((corner) => project(camera, corner, aspect).map(Math.abs)));
				assert.ok(farthest < 0.95 && farthest > 0.8, `${projection} ${aspect} ${view}: ${farthest}`);
			}
		}
	}
});

test('a zoom keeps the point under the pointer in place', () => {
	for (const projection of ['perspective', 'orthographic'] as const) {
		const camera = new OrbitCamera();
		camera.projection = projection;
		camera.fit(BOX, 1.5);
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
	const camera = new OrbitCamera();
	camera.fit(BOX, 1);
	camera.zoom(0.5);
	near(camera.target, [20, 10, 5], 'target');
});

test('the zoom has limits, and the camera cannot turn over', () => {
	const camera = new OrbitCamera();
	camera.fit(BOX, 1);
	camera.zoom(1e-20);
	assert.ok(camera.height > 0);
	camera.zoom(1e40);
	assert.ok(camera.height < 1e5);
	camera.orbit(350, 500);
	assert.equal(camera.elevation, 90);
	assert.ok(Math.abs(camera.azimuth - 35) < 1e-9);
});

test('pan moves the picture by parts of its height', () => {
	const camera = new OrbitCamera();
	camera.projection = 'orthographic';
	camera.fit(BOX, 2);
	const [x, y] = project(camera, [0, 0, 0], 2);
	camera.pan(0.25, -0.1);
	near(project(camera, [0, 0, 0], 2), [x + 0.25, y - 0.2], 'moved');
});

test('a stored camera gives the same picture again', () => {
	for (const up of ['+Z', '+Y'] as const) {
		for (const [azimuth, elevation] of [[30, 20], [-170, -60], [90, 90], [-45, -90]] as const) {
			const camera = new OrbitCamera();
			camera.setUpAxis(up);
			camera.fit(BOX, 1);
			Object.assign(camera, { azimuth, elevation });
			camera.zoom(0.3, new Vector3(1, 2, 3));
			const restored = new OrbitCamera();
			restored.setUpAxis(up);
			restored.setCamera(structuredClone(camera.toCamera()));
			near(restored.position, camera.position.toArray(), 'position');
			near(restored.axes.up, camera.axes.up.toArray(), 'up', 1e-7);
			near(restored.axes.right, camera.axes.right.toArray(), 'right', 1e-7);
		}
	}
});
