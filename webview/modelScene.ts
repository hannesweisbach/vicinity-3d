import type { Material, Object3D, Vector3 } from 'three';
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial } from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { creasesOf } from '../src/core/creases.ts';
import type { Body, ModelDoc, Shape } from '../src/core/model.ts';

export interface SceneColors {
	/** Of parts that have no colour of their own. */
	surface: string;
	/** Of edges on surfaces. */
	edge: string;
	/** Of edges and triangles without surfaces, directly in front of the background. */
	wire: string;
}

/** In pixels of the page. */
const EDGE_WIDTH = 1.25;

/**
 * The parts of a model as three.js objects. The origin of the scene is the centre of the
 * model: graphics cards calculate with 32 bits, which is not enough for map coordinates.
 */
export class ModelScene {
	readonly group = new Group();
	readonly #faces: Surface[] = [];
	readonly #geometries = new Set<BufferGeometry>();
	readonly #materials = new Map<string, Material>();
	readonly #colors: SceneColors;
	readonly #model: ModelDoc;
	readonly #placements: Matrix4[];
	/** Made when they are needed for the first time. Finding them takes a moment in large meshes. */
	#edges: Group | undefined;

	constructor(model: ModelDoc, origin: Vector3, colors: SceneColors) {
		this.#colors = colors;
		this.#model = model;
		const toScene = new Matrix4().makeTranslation(origin.clone().negate());
		this.#placements = model.bodies.map(({ placement }) => new Matrix4().fromArray(placement).premultiply(toScene));
		const geometries = model.shapes.map((shape) => this.#faceGeometry(shape));
		this.#forEachBody((body, shape, placement) => {
			const geometry = geometries[body.shape];
			if (geometry) {
				const mesh = new Mesh(geometry, this.#surfaces(body, shape));
				this.#faces.push({ mesh, shaded: mesh.material, wireframe: shape.edges.length > 0 ? undefined : this.#wireframe(body.color) });
				this.#add(this.group, mesh, placement);
			}
		});
	}

	/** The surfaces, for finding what is under the pointer. */
	get faces(): readonly Object3D[] {
		return this.#faces.map(({ mesh }) => mesh);
	}

	/**
	 * A wireframe has no surfaces: only the edges, and the triangles of parts whose edges are
	 * not known. It always shows the edges.
	 */
	show({ edges, wireframe: isWireframe }: { edges: boolean; wireframe: boolean }): void {
		for (const { mesh, shaded, wireframe } of this.#faces) {
			mesh.material = isWireframe && wireframe ? wireframe : shaded;
			mesh.layers.set(isWireframe && !wireframe ? HIDDEN_LAYER : 0);
		}
		if (edges || isWireframe) {
			this.#edges ??= this.#createEdges();
			this.#line(undefined).color.set(isWireframe ? this.#colors.wire : this.#colors.edge);
		}
		if (this.#edges) {
			this.#edges.visible = edges || isWireframe;
		}
	}

	dispose(): void {
		this.#geometries.forEach((geometry) => geometry.dispose());
		this.#materials.forEach((material) => material.dispose());
		this.group.removeFromParent();
	}

