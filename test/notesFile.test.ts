import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Ajv } from 'ajv';
import type { CurveKind, SurfaceKind, Units, UpAxis } from '../src/core/model.ts';
import type { Annotation, AnnotationStatus, Camera, Candidate, NotesFile, Pointer, Reply } from '../src/shared/notesFile.ts';
import { NOTES_ABOUT, NOTES_SCHEMA } from '../src/shared/notesFile.ts';

interface ObjectSchema {
	required: string[];
	properties: Record<string, { enum?: string[]; const?: unknown }>;
}

const read = (file: string) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const schema = JSON.parse(await read('schemas/notes.schema.json'));
const validate = new Ajv({ allErrors: true }).compile(schema);
const definitions: Record<string, ObjectSchema & { enum: string[] }> = schema.definitions;

const HASH = 'a'.repeat(64);

/** Uses every field of the format at least once. */
function fullExample(): NotesFile {
	return {
		schema: NOTES_SCHEMA,
		about: NOTES_ABOUT,
		model: { file: 'bracket.step', units: 'mm', up: '+Z' },
		source: { file: '../src/bracket.scad' },
		annotations: [
			{
				id: 'a1',
				status: 'done',
				instruction: 'make this hole larger',
				pointers: [
					{
						point: [4, 0, 8],
						normal: [-1, 0, 0],
						radius: 2,
						where: 'top',
						sha256: HASH,
						candidates: [
							{ ref: 'f1', kind: 'face', distance: 0, part: 'Base', pinned: true, inferred: true, error: 0.01, surface: 'cylinder', area: 201, center: [0, 0, 4], axis: [0, 0, 1], radius: 4, convex: false },
							{ ref: 'f2', kind: 'face', distance: 0, surface: 'plane', area: 960, center: [0, 0, 8], normal: [0, 0, 1] },
							{ ref: 'f3', kind: 'face', distance: 3, surface: 'cone', area: 20, center: [0, 0, 9], axis: [0, 0, 1], radius: 5, semiAngle: 45, convex: false },
							{ ref: 'f4', kind: 'face', distance: 4, surface: 'torus', area: 20, center: [0, 0, 9], axis: [0, 0, 1], radius: 5, minorRadius: 1, convex: true },
							{ ref: 'e1', kind: 'edge', distance: 0, curve: 'circle', length: 25.13, midpoint: [-4, 0, 8], center: [0, 0, 8], axis: [0, 0, 1], radius: 4, between: ['cylinder', 'plane'], convex: true },
							{ ref: 'e2', kind: 'edge', distance: 5, curve: 'line', length: 40, midpoint: [9, 0, 8], direction: [0, 1, 0], between: ['plane', 'plane'] },
							{ ref: 'e3', kind: 'edge', distance: 6, curve: 'ellipse', length: 20, midpoint: [9, 0, 8], center: [0, 0, 8], axis: [0, 0, 1], radius: 4, minorRadius: 2, between: [] },
							{ ref: 'c1', kind: 'corner', distance: 7, point: [9, 20, 8] },
						],
						match: { state: 'moved', point: [6, 0, 8], normal: [-1, 0, 0], candidates: [], sha256: 'b'.repeat(64) },
					},
					{ point: [1, 2, 3], radius: 1, where: 'middle', candidates: [], sha256: HASH, match: { state: 'lost', sha256: 'b'.repeat(64) } },
				],
				view: { position: [90, -70, 60], target: [0, 0, 0], up: [0, 0, 1], projection: 'orthographic', height: 80 },
				thread: [
					{ from: 'agent', text: 'How large?', time: '2026-12-24T10:00:00Z' },
					{ from: 'user', text: '12 mm' },
				],
				created: '2026-12-24T09:00:00Z',
			},
		],
	};
}

