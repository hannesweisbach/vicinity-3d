import type { Accessor, GLTF, Primitive } from '@gltf-transform/core';
import { BufferUtils, GLB_BUFFER, WebIO } from '@gltf-transform/core';
import { linearToHex } from '../color.ts';
import type { ModelDoc, PartNode, Placement } from '../model.ts';
import { IDENTITY } from '../model.ts';
import type { ParserInput } from './input.ts';
import { ModelError, baseName, decodeText } from './input.ts';
import type { RawMesh } from './modelBuilder.ts';
import { ModelBuilder } from './modelBuilder.ts';

/** Extensions that a file may require although they are not supported here: they only change the look. */
const HARMLESS_EXTENSIONS = /^(KHR_materials_|KHR_texture_|EXT_texture_|MSFT_texture_|KHR_lights_|KHR_mesh_quantization$|KHR_animation_)/;

/** By definition, glTF is in metres with Y up. */
export async function parseGltf(input: ParserInput): Promise<ModelDoc> {
	const { json, binary } = readContainer(input.bytes);
	const model = new ModelBuilder();
	checkSupport(json, model);
	checkNodes(json);
	const geometry = geometryOnly(json, model);
	const resources = await readBuffers(geometry, binary, input, model);
	const { nodes = [], scenes = [], scene = 0, ...data } = geometry;
	// The library only reads the data. It would change matrices that slant or flatten a part.
	const root = (await new WebIO().readJSON({ json: data, resources })).getRoot();

	const meshes = root.listMeshes();
	const colors = (json.materials ?? []).map((material) => colorOf(material, model));
	const materials = new Map(root.listMaterials().map((material, i) => [material, { name: material.getName(), ...colors[i] }]));
	const shapes = new Map<Primitive, Map<string, number | undefined>>();
	let count = 0;

	const visit = (index: number, parent: Matrix): PartNode[] => {
		const node = nodes[index] as GLTF.INode;
		const matrix = multiply(parent, matrixOf(node));
		const mesh = node.mesh === undefined ? undefined : meshes[node.mesh];
		const name = node.name || mesh?.getName() || '';
		// A group gets its number before its children do. Otherwise it would share one with the last of them.
		const title = name || (mesh || (node.children ?? []).length > 1 ? `${baseName(input.name)} ${++count}` : '');
		const bodies: number[] = [];
		const position = mesh && splitMatrix(matrix);
		if (mesh && !position) {
			model.warn('Parts that are scaled to nothing are not shown.');
		}
		if (mesh && position) {
			for (const primitive of mesh.listPrimitives()) {
				// Parts with the same scaling share one shape.
				const known = shapes.get(primitive) ?? new Map<string, number | undefined>();
				shapes.set(primitive, known);
				const key = position.scaling ? keyOf(position.scaling) : '';
				if (!known.has(key)) {
					const raw = meshOf(primitive, model);
					known.set(key, raw && model.addMesh(position.scaling ? scaled(raw, position.scaling) : raw));
				}
				const shape = known.get(key);
				if (shape === undefined) {
					continue;
				}
				const { name: material = '', color, opacity } = materials.get(primitive.getMaterial() as never) ?? {};
				const bodyName = mesh.listPrimitives().length > 1 && material ? `${title} (${material})` : title;
				bodies.push(model.addBody({ name: bodyName, shape, placement: position.placement, color, opacity }));
			}
		}
		const children = (node.children ?? []).flatMap((child) => visit(child, matrix));
		if (bodies.length === 0 && (children.length === 0 || (children.length === 1 && !name))) {
			return children;
		}
		return [{ name: title, children, bodies }];
	};

	const isChild = new Set(nodes.flatMap((node) => node.children ?? []));
	const roots = (scenes[scene] ?? scenes[0])?.nodes ?? (scenes.length > 0 ? [] : [...nodes.keys()].filter((index) => !isChild.has(index)));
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

/** Stops at what cannot be shown at all, and warns about what is left out. */
function checkSupport(json: GLTF.IGLTF, model: ModelBuilder): void {
	const missing = (json.extensionsRequired ?? []).filter((name) => !HARMLESS_EXTENSIONS.test(name));
	if (missing.length > 0) {
		throw new ModelError(`The file needs ${missing.join(', ')}, which is not supported. Export it without compression and extensions.`);
	}
	const primitives = (json.meshes ?? []).flatMap((mesh) => mesh.primitives);
	const warnings: [boolean, string][] = [
		[(json.materials ?? []).some((material) => paintOf(material).hasTexture), 'Textures are not shown.'],
		[primitives.some((primitive) => 'COLOR_0' in primitive.attributes), 'Colours of single vertices are not shown.'],
		[(json.skins ?? []).length > 0 || primitives.some((primitive) => primitive.targets), 'The model can change its shape. It is shown in its basic shape.'],
		[(json.animations ?? []).length > 0, 'Animations are not played.'],
		[(json.extensionsUsed ?? []).includes('EXT_mesh_gpu_instancing'), 'Copies made with EXT_mesh_gpu_instancing are not shown.'],
		[(json.scenes ?? []).length > 1, `The file has ${json.scenes?.length} scenes. Only one of them is shown.`],
	];
	warnings.forEach(([applies, text]) => applies && model.warn(text));
}

/** The nodes must form trees. Following a loop would never end. */
function checkNodes({ nodes = [], scenes = [], meshes = [] }: GLTF.IGLTF): void {
	const parents = new Uint32Array(nodes.length);
	const children = nodes.flatMap((node) => node.children ?? []);
	const roots = scenes.flatMap((scene) => scene.nodes ?? []);
	const exists = (index: number) => Number.isInteger(index) && index in nodes;
	if (![...children, ...roots].every(exists)) {
		throw new ModelError('The file is damaged: it uses a node that does not exist.');
	}
	if (nodes.some(({ mesh }) => mesh !== undefined && !meshes[mesh])) {
		throw new ModelError('The file is damaged: it uses a mesh that does not exist.');
	}
	children.forEach((child) => parents[child]!++);
	if (parents.some((parentCount) => parentCount > 1) || roots.some((node) => parents[node] !== 0)) {
		throw new ModelError('The file is damaged: a node belongs to several others.');
	}
}

async function readBuffers(json: GLTF.IGLTF, binary: Uint8Array | undefined, { readCompanion }: ParserInput, model: ModelBuilder): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
	const resources: Record<string, Uint8Array> = {};
	const buffers = json.buffers ?? [];
	for (const { uri, byteLength } of buffers) {
		let data = binary;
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
		if (!data || data.length < byteLength) {
			throw new ModelError(`${name} is cut off: it has ${data?.length ?? 0} of ${byteLength} bytes of geometry.`);
		}
		resources[uri ?? GLB_BUFFER] = data;
	}
	checkRanges(json);
	return resources as Record<string, Uint8Array<ArrayBuffer>>;
}

