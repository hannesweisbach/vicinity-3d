// Creates the models in test/fixtures. Their true dimensions are written next to
// them, so that tests compare with known values and not with earlier output.
//
//   node scripts/make-fixtures.mjs
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadOcct } from '../src/core/occt.ts';

const dir = new URL('../test/fixtures/', import.meta.url);
const save = (name, data) => writeFile(new URL(name, dir), data);
const saveJson = (name, data) => save(name, `${JSON.stringify(data, null, '\t')}\n`);

const kernel = await loadOcct(fileURLToPath(import.meta.resolve('occt-wasm/dist/occt-wasm.wasm')));

const vec = ([x, y, z]) => ({ x, y, z });

/** STEP files contain the time of creation. A fixed one keeps the files stable in git. */
const stable = (step) => step.replace(/'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[^']*'/, "'2026-01-01T00:00:00'");

function box([x0, y0, z0], [x1, y1, z1]) {
	return kernel.makeBoxFromCorners(vec([x0, y0, z0]), vec([x1, y1, z1]));
}

function prism(points, direction) {
	const edges = points.map((p, i) => kernel.makeLineEdge(vec(p), vec(points[(i + 1) % points.length])));
	return kernel.extrude(kernel.makeFace(kernel.makeWire(edges)), ...direction);
}

/** A cylinder that cuts through a plate, along Y or Z. */
function drill({ center: [x, y, z], axis, radius }, length) {
	const cylinder = kernel.makeCylinder(radius, length);
	if (axis === 'z') {
		return kernel.translate(cylinder, x, y, z - length / 2);
	}
	const turned = kernel.rotate(cylinder, { point: vec([0, 0, 0]), direction: vec([1, 0, 0]) }, -Math.PI / 2);
	return kernel.translate(turned, x, y - length / 2, z);
}

function edgeAt(shape, midpoint) {
	const found = kernel.getSubShapes(shape, 'edge').filter((edge) => {
		const { first, last } = kernel.curveParameters(edge);
		const p = kernel.curvePointAtParam(edge, (first + last) / 2);
		return Math.hypot(p.x - midpoint[0], p.y - midpoint[1], p.z - midpoint[2]) < 1e-6;
	});
	if (found.length !== 1) {
		throw new Error(`${found.length} edges at ${midpoint}`);
	}
	return found[0];
}

/** Boolean operations return a compound, but chamfer and fillet need the solid in it. */
function onlySolid(shape) {
	const solids = kernel.getSubShapes(shape, 'solid');
	if (solids.length !== 1) {
		throw new Error(`expected one solid, got ${solids.length}`);
	}
	return solids[0];
}

// ---------------------------------------------------------------- bracket

const bracket = {
	units: 'mm',
	up: '+Z',
	front: '-Y',
	base: { min: [-40, -30, 0], max: [40, 30, 8] },
	upright: { min: [-40, 22, 8], max: [40, 30, 58] },
	/** Triangles in the YZ plane, between the base and the upright. */
	gussets: { centersX: [-30, 0, 30], thickness: 6, leg: 25 },
	holes: {
		baseLeft: { center: [-20, -15, 4], axis: 'z', radius: 4, depth: 8 },
		baseRight: { center: [20, -15, 4], axis: 'z', radius: 4, depth: 8 },
		upright: { center: [0, 26, 46], axis: 'y', radius: 6, depth: 8 },
	},
	/** Upper front edge of the base. */
	chamfer: { size: 2, edgeMidpoint: [0, -30, 8], length: 80 },
	/** Upper left corner of the upright. */
	fillet: { radius: 5, edgeMidpoint: [-40, 26, 58], length: 8 },
	boundingBox: { min: [-40, -30, 0], max: [40, 30, 58] },
};

function bracketVolume({ base, upright, gussets, holes, chamfer, fillet }) {
	const size = ({ min, max }) => max.reduce((v, m, i) => v * (m - min[i]), 1);
	return (
		size(base) + size(upright) +
		(gussets.centersX.length * gussets.thickness * gussets.leg ** 2) / 2 -
		Object.values(holes).reduce((v, h) => v + Math.PI * h.radius ** 2 * h.depth, 0) -
		(chamfer.size ** 2 / 2) * chamfer.length -
		(1 - Math.PI / 4) * fillet.radius ** 2 * fillet.length
	);
}

