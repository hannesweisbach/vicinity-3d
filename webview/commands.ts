import type { ViewName } from '../src/shared/messages.ts';
import type { Viewer } from './viewer.ts';

/** Everything the user can do with a button or a key. Toolbar and keyboard use the same list. */
export interface Command {
	label: string;
	/** For the tooltip, without the key. */
	title: string;
	/** `KeyboardEvent.key`, in lower case. */
	key: string;
	group: 'view' | 'camera' | 'show';
	run(viewer: Viewer): void;
	/** Only for switches. */
	isOn?(viewer: Viewer): boolean;
}

function view(name: ViewName, label: string, key: string): Command {
	const title = name === 'iso' ? 'View from the front, right and top at once' : `View from the ${name}`;
	return { label, title, key, group: 'view', run: (viewer) => viewer.setView(name) };
}

function toggle(name: 'grid' | 'axes' | 'edges' | 'wireframe', label: string, title: string, key: string): Command {
	return {
		label,
		title,
		key,
		group: 'show',
		run: (viewer) => viewer.setOption(name, !viewer.options[name]),
		isOn: (viewer) => viewer.options[name],
	};
}

export const COMMANDS: readonly Command[] = [
	view('iso', 'Iso', '1'),
	view('top', 'Top', '2'),
	view('bottom', 'Bottom', '3'),
	view('front', 'Front', '4'),
	view('back', 'Back', '5'),
	view('left', 'Left', '6'),
	view('right', 'Right', '7'),
	{ label: 'Fit', title: 'Show the whole model', key: 'f', group: 'camera', run: (viewer) => viewer.fit() },
	{
		label: 'Perspective',
		title: 'Distant parts look smaller. Switch off for parallel projection',
		key: 'p',
		group: 'camera',
		run: (viewer) => viewer.setOption('perspective', !viewer.options.perspective),
		isOn: (viewer) => viewer.options.perspective,
	},
	toggle('grid', 'Grid', 'Grid below the model', 'g'),
	toggle('axes', 'Axes', 'X, Y and Z axis', 'a'),
	toggle('edges', 'Edges', 'Outlines of the faces', 'e'),
	toggle('wireframe', 'Wireframe', 'Edges without surfaces', 'w'),
];

export function createToolbar(viewer: Viewer): { element: HTMLElement; update(): void } {
	const element = document.createElement('div');
	element.className = 'toolbar';
	element.setAttribute('role', 'toolbar');
	element.setAttribute('aria-label', 'View');
	const switches: (() => void)[] = [];
	for (const name of ['view', 'camera', 'show'] as const) {
		const group = document.createElement('div');
		group.className = 'toolbar-group';
		for (const command of COMMANDS.filter((entry) => entry.group === name)) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = command.label;
			button.title = `${command.title} (${command.key.toUpperCase()})`;
			button.setAttribute('aria-keyshortcuts', command.key.toUpperCase());
			button.addEventListener('click', () => command.run(viewer));
			if (command.isOn) {
				switches.push(() => button.setAttribute('aria-pressed', String(command.isOn?.(viewer))));
			}
			group.append(button);
		}
		element.append(group);
	}
	const update = () => switches.forEach((refresh) => refresh());
	update();
	return { element, update };
}
