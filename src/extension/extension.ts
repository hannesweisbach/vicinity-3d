import * as vscode from 'vscode';
import { ModelEditorProvider, VIEW_TYPES } from './editorProvider.ts';

export function activate(context: vscode.ExtensionContext): void {
	const provider = new ModelEditorProvider(context.extensionUri);
	context.subscriptions.push(provider, vscode.commands.registerCommand('vicinity3d.reload', () => provider.reload()));
	for (const viewType of VIEW_TYPES) {
		context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider, { supportsMultipleEditorsPerDocument: true }));
	}
}
