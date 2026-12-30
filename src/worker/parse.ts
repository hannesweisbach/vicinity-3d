// Runs in a process of its own: loads one model after the other, so that large files do not
// block VS Code, and a file that needs too much memory does not end it. `client.ts` starts it.
import { loadModel } from '../core/loadModel.ts';
import { ModelError } from '../core/parsers/input.ts';
import { pack } from './packing.ts';

/** The request is the path of the file. The last answer is `loaded` or `failed`. */
export type WorkerAnswer =
	| { type: 'progress'; text: string }
	/** A packed `LoadedModel`, so that `client.ts` notices if it cannot be unpacked. */
	| { type: 'loaded'; packed: Uint8Array }
	| { type: 'failed'; text: string; companionStates: Map<string, string>; isTemporary: boolean };

const answer = (message: WorkerAnswer) => process.send?.(message);

process.on('message', async (file: string) => {
	try {
		answer({ type: 'loaded', packed: pack(await loadModel(file, (text) => answer({ type: 'progress', text }))) });
	} catch (error) {
		const { message, companionStates, isTemporary } = error instanceof ModelError ? error : new ModelError(`The file cannot be read (${error}).`);
		answer({ type: 'failed', text: message, companionStates, isTemporary });
	}
});
