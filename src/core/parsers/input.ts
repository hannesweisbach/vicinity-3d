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
	/** Files that belong to the model, as far as they are known. The error may go away when one of them changes. */
	companions: string[] = [];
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
	// Only the UTF-8 decoder removes a byte order mark. As text, it would hide the first word of the file.
	const hasMark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
	try {
		return new TextDecoder('windows-1252').decode(hasMark ? bytes.subarray(3) : bytes);
	} catch {
		throw new ModelError('This text file is too large. Export the model in a binary format, for example binary STL or GLB.');
	}
}

/**
 * Splits a text into lines without copying it as a whole. Line numbers start at 1. As in
 * VS Code, a file may mix all kinds of line ends: `\n`, `\r\n` and `\r`. Only the last line can
 * have none, for example because the file is cut off.
 */
export function* linesOf(text: string): Generator<{ line: string; number: number; hasEnd: boolean }> {
	let start = 0;
	// Each is only searched again when it is passed. Otherwise a file with one kind would be
	// searched to its end for the other kind in every line.
	let feed = text.indexOf('\n');
	let carriage = text.indexOf('\r');
	for (let number = 1; start < text.length; number++) {
		const isCarriage = carriage !== -1 && (feed === -1 || carriage < feed);
		const end = isCarriage ? carriage : feed === -1 ? text.length : feed;
		yield { line: text.slice(start, end).trim(), number, hasEnd: end < text.length };
		start = end + (isCarriage && feed === end + 1 ? 2 : 1);
		feed = feed !== -1 && feed < start ? text.indexOf('\n', start) : feed;
		carriage = carriage !== -1 && carriage < start ? text.indexOf('\r', start) : carriage;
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
