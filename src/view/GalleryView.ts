import { ItemView, Keymap, Menu, TFile, WorkspaceLeaf, debounce, moment, setIcon, setTooltip, type PaneType } from "obsidian";
import { designFolders, filterDesigns, folderOf, type GalleryEntry } from "../engine/gallery";
import type DesignCanvasPlugin from "../main";
import { DESIGN_EXTENSION } from "./DesignView";
import { drawPreview } from "./embed";
import { VaultImages } from "./images";
import { dropdown, PopMenu, type Dropdown } from "./popover";

export const VIEW_TYPE_GALLERY = "design-canvas-gallery";

const ALL = "\u0000all";
const THUMB = { width: 240, height: 160 };

/** Every design in the vault as a grid of pictures: newest first, searchable, one folder at a time if you like. */
export class GalleryView extends ItemView {
	private query = "";
	private folder: string | null = null;
	private grid!: HTMLElement;
	private count!: HTMLElement;
	private folders!: Dropdown<string>;
	private images!: VaultImages;
	private observer: IntersectionObserver | null = null;
	private readonly refresh = debounce(() => this.render(), 300, true);

	constructor(leaf: WorkspaceLeaf, private readonly plugin: DesignCanvasPlugin) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_GALLERY;
	}

	getDisplayText(): string {
		return "All designs";
	}

	getIcon(): string {
		return "layout-grid";
	}

	async onOpen(): Promise<void> {
		this.images = new VaultImages(this.app, () => undefined);
		const root = this.contentEl;
		root.empty();
		root.addClass("dc-gallery");
		const head = root.createDiv({ cls: "dc-gallery-head" });
		const titles = head.createDiv({ cls: "dc-gallery-titles" });
		titles.createEl("h2", { cls: "dc-gallery-title", text: "All designs" });
		this.count = titles.createDiv({ cls: "dc-gallery-count" });
		const tools = head.createDiv({ cls: "dc-gallery-tools" });
		const search = tools.createDiv({ cls: "dc-gallery-search" });
		setIcon(search.createSpan({ cls: "dc-gallery-search-icon" }), "search");
		const input = search.createEl("input", { type: "search", attr: { placeholder: "Search designs…", "aria-label": "Search designs" } });
		input.addEventListener("input", () => {
			this.query = input.value;
			this.render();
		});
		this.folders = dropdown<string>(tools, [{ value: ALL, label: "All folders" }], (v) => {
			this.folder = v === ALL ? null : v;
			this.render();
		}, { title: "Folder", cls: "dc-gallery-folder" });
		this.folders.set(ALL);
		const create = tools.createEl("button", { cls: "mod-cta dc-gallery-new" });
		setIcon(create.createSpan(), "plus");
		create.createSpan({ text: "New design" });
		create.addEventListener("click", () => void this.plugin.createDesign());
		this.grid = root.createDiv({ cls: "dc-gallery-grid", attr: { role: "list" } });
		this.observer = new IntersectionObserver((seen) => {
			for (const s of seen) if (s.isIntersecting) void this.drawCard(s.target as HTMLElement);
		}, { root, rootMargin: "200px" });
		const changed = (f: unknown) => {
			if (f instanceof TFile && f.extension === DESIGN_EXTENSION) this.refresh();
		};
		this.registerEvent(this.app.vault.on("create", changed));
		this.registerEvent(this.app.vault.on("delete", changed));
		this.registerEvent(this.app.vault.on("rename", changed));
		this.registerEvent(this.app.vault.on("modify", changed));
		this.registerEvent(this.app.workspace.on("resize", this.redrawShown));
		this.render();
		window.setTimeout(() => input.focus(), 0);
	}

	/** Redraws the cards in view after the pane changes width. */
	private readonly redrawShown = debounce(() => {
		const top = this.contentEl.getBoundingClientRect();
		for (const card of Array.from(this.grid.children) as HTMLElement[]) {
			const r = card.getBoundingClientRect();
			if (r.bottom > top.top - 200 && r.top < top.bottom + 200) void this.drawCard(card);
		}
	}, 200, true);

	async onClose(): Promise<void> {
		this.observer?.disconnect();
		this.images?.dispose();
	}

	private entries(): GalleryEntry[] {
		return this.app.vault
			.getFiles()
			.filter((f) => f.extension === DESIGN_EXTENSION)
			.map((f) => ({ path: f.path, name: f.basename, folder: folderOf(f.path), mtime: f.stat.mtime }));
	}

	private render(): void {
		const all = this.entries();
		const folders = designFolders(all).filter(Boolean);
		if (this.folder !== null && !folders.includes(this.folder)) this.folder = null;
		this.folders.setOptions([{ value: ALL, label: "All folders" }, ...folders.map((f) => ({ value: f, label: f, icon: "folder" }))]);
		this.folders.set(this.folder ?? ALL);
		const shown = filterDesigns(all, this.query, this.folder);
		this.count.setText(shown.length === all.length ? `${all.length} ${all.length === 1 ? "design" : "designs"}` : `${shown.length} of ${all.length}`);
		this.observer?.disconnect();
		this.grid.empty();
		if (!all.length) return this.empty("No designs yet", "Make one and it shows up here.");
		if (!shown.length) return this.empty("Nothing matches", "Try another word, or choose All folders.");
		for (const e of shown) this.card(e);
	}

	private empty(title: string, sub: string): void {
		const box = this.grid.createDiv({ cls: "dc-gallery-empty" });
		box.createDiv({ cls: "dc-gallery-empty-title", text: title });
		box.createDiv({ text: sub });
	}

	private card(e: GalleryEntry): void {
		// The card opens the design; beside it, a button for the rest of what can be done with it.
		const item = this.grid.createDiv({ cls: "dc-gallery-item", attr: { role: "listitem" } });
		const card = item.createEl("button", { cls: "dc-gallery-card", attr: { "data-path": e.path, "aria-label": `Open ${e.name}` } });
		const thumb = card.createDiv({ cls: "dc-gallery-thumb" });
		thumb.createEl("canvas");
		const meta = card.createDiv({ cls: "dc-gallery-meta" });
		meta.createDiv({ cls: "dc-gallery-name", text: e.name });
		const sub = meta.createDiv({ cls: "dc-gallery-sub" });
		if (e.folder) sub.createSpan({ cls: "dc-gallery-path", text: e.folder });
		sub.createSpan({ cls: "dc-gallery-time", text: moment(e.mtime).fromNow(), attr: { title: moment(e.mtime).format("LLL") } });
		card.addEventListener("click", (ev) => this.openDesign(e.path, Keymap.isModEvent(ev)));
		card.addEventListener("auxclick", (ev) => {
			if (ev.button === 1) this.openDesign(e.path, "tab");
		});
		card.addEventListener("contextmenu", (ev) => {
			ev.preventDefault();
			this.menu(e.path, ev);
		});
		const more = item.createEl("button", { cls: "dc-gallery-more clickable-icon", attr: { "aria-label": `More for ${e.name}`, "aria-haspopup": "menu" } });
		setIcon(more, "ellipsis");
		setTooltip(more, "Open, copy link, version history…");
		more.addEventListener("click", (ev) => {
			ev.stopPropagation();
			more.addClass("is-open");
			this.menu(e.path, more, () => more.removeClass("is-open"));
		});
		this.observer?.observe(card);
	}

	/** Draws a card's picture once it scrolls into view, and again only if the file changed. */
	private async drawCard(card: HTMLElement): Promise<void> {
		const path = card.dataset.path ?? "";
		const file = this.app.vault.getFileByPath(path);
		if (!file) return;
		const canvas = card.querySelector("canvas");
		const thumb = canvas?.parentElement;
		if (!canvas || !thumb) return;
		const box = { width: Math.max(THUMB.width, Math.floor(thumb.clientWidth - 2)), height: THUMB.height };
		const stamp = `${file.stat.mtime}|${box.width}`;
		if (canvas.dataset.stamp === stamp) return;
		canvas.dataset.stamp = stamp;
		const ok = await drawPreview(this.app, file, canvas, box, this.images);
		card.toggleClass("is-blank", !ok);
	}

	private openDesign(path: string, where: PaneType | boolean): void {
		const file = this.app.vault.getFileByPath(path);
		if (file) void this.app.workspace.getLeaf(where).openFile(file);
	}

	private menu(path: string, e: MouseEvent | HTMLElement, onClose?: () => void): void {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return;
		const menu = new PopMenu();
		const item = (title: string, icon: string, run: () => void) => menu.addItem((i) => i.setTitle(title).setIcon(icon).onClick(run));
		item("Open", "file-text", () => this.openDesign(path, false));
		item("Open in new tab", "file-plus", () => this.openDesign(path, "tab"));
		item("Open to the right", "separator-vertical", () => this.openDesign(path, "split"));
		item("Open in new window", "picture-in-picture-2", () => this.openDesign(path, "window"));
		menu.addSeparator();
		item("Copy link", "link", () => void navigator.clipboard.writeText(this.app.fileManager.generateMarkdownLink(file, "")));
		item("Version history", "history", () => this.plugin.showHistory(file));
		menu.addSeparator();
		const r = e instanceof HTMLElement ? e.getBoundingClientRect() : null;
		const at = r ? { x: r.left, y: r.bottom + 4 } : { x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY };
		item("More file actions…", "more-horizontal", () => {
			const more = new Menu();
			this.app.workspace.trigger("file-menu", more, file, "design-canvas-gallery");
			more.showAtPosition(at);
		});
		if (onClose) menu.onClose(onClose);
		if (e instanceof HTMLElement) menu.showAt(e, "below");
		else menu.showAtMouseEvent(e);
	}
}
