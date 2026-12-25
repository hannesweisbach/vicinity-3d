/** File formats that can be read. */
export type ModelFormat = 'step' | 'stl' | 'obj' | 'gltf' | 'dxf';

const FORMAT_BY_EXTENSION: ReadonlyMap<string, ModelFormat> = new Map([
	['step', 'step'],
	['stp', 'step'],
	['stl', 'stl'],
	['obj', 'obj'],
	['gltf', 'gltf'],
	['glb', 'gltf'],
	['dxf', 'dxf'],
]);

/** Can be read, but is not offered to users yet. See `docs/plan/22-gltf.md`. */
const POSTPONED: ModelFormat = 'gltf';

/** Extensions of the files that the viewer opens. */
export const MODEL_EXTENSIONS: readonly string[] = [...FORMAT_BY_EXTENSION].filter(([, format]) => format !== POSTPONED).map(([extension]) => extension);

/** Returns the format for a file name or path, or undefined if it is not supported. */
export function formatOf(fileName: string): ModelFormat | undefined {
	const extension = /\.([^./\\]+)$/.exec(fileName)?.[1];
	return extension === undefined ? undefined : FORMAT_BY_EXTENSION.get(extension.toLowerCase());
}
