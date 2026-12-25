import { randomBytes } from 'node:crypto';
import { posix } from 'node:path';
import * as vscode from 'vscode';
import type { HostToWebview, WebviewToHost } from '../shared/messages.ts';
import { ModelLoader } from '../worker/client.ts';
import { webviewHtml } from './html.ts';
import type { ModelHostEnvironment } from './modelHost.ts';
import { ModelHost } from './modelHost.ts';

/** Both view types share this provider. The second one keeps `.gltf` opening as text by default. */
export const VIEW_TYPES = ['vicinity3d.viewer', 'vicinity3d.viewerOptional'] as const;

class ModelDocument implements vscode.CustomDocument {
	readonly uri: vscode.Uri;
	/** Missing if the model is not a file on disk, such as an older version from Git. */
	readonly host: ModelHost | undefined;

	constructor(uri: vscode.Uri, environment: ModelHostEnvironment) {
		this.uri = uri;
		this.host = uri.scheme === 'file' ? new ModelHost(uri.fsPath, environment) : undefined;
	}

	dispose(): void {
		this.host?.dispose();
	}
}

export class ModelEditorProvider implements vscode.CustomReadonlyEditorProvider<ModelDocument>, vscode.Disposable {
	readonly #extensionUri: vscode.Uri;
	readonly #loader: ModelLoader;
	readonly #panels = new Map<vscode.WebviewPanel, ModelDocument>();

	constructor(extensionUri: vscode.Uri) {
		this.#extensionUri = extensionUri;
		this.#loader = new ModelLoader(vscode.Uri.joinPath(extensionUri, 'dist', 'worker.mjs').fsPath);
	}

	dispose(): void {
		this.#loader.dispose();
	}

	/** Loads the model in the active editor again. */
	reload(): void {
		for (const [panel, { host }] of this.#panels) {
			if (panel.active) {
				host?.reload();
			}
		}
	}

	openCustomDocument(uri: vscode.Uri): ModelDocument {
		return new ModelDocument(uri, {
			load: (file, options) => this.#loader.load(file, options),
			reloadDelay: () => vscode.workspace.getConfiguration('vicinity3d', uri).get('reloadDelay', 300),
		});
	}

	resolveCustomEditor(document: ModelDocument, panel: vscode.WebviewPanel): void {
		const { webview } = panel;
		const { host } = document;
		const assets = vscode.Uri.joinPath(this.#extensionUri, 'dist', 'webview');
		const send = (message: HostToWebview) => void webview.postMessage(message);
		let unsubscribe = () => {};
		this.#panels.set(panel, document);
		// VS Code ends the page of a hidden tab. When the tab is shown again, a new page says `ready`.
		panel.onDidChangeViewState(() => panel.visible || unsubscribe());
		panel.onDidDispose(() => {
			this.#panels.delete(panel);
			unsubscribe();
		});

		webview.options = { enableScripts: true, localResourceRoots: [assets] };
		webview.onDidReceiveMessage((message: WebviewToHost) => {
			if (message.type === 'reload') {
				host?.reload();
			} else if (message.type === 'ready' && host) {
				unsubscribe();
				unsubscribe = host.subscribe(send);
			} else if (message.type === 'ready') {
				send({ type: 'problem', text: `Only files on disk can be shown, and this one comes from “${document.uri.scheme}”.` });
			}
		});
		webview.html = webviewHtml({
			cspSource: webview.cspSource,
			scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(assets, 'main.js')).toString(),
			styleUri: webview.asWebviewUri(vscode.Uri.joinPath(assets, 'style.css')).toString(),
			nonce: randomBytes(16).toString('base64url'),
			title: posix.basename(document.uri.path),
		});
	}
}
