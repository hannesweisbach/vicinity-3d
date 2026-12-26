import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Whether a script was started, and not imported by another one. Node follows links in
 * `import.meta.url`, but not in `process.argv`.
 *
 * @param {string} url `import.meta.url` of the script.
 */
export function isMain(url) {
	const [, started] = process.argv;
	return started !== undefined && realpathSync(started) === fileURLToPath(url);
}