const COMPONENT_BYTES = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]]);
const COMPONENTS = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT2', 4], ['MAT3', 9], ['MAT4', 16]]);

/** The library does not notice when a file promises more data than it has. It would show a part of the model only. */
function checkRanges({ buffers = [], bufferViews = [], accessors = [] }: GLTF.IGLTF): void {
	const fits = (offset: number, length: number, available = 0) => offset >= 0 && length >= 0 && offset + length <= available;
	const areViewsComplete = bufferViews.every((view) => fits(view.byteOffset ?? 0, view.byteLength, buffers[view.buffer]?.byteLength));
	const areAccessorsComplete = accessors.every(({ bufferView, byteOffset = 0, componentType, type, count, sparse }) => {
		const hasElements = (from: number, start: number, elementCount: number, elementBytes: number) => {
			const view = bufferViews[from];
			return fits(start, Math.max(0, (elementCount - 1) * (view?.byteStride ?? elementBytes) + elementBytes), view?.byteLength);
		};
		const elementBytes = (COMPONENT_BYTES.get(componentType) ?? NaN) * (COMPONENTS.get(type) ?? NaN);
		return (
			(bufferView === undefined || hasElements(bufferView, byteOffset, count, elementBytes)) &&
			(!sparse ||
				(hasElements(sparse.indices.bufferView, sparse.indices.byteOffset ?? 0, sparse.count, COMPONENT_BYTES.get(sparse.indices.componentType) ?? NaN) &&
					hasElements(sparse.values.bufferView, sparse.values.byteOffset ?? 0, sparse.count, elementBytes)))
		);
	});
	if (!areViewsComplete || !areAccessorsComplete) {
		throw new ModelError('The file is damaged: a part of the geometry lies outside of its data.');
	}
}

function decodePath(uri: string): string {
	try {
		return decodeURIComponent(uri);
	} catch {
		return uri;
	}
}

