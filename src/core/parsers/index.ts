import type { ModelFormat } from '../../shared/formats.ts';
import type { ModelDoc } from '../model.ts';
import type { Parser, ParserInput } from './input.ts';
import { ModelError } from './input.ts';
import { parseGltf } from './gltf.ts';
import { parseObj } from './obj.ts';
import { parseStl } from './stl.ts';

const PARSERS: Partial<Record<ModelFormat, Parser>> = {
	gltf: parseGltf,
	obj: parseObj,
	stl: parseStl,
};

/** Reads a model. Every failure is a `ModelError` with a message for the user. */
export async function parseModel(format: ModelFormat, input: ParserInput): Promise<ModelDoc> {
	const parse = PARSERS[format];
	if (!parse) {
		throw new ModelError(`${format.toUpperCase()} files cannot be shown yet.`);
	}
	if (input.bytes.length === 0) {
		throw new ModelError('The file is empty.');
	}
	// A file may name another one many times.
	const files = new Map<string, Promise<Uint8Array | undefined>>();
	const readCompanion = (path: string) => {
		const content = files.get(path) ?? input.readCompanion(path);
		files.set(path, content);
		return content;
	};
	try {
		return await parse({ ...input, readCompanion });
	} catch (error) {
		if (error instanceof ModelError) {
			throw error;
		}
		throw new ModelError(`The file is damaged or too large to read (${error instanceof Error ? error.message : error}).`, { cause: error });
	}
}
