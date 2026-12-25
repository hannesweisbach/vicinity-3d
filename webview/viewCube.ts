import type { ViewName } from '../src/shared/messages.ts';
import type { OrbitCamera } from './orbitCamera.ts';

/** Turns the front side of the cube to the place of each side. In CSS, Y points down. */
const SIDES: Record<Exclude<ViewName, 'iso'>, string> = {
	front: '',
	right: 'rotateY(90deg)',
	back: 'rotateY(180deg)',
	left: 'rotateY(-90deg)',
	top: 'rotateX(90deg)',
	bottom: 'rotateX(-90deg)',
};

/** A small cube that turns with the camera. Its sides are buttons for the views. */
export class ViewCube {
	readonly element = document.createElement('div');
	readonly #cube = document.createElement('div');

	constructor(onSelect: (view: ViewName) => void) {
		this.element.className = 'view-cube';
		this.#cube.className = 'view-cube-body';
		for (const [view, turn] of Object.entries(SIDES)) {
			const side = document.createElement('button');
			side.type = 'button';
			side.textContent = `${view.charAt(0).toUpperCase()}${view.slice(1)}`;
			side.title = `View from the ${view}`;
			side.setAttribute('aria-label', side.title);
			// The same views are in the toolbar. Sides at the back would be confusing stops for the Tab key.
			side.tabIndex = -1;
			side.style.transform = `${turn} translateZ(var(--half))`;
			side.addEventListener('click', () => onSelect(view as ViewName));
			this.#cube.append(side);
		}
		this.element.append(this.#cube);
	}

	update({ azimuth, elevation }: OrbitCamera): void {
		this.#cube.style.transform = `rotateX(${-elevation}deg) rotateY(${-azimuth}deg)`;
	}
}
