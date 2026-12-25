import type { Accessor, GLTF } from '@gltf-transform/core';
import { BufferUtils, WebIO } from '@gltf-transform/core';
import { linearToHex } from '../color.ts';
import type { ModelDoc, PartNode, Placement } from '../model.ts';
import { IDENTITY } from '../model.ts';
import type { ParserInput } from './input.ts';
import { ModelError, baseName, decodeText } from './input.ts';
import type { RawMesh } from './modelBuilder.ts';
import { ModelBuilder } from './modelBuilder.ts';

/** Extensions that a file may require although they are not supported here: they only change the look. */
const HARMLESS_EXTENSIONS = /^(KHR_materials_|KHR_texture_|EXT_texture_|MSFT_texture_|KHR_lights_|KHR_mesh_quantization$|KHR_animation_)/;

/**
 * A small file can describe far more than it contains, for example many copies of one part.
 * More than this would block the viewer for minutes or fill the memory.
 */
const MOST = { bodies: 200_000, triangles: 20_000_000, corners: 60_000_000 };

/** The most corners in a part that only lists the ones that are not at zero. */
const MOST_AT_ZERO = 1_000_000;

/** Triangles with one material. The numbers point to the lists of the file. */
interface Part {
	position: number;
	normal: number | undefined;
	indices: number | undefined;
	material: number | undefined;
	mode: number;
}

/**
 * By definition, glTF is in metres with Y up. Everything starts from the scene that is shown,
 * so damage in other places of the file, for example in an animation, does not matter.
 */
export async function parseGltf(input: ParserInput): Promise<ModelDoc> {
	const { json, binary } = readContainer(input.bytes);
	const model = new ModelBuilder();
	const { nodes = [], meshes = [], materials = [] } = json;
	const { roots, shown } = shownNodes(json);
	checkSupport(json, shown, model);
	const parts = new Map<number, Part[]>();
	for (const { mesh } of shown) {
		if (mesh !== undefined && !parts.has(mesh)) {
			parts.set(mesh, (meshes[mesh] as GLTF.IMesh).primitives.flatMap((primitive) => partOf(primitive, json, model)));
		}
	}
	checkSize(json, shown, parts);
	const data = await readData(json, binary, [...parts.values()].flat(), input, model);
	const paints = new Map<number, { name: string; color?: string; opacity?: number }>();
	const paintOfPart = ({ material }: Part) => {
		const definition = material === undefined ? undefined : materials[material];
		if (material !== undefined && definition && !paints.has(material)) {
			paints.set(material, { name: definition.name ?? '', ...colorOf(definition, model) });
		}
		return paints.get(material ?? -1);
	};
	const shapes = new Map<Part, Map<string, number | undefined>>();
	let count = 0;

	const visit = (index: number, parent: Matrix): PartNode[] => {
		const node = nodes[index] as GLTF.INode;
		const matrix = multiply(parent, matrixOf(node));
		const mesh = node.mesh === undefined ? undefined : meshes[node.mesh];
		const name = node.name || mesh?.name || '';
		// A group gets its number before its children do. Otherwise it would share one with the last of them.
		const title = name || (mesh || (node.children ?? []).length > 1 ? `${baseName(input.name)} ${++count}` : '');
		const bodies: number[] = [];
		const position = mesh && splitMatrix(matrix);
		if (mesh && !position) {
			model.warn('Parts that are scaled to nothing are not shown.');
		}
		if (node.mesh !== undefined && position) {
			const partsOfNode = parts.get(node.mesh) ?? [];
			for (const part of partsOfNode) {
				// Parts with the same scaling share one shape.
				const known = shapes.get(part) ?? new Map<string, number | undefined>();
				shapes.set(part, known);
				const key = position.scaling ? keyOf(position.scaling) : '';
				if (!known.has(key)) {
					const raw = meshOf(part, data, model);
					known.set(key, model.addMesh(position.scaling ? scaled(raw, position.scaling) : raw));
				}
				const shape = known.get(key);
				if (shape === undefined) {
					continue;
				}
				const { name: material = '', color, opacity } = paintOfPart(part) ?? {};
				const bodyName = partsOfNode.length > 1 && material ? `${title} (${material})` : title;
				bodies.push(model.addBody({ name: bodyName, shape, placement: position.placement, color, opacity }));
			}
		}
		const children = (node.children ?? []).flatMap((child) => visit(child, matrix));
		if (bodies.length === 0 && (children.length === 0 || (children.length === 1 && !name))) {
			return children;
		}
		return [{ name: title, children, bodies }];
	};
	return model.build({ format: 'gltf', units: 'm', up: '+Y', tree: roots.flatMap((index) => visit(index, IDENTITY)) });
}

