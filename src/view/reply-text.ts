import { App, Component, MarkdownRenderer } from "obsidian";
import { LAYER_LINK } from "../engine/agent-requests";
import { layOut } from "../engine/comment-text";
import type { Editor } from "../engine/editor";
import { chip } from "./layer-chip";

/**
 * Shows what someone wrote as formatted text. Links in it open, and layers
 * mentioned in it show as chips that select them; `done` runs once it has
 * its size.
 */
export function renderWords(app: App, el: HTMLElement, text: string, path: string, owner: Component, editor: Editor, done?: () => void): void {
	el.addClass("dc-co-md", "markdown-rendered");
	const href = (a: Element) => a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
	el.addEventListener("click", (e) => {
		const mention = (e.target as HTMLElement).closest<HTMLElement>(".dc-mention");
		if (mention?.dataset.layer) {
			e.stopPropagation();
			if (editor.doc.get(mention.dataset.layer)) editor.select([mention.dataset.layer]);
			return;
		}
		const a = (e.target as HTMLElement).closest("a");
		if (!a) return;
		// A link isn't a press on whatever the text sits in.
		e.stopPropagation();
		if (!a.hasClass("internal-link")) return;
		e.preventDefault();
		void app.workspace.openLinkText(href(a), path, true);
	});
	void MarkdownRenderer.render(app, layOut(text), el, path, owner).then(
		() => {
			for (const a of Array.from(el.querySelectorAll("a"))) {
				if (!href(a).startsWith(LAYER_LINK)) continue;
				const id = href(a).slice(LAYER_LINK.length);
				const holder = createSpan();
				a.replaceWith(chip(holder, editor.doc.get(id), id));
			}
			done?.();
		},
		() => {
			el.setText(text);
			done?.();
		},
	);
}