function buildBracket(d) {
	const [, , top] = d.base.max;
	const wall = d.upright.min[1];
	const gussets = d.gussets.centersX.map((x) => {
		const left = x - d.gussets.thickness / 2;
		const profile = [[left, wall, top], [left, wall - d.gussets.leg, top], [left, wall, top + d.gussets.leg]];
		return prism(profile, [d.gussets.thickness, 0, 0]);
	});
	let shape = kernel.fuseAll([box(d.base.min, d.base.max), box(d.upright.min, d.upright.max), ...gussets]);
	shape = onlySolid(kernel.unifySameDomain(shape));
	shape = kernel.chamfer(shape, [edgeAt(shape, d.chamfer.edgeMidpoint)], d.chamfer.size);
	shape = kernel.fillet(shape, [edgeAt(shape, d.fillet.edgeMidpoint)], d.fillet.radius);
	return onlySolid(kernel.cutAll(shape, Object.values(d.holes).map((hole) => drill(hole, hole.depth * 3))));
}

const { baseRight: _removed, ...remainingHoles } = bracket.holes;
const variants = {
	bracket,
	'bracket-changed': { ...bracket, holes: { ...bracket.holes, upright: { ...bracket.holes.upright, radius: 8 } } },
	'bracket-no-hole': { ...bracket, holes: remainingHoles },
};
const shapes = {};
for (const [name, dimensions] of Object.entries(variants)) {
	const shape = buildBracket(dimensions);
	const volume = bracketVolume(dimensions);
	const error = Math.abs(kernel.getVolume(shape) - volume);
	if (!kernel.isValid(shape) || error > 1e-6 * volume) {
		throw new Error(`${name} is wrong: valid ${kernel.isValid(shape)}, volume differs by ${error}`);
	}
	shapes[name] = shape;
	await save(`${name}.step`, stable(kernel.exportStep(shape)));
	console.log(name, 'volume', volume.toFixed(3), 'faces', kernel.subShapeCount(shape, 'face'));
}
await saveJson('bracket.json', {
	...bracket,
	volume: bracketVolume(bracket),
	faces: { plane: 18, cylinder: 4 },
	changed: { file: 'bracket-changed.step', hole: 'upright', radius: 8, volume: bracketVolume(variants['bracket-changed']) },
	noHole: { file: 'bracket-no-hole.step', removed: 'baseRight', volume: bracketVolume(variants['bracket-no-hole']) },
	meshes: { 'bracket-coarse.stl': { deflection: 0.5 }, 'bracket-fine.stl': { deflection: 0.02 } },
});
await save('bracket-coarse.stl', kernel.exportStl(shapes.bracket, 0.5));
await save('bracket-fine.stl', kernel.exportStl(shapes.bracket, 0.02));

// --------------------------------------------------------------- assembly

const bolt = { radius: 3, length: 12, headRadius: 5, headHeight: 4 };
const assembly = {
	units: 'mm',
	up: '+Z',
	parts: {
		Plate: { color: [0.2, 0.4, 0.8], min: [0, 0, 0], max: [40, 20, 5], positions: [[0, 0, 0]] },
		Bolt: { color: [0.9, 0.6, 0.1], ...bolt, positions: [[10, 10, 5], [30, 10, 5]] },
	},
	/** Bolts hang down from z = 5 + head to z = 5 - length. */
	boundingBox: { min: [0, 0, -7], max: [40, 20, 9] },
};
{
	const { Plate, Bolt } = assembly.parts;
	const plate = kernel.cutAll(box(Plate.min, Plate.max), Bolt.positions.map(([x, y]) =>
		drill({ center: [x, y, 2.5], axis: 'z', radius: bolt.radius }, 20)));
	const shaft = kernel.translate(kernel.makeCylinder(bolt.radius, bolt.length), 0, 0, -bolt.length);
	const boltShape = kernel.fuse(shaft, kernel.makeCylinder(bolt.headRadius, bolt.headHeight));

	const doc = kernel.createXCAFDocument();
	const root = doc.addShape(kernel.makeCompound([]), { name: 'Assembly', assembly: true });
	const plateLabel = doc.addShape(plate, { name: 'Plate', color: Plate.color });
	const boltLabel = doc.addShape(boltShape, { name: 'Bolt', color: Bolt.color });
	doc.addReference(root, plateLabel, { name: 'Plate' });
	Bolt.positions.forEach(([x, y, z], i) =>
		doc.addReference(root, boltLabel, { name: `Bolt ${i + 1}`, matrix: [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z] }));
	await save('assembly.step', stable(doc.exportSTEP()));
	doc.close();
}

