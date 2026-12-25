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

/** A binary file may start with `solid` too, so its size decides first. */
function isText(bytes: Uint8Array): boolean {
	const start = bytes.subarray(0, 1000);
	return bytes.length !== binarySize(bytes) && !start.includes(0) && /^\s*solid\b/i.test(new TextDecoder().decode(start));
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

function readText(text: string, model: ModelBuilder): Solid[] {
	const solids: Solid[] = [];
	let current: { name: string; positions: number[]; isOpen: boolean } | undefined;
	let unknownLines = 0;
	let lastLine = 0;
	const finish = () => {
		if (current && current.positions.length % 9 !== 0) {
			throw new ModelError(`Line ${lastLine}: this triangle does not have three corners.`);
		}
		if (current) {
			solids.push({ name: current.name, positions: Float64Array.from(current.positions) });
		}
		current = undefined;
	};
	for (const { line, number } of linesOf(text)) {
		lastLine = number;
		const [keyword = '', ...words] = line.split(/\s+/);
		switch (keyword.toLowerCase()) {
			case 'solid':
				// Some programs do not write the line that ends the solid before.
				finish();
				current = { name: words.join(' '), positions: [], isOpen: true };
				break;
			case 'vertex':
				// Triangles outside of a solid are shown as a part without a name.
				current ??= { name: '', positions: [], isOpen: false };
				for (let i = 0; i < 3; i++) {
					current.positions.push(parseNumber(words[i], `Line ${number}`));
				}
				break;
			case 'endfacet':
				if (current && current.positions.length % 9 !== 0) {
					throw new ModelError(`Line ${number}: this triangle does not have three corners.`);
				}
				break;
			case 'endsolid':
				finish();
				break;
			case '':
			case 'facet':
			case 'outer':
			case 'endloop':
				break;
			default:
				unknownLines++;
		}
	}
	if (current?.isOpen) {
		throw new ModelError('The file is cut off: the line “endsolid” is missing.');
	}
	finish();
	if (unknownLines > 0) {
		model.warn(`${unknownLines} lines of the file were not understood and were ignored.`);
	}
	return solids;
}
