import * as vscode from 'vscode';
import { ModelEditorProvider, VIEW_TYPES } from './editorProvider.ts';

export function activate(context: vscode.ExtensionContext): void {
	const provider = new ModelEditorProvider(context.extensionUri);
	for (const viewType of VIEW_TYPES) {
		context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider));
	}
}
