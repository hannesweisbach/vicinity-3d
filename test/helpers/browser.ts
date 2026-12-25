import type { Browser } from 'playwright-core';
import { chromium } from 'playwright-core';

/** The same as in `esbuild.mjs`: what the oldest supported VS Code can do. */
const OLDEST_VERSION = 128;

const CANDIDATES = [
	...(process.env['VICINITY_BROWSER'] ? [{ executablePath: process.env['VICINITY_BROWSER'] }] : []),
	{ channel: 'chrome' },
	{ channel: 'msedge' },
	{ executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' },
];

/**
 * Starts the first installed browser that is new enough, with an empty profile. It draws
 * with the graphics card if there is one, and otherwise in software, as on the CI machines.
 */
export async function startBrowser(): Promise<Browser> {
	const problems: string[] = [];
	for (const candidate of CANDIDATES) {
		const name = candidate.channel ?? candidate.executablePath;
		try {
			const browser = await chromium.launch({ ...candidate, args: ['--enable-unsafe-swiftshader'] });
			if (Number.parseInt(browser.version(), 10) >= OLDEST_VERSION) {
				return browser;
			}
			problems.push(`${name} is too old (${browser.version()})`);
			await browser.close();
		} catch (error) {
			problems.push(`${name}: ${String(error).split('\n')[0]}`);
		}
	}
	throw new Error(`No browser for the tests. Install Chrome, or set VICINITY_BROWSER to a Chromium browser.\n${problems.join('\n')}`);
}
