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

interface Part {
	name: string;
	/** By the name of the material. */
	pieces: Map<string, Piece>;
}

/** The faces of one part that have the same material. */
interface Piece {
	/** Three corners for each triangle, as indices into the lists of the file. A normal behind the end of the list is missing or wrong. */
	vertices: number[];
	normals: number[];
	/** Whether any face has normals. */
	hasNormals: boolean;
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
	/** Objects by the line where they start, because two can have the same name. A file can return to a group, so groups are found by name. */
	const parts = new Map<number | string, Part>();
	const materials = new Map<string, Material>();
	const unsupported = new Map<string, number>();
	// Groups are parts only in files without objects. Otherwise they often are just
	// regions of one solid, and splitting it would hide the edges between them.
	const partKeyword = /^[ \t]*o([ \t]|$)/m.test(text) ? 'o' : 'g';
	let part: Part = { name: baseName(name), pieces: new Map() };
	parts.set(part.name, part);
	let material = '';
	let piece: Piece | undefined;
	let colorFiles = 0;
	const rough = { count: 0, first: 0 };
	const unknown = { count: 0, first: 0 };
	/** The last line that is not empty or a comment. */
	const last = { number: 0, hasEnd: true };
	/** Whether points were read that no face or line has used yet. */
	let hasNewPoints = false;

	for (const { line, number, hasEnd } of statementsOf(text)) {
		const where = `Line ${number}`;
		const [first = '', ...words] = withoutComment(line).split(/\s+/);
		// Blender 2.6 wrote edges without a face like faces with two corners.
		const keyword = first === 'f' && words.length < 3 ? 'l' : first;
		if (keyword) {
			last.number = number;
			last.hasEnd = hasEnd;
		}
		switch (keyword) {
			case 'v':
				hasNewPoints = true;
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
				hasNewPoints = false;
				if (!piece) {
					piece = part.pieces.get(material) ?? { vertices: [], normals: [], hasNormals: false };
					part.pieces.set(material, piece);
				}
				const corners = words.map((word) => word.split('/'));
				const vertices = corners.map(([vertex]) => indexOf(vertex, positions.length / 3, where));
				const directions = corners.map(([, , normal]) => normalIndexOf(normal, normals.length / 3));
				piece.hasNormals ||= corners.some(([, , normal]) => normal);
				const { triangles, isRough } = triangulate(vertices, positions);
				if (isRough) {
					rough.count++;
					rough.first ||= number;
				}
				for (const corner of triangles) {
					piece.vertices.push(vertices[corner] as number);
					piece.normals.push(directions[corner] as number);
				}
				break;
			}
			case partKeyword: {
				const title = nameIn(line) || baseName(name);
				const key = keyword === 'o' ? number : title;
				part = parts.get(key) ?? { name: title, pieces: new Map() };
				parts.set(key, part);
				piece = undefined;
				break;
			}
			case 'usemtl':
				material = nameIn(line);
				piece = undefined;
				break;
			case 'mtllib':
				colorFiles += await readMaterials(nameIn(line), materials, readCompanion, model);
				break;
			default:
				if (UNSUPPORTED.has(keyword)) {
					hasNewPoints = false;
					const kind = UNSUPPORTED.get(keyword) as string;
					unsupported.set(kind, (unsupported.get(kind) ?? 0) + 1);
				} else if (!IGNORED.has(keyword)) {
					unknown.count++;
					unknown.first ||= number;
				}
		}
	}

	// The format has no end mark. Complete files can look like this too.
	if (!last.hasEnd) {
		model.warn(`Line ${last.number} has no line end, so the file may be cut off there. In that case, the last face can be wrong, and parts can be missing.`);
	} else if (hasNewPoints) {
		model.warn(`No face uses the last points of the file. It may be cut off after line ${last.number}, and parts can be missing.`);
	}
	if (rough.count > 0) {
		model.warn(`${rough.count} faces cross themselves or are folded, and are only shown approximately. The first one is in line ${rough.first}.`);
	}
	if (unknown.count > 0) {
		model.warn(`${unknown.count} lines of the file were not understood and were ignored. The first one is line ${unknown.first}.`);
	}
	unsupported.forEach((count, kind) => model.warn(`Not shown: ${count} ${kind}.`));
	const tree: PartNode[] = [];
	for (const { name: title, pieces } of parts.values()) {
		const bodies: number[] = [];
		for (const [materialName, faces] of pieces) {
			const shape = model.addMesh(meshOf(faces, positions, normals));
			if (shape === undefined) {
				continue;
			}
			const paint = materials.get(materialName);
			if (materialName && !paint && colorFiles > 0) {
				model.warn('Some parts use a colour that does not exist in the colour files.');
			}
			bodies.push(model.addBody({ name: pieces.size > 1 && materialName ? `${title} (${materialName})` : title, shape, ...paint }));
		}
		if (bodies.length > 0) {
			tree.push({ name: title, children: [], bodies });
		}
	}
	return model.build({ format: 'obj', units: 'unknown', up: '+Z', tree });
}

/**
 * In older Asian encodings such as Shift-JIS, the second byte of some characters is a backslash. The
 * first byte is never ASCII, whatever it is decoded to.
 */
const HALF_CHARACTER = /[^\x00-\x7f]\\$/;

