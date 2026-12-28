/** File formats that the viewer opens. */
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

export const MODEL_EXTENSIONS: readonly string[] = [...FORMAT_BY_EXTENSION.keys()];

/** Returns the format for a file name or path, or undefined if it is not supported. */
export function formatOf(fileName: string): ModelFormat | undefined {
	const extension = /\.([^./\\]+)$/.exec(fileName)?.[1];
	return extension === undefined ? undefined : FORMAT_BY_EXTENSION.get(extension.toLowerCase());
}
