import { stat } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import type { LoadedModel } from '../core/loadModel.ts';
import { companionPath } from '../core/loadModel.ts';
import { ModelError } from '../core/parsers/input.ts';
import type { HostToWebview } from '../shared/messages.ts';
import type { LoadOptions } from '../worker/client.ts';

/** In bytes. Larger files are only loaded if the user agrees. */
const LARGE_FILE = 300e6;

/** In ms: how often to look for changes. */
const LOOK_INTERVAL = 250;

/** What a `ModelHost` needs from the extension. */
export interface ModelHostEnvironment {
	load(file: string, options: LoadOptions): Promise<LoadedModel>;
	/** In ms. The file is loaded again when nothing has changed for this time. */
	reloadDelay(): number;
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
	#progress: string | undefined;
	#allowsLarge = false;

	#work = new AbortController();
	#reloadTimer: NodeJS.Timeout | undefined;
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
			listener({ type: 'model', ...this.#loaded });
		}
		if (this.#problem) {
			listener(this.#problem);
		}
		if (this.#progress) {
			listener({ type: 'progress', text: this.#progress });
		}
		void this.#lookForChanges();
		return () => this.#listeners.delete(listener);
	}

	/** The user wants to load the file now, even if it is very large. */
	reload(): void {
		this.#allowsLarge = true;
		void this.#load();
	}

	dispose(): void {
		this.#isDisposed = true;
		this.#listeners.clear();
		this.#stop();
	}

	#send(message: HostToWebview): void {
		this.#listeners.forEach((listener) => listener(message));
	}

	#setProgress(text: string): void {
		this.#progress = text;
		this.#send({ type: 'progress', text });
	}

	#stop(): void {
		this.#work.abort();
		clearTimeout(this.#reloadTimer);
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
				this.#reloadTimer = setTimeout(() => void this.#load(), this.#environment.reloadDelay());
			}
			await wait(LOOK_INTERVAL);
		}
		this.#isLooking = false;
	}

	/** Whether a file has changed since the last look. */
	async #look(): Promise<boolean> {
		const seen = this.#seen;
		const states = await Promise.all([...seen.keys()].map(async (file) => [file, await stateOf(file)] as const));
		const hasChanged = states.some(([file, state]) => seen.get(file) !== state);
		states.forEach(([file, state]) => seen.set(file, state));
		return hasChanged;
	}

	async #load(): Promise<void> {
		this.#stop();
		this.#work = new AbortController();
		const { signal } = this.#work;
		this.#setProgress('Reading the file');
		// Before reading, so that a change in the meantime is noticed.
		this.#seen.set(this.file, await stateOf(this.file));
		let companions: string[] = [];
		let problem: { text: string; action: string } | undefined;
		try {
			const size = await stat(this.file).then((stats) => stats.size, () => 0);
			if (size > LARGE_FILE && !this.#allowsLarge) {
				problem = { text: `This file has ${Math.round(size / 1e6)} MB. Loading it can take a while and needs a lot of memory.`, action: 'Load anyway' };
			} else {
				const loaded = await this.#environment.load(this.file, { signal, onProgress: (text) => this.#setProgress(text) });
				companions = loaded.model.companions;
				if (!signal.aborted) {
					this.#loaded = loaded;
				}
			}
		} catch (error) {
			companions = error instanceof ModelError ? error.companions : [];
			problem = { text: error instanceof Error ? error.message : String(error), action: 'Try again' };
		}
		const places = companions.map((path) => companionPath(this.file, path)).filter((path) => path !== undefined);
		const states = await Promise.all(places.map(async (file) => [file, await stateOf(file)] as const));
		if (signal.aborted) {
			return;
		}
		this.#seen = new Map([[this.file, this.#seen.get(this.file) ?? ''], ...states]);
		this.#progress = undefined;
		this.#problem = problem && { type: 'problem', ...problem };
		if (this.#problem) {
			this.#send(this.#problem);
		} else if (this.#loaded) {
			this.#send({ type: 'model', ...this.#loaded });
		}
	}
}

/** Changes when the file changes, appears or disappears. */
function stateOf(file: string): Promise<string> {
	// Programs can set the date of the content (`mtime`), as `cp -p` does, but not the date of the last change (`ctime`).
	return stat(file).then(({ mtimeMs, ctimeMs, size, ino }) => `${mtimeMs} ${ctimeMs} ${size} ${ino}`, () => 'gone');
}
