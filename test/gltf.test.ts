import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelDoc } from '../src/core/model.ts';
import { parseModel } from '../src/core/parsers/index.ts';
import { areaOf, assertBounds, assertFails, fixture, fixtureJson, parse, trianglesOf, volumeOf } from './helpers/parse.ts';

const glb = await fixture('box.glb');
const jsonSize = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
const buffer = glb.slice(20 + jsonSize + 8);
const VOLUME = 0.04 * 0.02 * 0.01;

/** The box fixture as text glTF, after a change. The geometry is in `box.bin` or, if `inline`, in the file. */
function boxWith(change: (json: any) => void, { inline = false, bin = buffer } = {}): Record<string, Uint8Array | string> {
	const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonSize)));
	json.buffers[0].uri = inline ? `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}` : 'box.bin';
	json.buffers[0].byteLength = bin.length;
	change(json);
	return { 'box.gltf': JSON.stringify(json), ...(!inline && { 'box.bin': bin }) };
}

function assertVolume(model: ModelDoc, expected: number): void {
	assert.ok(Math.abs(volumeOf(model) - expected) < expected * 1e-5, `${volumeOf(model)} instead of ${expected}`);
}

test('reads the GLB box in metres with Y up', async () => {
	const { units, up, triangles, boundingBox } = (await fixtureJson('others.json'))['box.glb'];
	const model = await parse({ 'box.glb': glb });
	assert.deepEqual([model.units, model.up, trianglesOf(model)], [units, up, triangles]);
	assertBounds(model, boundingBox, 1e-8);
	assertVolume(model, VOLUME);
	// Colours in glTF are linear. Half of the light is 0.735 in sRGB, by the formula of the standard.
	assert.deepEqual(model.bodies.map((body) => [body.name, body.color]), [['Box', '#ffbc00']]);
	assert.deepEqual(model.warnings, []);
});

test('reads glTF with a separate file and with the data inside', async () => {
	const separate = await parse(boxWith(() => {}));
	assert.deepEqual(separate.companions, ['box.bin']);
	const { 'box.bin': bin = '', ...file } = boxWith((json) => (json.buffers[0].uri = 'my%20box.bin'));
	const renamed = await parse({ ...file, 'my box.bin': bin });
	assert.deepEqual(renamed.companions, ['my box.bin']);
	const inline = await parse(boxWith(() => {}, { inline: true }));
	assert.deepEqual(inline.companions, []);
	for (const model of [separate, renamed, inline]) {
		assertVolume(model, VOLUME);
	}
});

test('parts are placed by all nodes above them and share their shape', async () => {
	const half = Math.SQRT1_2;
	const model = await parse(boxWith((json) => {
		json.nodes = [
			{ name: 'Machine', translation: [1, 0, 0], children: [1, 2, 3] },
			{ name: 'Left', mesh: 0 },
			// A quarter turn around Y: X becomes -Z.
			{ rotation: [0, half, 0, half], children: [4] },
			{ name: 'Empty' },
			{ name: 'Right', mesh: 0, translation: [0, 2, 0] },
		];
	}));
	assert.equal(model.shapes.length, 1);
	assert.deepEqual(model.tree, [
		{ name: 'Machine', bodies: [], children: [{ name: 'Left', children: [], bodies: [0] }, { name: 'Right', children: [], bodies: [1] }] },
	]);
	assertBounds(model, { min: [1, 0, -0.04], max: [1.04, 2.01, 0.02] }, 1e-7);
	assertVolume(model, 2 * VOLUME);
});

test('every part without a name gets a number of its own', async () => {
	const model = await parse(boxWith((json) => {
		delete json.meshes[0].name;
		json.nodes = [{ children: [1, 2] }, { mesh: 0 }, { children: [3] }, { mesh: 0, children: [4] }, { mesh: 0 }];
	}));
	const leaf = (name: string, body: number) => ({ name, children: [], bodies: [body] });
	assert.deepEqual(model.tree, [
		{ name: 'box 1', bodies: [], children: [leaf('box 2', 0), { name: 'box 3', children: [leaf('box 4', 2)], bodies: [1] }] },
	]);
	assert.deepEqual(model.bodies.map((body) => body.name), ['box 2', 'box 3', 'box 4']);
});