// ---------------------------------------------------- simple mesh formats

const boxSize = [40, 20, 10];
await save('box-ascii.stl', kernel.exportStl(kernel.makeBox(...boxSize), 0.1, true));

await save('box.mtl', 'newmtl orange\nKd 1 0.5 0\n');
await save('box.obj', `# 40 x 20 x 10 box from quads. The last face counts its corners from the end.
mtllib box.mtl
o Box
v 0 0 0
v 40 0 0
v 40 20 0
v 0 20 0
v 0 0 10
v 40 0 10
v 40 20 10
v 0 20 10
g sides
usemtl orange
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
g ends
f 4 3 2 1
f -4 -3 -2 -1
`);

/** glTF is defined in metres with Y up: 40 mm along X, 10 mm high (Y), 20 mm along Z. */
function boxGlb() {
	const [w, d, h] = boxSize.map((mm) => mm / 1000);
	const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? w : 0, i & 2 ? h : 0, i & 4 ? d : 0]);
	const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
	const positions = new Float32Array(quads.flat().flatMap((i) => corners[i]));
	const indices = new Uint16Array(quads.flatMap((_, q) => [0, 1, 2, 0, 2, 3].map((i) => q * 4 + i)));
	const bin = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(indices.buffer)]);
	const json = {
		asset: { version: '2.0', generator: 'vicinity-3d fixtures' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ name: 'Box', mesh: 0, translation: [0.1, 0, 0] }],
		meshes: [{ name: 'Box', primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
		materials: [{ name: 'orange', pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0, 1] } }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', min: [0, 0, 0], max: [Math.fround(w), Math.fround(h), Math.fround(d)] },
			{ bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' },
		],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
			{ buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength, target: 34963 },
		],
		buffers: [{ byteLength: bin.length }],
	};
	const chunk = (type, data, pad) => {
		const body = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, pad)]);
		const head = Buffer.alloc(8);
		head.writeUInt32LE(body.length, 0);
		head.write(type, 4, 'latin1');
		return Buffer.concat([head, body]);
	};
	const chunks = [chunk('JSON', Buffer.from(JSON.stringify(json)), ' '), chunk('BIN\0', bin, 0)];
	const head = Buffer.alloc(12);
	head.write('glTF', 0, 'latin1');
	head.writeUInt32LE(2, 4);
	head.writeUInt32LE(12 + chunks[0].length + chunks[1].length, 8);
	return Buffer.concat([head, ...chunks]);
}
await save('box.glb', boxGlb());

// ------------------------------------------------------------------- DXF

const dxf = (...pairs) => `${pairs.flat(Infinity).join('\n')}\n`;
const section = (name, ...content) => [0, 'SECTION', 2, name, content, 0, 'ENDSEC'];
const entity = (type, layer, ...groups) => [0, type, 8, layer, groups];
const layer = (name, color) => [0, 'LAYER', 2, name, 70, 0, 62, color, 6, 'CONTINUOUS'];
const block = (name, ...content) =>
	[0, 'BLOCK', 8, 0, 2, name, 70, 0, 10, 0, 20, 0, 30, 0, content, 0, 'ENDBLK', 8, 0];
const insert = (name, layerName, x, y, scale, rotation) =>
	entity('INSERT', layerName, 2, name, 10, x, 20, y, 30, 0, 41, scale, 42, scale, 43, scale, 50, rotation);
const header = section('HEADER', 9, '$ACADVER', 1, 'AC1015', 9, '$INSUNITS', 70, 4);

