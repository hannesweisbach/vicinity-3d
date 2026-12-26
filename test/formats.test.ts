import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODEL_EXTENSIONS, formatOf } from '../src/shared/formats.ts';

test('recognises formats by extension, ignoring case', () => {
	assert.equal(formatOf('bracket.step'), 'step');
	assert.equal(formatOf('/parts/Bracket.STP'), 'step');
	assert.equal(formatOf('C:\\parts\\a.b.glb'), 'gltf');
});

test('glTF is not offered yet', () => {
	assert.deepEqual(MODEL_EXTENSIONS, ['step', 'stp', 'stl', 'obj', 'dxf']);
});

test('returns undefined for anything else', () => {
	assert.equal(formatOf('bracket.scad'), undefined);
	assert.equal(formatOf('bracket.step.notes.json'), undefined);
	assert.equal(formatOf('folder.stl/file'), undefined);
	assert.equal(formatOf('step'), undefined);
	assert.equal(formatOf('a.constructor'), undefined);
});
