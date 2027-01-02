import { stat } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import type { LoadedModel } from '../core/loadModel.ts';
import { BLOCKED, companionPath, isBlocked, stateOf } from '../core/loadModel.ts';
import { ModelError } from '../core/parsers/input.ts';
import type { HostToWebview } from '../shared/messages.ts';
import type { LoadOptions } from '../worker/client.ts';
import { LARGEST_MEMORY_LIMIT, MEMORY_LIMIT, MemoryError } from '../worker/client.ts';

/** In bytes. Larger files are only loaded if the user agrees. */
const LARGE_FILE = 300e6;

/** The button for a new version that may be cut off. */
const SHOW_ANYWAY = 'Show anyway';

/** The button for a file that needs more memory than the setting allows. */
const ALLOW_MEMORY = `Allow ${LARGEST_MEMORY_LIMIT / 1024} GB`;

/**
 * In ms: after this time, the user is told that a file of this many bytes takes unusually long,
 * and can stop it. Nothing stops by itself, so this need not be exact. OBJ is the slowest format
 * so far, with about 3 MB per second.
 */
export function patienceFor(bytes: number): number {
	return 10_000 + (bytes / 1e6) * 500;
}

/** In MB, from the setting in GB. VS Code passes on wrong values as well, even a text such as “4 GB”. */
export function memoryLimitOf(setting: unknown): number {
	return typeof setting === 'number' ? Math.round(Math.min(Math.max(setting, 0.5) * 1024, LARGEST_MEMORY_LIMIT)) : MEMORY_LIMIT;
}

/** In ms: how often to look for changes. */
const LOOK_INTERVAL = 250;

/** What a `ModelHost` needs from the extension. */
export interface ModelHostEnvironment {
	load(file: string, options: LoadOptions): Promise<LoadedModel>;
	/** In ms. The file is loaded again when nothing has changed for this time. */
	reloadDelay(): number;
	/** Like `patienceFor`. */
	patience(bytes: number): number;
	/** In MB. If a file needs more, the user can allow the largest limit for it. */
	memoryLimit(): number;
}

/**
 * One open file: loads it, loads it again when it changes, and tells the webviews. It keeps
 * the last good model, for webviews that open later or were hidden.
 *
 * It looks at the dates and sizes of the files instead of using a watcher. Watchers report
 * nothing on many network drives, in WSL and containers, for the targets of links, and after
 * the whole folder was deleted and created again. It only looks while somebody listens.
 */
export class ModelHost {
	readonly file: string;
	readonly #environment: ModelHostEnvironment;
	readonly #listeners = new Set<(message: HostToWebview) => void>();

	#loaded: LoadedModel | undefined;
	#problem: Extract<HostToWebview, { type: 'problem' }> | undefined;
	#progress: Extract<HostToWebview, { type: 'progress' }> | undefined;
	#allowsLarge = false;
	#allowsMemory = false;
	/** Until such a version is shown. */
	#allowsCutOff = false;

	#work = new AbortController();
	#reloadTimer: NodeJS.Timeout | undefined;
	#slowTimer: NodeJS.Timeout | undefined;
	/** The model and the files that belong to it, each with its state when it was last looked at. */
	#seen = new Map<string, string>();
	#isLooking = false;
	#isDisposed = false;

	/** Starts to load at once. */
	constructor(file: string, environment: ModelHostEnvironment) {
		this.file = file;
		this.#environment = environment;
		void this.#load();
	}

	/** The last good version. It can be older than the file. */
	get loaded(): LoadedModel | undefined {
		return this.#loaded;
	}

