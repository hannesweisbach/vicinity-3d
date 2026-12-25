import earcut from 'earcut';
import { srgbToHex } from '../color.ts';
import type { ModelDoc, PartNode } from '../model.ts';
import type { ParserInput } from './input.ts';
import { ModelError, baseName, decodeText, linesOf, parseNumber } from './input.ts';
import type { RawMesh } from './modelBuilder.ts';
import { ModelBuilder } from './modelBuilder.ts';

interface Material {
	color?: string;
	opacity?: number;
}

/** The faces of one part that have the same material. */
interface Piece {
	part: string;
	material: string;
	/** Three corners for each triangle, as indices into the lists of the file. A normal of -1 is missing. */
	vertices: number[];
	normals: number[];
}

/** Elements that are not drawn, with their names for the user. */
const UNSUPPORTED = new Map([
	['l', 'lines'],
	['p', 'points'],
	['curv', 'curves'],
	['curv2', 'curves'],
	['surf', 'free-form surfaces'],
]);

/** OBJ has no units and does not say which axis is up. Like all CAD formats here, it is shown with Z up. */
export async function parseObj({ name, bytes, readCompanion }: ParserInput): Promise<ModelDoc> {
	if (bytes.subarray(0, 1000).includes(0)) {
		throw new ModelError('This is a binary file, probably a compiled object file, and not a 3D model in the OBJ format.');
	}
	const model = new ModelBuilder();
	const text = decodeText(bytes);
	const positions: number[] = [];
	const normals: number[] = [];
	const pieces = new Map<string, Piece>();
	const materials = new Map<string, Material>();
	const unsupported = new Map<string, number>();
	// Groups are parts only in files without objects. Otherwise they often are just
	// regions of one solid, and splitting it would hide the edges between them.
	const partKeyword = /^[ \t]*o([ \t]|$)/m.test(text) ? 'o' : 'g';
	let part = baseName(name);
	let material = '';
	let piece: Piece | undefined;

	for (const { line, number } of statementsOf(text)) {
		const where = `Line ${number}`;
		const [keyword = '', ...words] = withoutComment(line).split(/\s+/);
		switch (keyword) {
			case 'v':
			case 'vn':
				for (let i = 0; i < 3; i++) {
					(keyword === 'v' ? positions : normals).push(parseNumber(words[i], where));
				}
				if (keyword === 'v' && words.length >= 6) {
					model.warn('Colours of single vertices are not shown.');
				}
				break;
			case 'f': {
				if (!piece) {
					const key = JSON.stringify([part, material]);
					piece = pieces.get(key) ?? { part, material, vertices: [], normals: [] };
					pieces.set(key, piece);
				}
				const corners = words.map((word) => word.split('/'));
				const vertices = corners.map(([vertex]) => indexOf(vertex, positions.length / 3, where));
				const directions = corners.map(([, , normal]) => (normal ? indexOf(normal, normals.length / 3, where) : -1));
				if (corners.length < 3) {
					throw new ModelError(`${where}: a face needs at least three corners.`);
				}
				for (const corner of triangulate(vertices, positions, where)) {
					piece.vertices.push(vertices[corner] as number);
					piece.normals.push(directions[corner] as number);
				}
				break;
			}
			case partKeyword:
				part = nameIn(line) || baseName(name);
				piece = undefined;
				break;
			case 'usemtl':
				material = materialName(nameIn(line), materials);
				piece = undefined;
				break;
			case 'mtllib':
				await readMaterials(words, materials, readCompanion, model);
				break;
			default:
				if (UNSUPPORTED.has(keyword)) {
					const kind = UNSUPPORTED.get(keyword) as string;
					unsupported.set(kind, (unsupported.get(kind) ?? 0) + 1);
				}
		}
	}

	unsupported.forEach((count, kind) => model.warn(`Not shown: ${count} ${kind}.`));
	const tree = new Map<string, PartNode>();
	const pieceCount = new Map<string, number>();
	pieces.forEach((entry) => pieceCount.set(entry.part, (pieceCount.get(entry.part) ?? 0) + 1));
	for (const entry of pieces.values()) {
		const shape = model.addMesh(meshOf(entry, positions, normals));
		if (shape === undefined) {
			continue;
		}
		const node = tree.get(entry.part) ?? { name: entry.part, children: [], bodies: [] };
		const title = (pieceCount.get(entry.part) ?? 0) > 1 && entry.material ? `${entry.part} (${entry.material})` : entry.part;
		node.bodies.push(model.addBody({ name: title, shape, ...materials.get(materialName(entry.material, materials)) }));
		tree.set(entry.part, node);
	}
	return model.build({ format: 'obj', units: 'unknown', up: '+Z', tree: [...tree.values()] });
}

/** A backslash at the end continues a line, but not a comment. */
function* statementsOf(text: string): Generator<{ line: string; number: number }> {
	let unfinished = '';
	let lastLine = 0;
	for (const { line, number } of linesOf(text)) {
		lastLine = number;
		if (line.endsWith('\\') && !line.includes('#')) {
			unfinished += `${line.slice(0, -1)} `;
			continue;
		}
		yield { line: unfinished ? (unfinished + line).trim() : line, number };
		unfinished = '';
	}
	if (unfinished) {
		yield { line: unfinished.trim(), number: lastLine };
	}
}

/** For lines without names. A name can contain a `#`, as in “Bolt #2”. */
function withoutComment(line: string): string {
	const start = line.indexOf('#');
	return start === -1 ? line : line.slice(0, start).trimEnd();
}

function nameIn(line: string): string {
	return line.split(/\s+/).slice(1).join(' ');
}

