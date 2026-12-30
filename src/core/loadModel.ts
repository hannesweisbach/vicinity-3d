import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { formatOf } from '../shared/formats.ts';
import type { ModelDoc } from './model.ts';
import { parseModel } from './parsers/index.ts';
import { ModelError } from './parsers/input.ts';

/** Errors that go away although the file does not change: another program has locked it, or a network drive does not answer. */
const TEMPORARY_ERRORS = ['EBUSY', 'EIO', 'ETIMEDOUT'];

/** Takes the place of a `stateOf` if a file could not be read because of a temporary error. */
export const BLOCKED = 'blocked';

export interface LoadedModel {
	model: ModelDoc;
	/** Version of the model: hash of the file, followed by its companion files in the order of `ModelDoc.companions`. */
	sha256: string;
	/** The `stateOf` each companion file, by its name in the model, from just before it was read. */
	companionStates: Map<string, string>;
}

/**
 * Reads a model from disk. Every failure is a `ModelError` with a message for the user.
 *
 * @param report Is called with a text for the user when a new step begins.
 * @param parse Only tests replace it, because STL files do not name other files.
 */
export async function loadModel(file: string, report: (text: string) => void = () => {}, parse = parseModel): Promise<LoadedModel> {
	const format = formatOf(file);
	if (!format) {
		throw new ModelError('This file format is not supported.');
	}
	report('Reading the file');
	const bytes = await readModelFile(file);
	const companions = new Map<string, Uint8Array | undefined>();
	const companionStates = new Map<string, string>();
	const readCompanion = async (path: string) => {
		const place = companionPath(file, path);
		companionStates.set(path, place === undefined ? 'gone' : await stateOf(place));
		const content = place === undefined ? undefined : await readRegularFile(place).catch((error) => {
			if (isTemporary(error)) {
				companionStates.set(path, BLOCKED);
			}
			return undefined;
		});
		companions.set(path, content);
		return content;
	};
	report('Finding the geometry');
	try {
		const model = await parse(format, { name: basename(file), bytes, readCompanion });
		const hash = createHash('sha256').update(bytes);
		model.companions.forEach((path) => hash.update(companions.get(path) ?? ''));
		return { model, sha256: hash.digest('hex'), companionStates };
	} catch (error) {
		if (error instanceof ModelError) {
			error.companionStates = companionStates;
		}
		throw error;
	}
}

/**
 * Where a file is that a model names. A model may only name files relative to itself:
 * absolute paths would not work on another computer, and on Windows a path to a server would
 * send the user's login to it. For those, the result is undefined.
 */
export function companionPath(file: string, path: string): string | undefined {
	const isRelative = path !== '' && !/^([/\\]|[a-z][a-z0-9+.-]*:)/i.test(path);
	return isRelative ? resolve(dirname(file), path.replaceAll('\\', '/')) : undefined;
}

/** Changes when the file changes, appears or disappears. */
export function stateOf(file: string): Promise<string> {
	// Programs can set the date of the content (`mtime`), as `cp -p` does. On most systems, they cannot set the date of the last change (`ctime`).
	return stat(file).then(({ mtimeMs, ctimeMs, size, ino }) => `${mtimeMs} ${ctimeMs} ${size} ${ino}`, () => 'gone');
}

/** Whether a file with the state `BLOCKED` still cannot be read. Reads one byte, because some of these files can be opened. */
export function isBlocked(file: string): Promise<boolean> {
	return buffer(createReadStream(file, { end: 0 })).then(() => false, isTemporary);
}

function isTemporary(error: NodeJS.ErrnoException): boolean {
	return TEMPORARY_ERRORS.includes(error.code ?? '');
}

/** Pipes and devices could keep the reader waiting forever. */
async function readRegularFile(file: string): Promise<Uint8Array> {
	if (!(await stat(file)).isFile()) {
		throw new ModelError('This is not a regular file.');
	}
	return readFile(file);
}

async function readModelFile(file: string): Promise<Uint8Array> {
	try {
		return await readRegularFile(file);
	} catch (error) {
		if (error instanceof ModelError) {
			throw error;
		}
		const { code, message } = error as NodeJS.ErrnoException;
		const known: Record<string, string> = {
			ENOENT: 'The file does not exist.',
			EACCES: 'You do not have the permission to read this file.',
			EPERM: 'You do not have the permission to read this file.',
			EBUSY: 'Another program is using this file.',
			ERR_FS_FILE_TOO_LARGE: 'The file is larger than 2 GB, which is too large to read.',
		};
		const reason = new ModelError(known[code ?? ''] ?? `The file cannot be read (${message}).`, { cause: error });
		reason.isTemporary = isTemporary(error as NodeJS.ErrnoException);
		throw reason;
	}
}
