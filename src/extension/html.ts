export interface WebviewPage {
	/** Value of `webview.cspSource`. */
	cspSource: string;
	scriptUri: string;
	styleUri: string;
	/** Random value, new for each page. */
	nonce: string;
	title: string;
}

function escapeHtml(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

/** The HTML page of the viewer. Only the bundled script may run. */
export function webviewHtml(page: WebviewPage): string {
	const csp = [
		`default-src 'none'`,
		`script-src 'nonce-${page.nonce}'`,
		`style-src ${page.cspSource} 'unsafe-inline'`,
		`img-src ${page.cspSource} data: blob:`,
		`font-src ${page.cspSource}`,
	].join('; ');
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link rel="stylesheet" href="${escapeHtml(page.styleUri)}">
	<title>${escapeHtml(page.title)}</title>
</head>
<body>
	<main id="app"></main>
	<div class="notices"><p class="notice">Loading ${escapeHtml(page.title)} …</p></div>
	<script type="module" nonce="${page.nonce}" src="${escapeHtml(page.scriptUri)}"></script>
</body>
</html>
`;
}
