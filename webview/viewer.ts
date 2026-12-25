import { DirectionalLight, HemisphereLight, Matrix4, OrthographicCamera, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import type { LineSegments } from 'three';
import type { ModelDoc } from '../src/core/model.ts';
import type { ViewName } from '../src/shared/messages.ts';
import type { Camera } from '../src/shared/notesFile.ts';
import { createToolbar } from './commands.ts';
import { axesEnds, axesStart, createAxes, createGrid, gridStep } from './guides.ts';
import { HIDDEN_LAYER, ModelScene } from './modelScene.ts';
import { addNavigation } from './navigation.ts';
import { FIELD_OF_VIEW, OrbitCamera } from './orbitCamera.ts';
import { ViewCube } from './viewCube.ts';

export interface ViewerOptions {
	perspective: boolean;
	grid: boolean;
	axes: boolean;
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
	readonly #light = new DirectionalLight('#ffffff', 2.4);
	readonly #skyLight = new HemisphereLight('#ffffff', '#8a8f98', 1.3);
	readonly #cameras = { perspective: new PerspectiveCamera(FIELD_OF_VIEW), orthographic: new OrthographicCamera() };

	readonly #orbit = new OrbitCamera();
	#options: ViewerOptions = { perspective: true, grid: true, axes: true, wireframe: false };
	#model: ModelDoc | undefined;
	#parts: ModelScene | undefined;
	#guides: { grid: LineSegments; axes: LineSegments } | undefined;
	/** Centre of the model in world coordinates. The scene is drawn relative to it. */
	readonly #origin = new Vector3();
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
		this.#scene.add(this.#light, this.#skyLight);
		addNavigation(this, this.#canvas);
		new ResizeObserver(() => this.#resize()).observe(element);
		// The graphics card can lose its memory, for example when the computer sleeps.
		this.#canvas.addEventListener('webglcontextlost', () => {
			this.#status.textContent = 'The graphics card has stopped. The picture comes back when it is available again.';
		});
		this.#canvas.addEventListener('webglcontextrestored', () => this.#changed());
		this.#resize();
	}

	get options(): Readonly<ViewerOptions> {
		return this.#options;
	}

	/** Position and direction of the camera, to restore the same view later. */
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
		const isFirst = !this.#model;
		this.#clear();
		this.#model = model;
		this.#orbit.setUpAxis(model.up);
		const { min, max } = model.bounds;
		this.#origin.set(...min).add(new Vector3(...max)).multiplyScalar(0.5);
		const foreground = getComputedStyle(this.element).color;
		this.#parts = new ModelScene(model, this.#origin, { surface: '#9fb0c3', edge: foreground });
		this.#parts.setWireframe(this.#options.wireframe);
		this.#guides = { grid: createGrid(model.bounds, model.up, this.#origin, foreground), axes: createAxes(model.bounds, this.#origin) };
		this.#scene.add(this.#parts.group, this.#guides.grid, this.#guides.axes);
		this.#skyLight.position.set(0, model.up === '+Y' ? 1 : 0, model.up === '+Z' ? 1 : 0);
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
			this.moveCamera((camera) => camera.fit((this.#model as ModelDoc).bounds, width / height));
		}
	}

	setOption(name: keyof ViewerOptions, value: boolean): void {
		this.#options = { ...this.#options, [name]: value };
		this.#orbit.projection = this.#options.perspective ? 'perspective' : 'orthographic';
		this.#parts?.setWireframe(this.#options.wireframe);
		this.#changed();
	}

	moveCamera(move: (camera: OrbitCamera) => void): void {
		move(this.#orbit);
		this.#anchor = undefined;
		this.requestRender();
	}

	/** Zooms towards the point of the model that is under the pointer. */
	zoomAt(factor: number, clientX: number, clientY: number): void {
		if (this.#anchor?.x !== clientX || this.#anchor.y !== clientY) {
			// Slow in large models. The point stays the same until the pointer or the camera moves.
			this.#anchor = { x: clientX, y: clientY, point: this.#pointUnder(clientX, clientY) };
		}
		this.#orbit.zoom(factor, this.#anchor.point);
		this.requestRender();
	}

	/** In world coordinates. Beside the model, it is the point at the depth of the target. */
	#pointUnder(clientX: number, clientY: number): Vector3 {
		const { left, top, width, height } = this.#canvas.getBoundingClientRect();
		const [x, y] = [((clientX - left) / width) * 2 - 1, 1 - ((clientY - top) / height) * 2];
		const raycaster = new Raycaster();
		raycaster.layers.enable(HIDDEN_LAYER);
		raycaster.setFromCamera(new Vector2(x, y), this.#placeCamera());
		const [hit] = raycaster.intersectObjects([...(this.#parts?.faces ?? [])], false);
		return hit ? hit.point.add(this.#origin) : this.#orbit.pointAt(x, y, width / height);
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
		if (this.element.clientWidth === 0 || this.element.clientHeight === 0) {
			return;
		}
		const camera = this.#placeCamera();
		const { right, up, back } = this.#orbit.axes;
		// The light comes from the upper left, behind the viewer.
		this.#light.position.copy(back).addScaledVector(up, 0.6).addScaledVector(right, -0.4);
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

	#changed(): void {
		this.#toolbar.update();
		this.#status.textContent = this.#model ? this.#describe(this.#model) : '';
		this.requestRender();
	}

	#describe({ bounds, units }: ModelDoc): string {
		const unit = units === 'unknown' ? '' : ` ${units}`;
		// Always with a decimal point, as in the source files. Local formats would make lists of numbers ambiguous.
		const number = (value: number) => String(Number(value.toPrecision(6)));
		const size = bounds.max.map((value, axis) => number(value - (bounds.min[axis] ?? 0)));
		const parts = [`Size ${size.join(' × ')}${unit || ' (unit unknown)'}`];
		if (this.#options.grid) {
			parts.push(`Grid ${number(gridStep(bounds))}${unit}`);
		}
		const start = axesStart(bounds);
		if (this.#options.axes && start.some((value) => value !== 0)) {
			parts.push(`Axes start at ${start.map(number).join(', ')}`);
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
		const radius = this.#radius();
		camera.far = Math.max(depth + radius, 1e-9);
		if (camera instanceof PerspectiveCamera) {
			camera.near = Math.max(depth - radius, camera.far * 1e-4);
			camera.aspect = aspect;
		} else {
			camera.near = depth - radius;
			camera.top = this.#orbit.height / 2;
			camera.bottom = -camera.top;
			camera.right = camera.top * aspect;
			camera.left = -camera.right;
		}
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		return camera;
	}

	/** Of a ball around the origin of the scene that contains the model, the grid and the axes. */
	#radius(): number {
		if (!this.#model) {
			return 1;
		}
		const { bounds } = this.#model;
		const points = [...axesEnds(bounds), axesStart(bounds)].map((point) => new Vector3(...point).distanceTo(this.#origin));
		return Math.max(new Vector3(...bounds.min).distanceTo(this.#origin) + gridStep(bounds) * 5, ...points) * 1.01;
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
		this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		this.#renderer.setSize(clientWidth, clientHeight, false);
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
		this.#anchor = undefined;
	}
}