test('scaling and mirroring change the shape and keep the outside outside', async () => {
	const normals = [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]].flatMap((normal) => [normal, normal, normal, normal]).flat();
	const bin = new Uint8Array([...buffer, ...new Uint8Array(new Float32Array(normals).buffer)]);
	const withNode = (node: object, parent: object = {}) => boxWith((json) => {
		json.nodes = [{ ...parent, children: [1] }, { mesh: 0, ...node }];
		json.bufferViews.push({ buffer: 0, byteOffset: buffer.length, byteLength: normals.length * 4 });
		json.accessors.push({ bufferView: 2, componentType: 5126, count: 24, type: 'VEC3' });
		json.meshes[0].primitives[0].attributes.NORMAL = 2;
	}, { bin });
	const eighth = { rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)] };
	const cases: [node: object, factor: number, size: number[], parent?: object][] = [
		[{}, 1, [0.04, 0.01, 0.02]],
		[{ scale: [1000, 1000, 1000] }, 1e9, [40, 10, 20]],
		[{ scale: [2, 3, 4] }, 24, [0.08, 0.03, 0.08]],
		[{ scale: [-1, 1, 1] }, 1, [0.04, 0.01, 0.02]],
		[{ scale: [2, -3, 1] }, 6, [0.08, 0.03, 0.02]],
		// Turned by 45° and then stretched along X, which slants the box.
		[eighth, 2, [2 * 0.05 * Math.SQRT1_2, 0.05 * Math.SQRT1_2, 0.02], { scale: [2, 1, 1] }],
		// Leans to the side: x grows by 2 y.
		[{ matrix: [1, 0, 0, 0, 2, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }, 1, [0.06, 0.01, 0.02]],
	];
	for (const [node, factor, size, parent] of cases) {
		const model = await parse(withNode(node, parent));
		assertVolume(model, VOLUME * factor);
		const { min, max } = model.bounds;
		size.forEach((value, i) => assert.ok(Math.abs(max[i as 0] - min[i as 0] - value) < value * 1e-6, JSON.stringify(node)));
		assert.ok(model.shapes[0]?.normals, `normals of ${JSON.stringify(node)}`);
		assert.deepEqual(model.warnings, []);
	}
	assert.match((await parse(boxWith((json) => json.nodes.push({ mesh: 0, scale: [0, 0, 0] }) && json.scenes[0].nodes.push(1)))).warnings.join(), /scaled to nothing/);
});

test('flattened parts are shown, whatever the direction', async () => {
	const flattened = (size: number[]) => size.map((_, axis) => size.map((_, i) => (i === axis ? 0 : 1)));
	const turned = { rotation: [0.36, 0.48, 0, 0.8] };
	for (const scale of flattened([0.04, 0.01, 0.02])) {
		const [x = 0, y = 0, z = 0] = scale;
		const matrix = [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
		for (const node of [{ scale }, { matrix }]) {
			const model = await parse(boxWith((json) => (json.nodes = [{ mesh: 0, ...node }])));
			assert.equal(trianglesOf(model), 12);
			assertBounds(model, { min: [0, 0, 0], max: [0.04 * x, 0.01 * y, 0.02 * z] }, 1e-8);
			assert.deepEqual(model.warnings, []);
		}
		// The two large sides are seen from both directions, the others have no area.
		const [w, h, d] = [0.04 * x, 0.01 * y, 0.02 * z];
		const model = await parse(boxWith((json) => (json.nodes = [{ children: [1], ...turned }, { mesh: 0, scale }])));
		assert.ok(Math.abs(areaOf(model) - 2 * (w * h + h * d + d * w)) < 1e-9);
	}
	const line = await parse(boxWith((json) => json.nodes.push({ mesh: 0, scale: [0, 0, 1] }) && json.scenes[0].nodes.push(1)));
	assert.match(line.warnings.join(), /scaled to nothing/);
});

test('turned copies of a scaled part share one shape', async () => {
	const copies = (scale: number[]) => boxWith((json) => {
		const turns = Array.from({ length: 50 }, (_, i) => ({ mesh: 0, rotation: [0.6 * Math.sin(i / 9), 0.8 * Math.sin(i / 9), 0, Math.cos(i / 9)] }));
		json.nodes = [{ scale, children: turns.map((_, i) => i + 1) }, ...turns];
	});
	const model = await parse(copies([2, 2, 2]));
	assert.equal(model.shapes.length, 1);
	assertVolume(model, 50 * 8 * VOLUME);
	const mirrored = await parse(copies([-3, 3, 3]));
	assert.ok(mirrored.shapes.length <= 50);
	assertVolume(mirrored, 50 * 27 * VOLUME);
});

test('reads integers that stand for fractions, strips and fans', async () => {
	// A square of size 1 from four corners: as a strip, and as a fan.
	const corners = { strip: [[0, 0], [1, 0], [0, 1], [1, 1]], fan: [[0, 0], [1, 0], [1, 1], [0, 1]] };
	for (const [name, mode] of [['strip', 5], ['fan', 6]] as const) {
		const data = new Int16Array(corners[name].flatMap(([x = 0, y = 0]) => [x * 32767, y * 32767, 32767, 0]));
		const model = await parse(boxWith((json) => {
			json.extensionsRequired = ['KHR_mesh_quantization'];
			json.bufferViews = [{ buffer: 0, byteLength: 32, byteStride: 8 }];
			json.accessors = [{ bufferView: 0, componentType: 5122, normalized: true, count: 4, type: 'VEC3' }];
			json.meshes[0].primitives = [{ attributes: { POSITION: 0 }, mode }];
			json.nodes[0].translation = [0, 0, 0];
		}, { bin: new Uint8Array(data.buffer) }));
		assert.equal(trianglesOf(model), 2);
		assertBounds(model, { min: [0, 0, 1], max: [1, 1, 1] });
		assert.ok(Math.abs(volumeOf(model) - 1 / 3) < 1e-6);
	}
});

test('materials become bodies, and transparency needs the blend mode', async () => {
	const model = await parse(boxWith((json) => {
		const [primitive] = json.meshes[0].primitives;
		json.materials = [
			{ name: 'glass', alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 0.25] } },
			{ name: 'solid', pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 0.25] } },
			{ name: 'wood', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
			{ name: 'plain' },
		];
		json.meshes[0].primitives = [0, 1, 2, 3, undefined].map((material) => ({ ...primitive, material }));
	}));
	assert.deepEqual(model.bodies.map(({ name, color, opacity }) => [name, color, opacity]), [
		['Box (glass)', '#ff0000', 0.25],
		['Box (solid)', '#000000', undefined],
		['Box (wood)', undefined, undefined],
		['Box (plain)', '#ffffff', undefined],
		['Box', undefined, undefined],
	]);
	assert.deepEqual(model.warnings, ['Textures are not shown.']);
});

