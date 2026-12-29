import type { Vector3 } from 'three';
import { COMMANDS } from './commands.ts';
import type { Viewer } from './viewer.ts';

/** Degrees per pixel. Half a turn needs a drag of 450 pixels. */
const TURN = 0.4;

/** Lets the user move the camera with mouse, trackpad, touch and keyboard. */
export function addNavigation(viewer: Viewer, canvas: HTMLCanvasElement): void {
	const pointers = new Map<number, PointerEvent>();
	/** The point of the model between two fingers. */
	let pinched: Vector3 | undefined;
	/**
	 * What the user does while a button or an arrow key is down. When the picture is moved, it is the point of
	 * the model that follows the pointer. Finding a point is slow in large models, so it stays the same until
	 * the user does something else.
	 */
	let action: Vector3 | 'turn' | undefined;

	const turn = (azimuth: number, elevation: number) => {
		if (action !== 'turn') {
			action = 'turn';
			viewer.startTurn();
		}
		viewer.moveCamera((camera) => camera.orbit(azimuth, elevation));
	};
	/** In parts of the height of the picture, with the place where the user has grabbed the model. */
	const move = (right: number, up: number, clientX: number, clientY: number) => {
		const point = typeof action === 'object' ? action : viewer.surfaceNear(clientX, clientY);
		action = point;
		viewer.moveCamera((camera) => camera.pan(right, up, point));
	};
	const zoom = (factor: number, clientX: number, clientY: number) => {
		action = undefined;
		viewer.zoomAt(factor, clientX, clientY);
	};

	canvas.addEventListener('pointerdown', (event) => {
		pointers.set(event.pointerId, event);
		action = undefined;
		const [first, second] = [...pointers.values()];
		pinched = first && second && viewer.pointUnder((first.clientX + second.clientX) / 2, (first.clientY + second.clientY) / 2);
		canvas.setPointerCapture(event.pointerId);
		canvas.focus({ preventScroll: true });
		// Stops the browser from scrolling with the middle button and from selecting text.
		event.preventDefault();
	});
	const release = (event: PointerEvent) => {
		pointers.delete(event.pointerId);
		action = undefined;
	};
	canvas.addEventListener('pointerup', release);
	canvas.addEventListener('pointercancel', release);
	canvas.addEventListener('lostpointercapture', release);
	canvas.addEventListener('contextmenu', (event) => event.preventDefault());

	canvas.addEventListener('pointermove', (event) => {
		const last = pointers.get(event.pointerId);
		if (!last) {
			return;
		}
		// The release of the button did not arrive here, for example because a dialog was in front.
		if (event.buttons === 0) {
			release(event);
			return;
		}
		const [dx, dy] = [event.clientX - last.clientX, event.clientY - last.clientY];
		const other = [...pointers.values()].find(({ pointerId }) => pointerId !== event.pointerId);
		pointers.set(event.pointerId, event);
		// The user can fold the viewer while the mouse button is down.
		if (canvas.clientHeight === 0) {
			return;
		}
		if (other) {
			// Two fingers: their distance zooms, their middle moves.
			const distance = (point: PointerEvent) => Math.hypot(point.clientX - other.clientX, point.clientY - other.clientY) || 1;
			viewer.moveCamera((camera) => {
				camera.zoom(distance(last) / distance(event), pinched);
				camera.pan(dx / 2 / canvas.clientHeight, -dy / 2 / canvas.clientHeight, pinched);
			});
		} else if (event.buttons !== 1 || event.shiftKey) {
			move(dx / canvas.clientHeight, -dy / canvas.clientHeight, last.clientX, last.clientY);
		} else {
			turn(-dx * TURN, dy * TURN);
		}
	});

	canvas.addEventListener('wheel', (event) => {
		event.preventDefault();
		// Mice report about 100 pixels for each step, trackpads much smaller values. Depending on the browser
		// and the settings of the mouse, it is also 3 lines or 1 page.
		const unit = { [WheelEvent.DOM_DELTA_LINE]: 33, [WheelEvent.DOM_DELTA_PAGE]: 100 }[event.deltaMode] ?? 1;
		// Two fingers that pinch on a trackpad arrive as small steps with the control key.
		const speed = event.ctrlKey ? 0.01 : 0.0015;
		const amount = Math.max(-1, Math.min(1, event.deltaY * unit * speed));
		zoom(Math.exp(amount), event.clientX, event.clientY);
	}, { passive: false });

	// On the whole page: after a file is opened, nothing in the viewer has the focus yet.
	document.addEventListener('keydown', (event) => {
		const isTyping = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]');
		if (isTyping || event.ctrlKey || event.metaKey || event.altKey) {
			return;
		}
		const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[event.key];
		const command = COMMANDS.find(({ key }) => key === event.key.toLowerCase());
		const { left, top, width, height } = canvas.getBoundingClientRect();
		const middle = [left + width / 2, top + height / 2] as const;
		if (!event.repeat) {
			action = undefined;
		}
		if (arrow) {
			const [x, y] = arrow;
			if (event.shiftKey) {
				move(-x * 0.1, -y * 0.1, ...middle);
			} else {
				turn(x * 15, y * 15);
			}
		} else if (event.key === '+' || event.key === '=' || event.key === '-') {
			zoom(event.key === '-' ? 1.25 : 0.8, ...middle);
		} else if (command) {
			command.run(viewer);
		} else {
			return;
		}
		event.preventDefault();
	});
}