const quarter = Math.tan(Math.PI / 8); // bulge of a 90° arc
await save('drawing.dxf', dxf(
	header,
	section('TABLES', 0, 'TABLE', 2, 'LAYER', 70, 3, layer('OUTLINE', 7), layer('HOLES', 1), layer('NOTES', 3), 0, 'ENDTAB'),
	section('BLOCKS',
		block('NUT', entity('CIRCLE', 0, 10, 0, 20, 0, 30, 0, 40, 3), entity('LINE', 0, 10, -5, 20, 0, 30, 0, 11, 5, 21, 0, 31, 0)),
		block('PAIR', insert('NUT', 0, 0, 0, 1, 0), insert('NUT', 0, 12, 0, 1, 90))),
	section('ENTITIES',
		// 80 x 60 plate, upper right corner rounded with radius 10
		entity('LWPOLYLINE', 'OUTLINE', 90, 5, 70, 1, 10, 0, 20, 0, 10, 80, 20, 0, 10, 80, 20, 50, 42, quarter, 10, 70, 20, 60, 10, 0, 20, 60),
		entity('CIRCLE', 'HOLES', 10, 20, 20, 15, 30, 0, 40, 4),
		entity('ARC', 'OUTLINE', 10, 60, 20, 15, 30, 0, 40, 5, 50, 30, 51, 120),
		entity('LINE', 'OUTLINE', 62, 5, 10, 10, 20, 30, 30, 0, 11, 40, 21, 30, 31, 0),
		entity('ELLIPSE', 'OUTLINE', 10, 40, 20, 45, 30, 0, 11, 10, 21, 0, 31, 0, 40, 0.5, 41, 0, 42, 2 * Math.PI),
		entity('SPLINE', 'OUTLINE', 70, 8, 71, 3, 72, 8, 73, 4, 74, 0, [0, 0, 0, 0, 1, 1, 1, 1].map((k) => [40, k]),
			[[10, 5], [20, 12], [30, -2], [40, 5]].map(([x, y]) => [10, x, 20, y, 30, 0])),
		insert('PAIR', 'HOLES', 100, 10, 2, 90),
		entity('TEXT', 'NOTES', 10, 5, 20, 52, 30, 0, 40, 3, 1, 'PLATE 80 x 60'),
		entity('LEADER', 'NOTES', 71, 1, 72, 0, 76, 2, 10, 20, 20, 15, 30, 0, 10, 28, 20, 24, 30, 0)),
	0, 'EOF'));
await save('map-coordinates.dxf', dxf(
	header,
	section('ENTITIES',
		entity('LINE', 0, 10, 4500000, 20, 5600000, 30, 0, 11, 4500000.01, 21, 5600000, 31, 0),
		entity('CIRCLE', 0, 10, 4500000.5, 20, 5600000.5, 30, 0, 40, 0.25)),
	0, 'EOF'));

await saveJson('others.json', {
	'assembly.step': assembly,
	'box-ascii.stl': { units: 'unknown', triangles: 12, boundingBox: { min: [0, 0, 0], max: boxSize } },
	'box.obj': { units: 'unknown', triangles: 12, groups: ['sides', 'ends'], color: [1, 0.5, 0], boundingBox: { min: [0, 0, 0], max: boxSize } },
	'box.glb': { units: 'm', up: '+Y', triangles: 12, color: [1, 0.5, 0], boundingBox: { min: [0.1, 0, 0], max: [0.14, 0.01, 0.02] } },
	'drawing.dxf': {
		units: 'mm',
		layers: ['OUTLINE', 'HOLES', 'NOTES'],
		outline: { length: 80 + 50 + 70 + 60 + 5 * Math.PI, roundedCorner: { center: [70, 50], radius: 10 } },
		hole: { center: [20, 15], radius: 4 },
		arc: { center: [60, 15], radius: 5, startAngle: 30, endAngle: 120 },
		line: { start: [10, 30], end: [40, 30], colorIndex: 5 },
		ellipse: { center: [40, 45], majorRadius: 10, minorRadius: 5 },
		spline: { start: [10, 5], end: [40, 5], middle: [25, 5] },
		/** Block PAIR at (100, 10), scale 2, turned by 90°, holds two NUT blocks. */
		nuts: [{ center: [100, 10], radius: 6 }, { center: [100, 34], radius: 6 }],
		unsupported: { LEADER: 1 },
	},
	'map-coordinates.dxf': { units: 'mm', line: { start: [4500000, 5600000], length: 0.01 }, circle: { center: [4500000.5, 5600000.5], radius: 0.25 } },
});
console.log('done');
