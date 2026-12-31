import { Box3, MathUtils, Matrix4, OrthographicCamera, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import type { LineSegments } from 'three';
import type { ModelDoc, Vec3 } from '../src/core/model.ts';
import type { ViewName } from '../src/shared/messages.ts';
import type { Camera } from '../src/shared/notesFile.ts';
import { createToolbar } from './commands.ts';
import { axesEnds, axesStart, createAxes, createGrid, gridStep } from './guides.ts';
import { Lighting } from './lighting.ts';
import { ModelScene } from './modelScene.ts';
import { addNavigation } from './navigation.ts';
import { FIELD_OF_VIEW, OrbitCamera } from './orbitCamera.ts';
import { ViewCube } from './viewCube.ts';

export interface ViewerOptions {
	perspective: boolean;
	grid: boolean;
	axes: boolean;
	/** Of the faces. A wireframe always shows them. */
	edges: boolean;
	wireframe: boolean;
}

/**
 * Shows a model and lets the user move around it. It draws only when something changes.
 * It works in any page; the connection to VS Code is in `main.ts`.
 */
export class Viewer {
	readonly element: HTMLElement;
	readonly #canvas = document.createElement('canvas');
	readonly #status = document.createElement('p');
	readonly #axisLabels = ['X', 'Y', 'Z'].map((name) => {
		const label = document.createElement('span');
		label.className = `axis-label axis-${name.toLowerCase()}`;
		label.textContent = name;
		return label;
	});
	readonly #toolbar: ReturnType<typeof createToolbar>;
	readonly #cube: ViewCube;

	readonly #renderer: WebGLRenderer;
	readonly #scene = new Scene();
	readonly #lighting = new Lighting();
	readonly #cameras = { perspective: new PerspectiveCamera(FIELD_OF_VIEW), orthographic: new OrthographicCamera() };

	readonly #orbit = new OrbitCamera();
	#options: ViewerOptions = { perspective: true, grid: true, axes: true, edges: true, wireframe: false };
	#model: ModelDoc | undefined;
	#parts: ModelScene | undefined;
	#guides: { grid: LineSegments; axes: LineSegments } | undefined;
	/** Centre of the model in world coordinates. The scene is drawn relative to it. */
	readonly #origin = new Vector3();
	/** Boxes around everything that is drawn, relative to the origin of the scene. */
	#boxes = { model: new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1)), guides: [] as Box3[] };
	/** The page had no size yet when the model arrived. */
	#needsFit = false;
	#frame: number | undefined;
	readonly #onDraw: () => void;
	#anchor: { x: number; y: number; point: Vector3 } | undefined;

	/**
	 * Fails if the computer cannot draw 3D graphics.
	 *
	 * @param onDraw Is called after each picture of a model. `camera` and `options` can only have changed then.
	 */
	constructor(element: HTMLElement, onDraw: () => void = () => {}) {
		this.element = element;
		this.#onDraw = onDraw;
		this.#canvas.tabIndex = 0;
		this.#canvas.setAttribute('aria-label', '3D view. Arrow keys turn the model, plus and minus zoom.');
		this.#status.className = 'viewer-status';
		this.#renderer = new WebGLRenderer({ canvas: this.#canvas, antialias: true, alpha: true });
		this.#toolbar = createToolbar(this);
		this.#cube = new ViewCube((view) => this.setView(view));
		element.classList.add('viewer');
		element.replaceChildren(this.#canvas, ...this.#axisLabels, this.#toolbar.element, this.#cube.element, this.#status);
		this.#scene.add(this.#lighting.group);
		addNavigation(this, this.#canvas);
		// In pixels of the screen, which also change when the window moves to another screen.
		new ResizeObserver(() => this.#resize()).observe(this.#canvas, { box: 'device-pixel-content-box' });
		// The graphics card can lose its memory, for example when the computer sleeps.
		this.#canvas.addEventListener('webglcontextlost', () => this.#changed());
		this.#canvas.addEventListener('webglcontextrestored', () => this.#changed());
		this.#resize();
	}

	get options(): Readonly<ViewerOptions> {
		return this.#options;
	}

	/** Position and direction of the camera, to restore the same view later. That needs a model, which says where up is. */
	get camera(): Camera {
		return this.#orbit.toCamera();
	}

	set camera(camera: Camera) {
		this.#needsFit = false;
		this.moveCamera((orbit) => orbit.setCamera(camera));
		this.setOption('perspective', camera.projection === 'perspective');
	}

	/** Shows a model. The first one is shown as a whole; for a new version of it, the camera stays where it is. */
	setModel(model: ModelDoc): void {
		const { min, max } = model.bounds;
		const origin = new Vector3(...min).add(new Vector3(...max)).multiplyScalar(0.5);
		const foreground = getComputedStyle(this.element).color;
		// If this fails, the model before stays as it is.
		const parts = new ModelScene(model, origin, { surface: '#9fb0c3', edge: '#11161c', wire: foreground });
		parts.show(this.#options);
		const guides = { grid: createGrid(model.bounds, model.up, origin, foreground), axes: createAxes(model.bounds, origin) };

		const boxAround = (a: Vec3, b: Vec3) => new Box3().setFromPoints([new Vector3(...a), new Vector3(...b)]).translate(origin.clone().negate());
		const axes = axesEnds(model.bounds).map((end) => boxAround(axesStart(model.bounds), end));

		const isFirst = !this.#model;
		this.#clear();
		this.#boxes = { model: boxAround(min, max), guides: [new Box3().setFromObject(guides.grid), ...axes] };
		[this.#model, this.#parts, this.#guides] = [model, parts, guides];
		this.#origin.copy(origin);
		this.#orbit.setModel(model);
		this.#scene.add(parts.group, guides.grid, guides.axes);
		if (isFirst) {
			this.fit();
		}
		this.#changed();
	}

	setView(view: ViewName): void {
		this.#orbit.setView(view);
		this.fit();
	}

	/** Shows the whole model from the current direction. */
	fit(): void {
		const { clientWidth: width, clientHeight: height } = this.element;
		this.#needsFit = width === 0 || height === 0;
		if (this.#model && !this.#needsFit) {
			this.moveCamera((camera) => camera.fit(width / height));
		}
	}

	setOption(name: keyof ViewerOptions, value: boolean): void {
		this.#options = { ...this.#options, [name]: value };
		const projection = this.#options.perspective ? 'perspective' : 'orthographic';
		if (projection !== this.#orbit.projection) {
			const showsAll = this.#showsAll;
			// Both projections show the same at the depth of the target. So what is in the middle keeps its size.
			this.#orbit.aimAt(this.#pointInMiddle());
			this.#orbit.projection = projection;
			if (showsAll) {
				this.fit();
			}
		}
		this.#parts?.show(this.#options);
		this.#changed();
	}

	moveCamera(move: (camera: OrbitCamera) => void): void {
		move(this.#orbit);
		this.#anchor = undefined;
		this.requestRender();
	}

	get #showsAll(): boolean {
		return this.#hasSize && this.#orbit.showsAll(this.element.clientWidth / this.element.clientHeight);
	}

	/**
	 * To be called before the user turns the model. It turns around its middle. Close to it, that would
	 * bring the camera inside, or move what the user looks at out of the picture. Then it turns around
	 * what the user looks at.
	 */
	startTurn(): void {
		const isFar = this.#orbit.projection === 'perspective' ? this.#orbit.canTurnModel : this.#showsAll;
		const center = isFar ? this.#orbit.modelCenter : this.#pointInMiddle();
		this.moveCamera((camera) => camera.aimAt(center));
	}

	/** On the visible surface. If there is a hole, the box around the model has to do. */
	#pointInMiddle(): Vector3 {
		return this.#modelAt(0, 0) ?? this.#orbit.pointOnBox ?? this.#orbit.modelCenter;
	}

	/** Zooms towards the point of the model that is under the pointer. */
	zoomAt(factor: number, clientX: number, clientY: number): void {
		if (!this.#hasSize) {
			return;
		}
		if (this.#anchor?.x !== clientX || this.#anchor.y !== clientY) {
			// Slow in large models. The point stays the same until the pointer or the camera moves.
			this.#anchor = { x: clientX, y: clientY, point: this.pointUnder(clientX, clientY) };
		}
		this.#orbit.zoom(factor, this.#anchor.point);
		this.requestRender();
	}

	/** In world coordinates. Where nothing of the model is drawn, it is the point at the depth of the target. */
	pointUnder(clientX: number, clientY: number): Vector3 {
		const [x, y] = this.#placeOf(clientX, clientY);
		return this.#modelAt(x, y) ?? this.#orbit.pointAt(x, y, this.element.clientWidth / this.element.clientHeight);
	}

	/** The point whose depth counts when the user moves the picture at a place, also if there is a hole or nothing. */
	surfaceNear(clientX: number, clientY: number): Vector3 {
		// In parallel projection, everything moves equally far.
		return this.#orbit.projection === 'orthographic' ? this.#orbit.target.clone() : (this.#modelAt(...this.#placeOf(clientX, clientY)) ?? this.#orbit.nearestCorner);
	}

	/** From -1 to 1, to the right and upwards. */
	#placeOf(clientX: number, clientY: number): [x: number, y: number] {
		const { left, top, width, height } = this.#canvas.getBoundingClientRect();
		return [((clientX - left) / width) * 2 - 1, 1 - ((clientY - top) / height) * 2];
	}

	/** The point of the model that is drawn at x and y, both from -1 to 1. In world coordinates. */
	#modelAt(x: number, y: number): Vector3 | undefined {
		if (!this.#hasSize) {
			return undefined;
		}
		const { clientWidth: width, clientHeight: height } = this.element;
		const raycaster = new Raycaster();
		const camera = this.#placeCamera();
		raycaster.setFromCamera(new Vector2(x, y), camera);
		if (camera instanceof OrthographicCamera) {
			// A parallel projection also shows what is behind the place of the camera.
			raycaster.ray.origin.addScaledVector(raycaster.ray.direction, camera.near);
		}
		return this.#parts?.pointUnder(raycaster, width, height)?.add(this.#origin);
	}

	/** Draws once, as soon as the browser is ready. Calling it several times costs nothing. */
	requestRender(): void {
		this.#frame ??= requestAnimationFrame(() => this.render());
	}

	/** Draws at once. */
	render(): void {
		if (this.#frame !== undefined) {
			cancelAnimationFrame(this.#frame);
			this.#frame = undefined;
		}
		if (!this.#hasSize) {
			return;
		}
		if (this.#renderer.getPixelRatio() !== pixelRatio()) {
			this.#resize();
			return;
		}
		const camera = this.#placeCamera();
		this.#lighting.update(this.#orbit.axes);
		if (this.#guides) {
			this.#guides.grid.visible = this.#options.grid;
			this.#guides.axes.visible = this.#options.axes;
		}
		this.#renderer.render(this.#scene, camera);
		this.#cube.update(this.#orbit);
		this.#placeAxisLabels(camera);
		if (this.#model) {
			this.#onDraw();
		}
	}

	/** Not in a hidden tab, or while the user has folded the viewer. There is no place in the picture then. */
	get #hasSize(): boolean {
		return this.element.clientWidth > 0 && this.element.clientHeight > 0;
	}

	#changed(): void {
		this.#anchor = undefined;
		this.#toolbar.update();
		if (this.#renderer.getContext().isContextLost()) {
			this.#status.textContent = 'The graphics card has stopped. The picture comes back when it is available again.';
		} else {
			this.#status.textContent = this.#model ? this.#describe(this.#model) : '';
		}
		this.requestRender();
	}

	#describe({ bounds, units }: ModelDoc): string {
		const unit = units === 'unknown' ? '' : ` ${units}`;
		// Always with a decimal point, as in the source files. Local formats would make lists of numbers ambiguous.
		const number = (value: number) => String(Number(value.toPrecision(6)));
		const size = bounds.max.map((value, axis) => value - (bounds.min[axis] ?? 0));
		const parts = [`Size ${size.map(number).join(' × ')}${unit || ' (unit unknown)'}`];
		if (this.#options.grid) {
			parts.push(`Grid ${number(gridStep(bounds))}${unit}`);
		}
		const start = axesStart(bounds);
		if (this.#options.axes && start.some((value) => value !== 0)) {
			// As exact as the size. Far from zero, six digits would be metres.
			const decimals = MathUtils.clamp(5 - Math.floor(Math.log10(Math.max(...size) || 1)), 0, 20);
			parts.push(`Axes start at ${start.map((value) => Number(value.toFixed(decimals))).join(', ')}`);
		}
		return parts.join(' · ');
	}

	/** Puts the three.js camera where the user's camera is, relative to the origin of the scene. */
	#placeCamera(): PerspectiveCamera | OrthographicCamera {
		const { right, up, back } = this.#orbit.axes;
		const aspect = this.element.clientWidth / this.element.clientHeight;
		const camera = this.#cameras[this.#orbit.projection];
		camera.position.copy(this.#orbit.position).sub(this.#origin);
		camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, up, back));
		// Only the space around the model, so that the depth has as many digits as possible.
		const depth = camera.position.dot(back);
		const radius = this.#radius;
		if (camera instanceof PerspectiveCamera) {
			// `near` is a depth. At the corner of the picture, the depth is smaller than the distance.
			const corner = Math.tan(MathUtils.degToRad(FIELD_OF_VIEW / 2)) * Math.hypot(1, aspect);
			const gap = (this.#gapTo(camera.position) / Math.hypot(1, corner)) * 0.99;
			// Inside the bounds of the model, the gap is 0, and beside them it can be only a rounding error. With
			// smaller values than these, the depth has too few digits, and hidden sides become visible.
			camera.near = Math.max(depth - radius, gap, Math.min(this.#orbit.closest / 2, this.#orbit.distance / 20));
			camera.aspect = aspect;
		} else {
			camera.near = depth - radius;
			camera.top = this.#orbit.height / 2;
			camera.bottom = -camera.top;
			camera.right = camera.top * aspect;
			camera.left = -camera.right;
		}
		camera.far = Math.max(depth + radius, camera.near + radius);
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		return camera;
	}

	/** From the camera to what is drawn. 0 inside the box around the model, where a surface can be anywhere. */
	#gapTo(position: Vector3): number {
		const model = this.#boxes.model.distanceToPoint(position);
		const guides = Math.min(...this.#boxes.guides.map((box) => box.distanceToPoint(position)));
		// The camera can pass through the grid. Then thin layers of the model matter more than the last bit of a line.
		return Math.min(model, Math.max(guides, model / 100));
	}

	/** Of a ball around the origin of the scene that contains everything. */
	get #radius(): number {
		const { model, guides } = this.#boxes;
		return Math.max(...[model, ...guides].map(({ min, max }) => min.clone().negate().max(max).length())) * 1.01;
	}

	#placeAxisLabels(camera: PerspectiveCamera | OrthographicCamera): void {
		const { clientWidth, clientHeight } = this.element;
		const ends = this.#model && this.#options.axes ? axesEnds(this.#model.bounds) : [];
		this.#axisLabels.forEach((label, axis) => {
			const end = ends[axis];
			const place = end && new Vector3(...end).sub(this.#origin).project(camera);
			label.hidden = !place || Math.abs(place.x) > 1 || Math.abs(place.y) > 1 || Math.abs(place.z) > 1;
			if (place && !label.hidden) {
				label.style.transform = `translate(${((place.x + 1) / 2) * clientWidth}px, ${((1 - place.y) / 2) * clientHeight}px) translate(-50%, -50%)`;
			}
		});
	}

	#resize(): void {
		const { clientWidth, clientHeight } = this.element;
		if (clientWidth === 0 || clientHeight === 0) {
			return;
		}
		this.#renderer.setPixelRatio(pixelRatio());
		this.#renderer.setSize(clientWidth, clientHeight, false);
		this.#anchor = undefined;
		if (this.#needsFit) {
			this.fit();
		}
		// At once, because changing the size has emptied the picture.
		this.render();
	}

	#clear(): void {
		this.#parts?.dispose();
		for (const guide of this.#guides ? [this.#guides.grid, this.#guides.axes] : []) {
			guide.removeFromParent();
			for (const part of [guide, ...(guide.children as LineSegments[])]) {
				part.geometry.dispose();
				[part.material].flat().forEach((material) => material.dispose());
			}
		}
	}
}

/** Pixels of the picture for each pixel of the page. More than two cost time and cannot be seen. */
function pixelRatio(): number {
	return Math.min(window.devicePixelRatio, 2);
}
