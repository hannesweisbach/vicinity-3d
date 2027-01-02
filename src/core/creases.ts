/**
 * In degrees. Round parts of a mesh are made of flat strips that meet at small angles. With
 * the default settings of OpenSCAD, a small hole has 12 of them, 30 degrees apart.
 */
const SHARPEST_ROUND = 31;

/**
 * A triangle that is thinner than both only consists of rounding errors, so its direction says
 * nothing. The first is compared with its largest coordinate, and is enough for text files with six
 * digits. The second is compared with its longest side, and keeps small triangles with large coordinates.
 */
const ROUNDING = 2e-5;
const THINNEST = 0.01;

const EMPTY = -1;

// What is known about a line between two corners. Those after `SMOOTH` are drawn.
const UNUSED = 0;
const SMOOTH = 1;
const BORDER = 2;
const CREASE = 3;

/**
 * The lines that separate the faces of a mesh: where two triangles meet at a clear angle, and
 * the borders of open surfaces. For showing only. It does not tell which faces there are.
 *
 * Written for millions of triangles: typed arrays as hash tables, and no objects in the loops.
 *
 * @param rounding How thin a triangle can become in addition, because the shape was farther from
 * zero when its coordinates were rounded.
 * @returns Two vertices for each line.
 */
export function creasesOf(positions: Float32Array, indices: Uint32Array, rounding = 0): Uint32Array {
	const corners = joinVertices(positions, indices);
	const normals = normalsOf(positions, indices, rounding);
	const limit = Math.cos((SHARPEST_ROUND * Math.PI) / 180);
	const hasSides = (start: number) => corners[start] !== corners[start + 1] && corners[start + 1] !== corners[start + 2] && corners[start + 2] !== corners[start];
	const flat: number[] = [];
	for (let i = 0; i < indices.length; i += 3) {
		if (hasNoArea(normals, i) && hasSides(i)) {
			flat.push(i);
		}
	}
	dividePairs(positions, corners, flat);

	// One entry for each line between two corners, in the direction in which `triangle` passes it.
	const from = new Uint32Array(indices.length);
	const to = new Uint32Array(indices.length);
	const triangle = new Uint32Array(indices.length);
	const kind = new Uint8Array(indices.length);
	const table = tableFor(indices.length);
	const mask = table.length - 1;
	let count = 0;
	let creases = 0;
	/** The number of the line between two corners. */
	const lineBetween = (a: number, b: number) => {
		let slot = (a < b ? hash(a, b, 0) : hash(b, a, 0)) & mask;
		for (let line = table[slot] as number; line !== EMPTY; line = table[slot] as number) {
			if ((from[line] === a && to[line] === b) || (from[line] === b && to[line] === a)) {
				return line;
			}
			slot = (slot + 1) & mask;
		}
		table[slot] = count;
		from[count] = a;
		to[count] = b;
		return count++;
	};
	const add = (start: number, a: number, b: number) => {
		const line = lineBetween(a, b);
		if (kind[line] === UNUSED) {
			from[line] = a;
			to[line] = b;
			triangle[line] = start;
			kind[line] = BORDER;
			creases++;
		} else if (kind[line] !== CREASE && (start === triangle[line] || !isSame(corners, start, triangle[line] as number))) {
			// Neighbours pass a line in opposite directions. If not, one of them is inside out.
			const cosine = dot(normals, start, triangle[line] as number) * (from[line] === a ? -1 : 1);
			// More than two triangles can meet here. All of them have to pass smoothly into the first one.
			const next = start === triangle[line] || cosine >= limit ? SMOOTH : CREASE;
			creases += Number(next === CREASE) - Number(kind[line] !== SMOOTH);
			kind[line] = next;
		}
	};
	for (let i = 0; i < indices.length; i += 3) {
		// Without three sides there is nothing between its neighbours, and they meet directly.
		if (!hasNoArea(normals, i) && hasSides(i)) {
			add(i, corners[i] as number, corners[i + 1] as number);
			add(i, corners[i + 1] as number, corners[i + 2] as number);
			add(i, corners[i + 2] as number, corners[i] as number);
		}
	}
	/**
	 * A triangle without area becomes a part of the face at its longest side, which then has the two
	 * other sides instead. If there is only another triangle without area, that one comes first. Where
	 * they all wait for each other, one of them uses its second longest side, or else its shortest.
	 */
	const waiting = new Int32Array(flat.length > 0 ? count + flat.length * 3 : 0).fill(EMPTY);
	const nextWaiting = new Int32Array(flat.length > 0 ? indices.length : 0);
	for (const start of flat) {
		for (let side = start; side < start + 3; side++) {
			const line = lineBetween(corners[side] as number, corners[after(side)] as number);
			nextWaiting[side] = waiting[line] as number;
			waiting[line] = side;
		}
	}
	const isDone = new Uint8Array(flat.length > 0 ? indices.length : 0);
	const queues: [number[], number[], number[]] = [flat, [], []];
	// A line gets its first face only once, so each triangle comes back at most three times.
	for (let rank = 0; rank < 3; ) {
		const start = (queues[rank] as number[]).pop();
		if (start === undefined) {
			rank++;
			continue;
		}
		if (isDone[start]) {
			continue;
		}
		const side = sideOf(positions, corners, start, rank);
		const line = lineBetween(corners[side] as number, corners[after(side)] as number);
		if (kind[line] !== BORDER) {
			queues[rank + 1]?.push(start);
			continue;
		}
		isDone[start] = 1;
		kind[line] = SMOOTH;
		creases--;
		const middle = corners[after(after(side))] as number;
		for (const [a, b] of [[from[line] as number, middle], [middle, to[line] as number]] as const) {
			const other = lineBetween(a, b);
			if (kind[other] === UNUSED) {
				for (let next = waiting[other] as number; next !== EMPTY; next = nextWaiting[next] as number) {
					queues[0].push(next - (next % 3));
				}
			}
			add(triangle[line] as number, a, b);
		}
		rank = 0;
	}

	const result = new Uint32Array(creases * 2);
	let end = 0;
	for (let line = 0; line < count; line++) {
		if ((kind[line] as number) > SMOOTH) {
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

/** One direction for each triangle. Zero if it has no area, apart from rounding errors. */
function normalsOf(positions: Float32Array, indices: Uint32Array, rounding: number): Float32Array {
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
		// Twice the area, which is also the longest side times the height above it.
		const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
		const longest = Math.sqrt(Math.max(bx * bx + by * by + bz * bz, cx * cx + cy * cy + cz * cz, (cx - bx) ** 2 + (cy - by) ** 2 + (cz - bz) ** 2));
		const largest = Math.max(Math.abs(x), Math.abs(y), Math.abs(z), Math.abs(x + bx), Math.abs(y + by), Math.abs(z + bz), Math.abs(x + cx), Math.abs(y + cy), Math.abs(z + cz));
		if (length > longest * Math.min(largest * ROUNDING + rounding, longest * THINNEST)) {
			normals[i] = nx / length;
			normals[i + 1] = ny / length;
			normals[i + 2] = nz / length;
		}
	}
	return normals;
}

/**
 * Two triangles without area can share their longest side, each with a corner of another neighbour
 * on it. Divided the other way, both have their longest side at a neighbour. Changes `corners`.
 */
function dividePairs(positions: Float32Array, corners: Uint32Array, flat: readonly number[]): void {
	const length = (a: number, b: number) => distance(positions, a, b);
	const vertexCount = positions.length / 3;
	const byLongestSide = new Map<number, number>();
	const open = [...flat];
	// Few steps are needed for each of them. What is left after that only costs accuracy.
	for (let steps = flat.length * 10; steps > 0 && open.length > 0; steps--) {
		const start = open.pop() as number;
		const side = sideOf(positions, corners, start, 0);
		const [a, b, c] = [corners[side] as number, corners[after(side)] as number, corners[after(after(side))] as number];
		const key = Math.min(a, b) * vertexCount + Math.max(a, b);
		const other = byLongestSide.get(key);
		const d = other === undefined ? c : ([0, 1, 2].map((i) => corners[other + i] as number).find((corner) => corner !== a && corner !== b) as number);
		// In a very thin strip, they would share their longest side again.
		if (other !== undefined && c !== d && length(c, d) < Math.min(Math.max(length(a, c), length(a, d)), Math.max(length(b, c), length(b, d)))) {
			byLongestSide.delete(key);
			corners.set([a, d, c], start);
			corners.set([d, b, c], other);
			open.push(start, other);
		} else {
			byLongestSide.set(key, start);
		}
	}
}

/** The place in `indices` where the side after the next corner begins. */
function after(side: number): number {
	return side % 3 === 2 ? side - 2 : side + 1;
}

/** The longest side of a triangle for rank 0, the shortest for rank 2. */
function sideOf(positions: Float32Array, corners: Uint32Array, start: number, rank: number): number {
	const length = (side: number) => distance(positions, corners[side] as number, corners[after(side)] as number);
	return [start, start + 1, start + 2].sort((a, b) => length(b) - length(a))[rank] as number;
}

/** Between two vertices. */
function distance(positions: Float32Array, a: number, b: number): number {
	const along = (axis: number) => (positions[a * 3 + axis] as number) - (positions[b * 3 + axis] as number);
	return Math.hypot(along(0), along(1), along(2));
}

/** Whether two triangles have the same corners. Some files contain every triangle twice, also turned around. */
function isSame(corners: Uint32Array, a: number, b: number): boolean {
	const has = (corner: number | undefined) => corners[b] === corner || corners[b + 1] === corner || corners[b + 2] === corner;
	return has(corners[a]) && has(corners[a + 1]) && has(corners[a + 2]);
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
