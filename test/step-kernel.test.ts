import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- plain JavaScript
import { checkKernel as untypedCheck } from '../scripts/kernel-check.mjs';
import type { ProbeReport, ProbeResult } from './helpers/step-probe.ts';

const checkKernel: (files: string[]) => Promise<ProbeReport> = untypedCheck;
const fixture = (name: string) => fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));
const json = async (name: string) => JSON.parse(await readFile(fixture(name), 'utf8'));

function near(actual: number, expected: number, what: string, tolerance = 1e-6): void {
	assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} instead of ${expected}`);
}

/** Radii of all cylinders around the given axis through the given point. */
function radiiAt(result: ProbeResult, hole: { center: number[]; axis: 'y' | 'z' }): number[] {
	const [x, y, z] = hole.center as [number, number, number];
	return result.faces.flatMap(({ surface: s }) => {
		if (s.kind !== 'cylinder' || Math.abs(Math.abs(s.axis[hole.axis]) - 1) > 1e-9) {
			return [];
		}
		const across = hole.axis === 'z' ? s.location.y - y : s.location.z - z;
		return Math.hypot(s.location.x - x, across) < 1e-6 ? [s.radius] : [];
	});
}

describe('STEP kernel in a bundled worker', () => {
	const files = ['bracket.step', 'bracket-changed.step', 'bracket-no-hole.step', 'assembly.step'];
	let results: Record<string, ProbeResult>;
	const resultOf = (file: string): ProbeResult => results[file] ?? assert.fail(`no result for ${file}`);

	before(async () => {
		const report = await checkKernel(files.map(fixture));
		results = Object.fromEntries(report.results.map((result, i) => [files[i], result]));
	});

	test('reads the exact geometry of the bracket', async () => {
		const expected = await json('bracket.json');
		const result = resultOf('bracket.step');
		near(result.volume, expected.volume, 'volume', 1e-6 * expected.volume);
		const count = (kind: string) => result.faces.filter((f) => f.surface.kind === kind).length;
		assert.deepEqual({ plane: count('plane'), cylinder: count('cylinder') }, expected.faces);
		for (const [name, hole] of Object.entries<any>(expected.holes)) {
			const radii = radiiAt(result, hole);
			assert.equal(radii.length, 1, name);
			near(radii[0] ?? 0, hole.radius, name);
		}
		const outwards = [0, -Math.SQRT1_2, Math.SQRT1_2];
		const sloped = result.faces.filter((face) => face.normal.every((value, i) => Math.abs(value - (outwards[i] ?? 0)) < 1e-9));
		// The chamfer and the three gussets all slope at 45 degrees towards the front.
		assert.equal(sloped.length, 1 + expected.gussets.centersX.length);
	});

	test('gives every face triangles and every edge a line and its faces', () => {
		const result = resultOf('bracket.step');
		assert.ok(result.faces.every((face) => face.triangles > 0));
		assert.equal(result.faces.reduce((sum, face) => sum + face.triangles, 0), result.triangles);
		assert.ok(result.edges.every((edge) => edge.points >= 2 && edge.length > 0));
		// Only the seam of a full cylinder belongs to a single face.
		const seams = result.edges.filter((edge) => edge.faces.length === 1);
		assert.equal(seams.length, 3);
		assert.ok(result.edges.every((edge) => edge.faces.length === 2 || seams.includes(edge)));
	});

	test('sees what changed in the other brackets', async () => {
		const { changed, noHole, holes } = await json('bracket.json');
		const [a, b] = [resultOf(changed.file), resultOf(noHole.file)];
		near(radiiAt(a, holes[changed.hole])[0] ?? 0, changed.radius, 'changed hole');
		near(a.volume, changed.volume, 'changed volume', 1e-6 * changed.volume);
		assert.deepEqual(radiiAt(b, holes[noHole.removed]), []);
		near(b.volume, noHole.volume, 'volume without hole', 1e-6 * noHole.volume);
	});

	test('reads names, colours and positions of an assembly', async () => {
		const { parts } = (await json('others.json'))['assembly.step'];
		const result = resultOf('assembly.step');
		const expected = Object.entries<any>(parts).flatMap(([name, part]) =>
			part.positions.map((position: number[]) => ({ name, color: part.color, position })));
		assert.deepEqual(result.parts.map(({ name, position }) => ({ name, position })), expected.map(({ name, position }) => ({ name, position })));
		result.parts.forEach((part, i) =>
			part.color?.forEach((value, c) => near(value, expected[i].color[c], `colour of ${part.name}`, 1e-3)));
		assert.ok(result.parts.every((part) => part.color?.length === 3));
	});
});