test('reads the colours of specular-glossiness materials', async () => {
	const older = (values: object) => ({ pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1] }, extensions: { KHR_materials_pbrSpecularGlossiness: values } });
	const model = await parse(boxWith((json) => {
		const [primitive] = json.meshes[0].primitives;
		json.extensionsRequired = ['KHR_materials_pbrSpecularGlossiness'];
		json.materials = [older({ diffuseFactor: [1, 0, 0, 1] }), { ...older({ diffuseFactor: [0, 1, 0, 0.25] }), alphaMode: 'BLEND' }, older({ diffuseTexture: { index: 0 } }), older({})];
		json.meshes[0].primitives = [0, 1, 2, 3].map((material) => ({ ...primitive, material }));
	}));
	assert.deepEqual(model.bodies.map(({ color, opacity }) => [color, opacity]), [['#ff0000', undefined], ['#00ff00', 0.25], [undefined, undefined], ['#ffffff', undefined]]);
	assert.deepEqual(model.warnings, ['Textures are not shown.']);
});

test('data that only an animation needs may be missing or damaged', async () => {
	const model = await parse(boxWith((json) => {
		json.buffers.unshift({ uri: 'gone.bin', byteLength: 99 });
		json.bufferViews.forEach((view: any) => view.buffer++);
		json.bufferViews.unshift({ buffer: 0, byteLength: 99 }, { buffer: 77, byteLength: 1e9 });
		json.accessors.forEach((accessor: any) => (accessor.bufferView += 2));
		json.accessors.unshift({ bufferView: 0, componentType: 5126, count: 1e9, type: 'VEC4' }, { bufferView: 1, componentType: 1, count: 1, type: 'VEC3' });
		const [primitive] = json.meshes[0].primitives;
		Object.assign(primitive, { attributes: { POSITION: 2, TANGENT: 0 }, indices: 3 });
		json.animations = [{ channels: [], samplers: [{ input: 0, output: 1 }] }];
	}));
	assertVolume(model, VOLUME);
	assert.deepEqual(model.companions, ['box.bin']);
	assert.deepEqual(model.warnings, ['Animations are not played.']);
});