	#forEachBody(create: (body: Body, shape: Shape, placement: Matrix4) => void): void {
		this.#model.bodies.forEach((body, i) => {
			const shape = this.#model.shapes[body.shape];
			const placement = this.#placements[i];
			if (shape && placement) {
				create(body, shape, placement);
			}
		});
	}

	#add(group: Group, object: Mesh, placement: Matrix4): void {
		object.matrixAutoUpdate = false;
		object.matrix.copy(placement);
		group.add(object);
	}

	#createEdges(): Group {
		const group = new Group();
		const geometries = this.#model.shapes.map((shape) => this.#edgeGeometries(shape));
		this.#forEachBody((body, _, placement) => {
			for (const [color, geometry] of geometries[body.shape] ?? []) {
				this.#add(group, new LineSegments2(geometry, this.#line(color)), placement);
			}
		});
		this.group.add(group);
		return group;
	}

	#faceGeometry(shape: Shape): BufferGeometry | undefined {
		if (shape.indices.length === 0) {
			return undefined;
		}
		const geometry = new BufferGeometry();
		this.#geometries.add(geometry);
		geometry.setAttribute('position', new BufferAttribute(shape.positions, 3));
		if (shape.normals) {
			geometry.setAttribute('normal', new BufferAttribute(shape.normals, 3));
		}
		geometry.setIndex(new BufferAttribute(shape.indices, 1));
		runsOf(shape.faces).forEach(({ first, last }, i) => {
			const start = shape.faces[first]?.firstTriangle ?? 0;
			const end = (shape.faces[last]?.firstTriangle ?? 0) + (shape.faces[last]?.triangleCount ?? 0);
			geometry.addGroup(start * 3, (end - start) * 3, i);
		});
		return geometry;
	}

	/** The edges by their colour. For a mesh, these are the lines where its triangles meet at an angle. */
	#edgeGeometries({ edges, positions, indices, linePositions }: Shape): Map<string | undefined, LineSegmentsGeometry> {
		const lines = new Map<string | undefined, Float32Array>();
		if (edges.length === 0) {
			const creases = creasesOf(positions, indices);
			const points = new Float32Array(creases.length * 3);
			creases.forEach((vertex, i) => copyPoint(positions, vertex, points, i));
			lines.set(undefined, points);
		}
		for (const color of new Set(edges.map((edge) => edge.color))) {
			const sameColor = edges.filter((edge) => edge.color === color);
			// An edge with n points has n - 1 pieces, and each piece has two ends.
			const points = new Float32Array(sameColor.reduce((sum, { pointCount }) => sum + (pointCount - 1) * 6, 0));
			let end = 0;
			for (const { firstPoint, pointCount } of sameColor) {
				for (let k = firstPoint; k < firstPoint + pointCount - 1; k++) {
					copyPoint(linePositions, k, points, end++);
					copyPoint(linePositions, k + 1, points, end++);
				}
			}
			lines.set(color, points);
		}
		const geometries = new Map<string | undefined, LineSegmentsGeometry>();
		for (const [color, points] of lines) {
			if (points.length > 0) {
				const geometry = new LineSegmentsGeometry().setPositions(points);
				this.#geometries.add(geometry);
				geometries.set(color, geometry);
			}
		}
		return geometries;
	}

	/** One material, or one for each run of faces with the same colour. Matches the groups of the geometry. */
	#surfaces(body: Body, shape: Shape): Material | Material[] {
		const runs = runsOf(shape.faces);
		return runs.length === 0 ? this.#surface(undefined, body, shape) : runs.map(({ first }) => this.#surface(shape.faces[first]?.color, body, shape));
	}

	#surface(faceColor: string | undefined, body: Body, shape: Shape): Material {
		const color = faceColor ?? body.color ?? this.#colors.surface;
		const opacity = body.opacity ?? 1;
		return this.#material(`surface ${color} ${opacity} ${!shape.normals}`, () => new MeshLambertMaterial({
			color,
			opacity,
			transparent: opacity < 1,
			depthWrite: opacity === 1,
			flatShading: !shape.normals,
			// Damaged meshes can be open or inside out. They should still be visible.
			side: DoubleSide,
			// Moves surfaces a little away from the viewer, so that edges are not half hidden by them.
			polygonOffset: true,
			polygonOffsetFactor: 1.5,
			polygonOffsetUnits: 1,
		}));
	}

	/** Lines have no direction that light could fall on, so they get one even colour. Faint, so that the outlines stand out. */
	#wireframe(color = this.#colors.wire): Material {
		return this.#material(`wireframe ${color}`, () => new MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.25 }));
	}

	/** Edges without their own colour share one material. `show` sets its colour. */
	#line(color: string | undefined): LineMaterial {
		return this.#material(`line ${color}`, () => new LineMaterial({ color: color ?? this.#colors.edge, linewidth: EDGE_WIDTH }));
	}

	#material<Type extends Material>(key: string, create: () => Type): Type {
		const material = this.#materials.get(key) ?? create();
		this.#materials.set(key, material);
		return material as Type;
	}
}

interface Surface {
	mesh: Mesh;
	shaded: Material | Material[];
	/** Shows the triangles. Missing if the edges are known, which say more. */
	wireframe: Material | undefined;
}

/** Objects in this layer are not drawn. A raycaster can still find them. */
export const HIDDEN_LAYER = 1;

/** Neighbouring items with the same colour. Empty if no item has a colour of its own. */
function runsOf(items: readonly { color?: string }[]): { first: number; last: number }[] {
	if (!items.some((item) => item.color !== undefined)) {
		return [];
	}
	const runs: { first: number; last: number }[] = [];
	items.forEach((item, i) => {
		const run = runs.at(-1);
		if (run && items[run.first]?.color === item.color) {
			run.last = i;
		} else {
			runs.push({ first: i, last: i });
		}
	});
	return runs;
}

function copyPoint(from: Float32Array, index: number, to: Float32Array, at: number): void {
	to[at * 3] = from[index * 3] as number;
	to[at * 3 + 1] = from[index * 3 + 1] as number;
	to[at * 3 + 2] = from[index * 3 + 2] as number;
}
