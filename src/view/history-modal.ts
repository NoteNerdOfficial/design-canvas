import { App, Modal, Notice, TFile, setIcon } from "obsidian";
import { Doc } from "../engine/document";
import { exportBounds } from "../engine/export";
import { multiply, unionRects, type Rect } from "../engine/geometry";
import { diffDocs, outermost, type DocDiff } from "../engine/history";
import { imagePathsIn } from "../engine/images";
import { drawNode } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import type { VersionStore, Version } from "../history-store";
import { parseFile } from "./DesignView";
import { VaultImages } from "./images";
import { promptName } from "./prompt";
import { PopMenu } from "./popover";

const measurer = new CanvasTextMeasurer();
const COLORS = { added: "#2fb36d", removed: "#e5484d", changed: "#f5a524" };

/**
 * A design's past versions beside how it is now, with what changed marked:
 * added layers in green, removed in red, changed in amber. Any version can
 * be restored; the current one is kept in the history first.
 */
export class HistoryModal extends Modal {
	private versions: Version[] = [];
	private selected: Version | null = null;
	private older: Doc | null = null;
	private now: Doc;
	private pageId: string;
	private diff: DocDiff | null = null;
	private highlight = true;
	private readonly images: VaultImages;
	private listEl!: HTMLElement;
	private leftCanvas!: HTMLCanvasElement;
	private rightCanvas!: HTMLCanvasElement;
	private leftLabel!: HTMLElement;
	private summaryEl!: HTMLElement;
	private pageSelect!: HTMLSelectElement;
	private restoreBtn!: HTMLButtonElement;
	private observer: ResizeObserver | null = null;
	private loadToken = 0;

	constructor(
		app: App,
		private readonly file: TFile,
		private readonly store: VersionStore,
		private readonly current: () => string,
		pageId?: string,
	) {
		super(app);
		this.now = new Doc(parseFile(current()));
		this.pageId = pageId && this.now.get(pageId) ? pageId : this.now.pages[0];
		this.images = new VaultImages(app, () => this.draw());
	}