	/** Sends everything that a new webview must know, and then each change. The result ends that. */
	subscribe(listener: (message: HostToWebview) => void): () => void {
		this.#listeners.add(listener);
		if (this.#loaded) {
			listener(messageOf(this.#loaded));
		}
		if (this.#problem) {
			listener(this.#problem);
		}
		if (this.#progress) {
			listener(this.#progress);
		}
		void this.#lookForChanges();
		return () => this.#listeners.delete(listener);
	}

	/** The user wants to load the file now, even if it is very large, and agrees to what the button of a problem offers. */
	reload(): void {
		this.#allowsLarge = true;
		this.#allowsMemory ||= this.#problem?.action === ALLOW_MEMORY;
		this.#allowsCutOff ||= this.#problem?.action === SHOW_ANYWAY;
		void this.#load();
	}

	/** The user does not want to wait any longer. This also cancels a reload that has just started. The file is loaded again when it changes. */
	stopLoading(): void {
		// It may have finished while the message was on its way.
		if (this.#progress) {
			this.#stop();
			this.#finish({ text: 'Loading was stopped.', action: 'Try again' });
		}
	}

	dispose(): void {
		this.#isDisposed = true;
		this.#listeners.clear();
		this.#stop();
	}

	#send(message: HostToWebview): void {
		this.#listeners.forEach((listener) => listener(message));
	}

	#setProgress(text: string, action?: string): void {
		// The button stays until the work ends.
		if (action || !this.#progress?.action) {
			this.#progress = { type: 'progress', text, ...(action && { action }) };
			this.#send(this.#progress);
		}
	}

	/** Ends the progress and shows the problem, or else the model. */
	#finish(problem: { text: string; action: string } | undefined): void {
		clearTimeout(this.#slowTimer);
		this.#progress = undefined;
		this.#problem = problem && { type: 'problem', ...problem };
		if (this.#problem) {
			this.#send(this.#problem);
		} else if (this.#loaded) {
			this.#send(messageOf(this.#loaded));
		}
	}

	#stop(): void {
		this.#work.abort();
		clearTimeout(this.#reloadTimer);
		clearTimeout(this.#slowTimer);
	}

	async #lookForChanges(): Promise<void> {
		if (this.#isLooking) {
			return;
		}
		this.#isLooking = true;
		while (this.#listeners.size > 0) {
			if ((await this.#look()) && !this.#isDisposed) {
				// Also stops the current work: what it reads may be half of the old and half of the new file.
				this.#stop();
				if (this.#progress) {
					this.#progress = undefined;
					this.#setProgress('The file is changing');
				}
				this.#reloadTimer = setTimeout(() => void this.#load(), this.#environment.reloadDelay());
			}
			await wait(LOOK_INTERVAL);
		}
		this.#isLooking = false;
	}

	/** Whether a file has changed since the last look. */
	async #look(): Promise<boolean> {
		const seen = this.#seen;
		const states = await Promise.all([...seen].map(async ([file, state]) =>
			[file, state === BLOCKED && await isBlocked(file) ? BLOCKED : await stateOf(file)] as const));
		const hasChanged = states.some(([file, state]) => seen.get(file) !== state);
		states.forEach(([file, state]) => seen.set(file, state));
		return hasChanged;
	}

	async #load(): Promise<void> {
		this.#stop();
		this.#work = new AbortController();
		const { signal } = this.#work;
		this.#problem = undefined;
		this.#progress = undefined;
		this.#setProgress('Reading the file');
		// Before reading, so that a change in the meantime is noticed.
		this.#seen.set(this.file, await stateOf(this.file));
		let companionStates = new Map<string, string>();
		let problem: { text: string; action: string } | undefined;
		const memoryLimit = this.#allowsMemory ? LARGEST_MEMORY_LIMIT : this.#environment.memoryLimit();
		try {
			const size = await stat(this.file).then((stats) => stats.size, () => 0);
			if (size > LARGE_FILE && !this.#allowsLarge) {
				problem = { text: `This file has ${Math.round(size / 1e6)} MB. Loading it can take a while and needs a lot of memory.`, action: 'Load anyway' };
			} else {
				if (!signal.aborted) {
					this.#slowTimer = setTimeout(() => this.#setProgress('Loading takes unusually long for a file of this size. It may be damaged.', 'Stop'), this.#environment.patience(size));
				}
				const loaded = await this.#environment.load(this.file, { signal, memoryLimit, onProgress: (text) => this.#setProgress(text) });
				companionStates = loaded.companionStates;
				// If the shown version has no proper end either, the program probably never writes one.
				if (loaded.model.mayBeCutOff && this.#loaded?.model.mayBeCutOff === false && !this.#allowsCutOff) {
					problem = { text: 'The new version of the file may be cut off.', action: SHOW_ANYWAY };
				} else if (!signal.aborted) {
					this.#loaded = loaded;
					this.#allowsCutOff = false;
				}
			}
		} catch (error) {
			if (error instanceof ModelError) {
				companionStates = error.companionStates;
				if (error.isLocked) {
					this.#seen.set(this.file, BLOCKED);
				}
			}
			const canHaveMore = error instanceof MemoryError && memoryLimit < LARGEST_MEMORY_LIMIT;
			problem = { text: error instanceof Error ? error.message : String(error), action: canHaveMore ? ALLOW_MEMORY : 'Try again' };
		}
		if (signal.aborted) {
			return;
		}
		this.#seen = new Map([[this.file, this.#seen.get(this.file) ?? '']]);
		companionStates.forEach((state, path) => {
			const place = companionPath(this.file, path);
			if (place !== undefined) {
				this.#seen.set(place, state);
			}
		});
		this.#finish(problem);
	}
}

function messageOf({ model, sha256 }: LoadedModel): HostToWebview {
	return { type: 'model', model, sha256 };
}