/** The complete name comes first, because names such as “Material #25” are common. Otherwise, a comment follows the name. */
function materialName(name: string, materials: Map<string, Material>): string {
	const short = name.replace(/\s#.*$/, '');
	return !materials.has(name) && materials.has(short) ? short : name;
}

/** Numbers in OBJ start at 1. Negative ones count back from the last element so far. */
function indexOf(word: string | undefined, count: number, where: string): number {
	const number = parseNumber(word, where);
	const index = number < 0 ? count + number : number - 1;
	if (!Number.isInteger(index) || index < 0 || index >= count) {
		throw new ModelError(`${where}: this face uses element ${number}, but the file has only ${count} before this line.`);
	}
	return index;
}

/** Splits a face into triangles. Returns places in `vertices`, three for each triangle, in the same direction. */
function triangulate(vertices: number[], positions: number[], where: string): number[] {
	if (vertices.length === 3) {
		return [0, 1, 2];
	}
	const at = (corner: number, axis: number) => positions[(vertices[corner % vertices.length] as number) * 3 + axis] as number;
	// The sum of the cross products gives the direction of any flat face, also if it is not convex.
	const normal = [0, 0, 0];
	for (let i = 0; i < vertices.length; i++) {
		for (let axis = 0; axis < 3; axis++) {
			const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
			normal[axis] = (normal[axis] as number) + (at(i, u) - at(i + 1, u)) * (at(i, v) + at(i + 1, v));
		}
	}
	const size = normal.map(Math.abs);
	const drop = size.indexOf(Math.max(...size));
	const isReversed = (normal[drop] as number) < 0;
	const [u, v] = isReversed ? [(drop + 2) % 3, (drop + 1) % 3] : [(drop + 1) % 3, (drop + 2) % 3];
	const flat = vertices.flatMap((_, corner) => [at(corner, u) - at(0, u), at(corner, v) - at(0, v)]);
	const triangles = earcut(flat);
	if (triangles.length === 0 && size.some((value) => value > 0)) {
		throw new ModelError(`${where}: this face crosses itself.`);
	}
	for (let i = 0; i < triangles.length; i += 3) {
		const [a, b, c] = [triangles[i] as number, triangles[i + 1] as number, triangles[i + 2] as number];
		const [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap((corner) => [flat[corner * 2], flat[corner * 2 + 1]]) as [number, number, number, number, number, number];
		if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) < 0) {
			[triangles[i + 1], triangles[i + 2]] = [c, b];
		}
	}
	return triangles;
}

/** One vertex for each combination of position and normal that the piece uses. */
function meshOf(piece: Piece, positions: number[], normals: number[]): RawMesh {
	const hasNormals = piece.normals.length > 0 && !piece.normals.includes(-1);
	const numbers = new Map<number, number>();
	const used: { positions: number[]; normals: number[] } = { positions: [], normals: [] };
	const indices = new Uint32Array(piece.vertices.length);
	const normalCount = normals.length / 3;
	for (let i = 0; i < indices.length; i++) {
		const vertex = piece.vertices[i] as number;
		const normal = hasNormals ? (piece.normals[i] as number) : 0;
		const key = vertex * (normalCount + 1) + normal;
		let index = numbers.get(key);
		if (index === undefined) {
			index = numbers.size;
			numbers.set(key, index);
			for (let axis = 0; axis < 3; axis++) {
				used.positions.push(positions[vertex * 3 + axis] as number);
				if (hasNormals) {
					used.normals.push(normals[normal * 3 + axis] as number);
				}
			}
		}
		indices[i] = index;
	}
	return {
		positions: Float64Array.from(used.positions),
		normals: hasNormals ? Float32Array.from(used.normals) : undefined,
		indices,
	};
}

async function readMaterials(words: string[], materials: Map<string, Material>, readCompanion: ParserInput['readCompanion'], model: ModelBuilder): Promise<void> {
	// The line can hold several names, or one name with spaces.
	const wholeName = words.join(' ');
	const whole = await readCompanion(wholeName);
	const files = whole || words.length < 2 ? [wholeName] : words;
	for (const file of files) {
		const bytes = file === wholeName ? whole : await readCompanion(file);
		model.companions.add(file);
		if (!bytes) {
			model.warn(`The file ${file} with the colours cannot be read.`);
			continue;
		}
		try {
			parseMaterials(decodeText(bytes), materials, model);
		} catch (error) {
			// Wrong colours are no reason to hide the geometry.
			model.warn(`The colours in ${file} could not be read completely. ${error instanceof ModelError ? error.message : error}`);
		}
	}
}

function parseMaterials(text: string, materials: Map<string, Material>, model: ModelBuilder): void {
	let current: Material = {};
	for (const { line, number } of linesOf(text)) {
		const [keyword = '', ...values] = withoutComment(line).split(/\s+/);
		const where = `Line ${number}`;
		switch (keyword) {
			case 'newmtl': {
				current = {};
				const name = nameIn(line);
				materials.set(name, current);
				// Behind a “#” and a space is a comment. Without the space, it can be a number, as in “Material #25”.
				const short = name.replace(/\s#\s.*$/, '');
				if (!materials.has(short)) {
					materials.set(short, current);
				}
				break;
			}
			case 'Kd': {
				if (/^(spectral|xyz)$/.test(values[0] ?? '')) {
					model.warn(`Colours given as “Kd ${values[0]}” are not supported.`);
					break;
				}
				// A single number is a grey.
				const red = parseNumber(values[0], where);
				current.color = srgbToHex(values.length < 3 ? [red, red, red] : [red, parseNumber(values[1], where), parseNumber(values[2], where)]);
				break;
			}
			case 'd':
				current.opacity = parseNumber(values.at(-1), where);
				break;
			case 'Tr':
				current.opacity = 1 - parseNumber(values.at(-1), where);
				break;
			case 'map_Kd':
				model.warn('Textures are not shown.');
		}
	}
}