/** A backslash at the end continues a line, but not a comment. */
function* statementsOf(text: string): Generator<{ line: string; number: number; hasEnd: boolean }> {
	let unfinished = '';
	let lastLine = 0;
	for (const { line, number, hasEnd } of linesOf(text)) {
		lastLine = number;
		if (line.endsWith('\\') && !line.includes('#') && !HALF_CHARACTER.test(line)) {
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

/** For lines without names. The `#` in “1.#QNAN0” is no comment: older Windows programs write that for invalid numbers. */
function withoutComment(line: string): string {
	return line.includes('#') ? (line.split(/(?:^|\s)#/, 1)[0] as string).trimEnd() : line;
}

/** The rest of a line. Names such as “Material #25” are common, so a comment needs a space on both sides of its `#`. */
function nameIn(line: string): string {
	return (line.replace(/^\S+\s*/, '').split(/\s#(?:\s|$)/, 1)[0] as string).trimEnd();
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
	const number = Number(word || NaN);
	const index = number < 0 ? count + number : number - 1;
	return Number.isInteger(index) && index >= 0 ? index : Infinity;
}

/**
 * Splits a face into triangles. Returns places in `vertices`, three for each triangle, in the
 * same direction. Never leaves out a face: one that crosses itself or is folded is covered roughly.
 */
function triangulate(vertices: number[], positions: number[]): { triangles: number[]; isRough: boolean } {
	if (vertices.length === 3) {
		return { triangles: [0, 1, 2], isRough: false };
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
	const dot = (vector: Triple) => vector.reduce((total, value, axis) => total + value * (normal[axis] as number), 0);
	// Seen along its own normal, a bent face does not hide a part of itself, unless it is folded. A
	// face on a line has no normal.
	const slope = (axis: number) => (normal[axis] as number) / (normal[drop] as number) || 0;
	const flat = vertices.flatMap((_, corner) => [u, v].map((axis) => at(corner, axis) - at(corner, drop) * slope(axis)));
	/** How far the corners are from a plane, compared with the size of the face. */
	const depth = vertices.reduce((most, _, corner) => Math.max(most, Math.abs(dot([at(corner, 0), at(corner, 1), at(corner, 2)]))), 0) / (Math.hypot(...normal) * extent) || 0;
	/** Twice the area, negative if the triangle is seen from behind. */
	const areaOf = (triangles: number[], i: number) => {
		const [a, b, c] = [(triangles[i] as number) * 2, (triangles[i + 1] as number) * 2, (triangles[i + 2] as number) * 2];
		const [x, y] = [flat[a] as number, flat[a + 1] as number];
		return ((flat[b] as number) - x) * ((flat[c + 1] as number) - y) - ((flat[b + 1] as number) - y) * ((flat[c] as number) - x);
	};
	const covered = (triangles: number[]) => triangles.reduce((total, _, i) => (i % 3 === 0 ? total + Math.abs(areaOf(triangles, i)) : total), 0);

	// The triangles of a face that does not cross itself have the same area as the face.
	const area = Math.abs(dot(sum) / (normal[drop] as number)) || 0;
	let triangles = earcut(flat);
	// The format only allows flat faces. Where a face with more corners is folded is not in the file.
	let isRough = vertices.length > 4 && depth > 0.1;
	const isIncomplete = triangles.length < (vertices.length - 2) * 3 && depth > 0.01;
	if (triangles.length === 0 || isIncomplete || Math.abs(covered(triangles) - area) > area * 0.01) {
		// Triangles that all start at the first corner cover every part of the face, and sometimes more.
		triangles = vertices.slice(2).flatMap((_, i) => [0, i + 1, i + 2]);
		// Corners on a line can cross each other by rounding. That cannot be seen.
		isRough = covered(triangles) > extent ** 2 * 1e-4;
		for (let i = 0; i < triangles.length; i += 3) {
			if (areaOf(triangles, i) < 0) {
				[triangles[i + 1], triangles[i + 2]] = [triangles[i + 2] as number, triangles[i + 1] as number];
			}
		}
	}
	return { triangles, isRough };
}

type Triple = [number, number, number];

/** One vertex for each combination of position and normal that the piece uses. */
function meshOf(piece: Piece, positions: number[], normals: number[]): RawMesh {
	const normalCount = normals.length / 3;
	const numbers = new Map<number, number>();
	const used: { positions: number[]; normals: number[] } = { positions: [], normals: [] };
	const indices = Uint32Array.from(piece.vertices, (vertex, i) => {
		const normal = Math.min(piece.normals[i] as number, normalCount);
		const key = vertex * (normalCount + 1) + normal;
		const index = numbers.get(key) ?? used.positions.length / 3;
		if (!numbers.has(key)) {
			numbers.set(key, index);
			for (let axis = 0; axis < 3; axis++) {
				used.positions.push(positions[vertex * 3 + axis] as number);
				used.normals.push(normals[normal * 3 + axis] ?? NaN);
			}
		}
		return index;
	});
	return {
		positions: Float64Array.from(used.positions),
		normals: piece.hasNormals ? Float32Array.from(used.normals) : undefined,
		indices,
	};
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
		const found = new Map<string, Material>();
		const [problem, ...others] = parseMaterials(decodeText(bytes), found, model);
		for (const [name, material] of found) {
			// By the format, the first file with this name counts.
			const known = materials.get(name) ?? material;
			materials.set(name, known);
			if (known.color !== material.color || known.opacity !== material.opacity) {
				model.warn(`The colour “${name}” is different in ${file} than in an earlier colour file. The earlier one is shown.`);
			}
		}
		if (problem) {
			// Wrong colours are no reason to hide the geometry.
			model.warn(`The colours in ${file} could not be read completely. ${problem}${others.length > 0 ? ` There are ${others.length + 1} such lines.` : ''}`);
		}
	}
	return count;
}

/** Each name ends with `.mtl`. If a file is missing, the viewer waits for exactly this name to appear. */
function splitFileNames(names: string): string[] {
	return names.split(/(?<=\.mtl)\s+/i);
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
			case 'newmtl':
				current = {};
				hasOpacity = false;
				materials.set(nameIn(line), current);
				break;
			case 'Kd': {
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
