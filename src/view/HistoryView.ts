import { ItemView, Modal, Notice, TFile, ViewStateResult, WorkspaceLeaf, setIcon, setTooltip } from "obsidian";
import { Doc, emptyFile } from "../engine/document";
import { exportBounds } from "../engine/export";
import { multiply, unionRects, type Rect } from "../engine/geometry";
import { diffDocs, outermost, type DocDiff } from "../engine/history";
import { imagePathsIn } from "../engine/images";
import { drawNode } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import { DesignGit, type Commit } from "../git";
import type DesignCanvasPlugin from "../main";
import { DesignView, parseFile } from "./DesignView";
import { VaultImages } from "./images";
import { promptName } from "./prompt";

export const VIEW_TYPE_HISTORY = "design-canvas-history";

const measurer = new CanvasTextMeasurer();
const COLORS = { added: "#2fb36d", removed: "#e5484d", changed: "#f5a524" };

/** What is on the left of the comparison, against what on the right. */
interface Side {
	label: string;
	sub: string;
	read: () => Promise<string>;
}

/**
 * A design's Git history, drawn: pick a commit, or the uncommitted changes,
 * and see it beside another version with what changed marked. Added layers
 * are green, removed red and changed amber.
 */
export class HistoryView extends ItemView {
	private path: string | null = null;
	private git: DesignGit | null = null;
	private commits: Commit[] = [];
	private dirty = false;
	/** null: the uncommitted changes. */
	private selected: Commit | null = null;
	private compare: "previous" | "now" = "previous";
	private older: Doc | null = null;
	private newer: Doc | null = null;
	private diff: DocDiff | null = null;
	private pageId = "";
	private highlight = true;
	private readonly images: VaultImages;
	private panes: { left: HTMLCanvasElement; right: HTMLCanvasElement } | null = null;
	private observer: ResizeObserver | null = null;
	private token = 0;

	constructor(leaf: WorkspaceLeaf, private readonly plugin: DesignCanvasPlugin) {
		super(leaf);
		this.images = new VaultImages(this.app, () => this.draw());
	}

	getViewType(): string {
		return VIEW_TYPE_HISTORY;
	}

	getDisplayText(): string {
		return this.path ? `History: ${this.path.split("/").pop()?.replace(/\.design$/, "")}` : "Version history";
	}

	getIcon(): string {
		return "history";
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const next = (state as { file?: string } | undefined)?.file ?? null;
		if (next !== this.path) {
			this.path = next;
			this.selected = null;
		}
		await super.setState(state, result);
		await this.reload();
	}

	getState(): Record<string, unknown> {
		return { file: this.path ?? undefined };
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("dc-history-view");
		// Commits made elsewhere (a Git plugin, the terminal) show up when the design is saved or the tab comes back.
		this.registerEvent(this.app.vault.on("modify", (f) => f.path === this.path && void this.refreshStatus()));
		this.registerEvent(this.app.workspace.on("active-leaf-change", (l) => l === this.leaf && void this.reload(true)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => {
			if (old === this.path) {
				this.path = f.path;
				void this.reload();
			}
		}));
	}

	async onClose(): Promise<void> {
		this.observer?.disconnect();
	}

	private file(): TFile | null {
		return this.path ? this.app.vault.getFileByPath(this.path) : null;
	}

	/** The design as it is now: the open editor's state, unsaved changes included, or the file. */
	private async current(): Promise<string> {
		let view: DesignView | null = null;
		this.app.workspace.iterateAllLeaves((l) => {
			if (!view && l.view instanceof DesignView && l.view.file?.path === this.path) view = l.view;
		});
		const open: DesignView | null = view;
		if (open) return JSON.stringify((open as DesignView).editor.doc.toFile(), null, "\t") + "\n";
		const f = this.file();
		return f ? this.app.vault.read(f) : "";
	}

	private async refreshStatus(): Promise<void> {
		if (!this.git || !this.path) return;
		const was = this.dirty;
		this.dirty = await this.git.changed(this.path).catch(() => false);
		if (was !== this.dirty || this.selected === null || this.compare === "now") void this.reload(true);
	}

