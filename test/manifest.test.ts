import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { MODEL_EXTENSIONS } from '../src/shared/formats.ts';
import { NOTES_SUFFIX } from '../src/shared/notesFile.ts';

interface CustomEditor {
	viewType: string;
	priority: string;
	selector: { filenamePattern: string }[];
}

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const editors: CustomEditor[] = manifest.contributes.customEditors;

test('every supported extension is offered by exactly one editor', () => {
	const patterns = editors.flatMap((editor) => editor.selector.map((s) => s.filenamePattern));
	assert.deepEqual(patterns.toSorted(), MODEL_EXTENSIONS.map((e) => `*.${e}`).toSorted());
});

test('every view type in the manifest is registered in code', async () => {
	const source = await readFile(new URL('../src/extension/editorProvider.ts', import.meta.url), 'utf8');
	for (const { viewType } of editors) {
		assert.ok(source.includes(`'${viewType}'`), viewType);
	}
});

test('.gltf files keep opening as text', () => {
	const editor = editors.find((e) => e.selector.some((s) => s.filenamePattern === '*.gltf'));
	assert.equal(editor?.priority, 'option');
});

test('notes files of every model format are checked against the schema', async () => {
	const [{ fileMatch, url }] = manifest.contributes.jsonValidation;
	assert.deepEqual(fileMatch.toSorted(), MODEL_EXTENSIONS.map((e) => `*.${e}${NOTES_SUFFIX}`).toSorted());
	assert.ok(JSON.parse(await readFile(new URL(`../${url}`, import.meta.url), 'utf8')).definitions);
});
