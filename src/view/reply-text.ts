import { App, Component, MarkdownRenderer } from "obsidian";
import { layOut } from "../engine/comment-text";

/** Shows what someone wrote as formatted text. Links in it open; `done` runs once it has its size. */
export function renderWords(app: App, el: HTMLElement, text: string, path: string, owner: Component, done?: () => void): void {
	el.addClass("dc-co-md", "markdown-rendered");
	el.addEventListener("click", (e) => {
		const a = (e.target as HTMLElement).closest("a");
		if (!a) return;
		// A link isn't a press on whatever the text sits in.
		e.stopPropagation();
		if (!a.hasClass("internal-link")) return;
		e.preventDefault();
		void app.workspace.openLinkText(a.getAttribute("data-href") ?? a.getAttribute("href") ?? "", path, true);
	});
	void MarkdownRenderer.render(app, layOut(text), el, path, owner).then(done, () => {
		el.setText(text);
		done?.();
	});
}
