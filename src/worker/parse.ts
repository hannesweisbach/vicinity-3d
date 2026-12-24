// Runs in a worker thread: loads one model after the other, so that large files do not
// block VS Code. `client.ts` starts it.
import { parentPort } from 'node:worker_threads';
import type { LoadedModel } from '../core/loadModel.ts';
import { loadModel } from '../core/loadModel.ts';
import { transferables } from '../core/model.ts';
import { ModelError } from '../core/parsers/input.ts';

/** The request is the path of the file. The last answer is `loaded` or `failed`. */
export type WorkerAnswer =
	| { type: 'progress'; text: string }
	| ({ type: 'loaded' } & LoadedModel)
	| { type: 'failed'; text: string; companions: string[] };

const answer = (message: WorkerAnswer, transfer: ArrayBuffer[] = []) => parentPort?.postMessage(message, transfer);

parentPort?.on('message', async (file: string) => {
	try {
		const loaded = await loadModel(file, (text) => answer({ type: 'progress', text }));
		answer({ type: 'loaded', ...loaded }, transferables(loaded.model));
	} catch (error) {
		const { message, companions } = error instanceof ModelError ? error : new ModelError(`The file cannot be read (${error}).`);
		answer({ type: 'failed', text: message, companions });
	}
});