function readContainer(bytes: Uint8Array): { json: GLTF.IGLTF; binary?: Uint8Array } {
	const magic = 'glTF';
	if (decodeText(bytes.subarray(0, 4)) !== magic) {
		return { json: readJson(bytes) };
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const size = bytes.length < 12 ? 12 : view.getUint32(8, true);
	if (bytes.length < size) {
		throw new ModelError(`The file is cut off: it has ${bytes.length} of ${size} bytes.`);
	}
	const version = view.getUint32(4, true);
	if (version !== 2) {
		throw new ModelError(`This is glTF ${version}. Only glTF 2 can be shown.`);
	}
	const chunks: { type: number; data: Uint8Array }[] = [];
	for (let start = 12; start + 8 <= size; ) {
		const end = start + 8 + view.getUint32(start, true);
		if (end > size) {
			throw new ModelError('The file is damaged: one of its sections is longer than the file.');
		}
		chunks.push({ type: view.getUint32(start + 4, true), data: bytes.subarray(start + 8, end) });
		start = end;
	}
	const [jsonType, binaryType] = [0x4e4f534a, 0x004e4942];
	const [first] = chunks;
	if (first?.type !== jsonType) {
		throw new ModelError('The file is damaged: its description of the model is missing.');
	}
	const binary = chunks.find(({ type }) => type === binaryType)?.data;
	return { json: readJson(first.data), ...(binary && { binary }) };
}

function readJson(bytes: Uint8Array): GLTF.IGLTF {
	let json: GLTF.IGLTF | null;
	try {
		json = JSON.parse(decodeText(bytes));
	} catch (error) {
		throw new ModelError(`This is not a glTF file, or it is cut off (${error instanceof Error ? error.message : error}).`);
	}
	const version = json?.asset?.version;
	if (!json || typeof version !== 'string') {
		throw new ModelError('This is not a glTF file: it does not state its version.');
	}
	if (!version.startsWith('2.')) {
		throw new ModelError(`This is glTF ${version}. Only glTF 2 can be shown.`);
	}
	return json;
}

/** The nodes of the shown scene. They must form trees, because following a loop would never end. */
function shownNodes({ nodes = [], scenes = [], scene = 0, meshes = [] }: GLTF.IGLTF): { roots: number[]; shown: GLTF.INode[] } {
	const isChild = new Set(nodes.flatMap((node) => node?.children ?? []));
	const roots = scenes.length > 0 ? ((scenes[scene] ?? scenes[0])?.nodes ?? []) : [...nodes.keys()].filter((index) => !isChild.has(index));
	const found = new Set<number>();
	const shown: GLTF.INode[] = [];
	const pending = [...roots];
	// The loop also goes through what it adds itself.
	for (const index of pending) {
		const node = nodes[index];
		if (!node) {
			throw new ModelError('The file is damaged: it uses a node that does not exist.');
		}
		if (found.has(index)) {
			throw new ModelError('The file is damaged: a node belongs to several others.');
		}
		if (node.mesh !== undefined && !meshes[node.mesh]) {
			throw new ModelError('The file is damaged: it uses a mesh that does not exist.');
		}
		found.add(index);
		shown.push(node);
		for (const child of node.children ?? []) {
			pending.push(child);
		}
	}
	return { roots, shown };
}

/** Stops at what cannot be shown at all, and warns about what is left out. */
function checkSupport(json: GLTF.IGLTF, shown: GLTF.INode[], model: ModelBuilder): void {
	const missing = (json.extensionsRequired ?? []).filter((name) => !HARMLESS_EXTENSIONS.test(name));
	if (missing.length > 0) {
		throw new ModelError(`The file needs ${missing.join(', ')}, which is not supported. Export it without compression and extensions.`);
	}
	const warnings: [boolean, string][] = [
		[shown.some((node) => node.skin !== undefined), CHANGES_SHAPE],
		[(json.animations ?? []).length > 0, 'Animations are not played.'],
		[(json.extensionsUsed ?? []).includes('EXT_mesh_gpu_instancing'), 'Copies made with EXT_mesh_gpu_instancing are not shown.'],
		[(json.scenes ?? []).length > 1, `The file has ${json.scenes?.length} scenes. Only one of them is shown.`],
	];
	warnings.forEach(([applies, text]) => applies && model.warn(text));
}

const CHANGES_SHAPE = 'The model can change its shape. It is shown in its basic shape.';

/** Checks what a part refers to, except for the data itself. Empty if there is nothing to draw. */
function partOf({ attributes, indices, material, mode = 4, targets }: GLTF.IMeshPrimitive, { accessors = [], materials = [] }: GLTF.IGLTF, model: ModelBuilder): Part[] {
	if (mode >= 0 && mode < 4) {
		model.warn(mode === 0 ? 'Points are not shown.' : 'Lines are not shown.');
		return [];
	}
	const { POSITION: position, NORMAL: normal } = attributes;
	if (position === undefined) {
		model.warn('A part without coordinates is not shown.');
		return [];
	}
	const [points, order] = [accessors[position], indices === undefined ? undefined : accessors[indices]];
	if (!points || (indices !== undefined && !order)) {
		throw new ModelError('The file is damaged: it uses data that does not exist.');
	}
	if (points.type !== 'VEC3' || (order && (order.type !== 'SCALAR' || ![5121, 5123, 5125].includes(order.componentType))) || ![4, 5, 6].includes(mode)) {
		throw new ModelError('The file is damaged: the triangles of a part are stored in a form that is not allowed.');
	}
	if ('COLOR_0' in attributes) {
		model.warn('Colours of single vertices are not shown.');
	}
	if (targets) {
		model.warn(CHANGES_SHAPE);
	}
	// The geometry is complete without normals and colours.
	const directions = normal === undefined ? undefined : accessors[normal];
	const hasNormals = directions?.type === 'VEC3' && directions.count === points.count;
	if (normal !== undefined && !hasNormals) {
		model.warn(DAMAGED_NORMALS);
	}
	if (material !== undefined && !materials[material]) {
		model.warn('A part uses a colour that does not exist in the file.');
	}
	return [{ position, normal: hasNormals ? normal : undefined, indices, material, mode }];
}

function checkSize({ accessors = [] }: GLTF.IGLTF, shown: GLTF.INode[], parts: Map<number, Part[]>): void {
	const countOf = (accessor: number) => entryOf(accessors, accessor).count;
	const sizes = new Map([...parts].map(([mesh, list]) => {
		const size = { bodies: list.length, triangles: 0, corners: 0 };
		for (const { position, indices, mode } of list) {
			const count = countOf(indices ?? position);
			size.triangles += mode === 4 ? count / 3 : count;
			size.corners += Math.max(count, countOf(position));
		}
		return [mesh, size];
	}));
	const total = { bodies: 0, triangles: 0, corners: 0 };
	for (const { mesh } of shown) {
		const size = sizes.get(mesh ?? -1);
		total.bodies += size?.bodies ?? 0;
		total.triangles += size?.triangles ?? 0;
		total.corners += size?.corners ?? 0;
	}
	if (total.bodies > MOST.bodies || total.triangles > MOST.triangles || total.corners > MOST.corners) {
		throw new ModelError(`The model is too large: it has ${total.bodies} parts with ${Math.round(total.triangles / 1e6)} million triangles. At most ${MOST.bodies} parts with ${MOST.triangles / 1e6} million triangles can be shown.`);
	}
}

const DAMAGED_NORMALS = 'Some normals in this file are damaged. Those parts are shown without smooth shading.';

/** Decodes the data of all parts. Damaged normals are left out, everything else is needed. */
async function readData(json: GLTF.IGLTF, binary: Uint8Array | undefined, parts: Part[], { readCompanion }: ParserInput, model: ModelBuilder): Promise<Map<number, Accessor>> {
	const contents = new Map<number, Promise<Uint8Array>>();
	const check = async (accessor: number) => {
		for (const buffer of buffersOf(accessor, json)) {
			const content = contents.get(buffer) ?? readBuffer(buffer, json, binary, readCompanion, model);
			contents.set(buffer, content);
			await content;
		}
		await checkSparse(accessor, json, contents);
	};
	const usable = new Set(parts.flatMap(({ position, indices }) => (indices === undefined ? [position] : [position, indices])));
	for (const accessor of usable) {
		await check(accessor);
	}
	for (const accessor of new Set(parts.flatMap(({ normal }) => (normal === undefined ? [] : [normal])))) {
		try {
			await check(accessor);
			usable.add(accessor);
		} catch (error) {
			if (!(error instanceof ModelError)) {
				throw error;
			}
			model.warn(DAMAGED_NORMALS);
		}
	}

	// The library decodes everything that it gets, so it only gets what was checked.
	const buffers = new Used(json.buffers, ({ byteLength }) => ({ byteLength }));
	const views = new Used(json.bufferViews, ({ byteStride, ...view }) => ({ ...view, ...(byteStride && { byteStride }), buffer: buffers.add(view.buffer) }));
	const accessors = new Used(json.accessors, ({ bufferView, sparse, ...accessor }) => ({
		...accessor,
		...(bufferView !== undefined && { bufferView: views.add(bufferView) }),
		// Without a start of their own, the library would use the one of the accessor.
		...(sparse && {
			sparse: {
				count: sparse.count,
				indices: { byteOffset: 0, ...sparse.indices, bufferView: views.add(sparse.indices.bufferView) },
				values: { byteOffset: 0, ...sparse.values, bufferView: views.add(sparse.values.bufferView) },
			},
		}),
	}));
	usable.forEach((accessor) => accessors.add(accessor));
	const resources: Record<string, Uint8Array<ArrayBuffer>> = {};
	for (const [index, number] of buffers.numbers) {
		resources[`${number}`] = (await contents.get(index)) as Uint8Array<ArrayBuffer>;
	}
	const document = await new WebIO().readJSON({
		json: {
			asset: { version: '2.0' },
			accessors: accessors.list,
			bufferViews: views.list,
			buffers: buffers.list.map((buffer, i) => ({ ...buffer, uri: `${i}` })),
		},
		resources,
	});
	const decoded = document.getRoot().listAccessors();
	return new Map([...accessors.numbers].map(([index, number]) => [index, decoded[number] as Accessor]));
}

async function readBuffer(index: number, json: GLTF.IGLTF, binary: Uint8Array | undefined, readCompanion: ParserInput['readCompanion'], model: ModelBuilder): Promise<Uint8Array> {
	const { uri, byteLength } = entryOf(json.buffers, index);
	let data = index === 0 ? binary : undefined;
	let name = 'The file';
	if (uri?.startsWith('data:')) {
		data = BufferUtils.createBufferFromDataURI(uri);
	} else if (uri !== undefined) {
		const path = decodePath(uri);
		name = `The file ${path}`;
		data = await readCompanion(path);
		model.companions.add(path);
		if (!data) {
			throw new ModelError(`${name}, which contains the geometry, cannot be read. It must be next to the model.`);
		}
	}
	if (!data) {
		throw withoutData(json);
	}
	if (data.length < byteLength) {
		throw new ModelError(`${name} is cut off: it has ${data.length} of ${byteLength} bytes of geometry.`);
	}
	return data;
}

const COMPONENT_BYTES = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]]);
const COMPONENTS = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT2', 4], ['MAT3', 9], ['MAT4', 16]]);

