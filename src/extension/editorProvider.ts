import { randomBytes } from 'node:crypto';
import { posix } from 'node:path';
import * as vscode from 'vscode';
import { formatOf } from '../shared/formats.ts';
import type { HostToWebview, WebviewToHost } from '../shared/messages.ts';
import { webviewHtml } from './html.ts';

/** Both view types share this provider. The second one keeps `.gltf` opening as text by default. */
export const VIEW_TYPES = ['vicinity3d.viewer', 'vicinity3d.viewerOptional'] as const;

class ModelDocument implements vscode.CustomDocument {
	readonly uri: vscode.Uri;

	constructor(uri: vscode.Uri) {
		this.uri = uri;
	}

	dispose(): void {}
}

export class ModelEditorProvider implements vscode.CustomReadonlyEditorProvider<ModelDocument> {
	readonly #extensionUri: vscode.Uri;

	constructor(extensionUri: vscode.Uri) {
		this.#extensionUri = extensionUri;
	}

	openCustomDocument(uri: vscode.Uri): ModelDocument {
		return new ModelDocument(uri);
	}

	async resolveCustomEditor(document: ModelDocument, panel: vscode.WebviewPanel): Promise<void> {
		const { webview } = panel;
		const assets = vscode.Uri.joinPath(this.#extensionUri, 'dist', 'webview');
		const name = posix.basename(document.uri.path);

		webview.options = { enableScripts: true, localResourceRoots: [assets] };
		webview.onDidReceiveMessage(async (message: WebviewToHost) => {
			if (message.type !== 'ready') {
				return;
			}
			// Placeholder until package 07 sends the model itself.
			const { size } = await vscode.workspace.fs.stat(document.uri);
			await webview.postMessage({ type: 'file', name, format: formatOf(name), size } satisfies HostToWebview);
		});
		webview.html = webviewHtml({
			cspSource: webview.cspSource,
			scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(assets, 'main.js')).toString(),
			styleUri: webview.asWebviewUri(vscode.Uri.joinPath(assets, 'style.css')).toString(),
			nonce: randomBytes(16).toString('base64url'),
			title: name,
		});
	}
}
