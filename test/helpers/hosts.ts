import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
// @ts-expect-error -- plain JavaScript
import { workerTarget } from '../../esbuild.mjs';
import type { ModelHostEnvironment } from '../../src/extension/modelHost.ts';
import { ModelHost, patienceFor } from '../../src/extension/modelHost.ts';
import { MEMORY_LIMIT, ModelLoader } from '../../src/worker/client.ts';

/** Opens models as the extension does, without VS Code. */
export async function startHosts() {
	const dir = await mkdtemp(join(tmpdir(), 'vicinity-3d-'));
	await build({ ...workerTarget, outdir: join(dir, 'dist'), sourcemap: false, logLevel: 'error' });
	const loader = new ModelLoader(join(dir, 'dist', 'worker.mjs'));
	const hosts: ModelHost[] = [];
	const environment: ModelHostEnvironment = {
		load: (file, options) => loader.load(file, options),
		reloadDelay: () => 100,
		patience: patienceFor,
		memoryLimit: () => MEMORY_LIMIT,
	};
	return {
		dir,
		/** Loads the first version of a file until somebody stops it, and later versions as usual. */
		slowAtFirst(): ModelHostEnvironment['load'] {
			let isFirst = true;
			return (file, options) => {
				if (!isFirst) {
					return environment.load(file, options);
				}
				isFirst = false;
				return new Promise((_, reject) => options.signal?.addEventListener('abort', () => reject(options.signal?.reason)));
			};
		},
		open(file: string, changes: Partial<ModelHostEnvironment> = {}): ModelHost {
			const host = new ModelHost(file, { ...environment, ...changes });
			hosts.push(host);
			return host;
		},
		async stop(): Promise<void> {
			hosts.forEach((host) => host.dispose());
			loader.dispose();
			await rm(dir, { recursive: true, force: true, maxRetries: 5 });
		},
	};
}