/**
 * The buffers that an accessor needs. The library does not notice when a file promises more data
 * than it has, or none at all. It would show a wrong model.
 */
function buffersOf(accessor: number, json: GLTF.IGLTF): number[] {
	const { bufferView, byteOffset = 0, componentType, type, count, sparse } = entryOf(json.accessors, accessor);
	const bytes = (COMPONENT_BYTES.get(componentType) ?? NaN) * (COMPONENTS.get(type) ?? NaN);
	const fits = (offset: number, length: number, available: number) => offset >= 0 && length >= 0 && offset + length <= available;
	const check = (index: number, start: number, elements: number, size: number) => {
		const view = entryOf(json.bufferViews, index);
		const buffer = entryOf(json.buffers, view.buffer);
		// Some programs write 0 if the elements follow each other.
		const stride = view.byteStride || size;
		const length = elements === 0 ? 0 : (elements - 1) * stride + size;
		if (!Number.isInteger(elements) || !Number.isInteger(stride) || !(stride >= size) || !fits(view.byteOffset ?? 0, view.byteLength, buffer.byteLength) || !fits(start, length, view.byteLength)) {
			throw new ModelError('The file is damaged: a part of the geometry lies outside of its data.');
		}
		return view.buffer;
	};
	if (bufferView === undefined && !sparse) {
		// By the standard, all numbers are 0 then. A part like that cannot be seen, and it usually is compressed.
		throw withoutData(json);
	}
	if (bufferView === undefined && !(Number.isInteger(count) && count >= 0 && count <= MOST_AT_ZERO)) {
		throw new ModelError(`The file is damaged: it describes a part with ${count} corners, but contains data for only ${sparse?.count} of them.`);
	}
	return [
		...(bufferView === undefined ? [] : [check(bufferView, byteOffset, count, bytes)]),
		...(sparse
			? [
					check(sparse.indices.bufferView, sparse.indices.byteOffset ?? 0, sparse.count, COMPONENT_BYTES.get(sparse.indices.componentType) ?? NaN),
					check(sparse.values.bufferView, sparse.values.byteOffset ?? 0, sparse.count, bytes),
				]
			: []),
	];
}

