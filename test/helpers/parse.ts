// Runs a parser on a fixture or on bytes made in a test.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { ModelDoc, Vec3 } from '../../src/core/model.ts';
import { parseModel } from '../../src/core/parsers/index.ts';
import { ModelError } from '../../src/core/parsers/input.ts';
import { formatOf } from '../../src/shared/formats.ts';
import { modelProblems } from './check-model.ts';

export const fixture = async (name: string): Promise<Uint8Array> => new Uint8Array(await readFile(new URL(`../fixtures/${name}`, import.meta.url)));
export const fixtureJson = async (name: string) => JSON.parse(new TextDecoder().decode(await fixture(name)));

type Files = Record<string, Uint8Array | string>;

const toBytes = (content: Uint8Array | string) => (typeof content === 'string' ? new TextEncoder().encode(content) : content);

/** Parses the first file. The others are its companions. Also checks the rules of `ModelDoc`. */
export async function parse(files: Files): Promise<ModelDoc> {
	const [[name, content] = assert.fail('no file')] = Object.entries(files);
	const model = await parseModel(formatOf(name) ?? assert.fail(name), {
		name,
		bytes: toBytes(content),
		readCompanion: async (path) => (files[path] === undefined ? undefined : toBytes(files[path])),
	});
	assert.deepEqual(modelProblems(model), []);
	return model;
}

/** The file must fail with a message for the user that matches. */
export async function assertFails(files: Files, message: RegExp): Promise<void> {
	await assert.rejects(parse(files), (error) => {
		assert.ok(error instanceof ModelError, String(error));
		assert.match(error.message, message);
		return true;
	});
}

export function trianglesOf(model: ModelDoc): number {
	return model.bodies.reduce((sum, body) => sum + (model.shapes[body.shape]?.indices.length ?? 0) / 3, 0);
}

export function assertBounds({ bounds }: ModelDoc, expected: { min: number[]; max: number[] }, tolerance = 1e-5): void {
	const compare = (actual: Vec3, wanted: number[]) => actual.every((value, i) => Math.abs(value - (wanted[i] ?? NaN)) <= tolerance);
	assert.ok(compare(bounds.min, expected.min) && compare(bounds.max, expected.max), `${JSON.stringify(bounds)} instead of ${JSON.stringify(expected)}`);
}

/** Area of all triangles. */
export function areaOf(model: ModelDoc): number {
	return model.bodies.reduce((sum, body) => {
		const { positions = new Float32Array(), indices = new Uint32Array() } = model.shapes[body.shape] ?? {};
		const side = (from: number, to: number) => [0, 1, 2].map((axis) => (positions[(indices[to] ?? 0) * 3 + axis] ?? 0) - (positions[(indices[from] ?? 0) * 3 + axis] ?? 0));
		let area = 0;
		for (let i = 0; i < indices.length; i += 3) {
			const [[ux = 0, uy = 0, uz = 0], [vx = 0, vy = 0, vz = 0]] = [side(i, i + 1), side(i, i + 2)];
			area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
		}
		return sum + area;
	}, 0);
}

/** Volume inside a closed mesh, from its triangles. It is only right if all of them face outwards. */
export function volumeOf(model: ModelDoc): number {
	return model.bodies.reduce((sum, body) => {
		const { positions = new Float32Array(), indices = new Uint32Array() } = model.shapes[body.shape] ?? {};
		const at = (i: number, axis: number) => positions[(indices[i] ?? 0) * 3 + axis] ?? 0;
		let six = 0;
		for (let i = 0; i < indices.length; i += 3) {
			const [a, b, c] = [i, i + 1, i + 2];
			six += at(a, 0) * (at(b, 1) * at(c, 2) - at(b, 2) * at(c, 1));
			six += at(a, 1) * (at(b, 2) * at(c, 0) - at(b, 0) * at(c, 2));
			six += at(a, 2) * (at(b, 0) * at(c, 1) - at(b, 1) * at(c, 0));
		}
		return sum + six / 6;
	}, 0);
}

/** Reads a made-up format, whose files only name an STL file with the geometry. */
export const parseLink: typeof parseModel = async (_format, { name, bytes, readCompanion }) => {
	const path = new TextDecoder().decode(bytes);
	const content = await readCompanion(path);
	if (!content) {
		throw new ModelError(`The file ${path} cannot be read.`);
	}
	return { ...(await parseModel('stl', { name, bytes: content, readCompanion })), companions: [path] };
};
