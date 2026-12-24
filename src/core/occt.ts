import { readFile } from 'node:fs/promises';
import { OcctKernel } from 'occt-wasm';
// @ts-expect-error -- generated file without type declarations
import createModule from 'occt-wasm/dist/occt-wasm.js';

/**
 * Loads the STEP kernel (Open CASCADE). Loading is slow and needs much memory, so
 * do it only when a STEP file is opened, and keep the kernel for later files.
 *
 * @param wasmFile Path of `occt-wasm.wasm`. It is shipped as a separate file, which
 * lets users replace it with their own build, as its licence requires.
 */
export async function loadOcct(wasmFile: string): Promise<OcctKernel> {
	return OcctKernel.init({
		wasm: await readFile(wasmFile),
		// The kernel prints transfer statistics. On standard output they would
		// break the MCP protocol, so they are dropped. Errors are kept.
		createModule: (options) =>
			createModule({ ...options, print: () => {}, printErr: (text: string) => console.error(text) }),
	});
}
