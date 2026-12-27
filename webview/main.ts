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
/** A pressed button goes away soon. Without this, the focus would go with it. */
function request(type: 'reload' | 'stop'): void {
	app.querySelector('canvas')?.focus();
	host.postMessage({ type });
}

const notices = new Notices(document.querySelector('.notices') as HTMLElement, {
	onProblem: () => request('reload'),
	onProgress: () => request('stop'),
});
let viewer: Viewer | undefined;
/** Version of the model in the viewer. Missing until the first one could be drawn. */
let shown: string | undefined;

function save(): void {
	if (viewer) {
		host.setState({ camera: viewer.camera, options: viewer.options });
	}
}

function show(model: ModelDoc): void {
	viewer ??= new Viewer(app, save);
	viewer.setModel(model);
	const saved = shown === undefined && host.getState();
	if (saved) {
		// The camera also sets the projection.
		for (const name of ['grid', 'axes', 'edges', 'wireframe'] as const) {
			viewer.setOption(name, saved.options[name] ?? viewer.options[name]);
		}
		viewer.camera = saved.camera;
	}
}

window.addEventListener('message', ({ data: message }: MessageEvent<HostToWebview>) => {
	if (message.type === 'progress') {
		notices.showProgress(message.text, message.action);
	} else if (message.type === 'problem') {
		notices.showProblem(shown ? `${message.text} You still see the last good version.` : message.text, message.action);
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
