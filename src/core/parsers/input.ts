import type { ModelDoc } from '../model.ts';

/** What a parser gets. It has no other access to files. */
export interface ParserInput {
	/** File name without its folder. */
	name: string;
	bytes: Uint8Array;
	/** Reads a file that belongs to the model, such as `box.mtl`. Undefined if it cannot be read. */
	readCompanion(path: string): Promise<Uint8Array | undefined>;
}

export type Parser = (input: ParserInput) => Promise<ModelDoc>;

/** A file cannot be shown. The message is for the user: what is wrong and, if possible, what helps. */
export class ModelError extends Error {
	override readonly name = 'ModelError';
	/** Files that belong to the model, as far as they are known, as in `LoadedModel`. The error may go away when one of them changes. */
	companionStates = new Map<string, string>();
	/** Another program has locked the file. The error goes away without a change of the file. */
	isLocked = false;
}

/** The file name without its ending, for parts that have no name of their own. */
export function baseName(name: string): string {
	return name.replace(/\.[^.]*$/, '') || name;
}

/**
 * Text is UTF-8, or else Windows-1252, which older programs in western Europe and America
 * write. Without that, names such as “Grün” and “Grän” would become the same.
 */
export function decodeText(bytes: Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		// Not UTF-8, or too large for a text.
	}
	try {
		return new TextDecoder('windows-1252').decode(bytes);
	} catch {
		throw new ModelError('This text file is too large. Export the model in a binary format, for example binary STL.');
	}
}

/**
 * Splits a text into lines without copying it as a whole. Line numbers start at 1. As in
 * VS Code, a file may mix all kinds of line ends: `\n`, `\r\n` and `\r`. Only the last line can
 * have none, for example because the file is cut off.
 */
export function* linesOf(text: string): Generator<{ line: string; number: number; hasEnd: boolean }> {
	const lineEnd = /\r\n?|\n/g;
	let start = 0;
	for (let number = 1; start < text.length; number++) {
		const end = lineEnd.exec(text);
		yield { line: text.slice(start, end?.index).trim(), number, hasEnd: end !== null };
		start = end ? lineEnd.lastIndex : text.length;
	}
}

/** Reads a number from a text file. `where` starts the error message, for example "Line 12". */
export function parseNumber(word: string | undefined, where: string): number {
	const value = Number(word);
	if (!word || !Number.isFinite(value)) {
		throw new ModelError(word ? `${where}: “${word}” is not a number.` : `${where}: a number is missing.`);
	}
	return value;
}