	private async reload(keep = false): Promise<void> {
		const token = ++this.token;
		const el = this.contentEl;
		const file = this.file();
		if (!file) {
			el.empty();
			el.createDiv({ cls: "dc-history-empty", text: "The design isn't in the vault any more." });
			return;
		}
		const why = DesignGit.unavailable(this.app);
		this.git = why ? null : await DesignGit.open(this.app);
		if (token !== this.token) return;
		if (!this.git) return this.renderSetup(why);
		this.commits = await this.git.log(file.path).catch(() => []);
		this.dirty = await this.git.changed(file.path).catch(() => false);
		if (token !== this.token) return;
		if (keep && this.selected) this.selected = this.commits.find((c) => c.sha === this.selected?.sha) ?? null;
		if (!this.dirty && !this.selected) this.selected = this.commits[0] ?? null;
		this.render();
		await this.choose(this.selected);
	}

	/** Not a repository yet: what history needs, and a way to start. */
	private renderSetup(why: string | null): void {
		const el = this.contentEl;
		el.empty();
		const box = el.createDiv({ cls: "dc-history-setup" });
		setIcon(box.createDiv({ cls: "dc-history-setup-icon" }), "git-branch");
		box.createEl("h3", { text: "History comes from Git" });
		if (why) {
			box.createEl("p", { text: why });
			return;
		}
		box.createEl("p", { text: "Each commit of a design becomes a version you can see beside how it is now, with what changed marked. This vault isn't a Git repository yet." });
		box.createEl("p", { cls: "dc-history-setup-sub", text: "Commit from here, from the terminal, or with a Git plugin that commits for you on a schedule." });
		const btn = box.createEl("button", { cls: "mod-cta", text: "Set up Git for this vault" });
		btn.addEventListener("click", () => {
			void DesignGit.installed(this.app).then((ok) => {
				if (!ok) return void new Notice("Git isn't installed on this computer. Install it from git-scm.com, then try again.");
				new ConfirmModal(this.plugin, "Set up Git for this vault?", "This makes the vault a Git repository by adding a hidden .git folder to it. Nothing is committed or sent anywhere until you choose to.", "Set up Git", () => {
					void DesignGit.init(this.app).then(() => this.reload());
				}).open();
			});
		});
	}