/** Data of which only the differences are stored. The library ignores wrong places, and the corner would stay where it is. */
async function checkSparse(accessor: number, json: GLTF.IGLTF, contents: Map<number, Promise<Uint8Array>>): Promise<void> {
	const { sparse, count } = entryOf(json.accessors, accessor);
	if (!sparse) {
		return;
	}
	const { bufferView, byteOffset = 0, componentType } = sparse.indices;
	const view = entryOf(json.bufferViews, bufferView);
	const bytes = (await contents.get(view.buffer)) as Uint8Array;
	const size = COMPONENT_BYTES.get(componentType) as number;
	const places = new Set<number>();
	for (let i = 0; i < sparse.count; i++) {
		const start = (view.byteOffset ?? 0) + byteOffset + i * (view.byteStride || size);
		const place = bytes.subarray(start, start + size).reduce((sum, byte, k) => sum + byte * 256 ** k, 0);
		if (place >= count) {
			throw new ModelError('The file is damaged: it changes a corner that does not exist.');
		}
		places.add(place);
	}
	if (places.size < sparse.count) {
		throw new ModelError('The file is damaged: it changes the same corner twice.');
	}
}

function entryOf<T>(list: T[] | undefined, index: number): T {
	const entry = list?.[index];
	if (!entry) {
		throw new ModelError('The file is damaged: it uses data that does not exist.');
	}
	return entry;
}

