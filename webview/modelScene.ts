import type { Material, Object3D, Vector3 } from 'three';
import { BufferAttribute, BufferGeometry, DoubleSide, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial } from 'three';
import type { Body, ModelDoc, Shape } from '../src/core/model.ts';

export interface SceneColors {
	/** Of parts that have no colour of their own. */
	surface: string;
	edge: string;
}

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

	constructor(model: ModelDoc, origin: Vector3, colors: SceneColors) {
		this.#colors = colors;
		const shapes = model.shapes.map((shape) => ({ faces: this.#faceGeometry(shape), edges: this.#edgeGeometry(shape) }));
		for (const body of model.bodies) {
			const shape = model.shapes[body.shape];
			const geometry = shapes[body.shape];
			if (!shape || !geometry) {
				continue;
			}
			const placement = new Matrix4().fromArray(body.placement).premultiply(new Matrix4().makeTranslation(origin.clone().negate()));
			if (geometry.faces) {
				const mesh = new Mesh(geometry.faces, this.#perRun(shape.faces, (color) => this.#surface(color, body, shape)));
				this.#faces.push({ mesh, shaded: mesh.material, wireframe: geometry.edges ? undefined : this.#wireframe(body.color) });
				this.#add(mesh, placement);
			}
			if (geometry.edges) {
				this.#add(new LineSegments(geometry.edges, this.#perRun(shape.edges, (color) => this.#line(color))), placement);
			}
		}
	}

	/** The surfaces, for finding what is under the pointer. */
	get faces(): readonly Object3D[] {
		return this.#faces.map(({ mesh }) => mesh);
	}

	/** Without surfaces: only the edges, or the triangles of parts whose edges are not known. */
	setWireframe(isOn: boolean): void {
		for (const { mesh, shaded, wireframe } of this.#faces) {
			mesh.material = isOn && wireframe ? wireframe : shaded;
			mesh.layers.set(isOn && !wireframe ? HIDDEN_LAYER : 0);
		}
	}

	dispose(): void {
		this.#geometries.forEach((geometry) => geometry.dispose());
		this.#materials.forEach((material) => material.dispose());
		this.group.removeFromParent();
	}

	#add(object: Mesh | LineSegments, placement: Matrix4): void {
		object.matrixAutoUpdate = false;
		object.matrix.copy(placement);
		this.group.add(object);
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

	#edgeGeometry(shape: Shape): BufferGeometry | undefined {
		if (shape.edges.length === 0) {
			return undefined;
		}
		const geometry = new BufferGeometry();
		this.#geometries.add(geometry);
		geometry.setAttribute('position', new BufferAttribute(shape.linePositions, 3));
		// An edge with n points has n - 1 pieces.
		const starts: number[] = [];
		let length = 0;
		for (const { pointCount } of shape.edges) {
			starts.push(length);
			length += (pointCount - 1) * 2;
		}
		const indices = new Uint32Array(length);
		shape.edges.forEach(({ firstPoint, pointCount }, i) => {
			for (let k = 0; k < pointCount - 1; k++) {
				indices.set([firstPoint + k, firstPoint + k + 1], (starts[i] ?? 0) + k * 2);
			}
		});
		geometry.setIndex(new BufferAttribute(indices, 1));
		runsOf(shape.edges).forEach(({ first, last }, i) => {
			const end = starts[last + 1] ?? indices.length;
			geometry.addGroup(starts[first] ?? 0, end - (starts[first] ?? 0), i);
		});
		return geometry;
	}

	/** One material, or one for each run of items with the same colour. Matches the groups of the geometry. */
	#perRun(items: readonly { color?: string }[], create: (color: string | undefined) => Material): Material | Material[] {
		const runs = runsOf(items);
		return runs.length === 0 ? create(undefined) : runs.map(({ first }) => create(items[first]?.color));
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
			polygonOffsetFactor: 1,
			polygonOffsetUnits: 1,
		}));
	}

	/** Lines have no direction that light could fall on, so they get one even colour. */
	#wireframe(color = this.#colors.edge): Material {
		return this.#material(`wireframe ${color}`, () => new MeshBasicMaterial({ color, wireframe: true }));
	}

	#line(color = this.#colors.edge): Material {
		return this.#material(`line ${color}`, () => new LineBasicMaterial({ color }));
	}

	#material(key: string, create: () => Material): Material {
		const material = this.#materials.get(key) ?? create();
		this.#materials.set(key, material);
		return material;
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