test('reads data of which only the differences are stored', async () => {
	// Four corners at zero, and three of them are then replaced. The first 4 bytes belong to nobody.
	const bin = new Uint8Array([9, 9, 9, 9, 1, 2, 3, 9, ...new Uint8Array(new Float32Array([2, 0, 0, 2, 3, 0, 0, 3, 0]).buffer)]);
	const change = (json: any) => {
		json.bufferViews = [{ buffer: 0, byteOffset: 4, byteLength: 3 }, { buffer: 0, byteOffset: 8, byteLength: 36 }];
		json.accessors = [{ componentType: 5126, count: 4, type: 'VEC3', byteOffset: 4, sparse: { count: 3, indices: { bufferView: 0, componentType: 5121 }, values: { bufferView: 1 } } }];
		json.meshes[0].primitives = [{ attributes: { POSITION: 0 }, mode: 6 }];
		json.nodes[0].translation = [0, 0, 0];
	};
	const model = await parse(boxWith(change, { bin }));
	assertBounds(model, { min: [0, 0, 0], max: [2, 3, 0] });
	assert.equal(trianglesOf(model), 2);
	await assertFails(boxWith((json) => (change(json), (json.accessors[0].sparse.count = 4)), { bin }), /lies outside of its data/);
	await assertFails(boxWith(change, { bin: bin.with(5, 4) }), /a corner that does not exist/);
	await assertFails(boxWith(change, { bin: bin.with(5, 1) }), /the same corner twice/);
	for (const [count, message] of [[1e9, /too large/], [40_000_000, /too large/], [2_000_000, /2000000 corners, but contains data for only 3/], [3.5, /3.5 corners/], [-1, /-1 corners/]] as const) {
		await assertFails(boxWith((json) => (change(json), (json.accessors[0].count = count)), { bin }), message);
	}
});

test('a small file cannot describe a model of any size', async () => {
	const copies = (count: number, change: (json: any) => void = () => {}) => boxWith((json) => {
		json.nodes = Array.from({ length: count }, (_, i) => ({ mesh: 0, scale: [1, 1, 1 + i / count] }));
		json.scenes[0].nodes = json.nodes.map((_: unknown, i: number) => i);
		change(json);
	});
	assert.equal((await parse(copies(1000))).bodies.length, 1000);
	await assertFails(copies(200_001), /too large: it has 200001 parts/);
	const groups = (json: any) => (json.meshes[0].primitives = Array.from({ length: 5000 }, () => json.meshes[0].primitives[0]));
	await assertFails(copies(5000, groups), /too large: it has 25000000 parts with 300 million triangles/);
});

test('a file that is named many times is read once', async () => {
	const { 'box.gltf': text } = boxWith((json) => {
		json.buffers.push({ ...json.buffers[0] });
		json.bufferViews[1].buffer = 1;
	});
	let reads = 0;
	const model = await parseModel('gltf', { name: 'a', bytes: new TextEncoder().encode(text as string), readCompanion: async () => (reads++, buffer) });
	assertVolume(model, VOLUME);
	assert.equal(reads, 1);
});

test('a list that ends in the middle of a triangle is reported', async () => {
	const model = await parse(boxWith((json) => (json.accessors[1].count = 35)));
	assert.equal(trianglesOf(model), 11);
	assert.deepEqual(model.warnings, ['A part of the file ends in the middle of a triangle.']);
});

test('a distance of 0 between vertices means that they follow each other', async () => {
	const model = await parse(boxWith((json) => (json.bufferViews[0].byteStride = 0)));
	assertVolume(model, VOLUME);
	assertBounds(model, { min: [0.1, 0, 0], max: [0.14, 0.01, 0.02] }, 1e-8);
	for (const stride of [8, -12, 12.5]) {
		await assertFails(boxWith((json) => (json.bufferViews[0].byteStride = stride)), /lies outside of its data/);
	}
});

test('compressed parts are refused, and files with an uncompressed copy are shown', async () => {
	const draco = 'KHR_draco_mesh_compression';
	const compressed = (change: (json: any) => void, extension = draco) => boxWith((json) => {
		json.extensionsUsed = [extension];
		change(json);
	});
	for (const accessor of [0, 1]) {
		await assertFails(compressed((json) => delete json.accessors[accessor].bufferView), /compressed with KHR_draco_mesh_compression, which is not supported/);
		await assertFails(boxWith((json) => delete json.accessors[accessor].bufferView), /a part has no data/);
	}
	assertVolume(await parse(compressed((json) => (json.meshes[0].primitives[0].extensions = { [draco]: { bufferView: 1, attributes: { POSITION: 0 } } }))), VOLUME);
	// meshopt describes the missing data as a buffer without a file. In a GLB file, only the first buffer may do that.
	await assertFails(compressed((json) => json.buffers.unshift({ byteLength: 10 }) && json.buffers.push({ byteLength: 360 }) && json.bufferViews.forEach((view: any) => (view.buffer = 2)), 'EXT_meshopt_compression'), /compressed with EXT_meshopt_compression/);
});

