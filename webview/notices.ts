/** Short messages above the picture. Before the first model, they are in the middle of the empty page. */
export class Notices {
	readonly #element: HTMLElement;
	readonly #onAction: () => void;
	readonly #progress = document.createElement('p');
	readonly #problem = document.createElement('div');
	readonly #warnings = document.createElement('details');

	/** @param onAction The user pressed the button of a problem. */
	constructor(element: HTMLElement, onAction: () => void) {
		this.#element = element;
		this.#onAction = onAction;
		this.#progress.className = 'notice notice-progress';
		this.#progress.setAttribute('role', 'status');
		this.#problem.className = 'notice notice-problem';
		this.#problem.setAttribute('role', 'alert');
		this.#warnings.className = 'notice notice-warnings';
	}

	showProgress(text: string): void {
		this.#progress.textContent = `${text} …`;
		// The page itself says that it is loading, until there is something better to say.
		if (!this.#progress.isConnected) {
			this.#replace(this.#progress, this.#problem, this.#warnings);
		}
	}

	showProblem(text: string, action?: string): void {
		const message = document.createElement('span');
		message.textContent = text;
		this.#problem.replaceChildren(message);
		if (action) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = action;
			button.addEventListener('click', this.#onAction);
			this.#problem.append(button);
		}
		this.#replace(this.#problem, this.#warnings);
	}

	/** A model has arrived. */
	showWarnings(warnings: readonly string[]): void {
		const summary = document.createElement('summary');
		summary.textContent = warnings.length === 1 ? '1 remark about this file' : `${warnings.length} remarks about this file`;
		const list = document.createElement('ul');
		list.append(...warnings.map((warning) => Object.assign(document.createElement('li'), { textContent: warning })));
		this.#warnings.replaceChildren(summary, list);
		this.#replace(...(warnings.length > 0 ? [this.#warnings] : []));
	}

	/** Shows the first element, and keeps the others if they are shown already. */
	#replace(first?: HTMLElement, ...kept: HTMLElement[]): void {
		this.#element.replaceChildren(...(first ? [first] : []), ...kept.filter((element) => element.isConnected));
	}
}
