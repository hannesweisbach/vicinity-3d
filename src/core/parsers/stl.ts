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

/**
 * Goes line by line, and only the start of a line counts. So a comment can follow anywhere. The
 * format also allows several statements in one line, but no known program writes that. Such a
 * facet does not have three corners here, and the file is refused.
 */
function readText(text: string, model: ModelBuilder): Solid[] {
	if (!/\b(solid|facet)\b/i.test(text)) {
		throw new ModelError('This is not an STL file, or it is cut off.');
	}
	const solids: { name: string; positions: number[] }[] = [];
	let current: (typeof solids)[number] | undefined;
	let isSolidOpen = false;
	/** Undefined between two facets. */
	let corners: number | undefined;
	const unknown = { count: 0, first: 0 };
	for (const { line, number } of linesOf(text)) {
		const where = `Line ${number}`;
		const [keyword = '', ...words] = line.split(/\s+/);
		const statement = keyword.toLowerCase();
		// Some programs do not write the lines that end a facet or a solid.
		if (/^(end)?(solid|facet)$/.test(statement)) {
			if (corners !== undefined && corners !== 3) {
				throw new ModelError(`${where}: this facet has ${corners} instead of three corners.`);
			}
			corners = statement === 'facet' ? 0 : undefined;
		}
		switch (statement) {
			case 'solid':
				current = { name: line.slice(keyword.length).trim(), positions: [] };
				solids.push(current);
				isSolidOpen = true;
				break;
			case 'endsolid':
				current = undefined;
				isSolidOpen = false;
				break;
			case 'vertex':
				if (!current) {
					// Triangles outside of a solid are shown as a part without a name.
					current = { name: '', positions: [] };
					solids.push(current);
				}
				for (let i = 0; i < 3; i++) {
					current.positions.push(parseNumber(words[i], where));
				}
				corners = (corners ?? 0) + 1;
				break;
			case '':
			case 'facet':
			case 'endfacet':
			case 'outer':
			case 'endloop':
				break;
			default:
				unknown.count++;
				unknown.first ||= number;
		}
	}
	// Even three complete corners do not help: the last number may have lost its last digits.
	if (corners !== undefined) {
		throw new ModelError('The file is cut off: the line “endfacet” is missing.');
	}
	if (unknown.count > 0) {
		model.warn(`${unknown.count} lines of the file were not understood and were ignored. The first one is line ${unknown.first}.`);
	}
	if (isSolidOpen) {
		model.warnCutOff('The file does not end with “endsolid”. It may be cut off, and parts can be missing.');
	}
	return solids.map(({ name, positions }) => ({ name, positions: Float64Array.from(positions) }));
}