/** A file may contain compressed data and list the extension as not required, but have no uncompressed copy. */
function withoutData({ extensionsUsed = [] }: GLTF.IGLTF): ModelError {
	const compression = extensionsUsed.filter((name) => /draco|meshopt/i.test(name));
	return new ModelError(
		compression.length > 0
			? `The geometry is compressed with ${compression.join(', ')}, which is not supported. Export the model without compression.`
			: 'The file is damaged: a part has no data.',
	);
}

function decodePath(uri: string): string {
	try {
		return decodeURIComponent(uri);
	} catch {
		return uri;
	}
}

/** The used entries of a list in the file, with new numbers. */
class Used<T> {
	readonly list: T[] = [];
	/** The number in the file and the new one. */
	readonly numbers = new Map<number, number>();
	readonly #source: T[] | undefined;
	readonly #copy: (entry: T) => T;

	/** @param copy Returns the entry with the new numbers of everything that it uses itself. */
	constructor(source: T[] | undefined, copy: (entry: T) => T) {
		this.#source = source;
		this.#copy = copy;
	}

	add(index: number): number {
		const number = this.numbers.get(index) ?? this.list.push(this.#copy(entryOf(this.#source, index))) - 1;
		this.numbers.set(index, number);
		return number;
	}
}

/** The colour, and whether there is a picture instead or on top of it. */
function paintOf({ pbrMetallicRoughness, extensions }: GLTF.IMaterial): { factor: number[] | undefined; hasTexture: boolean } {
	// An older way to describe materials. If it is there, it replaces the usual one.
	const older = extensions?.['KHR_materials_pbrSpecularGlossiness'] as { diffuseFactor?: number[]; diffuseTexture?: object } | undefined;
	return older
		? { factor: older.diffuseFactor, hasTexture: older.diffuseTexture !== undefined }
		: { factor: pbrMetallicRoughness?.baseColorFactor, hasTexture: pbrMetallicRoughness?.baseColorTexture !== undefined };
}

function colorOf(material: GLTF.IMaterial, model: ModelBuilder): { color?: string; opacity?: number } {
	const { factor, hasTexture } = paintOf(material);
	if (hasTexture) {
		model.warn('Textures are not shown.');
	}
	if (!factor && hasTexture) {
		return {};
	}
	const values = factor ?? [1, 1, 1, 1];
	if (!Array.isArray(values) || values.length !== 4 || !values.every(Number.isFinite)) {
		model.warn('Some colours in this file are damaged and are not shown.');
		return {};
	}
	const [red = 1, green = 1, blue = 1, alpha = 1] = values;
	return { color: linearToHex([red, green, blue]), ...(material.alphaMode === 'BLEND' && { opacity: alpha }) };
}

function meshOf({ position, normal, indices, mode }: Part, data: Map<number, Accessor>, model: ModelBuilder): RawMesh {
	const points = data.get(position) as Accessor;
	const directions = normal === undefined ? undefined : data.get(normal);
	const list = indices === undefined ? undefined : data.get(indices)?.getArray();
	const order = list ? Uint32Array.from(list) : new Uint32Array(points.getCount()).map((_, i) => i);
	if (mode === 4 ? order.length % 3 !== 0 : order.length < 3) {
		model.warn('A part of the file ends in the middle of a triangle.');
	}
	return {
		positions: valuesOf(points),
		normals: directions && valuesOf(directions),
		indices: mode === 4 ? order : listOf(order, mode),
	};
}

/** The numbers of an accessor. Compact files store them as integers that stand for fractions. */
function valuesOf(accessor: Accessor): Float32Array {
	const array = accessor.getArray();
	if (array instanceof Float32Array && accessor.getElementSize() === 3) {
		return array;
	}
	const values = new Float32Array(accessor.getCount() * 3);
	const element: number[] = [];
	for (let i = 0; i < accessor.getCount(); i++) {
		accessor.getElement(i, element);
		values.set(element.slice(0, 3), i * 3);
	}
	return values;
}

/** Turns a strip (each vertex continues the last two) or a fan (all share the first) into single triangles. */
function listOf(order: Uint32Array, mode: number): Uint32Array {
	const strip = 5;
	const result = new Uint32Array(Math.max(0, order.length - 2) * 3);
	for (let i = 0; i + 2 < order.length; i++) {
		// In a strip, every second triangle would face the other way.
		const corners = mode === strip ? (i % 2 === 0 ? [i, i + 1, i + 2] : [i + 1, i, i + 2]) : [0, i + 1, i + 2];
		corners.forEach((corner, k) => (result[i * 3 + k] = order[corner] as number));
	}
	return result;
}

/** 4 × 4 numbers, column by column. */
type Matrix = readonly number[];

/** The position of a node, relative to the one above it. */
function matrixOf({ matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }: GLTF.INode): Matrix {
	let result = matrix;
	if (!result) {
		const length = Math.hypot(...rotation) || 1;
		const [x = 0, y = 0, z = 0, w = 0] = rotation.map((value) => value / length);
		const [sx = NaN, sy = NaN, sz = NaN] = scale;
		result = [
			...[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)].map((value) => value * sx), 0,
			...[2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)].map((value) => value * sy), 0,
			...[2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)].map((value) => value * sz), 0,
			...translation, 1,
		];
	}
	if (result.length !== 16 || !result.every(Number.isFinite)) {
		throw new ModelError('The file is damaged: the position of a part is not valid.');
	}
	return result;
}