	private render(): void {
		const el = this.contentEl;
		el.empty();
		const head = el.createDiv({ cls: "dc-history-head" });
		head.createSpan({ cls: "dc-history-title", text: this.path?.split("/").pop()?.replace(/\.design$/, "") ?? "" });
		head.createSpan({ cls: "dc-history-meta", text: `${this.commits.length} ${this.commits.length === 1 ? "commit" : "commits"}` });
		const acts = head.createDiv({ cls: "dc-history-acts" });
		if (this.dirty) {
			const commit = acts.createEl("button", { cls: "mod-cta" });
			setIcon(commit.createSpan({ cls: "dc-history-btn-icon" }), "git-commit-horizontal");
			commit.createSpan({ text: "Commit…" });
			setTooltip(commit, "Commit this design alone");
			commit.addEventListener("click", () => void this.commitNow());
		}
		const open = acts.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Open the design" } });
		setIcon(open, "pen-tool");
		setTooltip(open, "Open the design");
		open.addEventListener("click", () => {
			const f = this.file();
			if (f) void this.app.workspace.getLeaf(false).openFile(f);
		});

		const body = el.createDiv({ cls: "dc-history-body" });
		const list = body.createDiv({ cls: "dc-history-list", attr: { role: "listbox", tabindex: "0", "aria-label": "Versions" } });
		const items: (Commit | null)[] = [...(this.dirty ? [null] : []), ...this.commits];
		list.addEventListener("keydown", (e) => {
			if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
			e.preventDefault();
			const i = items.indexOf(this.selected);
			const next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
			if (next !== undefined) void this.choose(next);
		});
		if (this.dirty) {
			const row = this.row(list, "circle-dot", "Uncommitted changes", "Since the last commit", null);
			row.addClass("is-uncommitted");
		}
		let day = "";
		for (const c of this.commits) {
			const m = window.moment(c.time);
			const label = m.calendar(null, { sameDay: "[Today]", lastDay: "[Yesterday]", lastWeek: "dddd", sameElse: "D MMMM YYYY" });
			if (label !== day) {
				day = label;
				list.createDiv({ cls: "dc-history-day", text: label });
			}
			this.row(list, "git-commit-horizontal", c.subject || c.sha.slice(0, 7), `${c.author} · ${m.format("HH:mm")} · ${c.sha.slice(0, 7)}`, c);
		}
		if (!items.length) list.createDiv({ cls: "dc-history-empty", text: "Not committed yet. Commit the design to start its history." });

		const main = body.createDiv({ cls: "dc-history-main" });
		const bar = main.createDiv({ cls: "dc-history-compare" });
		main.createDiv({ cls: "dc-history-summary" });
		const panes = main.createDiv({ cls: "dc-history-panes" });
		const pane = () => {
			const p = panes.createDiv({ cls: "dc-history-pane" });
			const label = p.createDiv({ cls: "dc-history-pane-label" });
			label.createSpan({ cls: "dc-history-pane-title" });
			label.createSpan({ cls: "dc-history-pane-sub" });
			return p.createDiv({ cls: "dc-history-canvas" }).createEl("canvas");
		};
		this.panes = { left: pane(), right: pane() };
		void bar;
		const foot = main.createDiv({ cls: "dc-history-foot" });
		const legend = foot.createDiv({ cls: "dc-history-legend" });
		for (const [k, label] of [["added", "Added"], ["removed", "Removed"], ["changed", "Changed"]] as const) {
			const item = legend.createSpan({ cls: "dc-history-key" });
			item.createSpan({ cls: "dc-history-swatch" }).setCssStyles({ background: COLORS[k] });
			item.createSpan({ text: label });
		}
		const hl = foot.createEl("label", { cls: "dc-history-toggle" });
		const box = hl.createEl("input", { type: "checkbox" });
		box.checked = this.highlight;
		hl.createSpan({ text: "Show changes" });
		box.addEventListener("change", () => {
			this.highlight = box.checked;
			this.draw();
		});
		const restore = foot.createEl("button", { cls: "dc-history-restore", text: "Restore this version" });
		restore.addEventListener("click", () => void this.restore());

		this.observer?.disconnect();
		this.observer = new ResizeObserver(() => this.draw());
		this.observer.observe(panes);
	}

	private row(list: HTMLElement, icon: string, title: string, sub: string, commit: Commit | null): HTMLElement {
		const row = list.createDiv({ cls: "dc-history-row", attr: { role: "option" } });
		row.toggleClass("is-selected", commit === this.selected);
		setIcon(row.createSpan({ cls: "dc-history-row-icon" }), icon);
		const t = row.createDiv({ cls: "dc-history-row-text" });
		t.createDiv({ cls: "dc-history-row-title", text: title });
		t.createDiv({ cls: "dc-history-row-sub", text: sub });
		row.addEventListener("click", () => void this.choose(commit));
		(row as HTMLElement & { commit?: Commit | null }).commit = commit;
		return row;
	}

	/** The two sides for what is selected and how it is compared. */
	private sides(): { left: Side | null; right: Side } {
		const git = this.git;
		const now: Side = { label: "Now", sub: this.dirty ? "With uncommitted changes" : "Same as the last commit", read: () => this.current() };
		const at = (c: Commit, label?: string): Side => ({ label: label ?? (c.subject || c.sha.slice(0, 7)), sub: `${c.sha.slice(0, 7)} · ${window.moment(c.time).format("D MMM, HH:mm")}`, read: () => git!.show(c) });
		const sel = this.selected;
		if (!sel) return { left: this.commits[0] ? at(this.commits[0], "Last commit") : null, right: now };
		if (this.compare === "now") return { left: at(sel), right: now };
		const prev = git?.parentOf(this.commits, sel) ?? null;
		return { left: prev ? at(prev, "Before") : null, right: at(sel, "This commit") };
	}

