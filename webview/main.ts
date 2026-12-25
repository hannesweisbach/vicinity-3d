// The page of an editor tab. It connects the viewer to the extension.
import type { ModelDoc } from '../src/core/model.ts';
import type { HostToWebview, WebviewToHost } from '../src/shared/messages.ts';
import type { Camera } from '../src/shared/notesFile.ts';
import { Notices } from './notices.ts';
import type { ViewerOptions } from './viewer.ts';
import { Viewer } from './viewer.ts';

/** VS Code keeps this while the tab is hidden, and after a restart. */
interface SavedState {
	camera: Camera;
	/** Options that were added later are missing in the state of an older version. */
	options: Partial<ViewerOptions>;
}

declare function acquireVsCodeApi(): {
	postMessage(message: WebviewToHost): void;
	getState(): SavedState | undefined;
	setState(state: SavedState): void;
};

const host = acquireVsCodeApi();
const app = document.querySelector('#app') as HTMLElement;
const notices = new Notices(document.querySelector('.notices') as HTMLElement, () => host.postMessage({ type: 'reload' }));
let viewer: Viewer | undefined;
let shown: string | undefined;

function show(model: ModelDoc): void {
	if (viewer) {
		viewer.setModel(model);
		return;
	}
	const saved = host.getState();
	const created = new Viewer(app, () => host.setState({ camera: created.camera, options: created.options }));
	viewer = created;
	viewer.setModel(model);
	if (saved) {
		for (const name of ['perspective', 'grid', 'axes', 'edges', 'wireframe'] as const) {
			viewer.setOption(name, saved.options[name] ?? viewer.options[name]);
		}
		viewer.camera = saved.camera;
	}
}

window.addEventListener('message', ({ data: message }: MessageEvent<HostToWebview>) => {
	if (message.type === 'progress') {
		notices.showProgress(message.text);
	} else if (message.type === 'problem') {
		notices.showProblem(viewer ? `${message.text} You still see the last good version.` : message.text, message.action);
	} else if (message.type === 'model') {
		try {
			if (message.sha256 !== shown) {
				show(message.model);
				shown = message.sha256;
			}
			notices.showWarnings(message.model.warnings);
		} catch (error) {
			notices.showProblem(viewer ? `The model cannot be drawn (${error}).` : `This computer cannot draw 3D graphics (${error}).`);
		}
	}
});

host.postMessage({ type: 'ready' });
