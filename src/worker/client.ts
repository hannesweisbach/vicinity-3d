import { Worker } from 'node:worker_threads';
import type { LoadedModel } from '../core/loadModel.ts';
import { ModelError } from '../core/parsers/input.ts';
import type { WorkerAnswer } from './parse.ts';

export interface LoadOptions {
	/** Stops the work at once. The promise is then rejected with the reason of the signal. */
	signal?: AbortSignal;
	onProgress?: (text: string) => void;
}

/**
 * Loads models in worker threads, one file per thread at a time. One idle thread is kept,
 * because loading the STEP kernel again for every file would be slow.
 */
export class ModelLoader {
	readonly #script: string | URL;
	#idle: Worker | undefined;
	readonly #busy = new Set<Worker>();
	#isDisposed = false;

	/** @param script The bundled `src/worker/parse.ts`, which is `dist/worker.mjs` in the extension. */
	constructor(script: string | URL) {
		this.#script = script;
	}

	/** Every failure is a `ModelError` with a message for the user, unless the signal stops the work. */
	load(file: string, { signal, onProgress }: LoadOptions = {}): Promise<LoadedModel> {
		if (this.#isDisposed || signal?.aborted) {
			return Promise.reject(signal?.reason ?? new ModelError('The viewer is closed.'));
		}
		const worker = this.#takeWorker();
		return new Promise<LoadedModel>((resolve, reject) => {
			const finish = (isHealthy: boolean) => {
				worker.off('message', onMessage).off('messageerror', onMessageError).off('error', onError).off('exit', onExit);
				signal?.removeEventListener('abort', onAbort);
				this.#release(worker, isHealthy);
			};
			const fail = (reason: unknown) => {
				finish(false);
				reject(reason);
			};
			const onAbort = () => fail(signal?.reason);
			const onExit = () => fail(new ModelError('Reading the file was stopped.'));
			const onError = (error: Error & { code?: string }) =>
				fail(new ModelError(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'There is not enough memory for this model.' : `The file cannot be read (${error.message}).`, { cause: error }));
			// Without this, an answer that cannot be decoded would never arrive, and the viewer would wait forever.
			const onMessageError = (error: Error) =>
				fail(new ModelError(`The file was read, but the model cannot be passed on (${error.message}). Its parts may be nested too deeply.`, { cause: error }));
			const onMessage = (message: WorkerAnswer) => {
				if (message.type === 'progress') {
					onProgress?.(message.text);
					return;
				}
				finish(true);
				if (message.type === 'loaded') {
					resolve({ model: message.model, sha256: message.sha256 });
				} else {
					reject(Object.assign(new ModelError(message.text), { companions: message.companions }));
				}
			};
			worker.on('message', onMessage).on('messageerror', onMessageError).on('error', onError).on('exit', onExit);
			signal?.addEventListener('abort', onAbort);
			worker.postMessage(file);
		});
	}

	/** Stops all work. Files that are still loading fail. */
	dispose(): void {
		this.#isDisposed = true;
		[...this.#busy, ...(this.#idle ? [this.#idle] : [])].forEach((worker) => void worker.terminate());
		this.#idle = undefined;
	}

	#takeWorker(): Worker {
		const worker = this.#idle ?? this.#startWorker();
		this.#idle = undefined;
		this.#busy.add(worker);
		worker.ref();
		return worker;
	}

	#startWorker(): Worker {
		const worker = new Worker(this.#script);
		// Without a listener, an error in an idle worker would end the whole process.
		worker.on('error', () => {});
		worker.on('exit', () => {
			if (this.#idle === worker) {
				this.#idle = undefined;
			}
		});
		return worker;
	}

	#release(worker: Worker, isHealthy: boolean): void {
		this.#busy.delete(worker);
		if (isHealthy && !this.#idle && !this.#isDisposed) {
			this.#idle = worker;
			// An idle worker must not keep the process alive.
			worker.unref();
		} else {
			void worker.terminate();
		}
	}
}