	private async choose(commit: Commit | null): Promise<void> {
		this.selected = commit;
		for (const row of Array.from(this.contentEl.querySelectorAll<HTMLElement & { commit?: Commit | null }>(".dc-history-row"))) row.toggleClass("is-selected", row.commit === commit);
		this.contentEl.querySelector(".dc-history-row.is-selected")?.scrollIntoView({ block: "nearest" });
		this.renderCompareBar();
		const { left, right } = this.sides();
		const token = ++this.token;
		const parse = async (s: Side | null) => {
			if (!s) return null;
			try {
				return new Doc(parseFile(await s.read()));
			} catch {
				return null;
			}
		};
		const [a, b] = await Promise.all([parse(left), parse(right)]);
		if (token !== this.token) return;
		this.older = a;
		this.newer = b;
		this.diff = b ? diffDocs(a ?? new Doc(emptyFile()), b) : null;
		if (!this.pageId || !(b?.get(this.pageId) || a?.get(this.pageId))) this.pageId = b?.pages[0] ?? a?.pages[0] ?? "";
		this.setLabels(left, right);
		this.summarize(!!left);
		const restore = this.contentEl.querySelector<HTMLButtonElement>(".dc-history-restore");
		if (restore) {
			restore.disabled = !commit;
			restore.setText(commit ? `Restore ${commit.sha.slice(0, 7)}` : "Restore this version");
		}
		const paths = new Set<string>();
		for (const doc of [a, b]) if (doc) for (const p of imagePathsIn([...doc.nodes.values()])) paths.add(p);
		await Promise.all([...paths].map((p) => this.images.load(p)));
		this.draw();
	}

	private renderCompareBar(): void {
		const bar = this.contentEl.querySelector<HTMLElement>(".dc-history-compare");
		if (!bar) return;
		bar.empty();
		if (!this.selected) {
			bar.createSpan({ cls: "dc-history-compare-label", text: "Uncommitted changes against the last commit" });
		} else {
			bar.createSpan({ cls: "dc-history-compare-label", text: "Compare with" });
			for (const [key, label] of [["previous", "The commit before"], ["now", "Now"]] as const) {
				const b = bar.createEl("button", { cls: "dc-history-compare-option", text: label });
				b.toggleClass("is-active", this.compare === key);
				b.addEventListener("click", () => {
					this.compare = key;
					void this.choose(this.selected);
				});
			}
		}
		const pages = new Map<string, string>();
		for (const doc of [this.newer, this.older]) for (const id of doc?.pages ?? []) if (!pages.has(id)) pages.set(id, doc!.must(id).name);
		if (pages.size > 1) {
			const sel = bar.createEl("select", { cls: "dropdown dc-history-page" });
			for (const [id, name] of pages) sel.createEl("option", { value: id, text: name });
			sel.value = this.pageId;
			sel.addEventListener("change", () => {
				this.pageId = sel.value;
				this.draw();
			});
		}
	}

	private setLabels(left: Side | null, right: Side): void {
		const labels = Array.from(this.contentEl.querySelectorAll(".dc-history-pane-label"));
		const set = (el: Element | undefined, s: Side | null, empty: string) => {
			if (!el) return;
			el.querySelector(".dc-history-pane-title")?.setText(s?.label ?? empty);
			el.querySelector(".dc-history-pane-sub")?.setText(s?.sub ?? "");
		};
		set(labels[0], left, "Nothing before");
		set(labels[1], right, "");
	}

	private summarize(hasLeft: boolean): void {
		const el = this.contentEl.querySelector<HTMLElement>(".dc-history-summary");
		if (!el) return;
		el.empty();
		const d = this.diff;
		if (!this.newer || !d) return void el.setText("This version couldn't be read.");
		if (!hasLeft) return void el.setText("The first commit of this design: everything in it is new.");
		const total = d.added.length + d.removed.length + d.changed.length;
		if (!total) return void el.setText("No layers changed.");
		const part = (n: number, word: string, color: string) => {
			if (!n) return;
			const s = el.createSpan({ cls: "dc-history-count" });
			s.createSpan({ cls: "dc-history-swatch" }).setCssStyles({ background: color });
			s.createSpan({ text: `${n} ${word}` });
		};
		part(d.changed.length, "changed", COLORS.changed);
		part(d.added.length, "added", COLORS.added);
		part(d.removed.length, "removed", COLORS.removed);
	}

	private topIds(doc: Doc | null): string[] {
		const page = doc?.get(this.pageId);
		return page ? page.children.filter((id) => doc!.must(id).visible) : [];
	}