test('the schema accepts the example in the architecture document', async () => {
	const [, block = ''] = /```jsonc\n([\s\S]*?)```/.exec(await read('docs/architecture.md')) ?? [];
	const example: NotesFile = JSON.parse(block.replaceAll(/("(?:\\.|[^"\\])*")|\/\/.*/g, '$1'));
	assert.ok(validate(example), JSON.stringify(validate.errors));
	assert.equal(example.about, NOTES_ABOUT);
});

test('the schema accepts every field of the types, and fields of newer versions', () => {
	const example = fullExample();
	assert.ok(validate(example), JSON.stringify(validate.errors));
	assert.ok(validate({ ...example, added: 1, annotations: example.annotations.map((a) => ({ ...a, added: 1 })) }));
	assert.ok(validate({ ...example, annotations: [] }));
});

test('the schema rejects broken notes', () => {
	const faults: [name: string, path: string, breakIt: (notes: any) => void][] = [
		['no annotations', '', (notes) => delete notes.annotations],
		['another version of the format', '/schema', (notes) => (notes.schema = 'vicinity-3d/notes@2')],
		['an unknown unit', '/model/units', (notes) => (notes.model.units = 'inch')],
		['an unknown status', '/annotations/0/status', (notes) => (notes.annotations[0].status = 'closed')],
		['an annotation without a place', '/annotations/0/pointers', (notes) => (notes.annotations[0].pointers = [])],
		['a point in 2D', '/annotations/0/pointers/0/point', (notes) => notes.annotations[0].pointers[0].point.pop()],
		['a number as text', '/annotations/0/pointers/0/radius', (notes) => (notes.annotations[0].pointers[0].radius = '2')],
		['no version of the model', '/annotations/0/pointers/0', (notes) => delete notes.annotations[0].pointers[0].sha256],
		['a cut-off hash', '/annotations/0/pointers/0/sha256', (notes) => (notes.annotations[0].pointers[0].sha256 = 'abc')],
		['a match without a point', '/annotations/0/pointers/0/match', (notes) => delete notes.annotations[0].pointers[0].match.point],
		['an edge without a midpoint', '/annotations/0/pointers/0/candidates/4', (notes) => delete notes.annotations[0].pointers[0].candidates[4].midpoint],
		['a reply from nobody', '/annotations/0/thread/0', (notes) => delete notes.annotations[0].thread[0].from],
	];
	for (const [name, path, breakIt] of faults) {
		const notes = fullExample();
		breakIt(notes);
		assert.equal(validate(notes), false, name);
		assert.ok(validate.errors?.some((error) => error.instancePath === path), `${name}: ${JSON.stringify(validate.errors)}`);
	}
});

// The compiler makes these lists complete: a value or a field that is missing here, or one
// too many, is a type error. The tests compare them with the schema.
type Fields<T> = { [Key in keyof Required<T>]: undefined extends T[Key] ? 'optional' : 'required' };
type CandidateOf<Kind> = Extract<Candidate, { kind: Kind }>;

const COMMON = { ref: 'required', kind: 'required', distance: 'required', part: 'optional', pinned: 'optional', inferred: 'optional', error: 'optional' } as const;

const NOTES: Fields<NotesFile> = { schema: 'required', about: 'required', model: 'required', source: 'optional', annotations: 'required' };
const ANNOTATION: Fields<Annotation> = { id: 'required', status: 'required', instruction: 'required', pointers: 'required', view: 'optional', thread: 'required', created: 'optional' };
const REPLY: Fields<Reply> = { from: 'required', text: 'required', time: 'optional' };
const POINTER: Fields<Pointer> = { point: 'required', normal: 'optional', radius: 'required', where: 'required', candidates: 'required', sha256: 'required', match: 'optional' };
const CAMERA: Fields<Camera> = { position: 'required', target: 'required', up: 'required', projection: 'required', height: 'required' };
const FACE: Fields<CandidateOf<'face'>> = { ...COMMON, surface: 'required', area: 'required', center: 'required', normal: 'optional', axis: 'optional', radius: 'optional', minorRadius: 'optional', semiAngle: 'optional', convex: 'optional' };
const EDGE: Fields<CandidateOf<'edge'>> = { ...COMMON, curve: 'required', length: 'required', midpoint: 'required', direction: 'optional', center: 'optional', axis: 'optional', radius: 'optional', minorRadius: 'optional', between: 'required', convex: 'optional' };
const CORNER: Fields<CandidateOf<'corner'>> = { ...COMMON, point: 'required' };

test('schema and types have the same fields', () => {
	const pairs = { annotation: ANNOTATION, reply: REPLY, pointer: POINTER, camera: CAMERA, face: FACE, edge: EDGE, corner: CORNER };
	for (const [name, fields] of [['notes', NOTES] as const, ...Object.entries(pairs)]) {
		const { properties, required }: ObjectSchema = name === 'notes' ? schema : (definitions[name] as ObjectSchema);
		assert.deepEqual(Object.keys(properties).toSorted(), Object.keys(fields).toSorted(), name);
		const expected = Object.entries(fields).flatMap(([key, use]) => (use === 'required' ? [key] : []));
		assert.deepEqual(required.toSorted(), expected.toSorted(), name);
	}
});

const UNITS: Record<Units, true> = { um: true, mm: true, cm: true, dm: true, m: true, km: true, mil: true, in: true, ft: true, yd: true, mi: true, unknown: true };
const UP: Record<UpAxis, true> = { '+Y': true, '+Z': true };
const STATUS: Record<AnnotationStatus, true> = { open: true, done: true, accepted: true };
const SURFACES: Record<SurfaceKind, true> = { plane: true, cylinder: true, cone: true, sphere: true, torus: true, bspline: true, bezier: true, revolution: true, extrusion: true, offset: true, other: true };
const CURVES: Record<CurveKind, true> = { line: true, circle: true, ellipse: true, hyperbola: true, parabola: true, bspline: true, bezier: true, offset: true, polyline: true, other: true };

test('schema and types allow the same values', () => {
	const pairs: [object, string[] | undefined][] = [
		[UNITS, schema.properties.model.properties.units.enum],
		[UP, schema.properties.model.properties.up.enum],
		[STATUS, definitions['annotation']?.properties['status']?.enum],
		[SURFACES, definitions['surface']?.enum],
		[CURVES, definitions['curve']?.enum],
	];
	for (const [values, allowed] of pairs) {
		assert.deepEqual(allowed?.toSorted(), Object.keys(values).toSorted());
	}
});
