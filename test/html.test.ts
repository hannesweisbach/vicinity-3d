import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webviewHtml } from '../src/extension/html.ts';

const page = { cspSource: 'https://csp.test', scriptUri: 'main.js', styleUri: 'style.css', nonce: 'abc', title: 'a.stl' };

test('allows only the script with the nonce', () => {
	const html = webviewHtml(page);
	assert.match(html, /script-src 'nonce-abc'(;|")/);
	assert.match(html, /default-src 'none'/);
	assert.equal(html.match(/<script/g)?.length, 1);
});

test('escapes file names', () => {
	const html = webviewHtml({ ...page, title: '<img src=x onerror="alert(1)">.stl' });
	assert.ok(!html.includes('<img'));
	assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;.stl'));
});
