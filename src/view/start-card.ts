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

	constructor(stage: HTMLElement, actions: StartAction[], browse?: () => void, words = { title: "An empty page", sub: "Draw, or bring something in.", foot: "Or drop images and SVG files here, or paste from another app." }) {
		this.el = stage.createDiv({ cls: "dc-start is-hidden", attr: { role: "group", "aria-label": "Start this page" } });
		this.el.createDiv({ cls: "dc-start-title", text: words.title });
		this.el.createDiv({ cls: "dc-start-sub", text: words.sub });
		const list = this.el.createDiv({ cls: "dc-start-list" });
		for (const a of actions) {
			const b = list.createEl("button", { cls: "dc-start-item" });
			setIcon(b.createSpan({ cls: "dc-start-icon" }), a.icon);
			b.createSpan({ cls: "dc-start-label", text: a.title });
			if (a.key) b.createEl("kbd", { cls: "dc-kbd", text: a.key });
			b.addEventListener("click", () => a.run());
		}
		this.el.createDiv({ cls: "dc-start-foot", text: words.foot });
		if (browse) {
			const link = this.el.createEl("button", { cls: "dc-start-browse" });
			setIcon(link.createSpan({ cls: "dc-start-icon" }), "layout-grid");
			link.createSpan({ text: "Or open another design" });
			link.addEventListener("click", browse);
		}
	}

	show(visible: boolean): void {
		this.el.toggleClass("is-hidden", !visible);
	}
}