	private draw(): void {
		if (!this.panes) return;
		const oldIds = this.topIds(this.older);
		const newIds = this.topIds(this.newer);
		const rects = [...(oldIds.length && this.older ? [exportBounds(this.older, oldIds)] : []), ...(newIds.length && this.newer ? [exportBounds(this.newer, newIds)] : [])];
		const bounds = unionRects(rects.filter((r) => r.width > 0 && r.height > 0));
		const d = this.diff;
		const marks = (doc: Doc | null, kinds: (keyof DocDiff)[]) =>
			!this.highlight || !doc || !d
				? []
				: kinds.flatMap((k) => outermost(doc, d[k].filter((id) => doc.get(id) && pageOf(doc, id) === this.pageId)).map((id) => ({ rect: doc.worldBounds(id), color: COLORS[k] })));
		this.paint(this.panes.left, this.older, oldIds, bounds, marks(this.older, ["removed", "changed"]));
		this.paint(this.panes.right, this.newer, newIds, bounds, this.older ? marks(this.newer, ["added", "changed"]) : []);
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

	private async commitNow(): Promise<void> {
		const file = this.file();
		if (!file || !this.git) return;
		const message = await promptName(this.app, "Commit message", `Update ${file.basename}`, "Commit");
		if (!message) return;
		// Unsaved edits go in too.
		let view: DesignView | null = null;
		this.app.workspace.iterateAllLeaves((l) => {
			if (!view && l.view instanceof DesignView && l.view.file?.path === file.path) view = l.view;
		});
		const open: DesignView | null = view;
		if (open) await (open as DesignView).save();
		try {
			await this.git.commit(file.path, message);
			new Notice(`Committed ${file.basename}`);
		} catch (err) {
			new Notice(`Couldn't commit: ${err instanceof Error ? err.message : String(err)}`);
		}
		this.selected = null;
		await this.reload();
	}

	private async restore(): Promise<void> {
		const c = this.selected;
		const file = this.file();
		if (!c || !file || !this.git) return;
		const content = await this.git.show(c);
		try {
			parseFile(content);
		} catch {
			return void new Notice("This version couldn't be read, so it wasn't restored.");
		}
		const go = async () => {
			await this.app.vault.modify(file, content);
			new Notice(`Restored ${file.basename} to ${c.sha.slice(0, 7)}. Commit it to keep it in the history.`);
			this.selected = null;
			await this.reload();
		};
		if (this.dirty)
			new ConfirmModal(this.plugin, "Replace uncommitted changes?", "The design has changes that aren't committed. Restoring replaces them, and they can't be brought back from the history. Commit first to keep them.", "Restore anyway", () => void go()).open();
		else await go();
	}
}

function pageOf(doc: Doc, id: string): string | null {
	let n = doc.get(id);
	while (n?.parent) n = doc.get(n.parent);
	return n?.id ?? null;
}

class ConfirmModal extends Modal {
	constructor(plugin: DesignCanvasPlugin, private readonly heading: string, private readonly text: string, private readonly action: string, private readonly onYes: () => void) {
		super(plugin.app);
	}

	onOpen(): void {
		this.titleEl.setText(this.heading);
		this.contentEl.createEl("p", { text: this.text });
		const row = this.contentEl.createDiv({ cls: "modal-button-container" });
		row.createEl("button", { cls: "mod-cta", text: this.action }).addEventListener("click", () => {
			this.close();
			this.onYes();
		});
		row.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
	}
}

/** Opens a design's history in a new tab, or the tab already showing it. */
export async function openHistory(plugin: DesignCanvasPlugin, file: TFile): Promise<void> {
	let leaf: WorkspaceLeaf | null = null;
	plugin.app.workspace.iterateAllLeaves((l) => {
		if (!leaf && l.view instanceof HistoryView && l.view.getState().file === file.path) leaf = l;
	});
	const target: WorkspaceLeaf = leaf ?? plugin.app.workspace.getLeaf("tab");
	await target.setViewState({ type: VIEW_TYPE_HISTORY, active: true, state: { file: file.path } });
	plugin.app.workspace.setActiveLeaf(target, { focus: true });
}
