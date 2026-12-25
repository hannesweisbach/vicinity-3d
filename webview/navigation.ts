import { COMMANDS } from './commands.ts';
import type { Viewer } from './viewer.ts';

/** Degrees per pixel. Half a turn needs a drag of 450 pixels. */
const TURN = 0.4;

/** Lets the user move the camera with mouse, trackpad, touch and keyboard. */
export function addNavigation(viewer: Viewer, canvas: HTMLCanvasElement): void {
	const pointers = new Map<number, PointerEvent>();

	canvas.addEventListener('pointerdown', (event) => {
		pointers.set(event.pointerId, event);
		canvas.setPointerCapture(event.pointerId);
		canvas.focus({ preventScroll: true });
		// Stops the browser from scrolling with the middle button and from selecting text.
		event.preventDefault();
	});
	const release = (event: PointerEvent) => void pointers.delete(event.pointerId);
	canvas.addEventListener('pointerup', release);
	canvas.addEventListener('pointercancel', release);
	canvas.addEventListener('contextmenu', (event) => event.preventDefault());

	canvas.addEventListener('pointermove', (event) => {
		const last = pointers.get(event.pointerId);
		if (!last) {
			return;
		}
		const [dx, dy] = [event.clientX - last.clientX, event.clientY - last.clientY];
		const other = [...pointers.values()].find(({ pointerId }) => pointerId !== event.pointerId);
		pointers.set(event.pointerId, event);
		viewer.moveCamera((camera) => {
			if (other) {
				// Two fingers: their distance zooms, their middle moves.
				const distance = (point: PointerEvent) => Math.hypot(point.clientX - other.clientX, point.clientY - other.clientY) || 1;
				camera.zoom(distance(last) / distance(event));
				camera.pan(dx / 2 / canvas.clientHeight, -dy / 2 / canvas.clientHeight);
			} else if (event.buttons !== 1 || event.shiftKey) {
				camera.pan(dx / canvas.clientHeight, -dy / canvas.clientHeight);
			} else {
				camera.orbit(-dx * TURN, dy * TURN);
			}
		});
	});

	canvas.addEventListener('wheel', (event) => {
		event.preventDefault();
		// Mice report about 100 for each step, trackpads much smaller values, and some browsers count lines.
		const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1;
		// Two fingers that pinch on a trackpad arrive as small steps with the control key.
		const speed = event.ctrlKey ? 0.01 : 0.0015;
		const amount = Math.max(-1, Math.min(1, event.deltaY * lines * speed));
		viewer.zoomAt(Math.exp(amount), event.clientX, event.clientY);
	}, { passive: false });

	// On the whole page: after a file is opened, nothing in the viewer has the focus yet.
	document.addEventListener('keydown', (event) => {
		const isTyping = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]');
		if (isTyping || event.ctrlKey || event.metaKey || event.altKey) {
			return;
		}
		const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[event.key];
		const command = COMMANDS.find(({ key }) => key === event.key.toLowerCase());
		if (arrow) {
			const [x, y] = arrow;
			viewer.moveCamera((camera) => (event.shiftKey ? camera.pan(-x * 0.1, -y * 0.1) : camera.orbit(x * 15, y * 15)));
		} else if (event.key === '+' || event.key === '=' || event.key === '-') {
			viewer.moveCamera((camera) => camera.zoom(event.key === '-' ? 1.25 : 0.8));
		} else if (command) {
			command.run(viewer);
		} else {
			return;
		}
		event.preventDefault();
	});
}
