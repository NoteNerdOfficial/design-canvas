import { setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { PopMenu } from "./popover";

/**
 * The pages of a design: click to show one, double-click to rename, drag
 * to reorder, right-click for duplicate and delete. The panel header's
 * plus button adds one.
 */
export class PagesPanel {
	private readonly list: HTMLElement;
	private visible = false;
	private dirty = true;
	private renaming: string | null = null;
	private dragId: string | null = null;
	private readonly off: (() => void)[] = [];

	constructor(private readonly el: HTMLElement, private readonly editor: Editor) {
		el.addClass("dc-pages");
		this.list = el.createDiv({ cls: "dc-pages-list" });
		const refresh = () => this.schedule();
		this.off.push(editor.on("page", refresh), editor.on("doc", (info) => !info?.live && refresh()));
	}

	setVisible(visible: boolean): void {
		this.visible = visible;
		if (visible && this.dirty) this.render();
	}

	dispose(): void {
		for (const fn of this.off) fn();
	}

	/** Adds a page after the current one and starts renaming it. */
	add(): void {
		const id = this.editor.addPage();
		this.render();
		this.rename(id);
	}

	private schedule(): void {
		this.dirty = true;
		if (this.visible && !this.renaming) this.render();
	}

	private render(): void {
		this.dirty = false;
		const ed = this.editor;
		this.list.empty();
		for (const page of ed.pages) {
			const row = this.list.createDiv({ cls: "dc-page-row" });
			row.dataset.id = page.id;
			row.toggleClass("is-current", page.id === ed.pageId);
			setIcon(row.createSpan({ cls: "dc-page-icon" }), page.id === ed.pageId ? "file-check-2" : "file");
			row.createSpan({ cls: "dc-page-name", text: page.name });
			const count = page.children.length;
			row.createSpan({ cls: "dc-page-count", text: count ? String(count) : "" });
			row.setAttr("aria-label", `${page.name}, ${count} ${count === 1 ? "layer" : "layers"}`);
			row.addEventListener("click", () => ed.showPage(page.id));
			row.addEventListener("dblclick", () => this.rename(page.id));
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.menu(page.id, e);
			});
			row.draggable = true;
			row.addEventListener("dragstart", (e) => {
				this.dragId = page.id;
				e.dataTransfer?.setData("text/plain", page.name);
				row.addClass("is-dragging");
			});
			row.addEventListener("dragend", () => {
				this.dragId = null;
				this.list.querySelectorAll(".is-drop-above, .is-drop-below, .is-dragging").forEach((el) => el.removeClass("is-drop-above", "is-drop-below", "is-dragging"));
			});
			row.addEventListener("dragover", (e) => {
				if (!this.dragId || this.dragId === page.id) return;
				e.preventDefault();
				const r = row.getBoundingClientRect();
				const above = e.clientY < r.top + r.height / 2;
				row.toggleClass("is-drop-above", above);
				row.toggleClass("is-drop-below", !above);
			});
			row.addEventListener("dragleave", () => row.removeClass("is-drop-above", "is-drop-below"));
			row.addEventListener("drop", (e) => {
				e.preventDefault();
				const id = this.dragId;
				if (!id || id === page.id) return;
				const r = row.getBoundingClientRect();
				const above = e.clientY < r.top + r.height / 2;
				const without = ed.doc.pages.filter((p) => p !== id);
				const at = without.indexOf(page.id) + (above ? 0 : 1);
				ed.movePage(id, at);
			});
		}
	}

	private menu(id: string, e: MouseEvent): void {
		const ed = this.editor;
		const menu = new PopMenu();
		menu.addItem((i) => i.setTitle("Rename").setIcon("text-cursor-input").onClick(() => this.rename(id)));
		menu.addItem((i) => i.setTitle("Duplicate").setIcon("copy-plus").onClick(() => ed.duplicatePage(id)));
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle("Delete")
				.setIcon("trash-2")
				.setDisabled(ed.doc.pages.length <= 1)
				.onClick(() => ed.deletePage(id)),
		);
		menu.showAtMouseEvent(e);
	}

	/** Swaps the page's name for a text box until Enter, Escape or leaving it. */
	rename(id: string): void {
		const row = this.list.querySelector<HTMLElement>(`.dc-page-row[data-id="${id}"]`);
		const name = row?.querySelector<HTMLElement>(".dc-page-name");
		const page = this.editor.doc.get(id);
		if (!row || !name || !page) return;
		this.renaming = id;
		const input = createEl("input", { type: "text", cls: "dc-page-rename", value: page.name });
		name.replaceWith(input);
		input.focus();
		input.select();
		let done = false;
		const finish = (save: boolean) => {
			if (done) return;
			done = true;
			this.renaming = null;
			if (save) this.editor.renamePage(id, input.value);
			this.render();
		};
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") finish(true);
			if (e.key === "Escape") finish(false);
		});
		input.addEventListener("blur", () => finish(true));
		input.addEventListener("click", (e) => e.stopPropagation());
	}
}
