import { setIcon } from "obsidian";
import type { Editor, Place } from "../engine/editor";
import { FindResult, findLayers } from "../engine/find";

const ICONS: Record<string, string> = { frame: "frame", group: "group", rect: "square", ellipse: "circle", polygon: "triangle", line: "minus", text: "type" };

/** A search box over the canvas: find layers by name or text, then jump to one. */
export class FindBox {
	private readonly el: HTMLElement;
	private readonly input: HTMLInputElement;
	private readonly list: HTMLElement;
	private results: FindResult[] = [];
	private active = 0;
	/** Where the user was when the box opened: moving through matches changes the selection. */
	private from: Place | null = null;

	constructor(parent: HTMLElement, private readonly editor: Editor, private readonly onClose: () => void) {
		this.el = parent.createDiv({ cls: "dc-find is-hidden" });
		const row = this.el.createDiv({ cls: "dc-find-row" });
		setIcon(row.createSpan({ cls: "dc-find-icon" }), "search");
		this.input = row.createEl("input", { type: "text", placeholder: "Find layers and text" });
		this.input.spellcheck = false;
		this.list = this.el.createDiv({ cls: "dc-find-list" });
		this.input.addEventListener("input", () => this.search());
		this.input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Escape") {
				e.preventDefault();
				this.close();
			} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				this.setActive(this.active + (e.key === "ArrowDown" ? 1 : -1));
			} else if (e.key === "Enter") {
				e.preventDefault();
				this.choose(this.active, !e.shiftKey);
			}
		});
		// Matches are from the page in view: another page has its own. The canvas keeps its selection until the user picks one.
		editor.on("page", () => this.isOpen && this.search(false));
		this.input.addEventListener("blur", () => window.setTimeout(() => {
			if (!this.el.contains(document.activeElement)) this.close();
		}, 150));
	}

	get isOpen(): boolean {
		return !this.el.hasClass("is-hidden");
	}

	open(): void {
		if (!this.isOpen) this.from = this.editor.here();
		this.el.removeClass("is-hidden");
		this.input.focus();
		this.input.select();
		this.search();
	}

	close(): void {
		if (!this.isOpen) return;
		this.el.addClass("is-hidden");
		this.onClose();
	}

	private search(select = true): void {
		this.results = findLayers(this.editor.doc, this.editor.pageId, this.input.value);
		this.list.empty();
		const q = this.input.value.trim();
		if (q && !this.results.length) this.list.createDiv({ cls: "dc-find-empty", text: "No layers match" });
		this.results.forEach((r, i) => {
			const row = this.list.createDiv({ cls: "dc-find-item" });
			setIcon(row.createSpan({ cls: "dc-find-item-icon" }), ICONS[r.node.type] ?? "square");
			const text = row.createDiv({ cls: "dc-find-item-text" });
			text.createDiv({ cls: "dc-find-item-name", text: r.node.name });
			const where = r.inText ? `“${(r.node.text ?? "").replace(/\s+/g, " ").slice(0, 60)}”` : r.path.join(" › ");
			if (where) text.createDiv({ cls: "dc-find-item-path", text: where });
			row.addEventListener("pointerdown", (e) => e.preventDefault());
			row.addEventListener("click", () => this.choose(i, true));
			row.addEventListener("mouseenter", () => this.setActive(i));
		});
		this.setActive(0, select);
	}

	private setActive(i: number, select = true): void {
		if (!this.results.length) return;
		this.active = (i + this.results.length) % this.results.length;
		Array.from(this.list.children).forEach((c, k) => c.toggleClass("is-active", k === this.active));
		(this.list.children[this.active] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
		if (!select) return;
		// Show each match on the canvas while moving through the list.
		const r = this.results[this.active];
		this.editor.select([r.node.id]);
	}

	/** Selects a match and zooms to it; closing hands the keyboard back to the canvas. */
	private choose(i: number, close: boolean): void {
		const r = this.results[i];
		if (!r) return;
		const ed = this.editor;
		ed.jump(() => {
			ed.select([r.node.id]);
			// Close enough to see it in context, never closer than 200%.
			const box = ed.selectionBounds();
			if (box) ed.zoomToRect(box, 96, 2);
		}, this.from ?? undefined);
		this.from = ed.here();
		if (close) this.close();
	}
}