test('normals with damaged or missing data are reported and do not hide the geometry', async () => {
	const withNormals = (change: (json: any) => void) => boxWith((json) => {
		json.buffers.push({ uri: 'normals.bin', byteLength: 288 });
		json.bufferViews.push({ buffer: 1, byteLength: 288 });
		json.accessors.push({ bufferView: 2, componentType: 5126, count: 24, type: 'VEC3' });
		json.meshes[0].primitives[0].attributes.NORMAL = 2;
		change(json);
	});
	const up = new Uint8Array(new Float32Array(Array.from({ length: 24 }, () => [0, 0, 1]).flat()).buffer);
	const faults: ((json: any) => void)[] = [
		(json) => (json.accessors[2].bufferView = 9),
		(json) => delete json.accessors[2].bufferView,
		(json) => (json.accessors[2].componentType = 99),
		(json) => (json.accessors[2].byteOffset = 4),
		(json) => (json.bufferViews[2].buffer = 9),
		(json) => (json.bufferViews[2].byteLength = 1e9),
		(json) => (json.buffers[1].byteLength = 1e9),
		(json) => (json.accessors[2].sparse = { count: 1, indices: { bufferView: 9, componentType: 5121 }, values: { bufferView: 9 } }),
	];
	for (const change of faults) {
		const model = await parse({ ...withNormals(change), 'normals.bin': up });
		assertVolume(model, VOLUME);
		assert.equal(model.shapes[0]?.normals, undefined);
		assert.deepEqual(model.warnings, ['Some normals in this file are damaged. Those parts are shown without smooth shading.'], String(change));
	}
	// The viewer waits for the missing file.
	const model = await parse(withNormals(() => {}));
	assertVolume(model, VOLUME);
	assert.deepEqual(model.companions, ['box.bin', 'normals.bin']);
	assert.equal(model.warnings.length, 1);
});

test('damage in what is not drawn does not matter', async () => {
	const faults: [warnings: RegExp, change: (json: any) => void][] = [
		[/2 scenes/, (json) => json.scenes.push({ nodes: [9] })],
		[/2 scenes/, (json) => json.scenes.push({ nodes: [json.nodes.push({ mesh: 9 }) - 1] })],
		[/2 scenes/, (json) => json.scenes.push({ nodes: [json.nodes.push({ matrix: [1], children: [json.nodes.length] }) - 1] })],
		[/2 scenes/, (json) => json.scenes.push({ nodes: [json.nodes.push({ mesh: json.meshes.push({ primitives: [{ attributes: { POSITION: 9 } }] }) - 1 }) - 1] })],
		[/^$/, (json) => json.meshes.push({ primitives: null }, null)],
		[/^$/, (json) => json.materials.push(null, { pbrMetallicRoughness: { baseColorFactor: 'red', baseColorTexture: { index: 9 } } })],
		[/^Lines are not shown.$/, (json) => json.meshes[0].primitives.push({ mode: 1, attributes: { POSITION: 9, NORMAL: 9 }, indices: 9, material: 9 })],
		[/^Points are not shown.$/, (json) => json.meshes[0].primitives.push({ mode: 0, attributes: { POSITION: json.accessors.push({ bufferView: 0, componentType: 5126, count: 1e9, type: 'VEC3' }) - 1 } })],
	];
	for (const [warnings, change] of faults) {
		const model = await parse(boxWith(change));
		assertVolume(model, VOLUME);
		assert.match(model.warnings.join(' '), warnings, String(change));
	}
});

test('wrong normals and colours are reported and do not hide the geometry', async () => {
	const model = await parse(boxWith((json) => {
		const [primitive] = json.meshes[0].primitives;
		primitive.attributes.NORMAL = 9;
		primitive.material = 9;
		json.meshes[0].primitives.push({ attributes: {} });
	}));
	assertVolume(model, VOLUME);
	assert.deepEqual(model.warnings, [
		'Some normals in this file are damaged. Those parts are shown without smooth shading.',
		'A part uses a colour that does not exist in the file.',
		'A part without coordinates is not shown.',
	]);
});