/**
 * The used entries of a list in the file, with new numbers. The library reads all entries it
 * gets, so data that is missing or damaged would cause errors even if only an animation needs it.
 */
class Used<T> {
	readonly list: T[] = [];
	readonly #source: T[];
	readonly #numbers = new Map<number, number>();
	readonly #copy: (entry: T) => T;

	/** @param copy Returns the entry with the new numbers of everything that it uses itself. */
	constructor(source: T[] | undefined, copy: (entry: T) => T) {
		this.#source = source ?? [];
		this.#copy = copy;
	}

	add(index: number): number {
		const known = this.#numbers.get(index);
		if (known !== undefined) {
			return known;
		}
		const entry = this.#source[index];
		if (!entry) {
			throw new ModelError('The file is damaged: it uses data that does not exist.');
		}
		const number = this.list.push(this.#copy(entry)) - 1;
		this.#numbers.set(index, number);
		return number;
	}
}

/** Leaves out everything that is not needed, so that it cannot cause errors either. */
function geometryOnly(json: GLTF.IGLTF, model: ModelBuilder): GLTF.IGLTF {
	const { asset, scene, scenes, meshes, materials, nodes } = json;
	const buffers = new Used(json.buffers, (buffer) => buffer);
	const views = new Used(json.bufferViews, (view) => ({ ...view, buffer: buffers.add(view.buffer) }));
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
	const [unsigned, vector] = [new Set([5121, 5123, 5125]), 'VEC3'];

	const usePrimitive = ({ attributes: { POSITION, NORMAL }, indices, material, mode = 4 }: GLTF.IMeshPrimitive): GLTF.IMeshPrimitive[] => {
		if (POSITION === undefined) {
			model.warn('A part without coordinates is not shown.');
			return [];
		}
		const position = json.accessors?.[POSITION];
		const order = indices === undefined ? undefined : json.accessors?.[indices];
		if ((position && position.type !== vector) || (order && (order.type !== 'SCALAR' || !unsigned.has(order.componentType))) || ![0, 1, 2, 3, 4, 5, 6].includes(mode)) {
			throw new ModelError('The file is damaged: the triangles of a part are stored in a form that is not allowed.');
		}
		// The geometry is complete without normals and colours.
		const normal = NORMAL === undefined ? undefined : json.accessors?.[NORMAL];
		const hasNormals = normal?.type === vector && normal.count === position?.count;
		if (NORMAL !== undefined && !hasNormals) {
			model.warn('Some normals in this file are damaged. Those parts are shown without smooth shading.');
		}
		const hasMaterial = material !== undefined && materials?.[material] !== undefined;
		if (material !== undefined && !hasMaterial) {
			model.warn('A part uses a colour that does not exist in the file.');
		}
		return [{
			attributes: { POSITION: accessors.add(POSITION), ...(NORMAL !== undefined && hasNormals && { NORMAL: accessors.add(NORMAL) }) },
			...(indices !== undefined && { indices: accessors.add(indices) }),
			...(hasMaterial && { material }),
			mode,
		}];
	};
	const usedMeshes = new Used(meshes, ({ name, primitives }) => ({ ...(name !== undefined && { name }), primitives: primitives.flatMap(usePrimitive) }));
	const usedNodes = nodes?.map(({ mesh, ...node }) => ({ ...node, ...(mesh !== undefined && { mesh: usedMeshes.add(mesh) }) }));
	return {
		asset,
		scene,
		scenes,
		nodes: usedNodes,
		meshes: usedMeshes.list,
		materials: materials?.map(({ name }) => ({ name })),
		accessors: accessors.list,
		bufferViews: views.list,
		buffers: buffers.list,
	} as GLTF.IGLTF;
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

function meshOf(primitive: Primitive, model: ModelBuilder): RawMesh | undefined {
	const [points, triangles] = [0, 4];
	const mode = primitive.getMode();
	if (mode < triangles) {
		model.warn(mode === points ? 'Points are not shown.' : 'Lines are not shown.');
		return undefined;
	}
	const position = primitive.getAttribute('POSITION') as Accessor;
	const normal = primitive.getAttribute('NORMAL');
	const indices = primitive.getIndices();
	const order = indices ? Uint32Array.from(indices.getArray() ?? []) : new Uint32Array(position.getCount()).map((_, i) => i);
	return {
		positions: valuesOf(position),
		normals: normal ? valuesOf(normal) : undefined,
		indices: mode === triangles ? order : listOf(order, mode),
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
