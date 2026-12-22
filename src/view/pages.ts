import { setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { PopMenu } from "./popover";

/**
 * The pages of a design: click to show one, double-click to rename, drag
 * to reorder, and the row's menu (or a right-click) to rename, duplicate
 * or delete.
 */
export class PagesPanel {
	/** Called after a page is picked, so a popover can close. */
	onPick: (() => void) | null = null;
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
			setIcon(row.createSpan({ cls: "dc-page-icon" }), page.id === ed.pageId ? "check" : "file");
			row.createSpan({ cls: "dc-page-name", text: page.name });
			const count = page.children.length;
			row.createSpan({ cls: "dc-page-count", text: count ? String(count) : "" });
			row.setAttr("aria-label", `${page.name}, ${count} ${count === 1 ? "layer" : "layers"}`);
			const more = row.createSpan({ cls: "dc-page-more clickable-icon", attr: { "aria-label": "Page options" } });
			setIcon(more, "ellipsis");
			more.addEventListener("click", (e) => {
				e.stopPropagation();
				this.menu(page.id, e);
			});
			row.addEventListener("click", () => {
				if (this.renaming) return;
				ed.showPage(page.id);
				this.onPick?.();
			});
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

/**
 * The page switcher under the layers panel's title: the pages, with
 * everything the list can do, and Add page at the foot.
 */
export class PagePopover {
	static open: PagePopover | null = null;
	onHide: (() => void) | null = null;
	private readonly el: HTMLElement;
	private readonly panel: PagesPanel;
	private readonly cleanup: (() => void)[] = [];

	constructor(private readonly anchor: HTMLElement, editor: Editor, addFirst = false) {
		PagePopover.open?.hide();
		PagePopover.open = this;
		const doc = anchor.doc;
		this.el = doc.body.createDiv({ cls: "dc-pop dc-page-pop" });
		const head = this.el.createDiv({ cls: "dc-page-pop-head" });
		head.createSpan({ text: "Pages" });
		head.createSpan({ cls: "dc-page-pop-count", text: String(editor.doc.pages.length) });
		this.panel = new PagesPanel(this.el.createDiv(), editor);
		this.panel.onPick = () => this.hide();
		this.panel.setVisible(true);
		const add = this.el.createDiv({ cls: "dc-pop-item dc-page-add" });
		setIcon(add.createSpan({ cls: "dc-pop-icon" }), "plus");
		add.createSpan({ cls: "dc-pop-title", text: "Add page" });
		add.addEventListener("click", () => this.panel.add());
		this.place();
		const down = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			// Clicks in this popover, its own menus, or on the title that opened it leave it open.
			if (this.el.contains(t) || t.closest?.(".dc-pop") || anchor.contains(t)) return;
			this.hide();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !this.el.querySelector(".dc-page-rename") && !PopMenu.open) {
				e.stopPropagation();
				this.hide();
			}
		};
		const resize = () => this.hide();
		doc.addEventListener("pointerdown", down, true);
		doc.addEventListener("keydown", key, true);
		doc.defaultView?.addEventListener("resize", resize);
		this.cleanup.push(
			() => doc.removeEventListener("pointerdown", down, true),
			() => doc.removeEventListener("keydown", key, true),
			() => doc.defaultView?.removeEventListener("resize", resize),
			editor.on("doc", () => window.requestAnimationFrame(() => this.el.isConnected && this.place())),
		);
		if (addFirst) this.panel.add();
	}

	hide(): void {
		if (PagePopover.open === this) PagePopover.open = null;
		for (const fn of this.cleanup.splice(0)) fn();
		this.panel.dispose();
		this.el.remove();
		this.onHide?.();
	}

	private place(): void {
		const a = this.anchor.getBoundingClientRect();
		this.el.style.left = `${a.left}px`;
		this.el.style.top = `${a.bottom + 4}px`;
		this.el.style.width = `${Math.max(220, a.width)}px`;
	}
}
