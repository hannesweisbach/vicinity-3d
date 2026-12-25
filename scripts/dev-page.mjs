// Serves the viewer as a plain page, without VS Code. It is built again for each reload.
//
//   npm run dev
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { webviewTarget } from '../esbuild.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

/** Only this computer can open the page. Port 0 means any free one. Source maps help with debugging, but load slowly. */
export async function startDevPage({ port = 0, sourcemap = false } = {}) {
	const context = await esbuild.context({
		...webviewTarget,
		absWorkingDir: root,
		entryPoints: { dev: 'webview/dev/dev.ts', style: 'webview/style.css' },
		// The files stay in memory. The folder only decides their address.
		outdir: 'webview/dev/build',
		write: false,
		// The glTF library mentions them for its own use in Node. The page never gets there.
		external: ['node:*'],
		sourcemap: sourcemap && 'inline',
		logLevel: 'error',
	});
	const server = await context.serve({ host: '127.0.0.1', port, servedir: root });
	return { url: `http://127.0.0.1:${server.port}/webview/dev/`, stop: () => context.dispose() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { url } = await startDevPage({ port: 8123, sourcemap: true });
	console.log(`Open ${url}\nor, for example, ${url}?model=bracket-fine.stl&theme=light`);
}
