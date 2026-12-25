/**
 * In degrees. Round parts of a mesh are made of flat strips that meet at small angles. With
 * the default settings of OpenSCAD, a small hole has 12 of them, 30 degrees apart.
 */
const SHARPEST_ROUND = 31;

const EMPTY = -1;

// What is known about a line between two corners.
const BORDER = 1;
const SMOOTH = 2;
const CREASE = 3;

/**
 * The lines that separate the faces of a mesh: where two triangles meet at a clear angle, and
 * the borders of open surfaces. For showing only. It does not tell which faces there are.
 *
 * Written for millions of triangles: typed arrays as hash tables, and no objects in the loops.
 *
 * @returns Two vertices for each line.
 */
export function creasesOf(positions: Float32Array, indices: Uint32Array): Uint32Array {
	const corners = joinVertices(positions, indices);
	const normals = normalsOf(positions, indices);
	const limit = Math.cos((SHARPEST_ROUND * Math.PI) / 180);

	// One entry for each line between two corners, in the direction in which `triangle` passes it.
	const from = new Uint32Array(indices.length);
	const to = new Uint32Array(indices.length);
	const triangle = new Uint32Array(indices.length);
	const kind = new Uint8Array(indices.length);
	const table = tableFor(indices.length);
	const mask = table.length - 1;
	let count = 0;
	let creases = 0;
	const add = (start: number, a: number, b: number) => {
		let slot = (a < b ? hash(a, b, 0) : hash(b, a, 0)) & mask;
		let line = table[slot] as number;
		while (line !== EMPTY && !((from[line] === a && to[line] === b) || (from[line] === b && to[line] === a))) {
			slot = (slot + 1) & mask;
			line = table[slot] as number;
		}
		if (line === EMPTY) {
			table[slot] = count;
			from[count] = a;
			to[count] = b;
			triangle[count] = start;
			kind[count] = BORDER;
			count++;
			creases++;
		} else if (kind[line] === BORDER) {
			const other = triangle[line] as number;
			// Neighbours pass a line in opposite directions. If not, one of them is inside out.
			const cosine = dot(normals, start, other) * (from[line] === a ? -1 : 1);
			if (cosine >= limit || hasNoArea(normals, start) || hasNoArea(normals, other)) {
				kind[line] = SMOOTH;
				creases--;
			} else {
				kind[line] = CREASE;
			}
		} else if (kind[line] === SMOOTH) {
			// More than two triangles meet here.
			kind[line] = CREASE;
			creases++;
		}
	};
	for (let i = 0; i < indices.length; i += 3) {
		const a = corners[i] as number;
		const b = corners[i + 1] as number;
		const c = corners[i + 2] as number;
		// Otherwise there is nothing between its two sides, and the neighbours meet directly.
		if (a !== b && b !== c && c !== a) {
			add(i, a, b);
			add(i, b, c);
			add(i, c, a);
		}
	}

	const result = new Uint32Array(creases * 2);
	let end = 0;
	for (let line = 0; line < count; line++) {
		if (kind[line] !== SMOOTH) {
			result[end++] = from[line] as number;
			result[end++] = to[line] as number;
		}
	}
	return result;
}

/** For each entry of `indices` the first vertex at the same place. Many files repeat a vertex for each triangle. */
function joinVertices(positions: Float32Array, indices: Uint32Array): Uint32Array {
	const vertexCount = positions.length / 3;
	const table = tableFor(vertexCount);
	const mask = table.length - 1;
	const joined = new Uint32Array(vertexCount);
	const values = new Float32Array(positions.length);
	for (let i = 0; i < values.length; i++) {
		// Adding 0 makes 0 of -0, which has other bits.
		values[i] = (positions[i] as number) + 0;
	}
	const bits = new Uint32Array(values.buffer);
	for (let vertex = 0; vertex < vertexCount; vertex++) {
		const x = bits[vertex * 3] as number;
		const y = bits[vertex * 3 + 1] as number;
		const z = bits[vertex * 3 + 2] as number;
		let slot = hash(x, y, z) & mask;
		let other = table[slot] as number;
		while (other !== EMPTY && (bits[other * 3] !== x || bits[other * 3 + 1] !== y || bits[other * 3 + 2] !== z)) {
			slot = (slot + 1) & mask;
			other = table[slot] as number;
		}
		if (other === EMPTY) {
			table[slot] = other = vertex;
		}
		joined[vertex] = other;
	}
	const corners = new Uint32Array(indices.length);
	for (let i = 0; i < corners.length; i++) {
		corners[i] = joined[indices[i] as number] as number;
	}
	return corners;
}

/** One direction for each triangle. Zero if it has no area. */
function normalsOf(positions: Float32Array, indices: Uint32Array): Float32Array {
	const normals = new Float32Array(indices.length);
	for (let i = 0; i < indices.length; i += 3) {
		const a = (indices[i] as number) * 3;
		const b = (indices[i + 1] as number) * 3;
		const c = (indices[i + 2] as number) * 3;
		const x = positions[a] as number;
		const y = positions[a + 1] as number;
		const z = positions[a + 2] as number;
		const bx = (positions[b] as number) - x;
		const by = (positions[b + 1] as number) - y;
		const bz = (positions[b + 2] as number) - z;
		const cx = (positions[c] as number) - x;
		const cy = (positions[c + 1] as number) - y;
		const cz = (positions[c + 2] as number) - z;
		const nx = by * cz - bz * cy;
		const ny = bz * cx - bx * cz;
		const nz = bx * cy - by * cx;
		const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
		normals[i] = nx / length;
		normals[i + 1] = ny / length;
		normals[i + 2] = nz / length;
	}
	return normals;
}

function dot(values: Float32Array, a: number, b: number): number {
	return (values[a] as number) * (values[b] as number) + (values[a + 1] as number) * (values[b + 1] as number) + (values[a + 2] as number) * (values[b + 2] as number);
}

function hasNoArea(normals: Float32Array, at: number): boolean {
	return normals[at] === 0 && normals[at + 1] === 0 && normals[at + 2] === 0;
}

/** At most half full, so that a free place is always near. The size is a power of two. */
function tableFor(entries: number): Int32Array {
	return new Int32Array(2 ** Math.ceil(Math.log2(Math.max(entries, 1) * 2))).fill(EMPTY);
}

function hash(a: number, b: number, c: number): number {
	let value = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d);
	value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
	return (value ^ (value >>> 13)) >>> 0;
}