function multiply(a: Matrix, b: Matrix): Matrix {
	return b.map((_, i) => {
		const [row, column] = [i % 4, i - (i % 4)];
		return [0, 1, 2, 3].reduce((sum, k) => sum + (a[row + k * 4] ?? 0) * (b[column + k] ?? 0), 0);
	});
}

/** Rows of an upper triangular 3 × 3 matrix: [xx, xy, xz, yy, yz, zz]. */
type Scaling = readonly [number, number, number, number, number, number];

/** The same for scalings that only differ by rounding. */
function keyOf(scaling: Scaling): string {
	const size = Math.max(...scaling.map(Math.abs));
	return [size.toPrecision(6), ...scaling.map((value) => Math.round((value / size) * 1e6))].join();
}

/**
 * Splits a matrix into a placement, which only turns and moves, and the rest: scaling,
 * mirroring and shearing. The rest is missing if there is none, and the result is
 * undefined if the matrix squeezes everything into a line or a point.
 */
function splitMatrix(m: Matrix): { placement: Placement; scaling?: Scaling } | undefined {
	const columns = [0, 4, 8].map((start) => m.slice(start, start + 3));
	const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);
	const tiny = Math.max(...columns.map((column) => Math.hypot(...column))) * 1e-9;
	// The first column gives the X axis, and what the next one adds to it gives the Y axis.
	// A column is zero, or adds nothing, if the matrix flattens the part in that direction.
	const axes: number[][] = [];
	for (const column of columns) {
		const rest = axes.reduce((vector, axis) => {
			const along = dot(vector, axis);
			return vector.map((value, i) => value - along * (axis[i] ?? 0));
		}, column);
		const length = Math.hypot(...rest);
		if (axes.length < 2 && length > tiny) {
			axes.push(rest.map((value) => value / length));
		}
	}
	const [x, y] = axes;
	if (!x || !y) {
		return undefined;
	}
	const [x0 = 0, x1 = 0, x2 = 0] = x;
	const [y0 = 0, y1 = 0, y2 = 0] = y;
	const z = [x1 * y2 - x2 * y1, x2 * y0 - x0 * y2, x0 * y1 - x1 * y0];
	const [a = [], b = [], c = []] = columns;
	const scaling = [dot(x, a), dot(x, b), dot(x, c), dot(y, b), dot(y, c), dot(z, c)].map((value) => (Math.abs(value) > tiny ? value : 0)) as unknown as Scaling;
	const placement = [...x, 0, ...y, 0, ...z, 0, ...m.slice(12, 15), 1];
	// Rotations are often stored with seven digits only. That is not a scaling.
	const isPlain = [1, 0, 0, 1, 0, 1].every((value, i) => Math.abs((scaling[i] ?? 0) - value) < 1e-5);
	return isPlain ? { placement } : { placement, scaling };
}

function scaled({ positions, normals, indices }: RawMesh, [xx, xy, xz, yy, yz, zz]: Scaling): RawMesh {
	const result = new Float64Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		const [x, y, z] = [positions[i] as number, positions[i + 1] as number, positions[i + 2] as number];
		result[i] = xx * x + xy * y + xz * z;
		result[i + 1] = yy * y + yz * z;
		result[i + 2] = zz * z;
	}
	const isMirrored = zz < 0;
	// Normals stay perpendicular if they are multiplied by the inverse matrix, rows and columns
	// swapped. A flattened part has no inverse, and is shaded flat.
	const directions = xx * yy * zz === 0 ? undefined : normals && new Float32Array(normals.length);
	for (let i = 0; directions && normals && i < normals.length; i += 3) {
		const nx = (normals[i] as number) / xx;
		const ny = ((normals[i + 1] as number) - xy * nx) / yy;
		directions.set([nx, ny, ((normals[i + 2] as number) - xz * nx - yz * ny) / zz], i);
	}
	// A mirror image turns the triangles inside out, so their corners change places.
	return { positions: result, normals: directions, indices: isMirrored ? indices.map((_, i) => indices[i - (i % 3) + ((3 - (i % 3)) % 3)] as number) : indices };
}
