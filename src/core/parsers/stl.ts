import type { ModelDoc } from '../model.ts';
import type { ParserInput } from './input.ts';
import { ModelError, baseName, decodeText, linesOf, parseNumber } from './input.ts';
import { ModelBuilder } from './modelBuilder.ts';

const HEADER_BYTES = 84;
const TRIANGLE_BYTES = 50;

/** STL has no units and no up axis. In CAD and 3D printing, Z is up. */
export async function parseStl({ name, bytes }: ParserInput): Promise<ModelDoc> {
	const model = new ModelBuilder();
	const solids = isText(bytes) ? readText(decodeText(bytes), model) : [readBinary(bytes, model)];
	const tree = solids.flatMap((solid) => {
		const shape = model.addMesh({ positions: solid.positions, indices: new Uint32Array(solid.positions.length / 3).map((_, i) => i) });
		const title = solid.name || baseName(name);
		return shape === undefined ? [] : [{ name: title, children: [], bodies: [model.addBody({ name: title, shape })] }];
	});
	return model.build({ format: 'stl', units: 'unknown', up: '+Z', tree });
}

interface Solid {
	name: string;
	/** Three corners for each triangle. A text file can have more digits than 32 bits can hold. */
	positions: Float32Array | Float64Array;
}

/**
 * A binary file may start with `solid`, and a text file with something else. A binary file has
 * the right size, or at least zeros: its number of triangles only uses all four bytes in files
 * of more than 800 MB.
 */
function isText(bytes: Uint8Array): boolean {
	return bytes.length !== binarySize(bytes) && !bytes.subarray(0, 1000).includes(0);
}

/** The size that a binary file should have, from its number of triangles. */
function binarySize(bytes: Uint8Array): number {
	return bytes.length < HEADER_BYTES ? NaN : HEADER_BYTES + triangleCount(bytes) * TRIANGLE_BYTES;
}

function triangleCount(bytes: Uint8Array): number {
	return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
}

function readBinary(bytes: Uint8Array, model: ModelBuilder): Solid {
	const size = binarySize(bytes);
	if (!(bytes.length >= size)) {
		const expected = Number.isNaN(size) ? `at least ${HEADER_BYTES}` : size;
		throw new ModelError(`This is not an STL file, or it is cut off: it has ${bytes.length} of ${expected} bytes.`);
	}
	if (bytes.length > size) {
		model.warn(`The last ${bytes.length - size} bytes of the file do not belong to any triangle and were ignored.`);
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const count = triangleCount(bytes);
	const positions = new Float32Array(count * 9);
	let hasColors = new TextDecoder('latin1').decode(bytes.subarray(0, 80)).includes('COLOR=');
	for (let triangle = 0; triangle < count; triangle++) {
		// Each triangle starts with its normal. The order of the corners says the same.
		const start = HEADER_BYTES + triangle * TRIANGLE_BYTES + 12;
		for (let i = 0; i < 9; i++) {
			positions[triangle * 9 + i] = view.getFloat32(start + i * 4, true);
		}
		hasColors ||= (view.getUint16(start + 36, true) & 0x8000) !== 0;
	}
	if (hasColors) {
		model.warn('The colours in this STL file are not shown.');
	}
	return { name: '', positions };
}

const KEYWORDS = new Set(['solid', 'facet', 'normal', 'outer', 'loop', 'vertex', 'endloop', 'endfacet', 'endsolid']);

/** Goes word by word, because only the name of a solid needs a line of its own. */
function readText(text: string, model: ModelBuilder): Solid[] {
	if (!/\b(solid|facet)\b/i.test(text)) {
		throw new ModelError('This is not an STL file, or it is cut off.');
	}
	const solids: Solid[] = [];
	let current: { name: string; positions: number[]; isOpen: boolean } | undefined;
	/** Undefined between two facets. */
	let corners: number | undefined;
	/** How many coordinates of the last corner are still to come. */
	let missing = 0;
	let cornerLine = 0;
	/** How many of the next words can belong to a normal. The order of the corners says the same. */
	let normalWords = 0;
	const unknown = { count: 0, first: 0, last: 0 };
	let line = 0;
	const finishFacet = () => {
		if (missing > 0) {
			throw new ModelError(`Line ${cornerLine}: a number is missing.`);
		}
		if (corners !== undefined && corners !== 3) {
			throw new ModelError(`Line ${line}: this facet has ${corners} instead of three corners.`);
		}
		corners = undefined;
	};
	const finishSolid = () => {
		finishFacet();
		if (current) {
			solids.push({ name: current.name, positions: Float64Array.from(current.positions) });
		}
		current = undefined;
	};
	for (const { line: content, number } of linesOf(text)) {
		line = number;
		const words = content.split(/\s+/);
		for (let i = 0; i < words.length; i++) {
			const word = words[i] as string;
			if (missing > 0 && word) {
				if (KEYWORDS.has(word.toLowerCase())) {
					throw new ModelError(`Line ${cornerLine}: a number is missing.`);
				}
				current?.positions.push(parseNumber(word, `Line ${number}`));
				missing--;
				continue;
			}
			switch (word.toLowerCase()) {
				case 'solid': {
					// Some programs do not write the line that ends the solid before.
					finishSolid();
					const end = facetIn(words, i) ?? words.length;
					current = { name: words.slice(i + 1, end).join(' '), positions: [], isOpen: true };
					i = end - 1;
					break;
				}
				case 'endsolid': {
					finishSolid();
					// The name follows again. Behind it, the next solid can only be recognised by its first facet.
					const facet = facetIn(words, i);
					const next = words.slice(i + 1, facet).findLastIndex((other) => other.toLowerCase() === 'solid');
					i = facet === undefined ? words.length : next === -1 ? facet - 1 : i + next;
					break;
				}
				case 'facet':
					finishFacet();
					corners = 0;
					break;
				case 'normal':
					normalWords = 3;
					break;
				case 'vertex':
					// Triangles outside of a solid are shown as a part without a name.
					current ??= { name: '', positions: [], isOpen: false };
					corners = (corners ?? 0) + 1;
					cornerLine = number;
					missing = 3;
					normalWords = 0;
					break;
				case 'endfacet':
					finishFacet();
					break;
				case '':
				case 'outer':
				case 'loop':
				case 'endloop':
					break;
				default:
					if (normalWords > 0) {
						normalWords--;
					} else if (unknown.last !== number) {
						unknown.count++;
						unknown.first ||= number;
						unknown.last = number;
					}
			}
		}
	}
	// Even three complete corners do not help: the last number may have lost its last digits.
	if (current?.isOpen || corners !== undefined) {
		throw new ModelError(`The file is cut off: the line “${current?.isOpen ? 'endsolid' : 'endfacet'}” is missing.`);
	}
	finishSolid();
	if (unknown.count > 0) {
		model.warn(`${unknown.count} lines of the file were not understood and were ignored. The first one is line ${unknown.first}.`);
	}
	return solids;
}

/** Where the next facet starts in the same line, if there is one. */
function facetIn(words: string[], start: number): number | undefined {
	for (let i = start + 1; i + 1 < words.length; i++) {
		if (words[i]?.toLowerCase() === 'facet' && words[i + 1]?.toLowerCase() === 'normal') {
			return i;
		}
	}
	return undefined;
}