	onOpen(): void {
		this.modalEl.addClass("dc-history");
		this.titleEl.setText(`Version history · ${this.file.basename}`);
		const body = this.contentEl.createDiv({ cls: "dc-history-body" });
		const side = body.createDiv({ cls: "dc-history-side" });
		const save = side.createEl("button", { cls: "dc-history-save", text: "Save this version…" });
		setIcon(save.createSpan({ cls: "dc-history-save-icon" }), "bookmark-plus");
		save.prepend(save.lastChild as Node);
		save.addEventListener("click", () => void this.saveNamed());
		this.listEl = side.createDiv({ cls: "dc-history-list", attr: { role: "listbox", tabindex: "0", "aria-label": "Versions" } });
		this.listEl.addEventListener("keydown", (e) => {
			if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
			e.preventDefault();
			const i = this.selected ? this.versions.indexOf(this.selected) : -1;
			const next = this.versions[Math.max(0, Math.min(this.versions.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
			if (next) void this.choose(next);
		});

		const main = body.createDiv({ cls: "dc-history-main" });
		const bar = main.createDiv({ cls: "dc-history-bar" });
		this.summaryEl = bar.createDiv({ cls: "dc-history-summary" });
		this.pageSelect = bar.createEl("select", { cls: "dropdown dc-history-page" });
		this.pageSelect.addEventListener("change", () => {
			this.pageId = this.pageSelect.value;
			this.draw();
		});
		const hl = bar.createEl("label", { cls: "dc-history-toggle" });
		const box = hl.createEl("input", { type: "checkbox" });
		box.checked = this.highlight;
		hl.createSpan({ text: "Show changes" });
		box.addEventListener("change", () => {
			this.highlight = box.checked;
			this.draw();
		});

		const panes = main.createDiv({ cls: "dc-history-panes" });
		const pane = (label: string) => {
			const p = panes.createDiv({ cls: "dc-history-pane" });
			const l = p.createDiv({ cls: "dc-history-pane-label", text: label });
			const c = p.createDiv({ cls: "dc-history-canvas" }).createEl("canvas");
			return { l, c };
		};
		const left = pane("Choose a version");
		this.leftLabel = left.l;
		this.leftCanvas = left.c;
		this.rightCanvas = pane("Now").c;

		const foot = main.createDiv({ cls: "dc-history-foot" });
		const legend = foot.createDiv({ cls: "dc-history-legend" });
		for (const [k, label] of [["added", "Added"], ["removed", "Removed"], ["changed", "Changed"]] as const) {
			const item = legend.createSpan({ cls: "dc-history-key" });
			item.createSpan({ cls: "dc-history-swatch" }).setCssStyles({ background: COLORS[k] });
			item.createSpan({ text: label });
		}
		this.restoreBtn = foot.createEl("button", { cls: "mod-cta", text: "Restore this version" });
		this.restoreBtn.disabled = true;
		this.restoreBtn.addEventListener("click", () => void this.restore());

		this.observer = new ResizeObserver(() => this.draw());
		this.observer.observe(panes);
		void this.load();
	}

	onClose(): void {
		this.observer?.disconnect();
		this.contentEl.empty();
	}

	private async load(select?: string): Promise<void> {
		this.versions = await this.store.list(this.file.path);
		this.renderList();
		const pick = this.versions.find((v) => v.id === select) ?? this.versions[0];
		if (pick) await this.choose(pick);
		else {
			this.fillPages();
			this.summaryEl.setText("No earlier versions yet. One is kept each time the design opens, and every ten minutes while you work.");
			this.draw();
		}
	}

	private renderList(): void {
		this.listEl.empty();
		let day = "";
		for (const v of this.versions) {
			const m = window.moment(v.time);
			const label = m.calendar(null, { sameDay: "[Today]", lastDay: "[Yesterday]", lastWeek: "dddd", sameElse: "D MMMM YYYY" });
			if (label !== day) {
				day = label;
				this.listEl.createDiv({ cls: "dc-history-day", text: label });
			}
			const row = this.listEl.createDiv({ cls: "dc-history-row", attr: { role: "option" } });
			row.toggleClass("is-selected", v === this.selected);
			const icon = row.createSpan({ cls: "dc-history-row-icon" });
			setIcon(icon, v.source === "git" ? "git-commit-horizontal" : v.source === "saved" ? "bookmark" : "history");
			const t = row.createDiv({ cls: "dc-history-row-text" });
			t.createDiv({ cls: "dc-history-row-title", text: v.name ?? m.format("HH:mm") });
			t.createDiv({ cls: "dc-history-row-sub", text: `${v.name ? `${m.format("HH:mm")} · ` : ""}${v.source === "git" ? "Commit" : v.source === "saved" ? "Saved version" : "Kept automatically"}` });
			row.addEventListener("click", () => void this.choose(v));
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.rowMenu(v, e);
			});
		}
	}

	private rowMenu(v: Version, e: MouseEvent): void {
		const menu = new PopMenu();
		menu.addItem((i) => i.setTitle("Restore this version").setIcon("rotate-ccw").onClick(() => void this.choose(v).then(() => this.restore())));
		if (v.source !== "git") {
			menu.addItem((i) => i.setTitle(v.name ? "Rename…" : "Name this version…").setIcon("pencil").onClick(() => void this.rename(v)));
			menu.addItem((i) =>
				i.setTitle("Delete version").setIcon("trash-2").onClick(() => {
					void this.store.remove(v).then(() => this.load());
				}),
			);
		}
		menu.showAtMouseEvent(e);
	}

	private async choose(v: Version): Promise<void> {
		this.selected = v;
		for (const [i, row] of Array.from(this.listEl.querySelectorAll(".dc-history-row")).entries()) row.toggleClass("is-selected", this.versions[i] === v);
		this.listEl.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
		const token = ++this.loadToken;
		let doc: Doc | null = null;
		try {
			doc = new Doc(parseFile(await v.read()));
		} catch {
			doc = null;
		}
		if (token !== this.loadToken) return;
		this.older = doc;
		this.now = new Doc(parseFile(this.current()));
		this.diff = doc ? diffDocs(doc, this.now) : null;
		const m = window.moment(v.time);
		this.leftLabel.setText(v.name ? `${v.name} · ${m.format("D MMM, HH:mm")}` : m.format("D MMM, HH:mm"));
		this.restoreBtn.disabled = !doc;
		this.fillPages();
		this.summarize();
		await this.loadImages();
		this.draw();
	}

	private summarize(): void {
		this.summaryEl.empty();
		if (!this.older || !this.diff) return void this.summaryEl.setText("This version couldn't be read.");
		const d = this.diff;
		const total = d.added.length + d.removed.length + d.changed.length;
		if (!total) return void this.summaryEl.setText("Same as now.");
		const part = (n: number, word: string, color: string) => {
			if (!n) return;
			const s = this.summaryEl.createSpan({ cls: "dc-history-count" });
			s.createSpan({ cls: "dc-history-swatch" }).setCssStyles({ background: color });
			s.createSpan({ text: `${n} ${word}` });
		};
		part(d.changed.length, "changed", COLORS.changed);
		part(d.added.length, "added", COLORS.added);
		part(d.removed.length, "removed", COLORS.removed);
		this.summaryEl.createSpan({ cls: "dc-history-since", text: "since this version" });
	}

	private fillPages(): void {
		const pages = new Map<string, string>();
		for (const id of this.now.pages) pages.set(id, this.now.must(id).name);
		for (const id of this.older?.pages ?? []) if (!pages.has(id)) pages.set(id, `${this.older?.must(id).name ?? id} (removed)`);
		if (!pages.has(this.pageId)) this.pageId = this.now.pages[0];
		this.pageSelect.empty();
		for (const [id, name] of pages) this.pageSelect.createEl("option", { value: id, text: name });
		this.pageSelect.value = this.pageId;
		this.pageSelect.toggleClass("is-hidden", pages.size < 2);
	}

	private async loadImages(): Promise<void> {
		const paths = new Set<string>();
		for (const doc of [this.older, this.now]) if (doc) for (const p of imagePathsIn([...doc.nodes.values()])) paths.add(p);
		await Promise.all([...paths].map((p) => this.images.load(p)));
	}

	private topIds(doc: Doc | null): string[] {
		const page = doc?.get(this.pageId);
		return page ? page.children.filter((id) => doc!.must(id).visible) : [];
	}

	private draw(): void {
		if (!this.leftCanvas) return;
		const oldIds = this.topIds(this.older);
		const newIds = this.topIds(this.now);
		const rects = [...(oldIds.length && this.older ? [exportBounds(this.older, oldIds)] : []), ...(newIds.length ? [exportBounds(this.now, newIds)] : [])];
		const bounds = unionRects(rects.filter((r) => r.width > 0 && r.height > 0));
		const d = this.diff;
		const marks = (doc: Doc | null, kinds: (keyof DocDiff)[]) =>
			!this.highlight || !doc || !d
				? []
				: kinds.flatMap((k) => outermost(doc, d[k].filter((id) => doc.get(id) && pageOf(doc, id) === this.pageId)).map((id) => ({ rect: doc.worldBounds(id), color: COLORS[k] })));
		this.paint(this.leftCanvas, this.older, oldIds, bounds, marks(this.older, ["removed", "changed"]));
		this.paint(this.rightCanvas, this.now, newIds, bounds, marks(this.now, ["added", "changed"]));
	}

	private paint(canvas: HTMLCanvasElement, doc: Doc | null, ids: string[], b: Rect | null, marks: { rect: Rect; color: string }[]): void {
		const host = canvas.parentElement;
		if (!host) return;
		const box = { width: host.clientWidth, height: host.clientHeight };
		const dpr = window.devicePixelRatio || 1;
		canvas.width = Math.max(1, Math.round(box.width * dpr));
		canvas.height = Math.max(1, Math.round(box.height * dpr));
		canvas.setCssStyles({ width: `${box.width}px`, height: `${box.height}px` });
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		if (!doc || !b) return;
		const pad = 24;
		const fit = Math.min((box.width - pad * 2) / b.width, (box.height - pad * 2) / b.height, 2);
		const ox = (box.width - b.width * fit) / 2 - b.x * fit;
		const oy = (box.height - b.height * fit) / 2 - b.y * fit;
		const scale = fit * dpr;
		for (const id of ids) {
			const m = multiply([scale, 0, 0, scale, ox * dpr, oy * dpr], doc.parentMatrix(id));
			ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
			drawNode(ctx, doc, id, { measurer, scale, images: this.images });
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		for (const { rect, color } of marks) {
			const x = ox + rect.x * fit;
			const y = oy + rect.y * fit;
			ctx.fillStyle = color;
			ctx.globalAlpha = 0.14;
			ctx.fillRect(x, y, rect.width * fit, rect.height * fit);
			ctx.globalAlpha = 1;
			ctx.strokeStyle = color;
			ctx.lineWidth = 2;
			ctx.strokeRect(x - 1, y - 1, rect.width * fit + 2, rect.height * fit + 2);
		}
	}

	private async saveNamed(): Promise<void> {
		const name = await promptName(this.app, "Name this version", window.moment().format("D MMM, HH:mm"));
		if (!name) return;
		await this.store.save(this.file.path, this.current(), name);
		new Notice(`Saved "${name}"`);
		await this.load();
	}

	private async rename(v: Version): Promise<void> {
		const name = await promptName(this.app, "Name this version", v.name ?? "", "Rename");
		if (!name) return;
		const content = await v.read();
		await this.store.remove(v);
		await this.store.saveAt(this.file.path, content, name, v.time);
		await this.load();
	}

	private async restore(): Promise<void> {
		const v = this.selected;
		if (!v) return;
		const content = await v.read();
		try {
			parseFile(content);
		} catch {
			return void new Notice("This version couldn't be read, so it wasn't restored.");
		}
		await this.store.save(this.file.path, this.current(), "Before restoring");
		await this.app.vault.modify(this.file, content);
		new Notice("Restored. How it was before is saved in the history as “Before restoring”.");
		this.close();
	}
}

function pageOf(doc: Doc, id: string): string | null {
	let n = doc.get(id);
	while (n?.parent) n = doc.get(n.parent);
	return n?.id ?? null;
}
