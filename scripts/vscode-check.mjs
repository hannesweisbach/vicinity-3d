// Opens models in the installed VS Code and takes pictures, for checks that need the real
// thing. It uses a temporary profile, so your own windows and settings are not touched.
//
//   npm run build && node scripts/vscode-check.mjs <folder for the pictures> file.stl …
//
// VICINITY_VSCODE=<path of the program> chooses another VS Code.
import { rmSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { isMain } from './is-main.mjs';

const PROGRAM = process.env.VICINITY_VSCODE ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';

/** Starts VS Code with copies of the files. `folder` holds them, for tests that change them. */
export async function startVsCode(files) {
	if (new Set(files.map((file) => basename(file))).size < files.length) {
		throw new Error('Two of the files have the same name.');
	}
	const dir = await mkdtemp(join(tmpdir(), 'vicinity-3d-'));
	// Also after an error. If VS Code does not start, Playwright ends this process without a chance to catch it.
	process.once('exit', () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
	const folder = join(dir, 'models');
	await mkdir(folder);
	await Promise.all(files.map((file) => copyFile(file, join(folder, basename(file)))));
	// Without the variables of a VS Code whose terminal runs this script.
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VSCODE|ELECTRON|NODE)_/.test(name)));
	const args = [
		`--user-data-dir=${join(dir, 'user')}`,
		`--extensions-dir=${join(dir, 'extensions')}`,
		`--extensionDevelopmentPath=${fileURLToPath(new URL('..', import.meta.url))}`,
		'--disable-workspace-trust',
		'--disable-updates',
		'--disable-telemetry',
		'--skip-welcome',
		'--skip-release-notes',
		folder,
	];
	const row = (page, name) => page.locator('.explorer-folders-view .monaco-list-row').filter({ has: page.getByText(name, { exact: true }) });
	const start = async () => {
		const app = await _electron.launch({ executablePath: PROGRAM, args, env });
		const page = await app.firstWindow();
		await row(page, basename(files[0])).waitFor();
		return { app, page };
	};
	// On its first start with a new profile, VS Code opens files as text, because it does not know the extension yet.
	const first = await start();
	await first.page.waitForTimeout(5000);
	await first.app.close();
	const { app, page } = await start();

	return {
		page,
		folder,
		/** Opens a file and waits until its tab shows a model or a problem. */
		async open(name) {
			await row(page, name).dblclick();
			await page.locator('.tab.active').filter({ has: page.getByText(name, { exact: true }) }).waitFor();
			return this.text(name);
		},
		/** The status line and all messages of the visible tab with this file. */
		async text(name) {
			for (let i = 0; i < 300; i++) {
				for (const frame of page.frames()) {
					// The page of the tab before can still be there for a moment.
					if (await frame.title().catch(() => '') !== name) {
						continue;
					}
					const texts = await frame.locator('.viewer-status, .notice-problem, .notice-warnings').allInnerTexts().catch(() => []);
					if (texts.join('')) {
						return texts.join(' | ').replaceAll('\n', ' ');
					}
				}
				await page.waitForTimeout(100);
			}
			throw new Error(`The viewer shows nothing for ${name}.`);
		},
		stop: () => app.close(),
	};
}

if (isMain(import.meta.url)) {
	const [pictures, ...files] = process.argv.slice(2);
	if (!pictures || files.length === 0) {
		throw new Error('Usage: node scripts/vscode-check.mjs <folder for the pictures> <model> …');
	}
	await mkdir(pictures, { recursive: true });
	const code = await startVsCode(files.map((file) => resolve(file)));
	try {
		for (const name of files.map((file) => basename(file))) {
			console.log(`${name}: ${await code.open(name)}`);
			await code.page.screenshot({ path: join(pictures, `${name}.png`) });
		}
	} finally {
		await code.stop();
	}
}
