import * as vscode from 'vscode';
import { ModelEditorProvider, VIEW_TYPE } from './editorProvider.ts';

export function activate(context: vscode.ExtensionContext): void {
	const provider = new ModelEditorProvider(context.extensionUri);
	context.subscriptions.push(vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider));
}
