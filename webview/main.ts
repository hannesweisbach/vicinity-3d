interface FileMessage {
	type: 'file';
	name: string;
	format: string | undefined;
	size: number;
}

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const host = acquireVsCodeApi();
const status = document.querySelector<HTMLElement>('#status');

window.addEventListener('message', (event: MessageEvent<FileMessage>) => {
	const message = event.data;
	if (message.type === 'file' && status) {
		const format = message.format?.toUpperCase() ?? 'unknown format';
		status.textContent = `${message.name}: ${format}, ${message.size.toLocaleString()} bytes. The viewer is not built yet.`;
	}
});

host.postMessage({ type: 'ready' });
