// Messages between the parts of the extension. Host ↔ webview use `postMessage`. The MCP
// server and the host talk through a local socket, one JSON object per line.
import type { ModelDoc, Vec3 } from '../core/model.ts';
import type { Camera, NotesChange, NotesFile } from './notesFile.ts';

export type ViewName = 'iso' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

/** Something an agent points at. Either a `ref` or a point. */
export type Highlight = ({ ref: string } | { point: Vec3; radius: number }) & { label?: string };

export interface ScreenshotOptions {
	/** A named view shows the whole model. Without a view, the image shows what the user sees. */
	view?: ViewName | Camera;
	/** Shown in addition to what is highlighted already, and only in this image. */
	highlights?: Highlight[];
	/** Size of the image in pixels. */
	width: number;
	height: number;
}

export type HostToWebview =
	/** The model is still loading; `text` says what is happening. Removes a `problem`. `action` is the label of a button that sends `stop`. */
	| { type: 'progress'; text: string; action?: string }
	/** A new model, or a new version of it. Ends `progress` and removes a `problem`. */
	| { type: 'model'; model: ModelDoc; sha256: string }
	/** Loading failed, or needs the user's agreement. Ends `progress`. The last good model stays visible. */
	| {
			type: 'problem';
			text: string;
			/** Label of a button that sends `reload`. Without it, there is nothing the user could do here. */
			action?: string;
	  }
	/** All notes for this model, after every change. `notes` is missing if there is no file yet or it is damaged. */
	| { type: 'notes'; notes?: NotesFile; problem?: string }
	/** What the agent points at. Replaces the previous highlights; an empty list removes them. */
	| { type: 'highlights'; highlights: Highlight[] }
	| { type: 'takeScreenshot'; id: number; options: ScreenshotOptions };

export type WebviewToHost =
	/** The webview can receive messages. It sends this again after it was hidden and rebuilt. */
	| { type: 'ready' }
	/** The user wants to load the file now, even if it is very large. After a problem, this also agrees to what its button offers. */
	| { type: 'reload' }
	/** The user does not want to wait for the model any longer. */
	| { type: 'stop' }
	| { type: 'changeNotes'; change: NotesChange }
	/** The user removed the agent's highlights. */
	| { type: 'dismissHighlights' }
	/** The answer to `takeScreenshot` with the same `id`. */
	| { type: 'screenshot'; id: number; result: { png: Uint8Array } | { problem: string } };

/**
 * What an agent can ask of an open viewer, by method. `file` is an absolute path. `sha256`
 * is the version of the model that the `ref` values belong to; needed if there are any.
 */
export interface ViewerCalls {
	/** Opens the model, or brings its tab to the front. */
	openModel: { params: { file: string }; result: { sha256: string } };
	/** The image is a PNG in base64. */
	screenshot: { params: { file: string; sha256?: string; options: ScreenshotOptions }; result: { png: string } };
	/** Replaces the previous highlights; an empty list removes them. */
	highlight: { params: { file: string; sha256?: string; highlights: Highlight[] }; result: Record<string, never> };
}

export type ViewerMethod = keyof ViewerCalls;

export type ViewerRequest = {
	[Method in ViewerMethod]: { id: number; method: Method; params: ViewerCalls[Method]['params'] };
}[ViewerMethod];

export type ViewerResponse<Method extends ViewerMethod = ViewerMethod> =
	| { id: number; result: ViewerCalls[Method]['result'] }
	| { id: number; error: ViewerError };

export interface ViewerError {
	/**
	 * `notOpen`: this window does not show the file; another one may.
	 * `outdated`: the viewer shows another version than the `sha256` of the request, so
	 * its `ref` values do not fit.
	 */
	reason: 'notOpen' | 'outdated' | 'failed';
	text: string;
}
