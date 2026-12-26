import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('a script notices that it was started, also through a linked folder', async (t) => {
	const dir = await mkdtemp(join(tmpdir(), 'vicinity-3d-'));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const helper = new URL('../scripts/is-main.mjs', import.meta.url);
	await mkdir(join(dir, 'real'));
	await writeFile(join(dir, 'real', 'script.mjs'), `import { isMain } from ${JSON.stringify(helper)};\nconsole.log(isMain(import.meta.url));\n`);
	await writeFile(join(dir, 'real', 'other.mjs'), `import './script.mjs';\n`);
	// Windows creates junctions without special rights. Other systems ignore the type.
	await symlink(join(dir, 'real'), join(dir, 'link'), 'junction');
	const run = (...path: string[]) => execFileSync(process.execPath, [join(dir, ...path)], { encoding: 'utf8' }).trim();
	assert.equal(run('real', 'script.mjs'), 'true');
	assert.equal(run('link', 'script.mjs'), 'true');
	assert.equal(run('link', 'other.mjs'), 'false');
});
