import { setIcon } from "obsidian";

export interface StartAction {
	icon: string;
	title: string;
	/** A key that does the same, shown on the right. */
	key?: string;
	run: () => void;
}

/**
 * What an empty page offers: the few ways to begin, in the middle of the
 * canvas where the eye already is. It steps aside once the page has layers
 * or a drawing tool is picked, and comes back when the page is empty again.
 */
export class StartCard {
	private readonly el: HTMLElement;

	constructor(stage: HTMLElement, actions: StartAction[]) {
		this.el = stage.createDiv({ cls: "dc-start is-hidden", attr: { role: "group", "aria-label": "Start this page" } });
		this.el.createDiv({ cls: "dc-start-title", text: "An empty page" });
		this.el.createDiv({ cls: "dc-start-sub", text: "Draw, or bring something in." });
		const list = this.el.createDiv({ cls: "dc-start-list" });
		for (const a of actions) {
			const b = list.createEl("button", { cls: "dc-start-item" });
			setIcon(b.createSpan({ cls: "dc-start-icon" }), a.icon);
			b.createSpan({ cls: "dc-start-label", text: a.title });
			if (a.key) b.createEl("kbd", { cls: "dc-kbd", text: a.key });
			b.addEventListener("click", () => a.run());
		}
		this.el.createDiv({ cls: "dc-start-foot", text: "Or drop images and SVG files here, or paste from another app." });
	}

	show(visible: boolean): void {
		this.el.toggleClass("is-hidden", !visible);
	}
}
