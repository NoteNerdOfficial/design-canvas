import { setIcon, setTooltip } from "obsidian";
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
		if (!this.visible || this.renaming) return;
		if (this.rows() !== this.drawn) this.render();
		else this.dirty = false;
	}

	/** What the rows show. Most edits leave it as it is. */
	private rows(): string {
		return JSON.stringify([this.editor.pageId, this.editor.pages.map((p) => [p.id, p.name])]);
	}
	private drawn = "";

	private render(): void {
		this.dirty = false;
		this.drawn = this.rows();
		const ed = this.editor;
		this.list.empty();
		for (const page of ed.pages) {
			const row = this.list.createDiv({ cls: "dc-page-row" });
			row.dataset.id = page.id;
			const current = page.id === ed.pageId;
			row.toggleClass("is-current", current);
			if (current) row.setAttr("aria-current", "page");
			row.createSpan({ cls: "dc-page-name", text: page.name });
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
			row.addEventListener("dblclick", () => ed.allowEdit() && this.rename(page.id));
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.menu(page.id, e);
			});
			row.draggable = true;
			row.addEventListener("dragstart", (e) => {
				if (!ed.allowEdit()) return e.preventDefault();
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
		if (!ed.allowEdit()) return;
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

export interface PagesSectionState {
	/** Open or folded; unset follows the design (open when it has more than one page). */
	open?: boolean;
	/** Height of the list when open, in pixels. */
	height?: number;
}

/**
 * Pages at the top of the Layers tab: a header (fold, count, add page),
 * the list, and a handle under it to make the list taller or shorter.
 * Folded, the header names the current page and clicking it opens the list.
 */
export class PagesSection {
	private readonly head: HTMLElement;
	private readonly label: HTMLElement;
	private readonly chevron: HTMLElement;
	private readonly body: HTMLElement;
	private readonly panel: PagesPanel;
	private readonly off: (() => void)[] = [];

	constructor(
		private readonly el: HTMLElement,
		private readonly editor: Editor,
		private readonly state: () => PagesSectionState,
		private readonly save: (next: PagesSectionState) => void,
	) {
		el.addClass("dc-pages-section");
		this.head = el.createDiv({ cls: "dc-pages-head", attr: { role: "button", tabindex: "0" } });
		this.chevron = this.head.createSpan({ cls: "dc-pages-chevron" });
		setIcon(this.chevron, "chevron-right");
		this.label = this.head.createSpan({ cls: "dc-pages-label" });
		const add = this.head.createSpan({ cls: "dc-pages-add clickable-icon", attr: { "aria-label": "Add page", role: "button" } });
		setIcon(add, "plus");
		add.addEventListener("click", (e) => {
			e.stopPropagation();
			if (this.editor.allowEdit()) this.add();
		});
		this.head.addEventListener("click", () => this.setOpen(!this.isOpen()));
		this.head.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" && e.key !== " ") return;
			e.preventDefault();
			this.setOpen(!this.isOpen());
		});
		this.body = el.createDiv({ cls: "dc-pages-body" });
		this.panel = new PagesPanel(this.body, editor);
		const grip = el.createDiv({ cls: "dc-pages-grip", attr: { "aria-label": "Drag to resize the pages list" } });
		grip.addEventListener("pointerdown", (e) => this.resize(e, grip));
		this.off.push(editor.on("page", () => this.update()), editor.on("doc", (info) => !info?.live && this.update()));
		this.update();
	}

	dispose(): void {
		for (const fn of this.off) fn();
		this.panel.dispose();
	}

	isOpen(): boolean {
		return this.state().open ?? this.editor.doc.pages.length > 1;
	}

	setOpen(open: boolean): void {
		this.save({ ...this.state(), open });
		this.update();
	}

	/** Adds a page after the current one, with the list open to name it. */
	add(): void {
		if (!this.isOpen()) this.setOpen(true);
		this.panel.add();
		this.update();
	}

	private update(): void {
		const open = this.isOpen();
		const n = this.editor.doc.pages.length;
		this.el.toggleClass("is-open", open);
		this.head.setAttr("aria-expanded", String(open));
		// Folded, the header says which page is showing; open, the list does.
		this.label.setText(open ? "Pages" : this.editor.page.name);
		this.label.toggleClass("is-page", !open);
		setTooltip(this.head, open ? "Hide pages" : n > 1 ? `Page ${this.editor.doc.pages.indexOf(this.editor.pageId) + 1} of ${n}: show all pages` : "Show pages");
		// Until resized by hand, the list fits its pages, up to about six rows; resized, it fits them up to that height.
		const h = this.state().height;
		this.el.toggleClass("is-sized", h !== undefined);
		if (h !== undefined) this.el.setCssProps({ "--dc-pages-height": `${h}px` });
		this.panel.setVisible(open);
	}

	private resize(e: PointerEvent, grip: HTMLElement): void {
		if (!this.isOpen()) return;
		e.preventDefault();
		const start = e.clientY;
		const from = this.body.getBoundingClientRect().height;
		// Taller than the pages need shows nothing more, so the drag stops there.
		const need = this.body.scrollHeight;
		// Room for at least one row, and never more than most of the panel.
		const max = Math.max(80, (this.el.parentElement?.getBoundingClientRect().height ?? 600) * 0.7);
		let height = from;
		// Moves and the release are followed on the whole document, so the drag ends even if capture is lost.
		const doc = grip.doc;
		try {
			grip.setPointerCapture(e.pointerId);
		} catch {
			// Capture is a nicety; the document listeners do the work.
		}
		grip.addClass("is-dragging");
		const move = (ev: PointerEvent) => {
			height = Math.round(Math.min(max, need, Math.max(36, from + ev.clientY - start)));
			this.el.addClass("is-sized");
			this.el.setCssProps({ "--dc-pages-height": `${height}px` });
		};
		const up = () => {
			doc.removeEventListener("pointermove", move);
			doc.removeEventListener("pointerup", up);
			doc.removeEventListener("pointercancel", up);
			grip.removeEventListener("lostpointercapture", up);
			if (!grip.hasClass("is-dragging")) return;
			grip.removeClass("is-dragging");
			this.save({ ...this.state(), height });
		};
		doc.addEventListener("pointermove", move);
		doc.addEventListener("pointerup", up);
		doc.addEventListener("pointercancel", up);
		grip.addEventListener("lostpointercapture", up);
	}
}
