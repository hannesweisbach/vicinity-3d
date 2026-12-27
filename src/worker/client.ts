import type { ChildProcess } from 'node:child_process';
import { fork } from 'node:child_process';
import type { LoadedModel } from '../core/loadModel.ts';
import { ModelError } from '../core/parsers/input.ts';
import { unpack } from './packing.ts';
import type { WorkerAnswer } from './parse.ts';

export interface LoadOptions {
	/** Stops the work at once. The promise is then rejected with the reason of the signal. */
	signal?: AbortSignal;
	onProgress?: (text: string) => void;
	/** In MB. A file that needs more fails with a `MemoryError`. */
	memoryLimit?: number;
}

/** In MB. Enough for several million triangles in any format. */
export const MEMORY_LIMIT = 2048;

/** In MB. The JavaScript in VS Code can never use more than this in one process. */
export const LARGEST_MEMORY_LIMIT = 4096;

/**
 * V8 writes such a line before it ends its process. Nobody should wait for the end: the system may
 * first write a crash report, which can take many seconds.
 */
const LAST_WORDS = /^(FATAL ERROR: |# Fatal ).*\n/m;

/** In ms. Long enough for a file that is written several times in a row. */
const IDLE_TIME = 30_000;

/** The file may be readable with a higher `memoryLimit`. */
export class MemoryError extends ModelError {}

interface Worker {
	process: ChildProcess;
	memoryLimit: number;
}

/**
 * Loads models in other processes, one file per process at a time. One idle process is kept
 * for a while, because loading the STEP kernel again for every file would be slow. Not for longer,
 * because it never gives back all the memory that a large file needed.
 *
 * Threads would be simpler, but if a file needs too much memory, a thread can end the whole
 * process. That would be all extensions of VS Code.
 */
export class ModelLoader {
	readonly #script: string | URL;
	readonly #idleTime: number;
	#idle: Worker | undefined;
	#idleTimer: NodeJS.Timeout | undefined;
	readonly #busy = new Set<Worker>();
	#isDisposed = false;
	/** A process that is reading does not notice that this one has ended, until the file is read. An idle one does. */
	readonly #onExit = () => this.dispose();

	/** @param script The bundled `src/worker/parse.ts`, which is `dist/worker.mjs` in the extension. */
	constructor(script: string | URL, idleTime = IDLE_TIME) {
		this.#script = script;
		this.#idleTime = idleTime;
	}

	/** Every failure is a `ModelError` with a message for the user, unless the signal stops the work. */
	load(file: string, { signal, onProgress, memoryLimit = MEMORY_LIMIT }: LoadOptions = {}): Promise<LoadedModel> {
		if (this.#isDisposed || signal?.aborted) {
			return Promise.reject(signal?.reason ?? new ModelError('The viewer is closed.'));
		}
		const worker = this.#takeWorker(memoryLimit);
		const { process } = worker;
		return new Promise<LoadedModel>((resolve, reject) => {
			let errorOutput = '';
			const finish = (isHealthy: boolean) => {
				process.off('message', onMessage).off('error', onError).off('close', onCrash);
				process.stderr?.off('data', onErrorOutput);
				signal?.removeEventListener('abort', onAbort);
				this.#release(worker, isHealthy);
			};
			const fail = (reason: unknown) => {
				finish(false);
				reject(reason);
			};
			const onAbort = () => fail(signal?.reason);
			const onCrash = () => fail(this.#isDisposed ? new ModelError('Reading the file was stopped.') : crashOf(errorOutput, memoryLimit));
			const onError = (error: Error) => fail(new ModelError(`The file cannot be read (${error.message}).`, { cause: error }));
			const onErrorOutput = (piece: Buffer) => {
				errorOutput = (errorOutput + piece.toString()).slice(0, 10_000);
				if (LAST_WORDS.test(errorOutput)) {
					onCrash();
				}
			};
			const onMessage = (message: WorkerAnswer) => {
				if (message.type === 'progress') {
					onProgress?.(message.text);
				} else if (message.type === 'failed') {
					finish(true);
					reject(Object.assign(new ModelError(message.text), { companionStates: message.companionStates, isLocked: message.isLocked }));
				} else {
					try {
						const loaded = unpack(message.packed);
						finish(true);
						resolve(loaded);
					} catch (error) {
						fail(new ModelError(`The file was read, but the model cannot be passed on (${error}).`, { cause: error }));
					}
				}
			};
			process.on('message', onMessage).on('error', onError).on('close', onCrash);
			process.stderr?.on('data', onErrorOutput);
			signal?.addEventListener('abort', onAbort);
			process.send(file);
		});
	}

	/** Stops all work. Files that are still loading fail. */
	dispose(): void {
		this.#isDisposed = true;
		this.#busy.forEach(({ process }) => process.kill('SIGKILL'));
		this.#endIdle();
	}

	#endIdle(): void {
		clearTimeout(this.#idleTimer);
		this.#idle?.process.kill('SIGKILL');
		this.#idle = undefined;
	}

	#takeWorker(memoryLimit: number): Worker {
		if (this.#idle?.memoryLimit !== memoryLimit) {
			this.#endIdle();
		}
		clearTimeout(this.#idleTimer);
		const worker = this.#idle ?? this.#startWorker(memoryLimit);
		this.#idle = undefined;
		if (this.#busy.size === 0) {
			process.once('exit', this.#onExit);
		}
		this.#busy.add(worker);
		keepAlive(worker, true);
		return worker;
	}

	#startWorker(memoryLimit: number): Worker {
		const child = fork(this.#script, {
			execArgv: [`--max-old-space-size=${memoryLimit}`],
			// Without it, the program of VS Code would open a window instead of running the script.
			env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
			serialization: 'advanced',
			stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
		});
		const worker = { process: child, memoryLimit };
		// Without a listener, an error in an idle process would end this one.
		child.on('error', () => {});
		child.on('exit', () => {
			if (this.#idle === worker) {
				this.#idle = undefined;
			}
		});
		return worker;
	}

	#release(worker: Worker, isHealthy: boolean): void {
		this.#busy.delete(worker);
		if (this.#busy.size === 0) {
			process.off('exit', this.#onExit);
		}
		if (isHealthy && !this.#idle && !this.#isDisposed) {
			this.#idle = worker;
			this.#idleTimer = setTimeout(() => this.#endIdle(), this.#idleTime).unref();
			keepAlive(worker, false);
		} else {
			worker.process.kill('SIGKILL');
		}
	}
}

/** Whether the program waits for the other process before it ends. */
function keepAlive({ process }: Worker, isKept: boolean): void {
	// The type of `stderr` does not know that it is a socket.
	for (const handle of [process, process.channel, process.stderr as unknown as ChildProcess]) {
		handle?.[isKept ? 'ref' : 'unref']();
	}
}

/** V8 says in its last words why it ends the process. More memory does not help if a list or table is too long (“invalid …”). */
function crashOf(errorOutput: string, memoryLimit: number): ModelError {
	const advice = 'export it with fewer triangles or as binary STL.';
	if (!/^FATAL ERROR: (?!invalid ).*JavaScript heap out of memory/m.test(errorOutput)) {
		return new ModelError(`Reading the file ended unexpectedly. It is probably damaged or too large. If it is large, ${advice}`);
	}
	const limit = memoryLimit < 1024 ? `${memoryLimit} MB` : `${Number((memoryLimit / 1024).toFixed(1))} GB`;
	return new MemoryError(`This model needs more than ${limit} of memory.${memoryLimit < LARGEST_MEMORY_LIMIT ? '' : ` VS Code cannot use more, so ${advice}`}`);
}