test('damaged colours are reported and do not hide the geometry', async () => {
	for (const factor of [[1, 'x', 0, 1], [1, 0, 0], 'red', [1, null, 0, 1]]) {
		const model = await parse(boxWith((json) => (json.materials[0].pbrMetallicRoughness.baseColorFactor = factor)));
		assertVolume(model, VOLUME);
		assert.equal(model.bodies[0]?.color, undefined);
		assert.deepEqual(model.warnings, ['Some colours in this file are damaged and are not shown.']);
	}
});

test('what is left out is reported', async () => {
	const model = await parse(boxWith((json) => {
		const [primitive] = json.meshes[0].primitives;
		json.meshes[0].primitives.push({ ...primitive, mode: 1 }, { ...primitive, mode: 0 });
		json.animations = [{ channels: [], samplers: [] }];
		json.scenes.push({ nodes: [] });
	}));
	assert.deepEqual(model.warnings, ['Animations are not played.', 'The file has 2 scenes. Only one of them is shown.', 'Lines are not shown.', 'Points are not shown.']);
});

test('broken files name the problem', async () => {
	const text = boxWith(() => {})['box.gltf'] as string;
	await assertFails({ 'a.glb': '' }, /empty/);
	await assertFails({ 'a.glb': glb.subarray(0, 600) }, /cut off: it has 600 of 1120 bytes/);
	await assertFails({ 'a.glb': glb.subarray(0, 6) }, /cut off/);
	await assertFails({ 'a.glb': glb.with(4, 1) }, /This is glTF 1/);
	await assertFails({ 'a.glb': glb.with(13, 255) }, /sections is longer/);
	await assertFails({ 'a.glb': glb.with(16, 0) }, /description of the model is missing/);
	await assertFails({ 'a.gltf': text.slice(0, 300) }, /not a glTF file, or it is cut off/);
	await assertFails({ 'a.gltf': '{}' }, /does not state its version/);
	await assertFails({ 'a.gltf': 'null' }, /does not state its version/);
	await assertFails({ 'a.gltf': text }, /box.bin, which contains the geometry, cannot be read/);
	await assertFails({ 'a.gltf': text, 'box.bin': buffer.subarray(0, 100) }, /box.bin is cut off: it has 100 of 360 bytes/);
	const faults: [RegExp, (json: any) => void][] = [
		[/KHR_draco_mesh_compression, which is not supported/, (json) => (json.extensionsRequired = ['KHR_draco_mesh_compression'])],
		[/version|glTF 1.0/, (json) => (json.asset.version = '1.0')],
		[/lies outside of its data/, (json) => (json.bufferViews[0].byteLength = 1e6)],
		[/lies outside of its data/, (json) => (json.accessors[0].count = 25)],
		[/form that is not allowed/, (json) => (json.accessors[1].componentType = 99)],
		[/lies outside of its data/, (json) => (json.accessors[0].componentType = 99)],
		[/damaged or too large/, (json) => (json.meshes = [{ name: 'Box' }])],
		[/corner that does not exist/, (json) => (json.accessors[0].count = 3)],
		[/mesh that does not exist/, (json) => (json.nodes[0].mesh = 7)],
		[/mesh that does not exist/, (json) => (json.nodes[0].mesh = -1)],
		[/lies outside of its data/, (json) => (json.accessors[0].count = 2.5)],
		[/data that does not exist/, (json) => (json.meshes[0].primitives[0].indices = 9)],
		[/data that does not exist/, (json) => (json.meshes[0].primitives[0].attributes.POSITION = 9)],
		[/data that does not exist/, (json) => (json.accessors[0].bufferView = 9)],
		[/data that does not exist/, (json) => (json.bufferViews[0].buffer = 9)],
		[/form that is not allowed/, (json) => (json.meshes[0].primitives[0].indices = 0)],
		[/form that is not allowed/, (json) => (json.meshes[0].primitives[0].attributes.POSITION = 1)],
		[/form that is not allowed/, (json) => (json.meshes[0].primitives[0].mode = 7)],
		[/node that does not exist/, (json) => (json.nodes[0].children = [7])],
		[/belongs to several others/, (json) => (json.nodes[0].children = [0])],
		[/position of a part is not valid/, (json) => (json.nodes[0].matrix = [1, 0, 0])],
		[/position of a part is not valid/, (json) => (json.nodes[0].translation = [1, 'x', 0])],
		[/no triangles/, (json) => delete json.nodes[0].mesh],
		[/no triangles.*Lines are not shown/, (json) => (json.meshes[0].primitives[0].mode = 1)],
	];
	for (const [message, change] of faults) {
		await assertFails(boxWith(change), message);
	}
});
