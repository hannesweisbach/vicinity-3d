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
	/**
	 * Three corners for each triangle, as indices into the lists of the file. A triangle without
	 * normals has -1 for all three. A normal behind the end of the list is wrong.
	 */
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

/** Elements of the format that do not matter here, or only belong to one of the unsupported ones. */
const IGNORED = new Set(['', 'g', 's', 'vt', 'vp', 'cstype', 'deg', 'bmat', 'step', 'parm', 'trim', 'hole', 'scrv', 'sp', 'end', 'con', 'mg', 'bevel', 'c_interp', 'd_interp', 'lod', 'shadow_obj', 'trace_obj', 'ctech', 'stech', 'maplib', 'usemap']);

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
	const crossing = { count: 0, first: 0 };
	const unknown = { count: 0, first: 0 };

	// The colour files come first, wherever the file names them. Only when all names are known
	// is it clear whether “red #1” is a name or “red” with a comment.
	let colorFiles = 0;
	for (const { line } of text.includes('mtllib') ? statementsOf(text) : []) {
		if (/^mtllib(\s|$)/.test(line)) {
			colorFiles += await readMaterials(nameIn(line), materials, readCompanion, model);
		}
	}
	for (const { line, number, hasEnd } of statementsOf(text)) {
		const where = `Line ${number}`;
		const [keyword = '', ...words] = withoutComment(line).split(/\s+/);
		switch (keyword) {
			case 'v':
				for (let i = 0; i < 3; i++) {
					positions.push(parseNumber(words[i], where));
				}
				if (words.length >= 6) {
					model.warn('Colours of single vertices are not shown.');
				}
				break;
			case 'vn':
				// The geometry is complete without it. The model builder reports it if a face uses it.
				for (let i = 0; i < 3; i++) {
					normals.push(Number(words[i]));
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
				const hasNormals = corners.every(([, , normal]) => normal);
				const directions = corners.map(([, , normal]) => (hasNormals ? normalIndexOf(normal, normals.length / 3) : -1));
				if (corners.length < 3) {
					throw new ModelError(`${where}: a face needs at least three corners.`);
				}
				if (!hasEnd) {
					// “f 10 20 30” may have become “f 10 20 3”. Complete files can look like this too.
					model.warn(`Line ${number} has no line end, so the file may be cut off there. In that case, the last face is wrong.`);
				}
				const { triangles, isCrossing } = triangulate(vertices, positions);
				if (isCrossing) {
					crossing.count++;
					crossing.first ||= number;
				}
				for (const corner of triangles) {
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
				break;
			default:
				if (UNSUPPORTED.has(keyword)) {
					const kind = UNSUPPORTED.get(keyword) as string;
					unsupported.set(kind, (unsupported.get(kind) ?? 0) + 1);
				} else if (!IGNORED.has(keyword)) {
					unknown.count++;
					unknown.first ||= number;
				}
		}
	}

	if (crossing.count > 0) {
		model.warn(`${crossing.count} faces cross themselves and are only shown approximately. The first one is in line ${crossing.first}.`);
	}
	if (unknown.count > 0) {
		model.warn(`${unknown.count} lines of the file were not understood and were ignored. The first one is line ${unknown.first}.`);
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
		const material = materials.get(entry.material);
		if (entry.material && !material && colorFiles > 0) {
			model.warn('Some parts use a colour that does not exist in the colour files.');
		}
		node.bodies.push(model.addBody({ name: title, shape, ...material }));
		tree.set(entry.part, node);
	}
	return model.build({ format: 'obj', units: 'unknown', up: '+Z', tree: [...tree.values()] });
}

/** A backslash at the end continues a line, but not a comment. */
function* statementsOf(text: string): Generator<{ line: string; number: number; hasEnd: boolean }> {
	let unfinished = '';
	let lastLine = 0;
	for (const { line, number, hasEnd } of linesOf(text)) {
		lastLine = number;
		if (line.endsWith('\\') && !line.includes('#')) {
			unfinished += `${line.slice(0, -1)} `;
			continue;
		}
		yield { line: unfinished ? (unfinished + line).trim() : line, number, hasEnd };
		unfinished = '';
	}
	if (unfinished) {
		yield { line: unfinished.trim(), number: lastLine, hasEnd: false };
	}
}

/**
 * The start of a comment, but not the `#` in numbers such as “1.#QNAN0” and “-1.#IND00”. Older
 * Windows programs write them for results that are not a number or infinite. With few decimals
 * they round the letters as if they were digits, so that “1.#INF” becomes “1.#IO” or “1.#J”.
 */
const COMMENT = /#(?!(?<=1\.#)(?:[QS]NAN|[QS]NB|[QSI]O|IN[DF]|[RTJ])\d*(?:[eE][+-]\d+)?(?:\s|$))/;

/** For lines without names. A name can contain a `#`, as in “Bolt #2”. */
function withoutComment(line: string): string {
	const start = line.search(COMMENT);
	return start === -1 ? line : line.slice(0, start).trimEnd();
}

function nameIn(line: string): string {
	return line.replace(/^\S+\s*/, '');
}

/** Without a space behind the “#”, it can be a number, as in “Material #25”. */
function withoutCommentAfterName(name: string): string {
	return name.replace(/\s#\s.*$/s, '').trimEnd();
}

/**
 * The longest part that is a known name, because names such as “Material #25” are common. A
 * comment can follow them, as in “Material #25 # old”. No name has more than 100 `#`, and trying
 * them all would take minutes in a file with long lines of them.
 */
function materialName(name: string, materials: Map<string, Material>): string {
	// Without the condition at the start, a long run of spaces is searched again from each of them.
	const shorter = [...name.matchAll(/(?<!\s)\s+#/g)].slice(0, 100).map(({ index }) => name.slice(0, index)).reverse();
	return [name, ...shorter].find((known) => materials.has(known)) ?? name;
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

/** Normals may follow after the faces. The model builder reports those that do not exist. */
function normalIndexOf(word: string | undefined, count: number): number {
	const number = Number(word);
	const index = number < 0 ? count + number : number - 1;
	return Number.isInteger(index) && index >= 0 ? index : Infinity;
}

/**
 * Splits a face into triangles. Returns places in `vertices`, three for each triangle, in the
 * same direction. Never leaves out a face: one that crosses itself is covered roughly.
 */
function triangulate(vertices: number[], positions: number[]): { triangles: number[]; isCrossing: boolean } {
	if (vertices.length === 3) {
		return { triangles: [0, 1, 2], isCrossing: false };
	}
	// Relative to the first corner, because small faces far from zero would lose their digits otherwise.
	const at = (corner: number, axis: number) => (positions[(vertices[corner] as number) * 3 + axis] as number) - (positions[(vertices[0] as number) * 3 + axis] as number);
	// The sum of the cross products gives the direction of any flat face, also if it is not
	// convex. In a face like a bow tie, both halves cancel out. Then the largest one decides.
	const sum: Triple = [0, 0, 0];
	let largest: Triple = [0, 0, 0];
	let extent = 0;
	for (let i = 1; i < vertices.length; i++) {
		extent = Math.max(extent, Math.hypot(at(i, 0), at(i, 1), at(i, 2)));
		if (i + 1 < vertices.length) {
			const cross = [0, 1, 2].map((axis) => {
				const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
				return at(i, u) * at(i + 1, v) - at(i, v) * at(i + 1, u);
			}) as Triple;
			cross.forEach((value, axis) => (sum[axis] = (sum[axis] as number) + value));
			largest = Math.hypot(...cross) > Math.hypot(...largest) ? cross : largest;
		}
	}
	const normal = Math.hypot(...sum) > Math.hypot(...largest) * 1e-6 ? sum : largest;
	const size = normal.map(Math.abs);
	const drop = size.indexOf(Math.max(...size));
	const isReversed = (normal[drop] as number) < 0;
	const [u, v] = isReversed ? [(drop + 2) % 3, (drop + 1) % 3] : [(drop + 1) % 3, (drop + 2) % 3];
	const flat = vertices.flatMap((_, corner) => [at(corner, u), at(corner, v)]);
	/** Twice the area, negative if the triangle is seen from behind. */
	const areaOf = (triangles: number[], i: number) => {
		const [a, b, c] = [(triangles[i] as number) * 2, (triangles[i + 1] as number) * 2, (triangles[i + 2] as number) * 2];
		const [x, y] = [flat[a] as number, flat[a + 1] as number];
		return ((flat[b] as number) - x) * ((flat[c + 1] as number) - y) - ((flat[b + 1] as number) - y) * ((flat[c] as number) - x);
	};
	const covered = (triangles: number[]) => triangles.reduce((total, _, i) => (i % 3 === 0 ? total + Math.abs(areaOf(triangles, i)) : total), 0);

	// The triangles of a face that does not cross itself have the same area as the face.
	const area = Math.abs(sum[drop] as number);
	let triangles = earcut(flat);
	let isCrossing = false;
	if (triangles.length === 0 || Math.abs(covered(triangles) - area) > area * 0.01) {
		// Triangles that all start at the first corner cover every part of the face, and sometimes more.
		triangles = vertices.slice(2).flatMap((_, i) => [0, i + 1, i + 2]);
		// Corners on a line can cross each other by rounding. That cannot be seen.
		isCrossing = covered(triangles) > extent ** 2 * 1e-4;
	}
	for (let i = 0; i < triangles.length; i += 3) {
		if (areaOf(triangles, i) < 0) {
			[triangles[i + 1], triangles[i + 2]] = [triangles[i + 2] as number, triangles[i + 1] as number];
		}
	}
	return { triangles, isCrossing };
}

type Triple = [number, number, number];

/**
 * One vertex for each combination of position and normal that the piece uses. If only some
 * triangles have normals, each of the others gets vertices of its own and is flat.
 */
function meshOf(piece: Piece, positions: number[], normals: number[]): RawMesh {
	const hasNormals = piece.normals.some((normal) => normal !== -1);
	const numbers = new Map<number, number>();
	const used: { positions: number[]; normals: number[] } = { positions: [], normals: [] };
	const indices = new Uint32Array(piece.vertices.length);
	const normalCount = normals.length / 3;
	/** The normal of the current triangle, if the file has none for it. */
	let flat: Triple | undefined;
	for (let i = 0; i < indices.length; i++) {
		if (i % 3 === 0) {
			flat = hasNormals && piece.normals[i] === -1 ? directionOf(piece.vertices.slice(i, i + 3), positions) : undefined;
		}
		const vertex = piece.vertices[i] as number;
		const normal = hasNormals ? Math.min(piece.normals[i] as number, normalCount) : 0;
		const key = vertex * (normalCount + 1) + normal;
		let index = flat ? undefined : numbers.get(key);
		if (index === undefined) {
			index = used.positions.length / 3;
			if (!flat) {
				numbers.set(key, index);
			}
			for (let axis = 0; axis < 3; axis++) {
				used.positions.push(positions[vertex * 3 + axis] as number);
				if (hasNormals) {
					used.normals.push((flat ? flat[axis] : normals[normal * 3 + axis]) as number);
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

/** Where the front of a triangle faces, as a vector of any length. */
function directionOf(triangle: number[], positions: number[]): Triple {
	const [a = 0, b = 0, c = 0] = triangle.map((vertex) => vertex * 3);
	const side = (to: number, axis: number) => (positions[to + axis] as number) - (positions[a + axis] as number);
	const [x = 0, y = 0, z = 0] = [0, 1, 2].map((axis) => {
		const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
		return side(b, u) * side(c, v) - side(b, v) * side(c, u);
	});
	// A triangle without an area has no direction and cannot be seen. Any will do.
	return x === 0 && y === 0 && z === 0 ? [0, 0, 1] : [x, y, z];
}

/**
 * Returns how many files could be read.
 *
 * @param names The rest of the line: one file name, which may contain spaces, or several.
 */
async function readMaterials(names: string, materials: Map<string, Material>, readCompanion: ParserInput['readCompanion'], model: ModelBuilder): Promise<number> {
	let count = 0;
	const whole = await readCompanion(names);
	for (const file of whole ? [names] : splitFileNames(names)) {
		if (model.companions.has(file)) {
			continue;
		}
		const bytes = file === names ? whole : await readCompanion(file);
		model.companions.add(file);
		if (!bytes) {
			model.warn(`The file ${file} with the colours cannot be read.`);
			continue;
		}
		count++;
		const [problem, ...others] = parseMaterials(decodeText(bytes), materials, model);
		if (problem) {
			// Wrong colours are no reason to hide the geometry.
			model.warn(`The colours in ${file} could not be read completely. ${problem}${others.length > 0 ? ` There are ${others.length + 1} such lines.` : ''}`);
		}
	}
	return count;
}

/** Each name ends with `.mtl`. If a file is missing, the viewer waits for exactly this name to appear. */
function splitFileNames(names: string): string[] {
	return withoutCommentAfterName(names).split(/(?<=\.mtl)\s+/i);
}

/** Returns what is wrong with single lines. The other lines still count. */
function parseMaterials(text: string, materials: Map<string, Material>, model: ModelBuilder): string[] {
	const problems: string[] = [];
	let current: Material = {};
	/** Whether the current material has a `d`. */
	let hasOpacity = false;
	const read = (line: string, where: string) => {
		const [keyword = '', ...values] = withoutComment(line).split(/\s+/);
		switch (keyword) {
			case 'newmtl': {
				current = {};
				hasOpacity = false;
				const name = nameIn(line);
				materials.set(name, current);
				const short = withoutCommentAfterName(name);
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
				current.color = srgbToHex(values.length === 1 ? [red, red, red] : [red, parseNumber(values[1], where), parseNumber(values[2], where)]);
				break;
			}
			case 'd':
				current.opacity = parseNumber(values.at(-1), where);
				hasOpacity = true;
				break;
			case 'Tr':
				// Usually the opposite of `d`, but some programs write the same number in both. `d` has only one meaning.
				if (!hasOpacity) {
					const transparency = parseNumber(values.at(-1), where);
					// By its usual meaning, 1 would hide the part. Programs that write it mean that the part is opaque.
					current.opacity = transparency < 1 ? 1 - transparency : 1;
				}
				break;
			case 'map_Kd':
				model.warn('Textures are not shown.');
		}
	};
	for (const { line, number } of linesOf(text)) {
		try {
			read(line, `Line ${number}`);
		} catch (error) {
			if (!(error instanceof ModelError)) {
				throw error;
			}
			problems.push(error.message);
		}
	}
	return problems;
}
