import { ItemView, Modal, Notice, TFile, ViewStateResult, WorkspaceLeaf, setIcon, setTooltip } from "obsidian";
import { Doc, emptyFile } from "../engine/document";
import { Editor } from "../engine/editor";
import { exportBounds } from "../engine/export";
import { multiply, unionRects, type Rect } from "../engine/geometry";
import { changesByFrame, diffDocs, type ChangeKind, type DocDiff, type FrameChange } from "../engine/history";
import { imagePathsIn } from "../engine/images";
import { drawNode } from "../engine/render";
import { CanvasTextMeasurer } from "../engine/text";
import { DesignGit, type Commit } from "../git";
import type DesignCanvasPlugin from "../main";
import { DesignView, parseFile } from "./DesignView";
import { VaultImages } from "./images";
import { availablePath } from "./notes";
import { promptName } from "./prompt";
import { RestoreModal, type RestoreChoice, type RestoreHow } from "./restore-modal";

export const VIEW_TYPE_HISTORY = "design-canvas-history";

const measurer = new CanvasTextMeasurer();
/** The room the floating bar takes at the bottom of the panes. */
const DOCK = 60;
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
	/** The page's changes, a group per frame. */
	private frames: FrameChange[] = [];
	/** What the panes are showing: one frame, one layer in it, or (null) the whole page. */
	private focus: { frame: number; layer: number | null } | null = null;
	/** Shared by both panes, so the same spot lines up before and after: the world point at the centre, and the zoom. */
	private cam = { x: 0, y: 0, zoom: 1 };
	private needsFit = true;
	/** The view was zoomed or panned by hand, so a resize keeps it rather than fitting again. */
	private camMoved = false;
	/** Side by side, or one view with a divider to drag between before and after. */
	private mode: "side" | "swipe" = "side";
	/** Where the divider is in swipe mode, from 0 (all after) to 1 (all before). */
	private swipe = 0.5;
	private drawFrame = 0;
	private sideLabels: { left: Side | null; right: Side } | null = null;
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
		this.registerEvent(this.app.workspace.on("active-leaf-change", (l) => l === this.leaf && void this.reload()));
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

	/** The tab the design is open in, once it is loaded there. */
	private openView(): DesignView | null {
		let view: DesignView | null = null;
		this.app.workspace.iterateAllLeaves((l) => {
			if (!view && l.view instanceof DesignView && l.view.isLoaded && l.view.file?.path === this.path) view = l.view;
		});
		return view;
	}

	/** The design as it is now: the open editor's state, unsaved changes included, or the file. */
	private async current(): Promise<string> {
		const open = this.openView();
		if (open) return JSON.stringify(open.editor.doc.toFile(), null, "\t") + "\n";
		const f = this.file();
		return f ? this.app.vault.read(f) : "";
	}

	private async refreshStatus(): Promise<void> {
		if (!this.git || !this.path) return;
		const was = this.dirty;
		this.dirty = await this.git.changed(this.path).catch(() => false);
		if (was !== this.dirty || this.selected === null || this.compare === "now") void this.reload();
	}

	private async reload(): Promise<void> {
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
		// The list is read afresh, so the selection is found again by its sha: the old object isn't in the new list.
		if (this.selected) this.selected = this.commits.find((c) => c.sha === this.selected?.sha) ?? null;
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
		const btn = box.createEl("button", { cls: "dc-history-pill is-main", text: "Set up Git for this vault" });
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
			const commit = acts.createEl("button", { cls: "dc-history-pill is-main" });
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
		main.createDiv({ cls: "dc-history-compare" });
		const where = main.createDiv({ cls: "dc-history-where" });
		where.createDiv({ cls: "dc-history-nav" });
		where.createDiv({ cls: "dc-history-summary" });
		const stage = main.createDiv({ cls: "dc-history-stage" });
		const view = stage.createDiv({ cls: "dc-history-compared" });
		const panes = view.createDiv({ cls: "dc-history-panes", attr: { tabindex: "0", "aria-label": "Comparison. Arrow keys step through changes; scroll to pan, pinch or ⌘-scroll to zoom." } });
		panes.toggleClass("is-swipe", this.mode === "swipe");
		const pane = () => {
			const p = panes.createDiv({ cls: "dc-history-pane" });
			const label = p.createDiv({ cls: "dc-history-pane-label" });
			label.createSpan({ cls: "dc-history-pane-title" });
			label.createSpan({ cls: "dc-history-pane-sub" });
			return p.createDiv({ cls: "dc-history-canvas" }).createEl("canvas");
		};
		this.panes = { left: pane(), right: pane() };
		const handle = this.panes.right.parentElement!.createDiv({ cls: "dc-history-swipe", attr: { role: "slider", tabindex: "0", "aria-label": "Divider between before and after", "aria-valuemin": "0", "aria-valuemax": "100" } });
		handle.createDiv({ cls: "dc-history-swipe-knob" });
		this.wirePanes(panes, handle);
		stage.createDiv({ cls: "dc-history-changes", attr: { "aria-label": "Changes" } });
		this.renderDock(view.createDiv({ cls: "dc-history-dock", attr: { role: "toolbar", "aria-label": "Comparison" } }));

		this.observer?.disconnect();
		this.observer = new ResizeObserver(() => {
			if (!this.camMoved) this.needsFit = true;
			this.draw();
		});
		this.observer.observe(panes);
	}

	/** The bar floating over the comparison: the zoom, whether changes are marked, and restoring. */
	private renderDock(dock: HTMLElement): void {
		const icon = (name: string, label: string, run: () => void) => {
			const b = dock.createEl("button", { cls: "dc-history-nav-btn clickable-icon", attr: { "aria-label": label } });
			setIcon(b, name);
			setTooltip(b, label);
			b.addEventListener("click", run);
			return b;
		};
		icon("minus", "Zoom out (-)", () => this.zoomBy(1 / 1.25));
		const pct = dock.createEl("button", { cls: "dc-history-zoom-pct", text: `${Math.round(this.cam.zoom * 100)}%` });
		setTooltip(pct, "Fit (⇧1)");
		pct.addEventListener("click", () => this.refit());
		icon("plus", "Zoom in (+)", () => this.zoomBy(1.25));
		dock.createDiv({ cls: "dc-history-dock-sep" });
		const marks = icon("scan-eye", "Mark what changed", () => {
			this.highlight = !this.highlight;
			show();
			this.draw();
		});
		const show = () => {
			marks.toggleClass("is-active", this.highlight);
			marks.setAttr("aria-pressed", String(this.highlight));
		};
		show();
		const restore = dock.createEl("button", { cls: "dc-history-pill is-main dc-history-restore" });
		setIcon(restore.createSpan({ cls: "dc-history-btn-icon" }), "rotate-ccw");
		restore.createSpan({ text: "Restore…" });
		setTooltip(restore, "Bring back this frame or the whole design. You choose whether it replaces the current one.");
		restore.disabled = !this.commits.length;
		restore.addEventListener("click", () => void this.openRestore());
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
		this.renderCompareBar();
		this.loadChanges();
		this.setLabels(left, right);
		this.summarize(!!left);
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
			const seg = bar.createDiv({ cls: "dc-history-mode dc-history-against", attr: { role: "radiogroup", "aria-label": "Compare with" } });
			for (const [key, label] of [["previous", "The commit before"], ["now", "Now"]] as const) {
				const b = seg.createEl("button", { cls: "dc-history-compare-option", text: label, attr: { role: "radio", "aria-checked": String(this.compare === key) } });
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
				this.loadChanges();
				this.summarize(!!this.older);
			});
		}
		this.modeSwitch(bar);
	}

	private setLabels(left: Side | null, right: Side): void {
		this.sideLabels = { left, right };
		const labels = Array.from(this.contentEl.querySelectorAll(".dc-history-pane-label"));
		const set = (el: Element | undefined, title: string, sub: string) => {
			if (!el) return;
			el.querySelector(".dc-history-pane-title")?.setText(title);
			el.querySelector(".dc-history-pane-sub")?.setText(sub);
		};
		set(labels[0], left?.label ?? "Nothing before", left?.sub ?? "");
		if (this.mode === "swipe") set(labels[1], `${left?.label ?? "Nothing before"}  ↔  ${right.label}`, "Drag the divider, or press ← → while it has focus");
		else set(labels[1], right.label, right.sub);
	}

	/** Side by side or swipe, at the end of the compare bar. */
	private modeSwitch(bar: HTMLElement): void {
		const seg = bar.createDiv({ cls: "dc-history-mode", attr: { role: "radiogroup", "aria-label": "How to compare" } });
		for (const [key, label, icon] of [["side", "Side by side", "columns-2"], ["swipe", "Swipe", "split-square-horizontal"]] as const) {
			const b = seg.createEl("button", { cls: "dc-history-mode-opt clickable-icon", attr: { role: "radio", "aria-checked": String(this.mode === key), "aria-label": label } });
			setIcon(b, icon);
			setTooltip(b, label);
			b.toggleClass("is-active", this.mode === key);
			b.addEventListener("click", () => {
				if (this.mode === key) return;
				this.mode = key;
				this.contentEl.querySelector(".dc-history-panes")?.toggleClass("is-swipe", key === "swipe");
				this.renderCompareBar();
				if (this.sideLabels) this.setLabels(this.sideLabels.left, this.sideLabels.right);
				this.needsFit = true;
				this.draw();
			});
		}
	}

	// ------------------------------------------------------------ changes, one frame at a time

	/** Groups the page's changes by frame and opens on the first, or on the whole page when there is nothing to step through. */
	private loadChanges(): void {
		const key = (fs: FrameChange[]) => JSON.stringify([this.pageId, fs.map((g) => [g.id, g.layers.map((l) => l.id + l.kind)])]);
		const before = key(this.frames);
		this.frames = this.newer && this.diff ? changesByFrame(this.older, this.newer, this.diff, this.pageId) : [];
		// The same changes again (the tab came back, the design was saved): stay where you were.
		const same = before === key(this.frames) && this.frames.length > 0;
		if (!same) {
			// A first commit is all new: the whole page says more than its frames one at a time.
			this.focus = this.older && this.frames.length ? { frame: 0, layer: null } : null;
			this.needsFit = true;
		}
		this.renderNav();
		this.renderChanges();
		this.draw();
	}

	private setFocus(focus: { frame: number; layer: number | null } | null): void {
		this.focus = focus;
		this.needsFit = true;
		this.renderNav();
		this.renderChanges();
		this.draw();
		this.contentEl.querySelector(".dc-history-change.is-current, .dc-history-change-layer.is-current")?.scrollIntoView({ block: "nearest" });
	}

	/** Steps to the next or previous frame with changes; from the whole page, to the first or last. */
	private stepFrame(dir: 1 | -1): void {
		const n = this.frames.length;
		if (!n) return;
		if (!this.focus) return this.setFocus({ frame: dir > 0 ? 0 : n - 1, layer: null });
		const next = this.focus.frame + dir;
		if (next < 0 || next >= n) return;
		this.setFocus({ frame: next, layer: null });
	}

	/** Steps through the changed layers of the frame in view, then on into the next frame. */
	private stepLayer(dir: 1 | -1): void {
		if (!this.frames.length) return;
		if (!this.focus) return this.setFocus({ frame: 0, layer: 0 });
		const g = this.frames[this.focus.frame];
		const at = this.focus.layer;
		if (dir > 0) {
			if (at === null) return this.setFocus({ frame: this.focus.frame, layer: 0 });
			if (at + 1 < g.layers.length) return this.setFocus({ frame: this.focus.frame, layer: at + 1 });
			if (this.focus.frame + 1 < this.frames.length) return this.setFocus({ frame: this.focus.frame + 1, layer: 0 });
		} else {
			if (at !== null && at > 0) return this.setFocus({ frame: this.focus.frame, layer: at - 1 });
			if (at === 0) return this.setFocus({ frame: this.focus.frame, layer: null });
			if (this.focus.frame > 0) {
				const prev = this.frames[this.focus.frame - 1];
				return this.setFocus({ frame: this.focus.frame - 1, layer: prev.layers.length - 1 });
			}
		}
	}

	/** Where the panes are: the frame or layer stepped to, with its name and place in the order, and the zoom. */
	private renderNav(): void {
		const nav = this.contentEl.querySelector<HTMLElement>(".dc-history-nav");
		if (!nav) return;
		nav.empty();
		const n = this.frames.length;
		const btn = (icon: string, label: string, run: () => void, disabled = false) => {
			const b = nav.createEl("button", { cls: "dc-history-nav-btn clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			setTooltip(b, label);
			b.toggleClass("is-disabled", disabled);
			b.disabled = disabled;
			b.addEventListener("click", run);
			return b;
		};
		const f = this.focus;
		btn("chevron-left", "Previous frame (←)", () => this.stepFrame(-1), !n || (!!f && f.frame === 0));
		btn("chevron-right", "Next frame (→)", () => this.stepFrame(1), !n || (!!f && f.frame === n - 1));
		const where = nav.createDiv({ cls: "dc-history-nav-where" });
		if (!f) {
			where.createSpan({ cls: "dc-history-nav-name", text: "Whole page" });
			where.createSpan({ cls: "dc-history-nav-count", text: n ? `${n} ${n === 1 ? "frame" : "frames"} changed` : "" });
		} else {
			const g = this.frames[f.frame];
			const name = where.createSpan({ cls: "dc-history-nav-name" });
			name.createSpan({ text: g.name });
			if (f.layer !== null) {
				name.createSpan({ cls: "dc-history-nav-sep", text: " › " });
				name.createSpan({ text: g.layers[f.layer].name });
			}
			where.createSpan({ cls: "dc-history-nav-count", text: f.layer !== null ? `Change ${f.layer + 1} of ${g.layers.length}` : `Frame ${f.frame + 1} of ${n}` });
		}
		const whole = nav.createEl("button", { cls: "dc-history-pill dc-history-nav-whole", text: f ? "Whole page" : "First change" });
		setTooltip(whole, f ? "See the whole page (Esc)" : "Go to the first frame that changed (→)");
		whole.disabled = !f && !n;
		whole.addEventListener("click", () => (f ? this.setFocus(null) : this.stepFrame(1)));
	}

	/**
	 * What can be brought back from the version in view: the layer stepped to,
	 * the frame it is in, and the whole design. Something the picked commit
	 * removed comes from the commit before it.
	 */
	private async restoreChoices(): Promise<RestoreChoice[]> {
		const file = this.file();
		const commit = this.selected ?? this.commits[0];
		if (!file || !commit || !this.git) return [];
		const now = new Doc(parseFile(await this.current()));
		const open = !!this.openView();
		const short = (c: Commit) => window.moment(c.time).format("D MMM");
		const long = (c: Commit) => window.moment(c.time).format("D MMM, HH:mm");
		const shape = (d: Doc, id: string) => JSON.stringify([d.must(id), ...d.descendants(id)]);
		const out: RestoreChoice[] = [];

		const byCommit = !!this.selected && this.compare === "previous";
		const picked = byCommit ? this.newer : this.older;
		const prev = this.selected ? this.git.parentOf(this.commits, this.selected) : null;
		const part = (key: "layer" | "frame", id: string) => {
			const removed = !picked?.get(id) && byCommit && !!prev && !!this.older?.get(id);
			const from = removed ? this.older : picked;
			if (!from?.get(id)) return;
			const c = removed ? prev : commit;
			const name = from.must(id).name;
			const here = now.get(id) ? id : null;
			const beside = here && now.ancestors(id).find((a) => now.get(a.parent)?.type === "page");
			out.push({
				key,
				name,
				when: long(c),
				then: { doc: from, ids: [id] },
				now: here ? { doc: now, ids: [id] } : null,
				same: !!here && shape(now, id) === shape(from, id),
				loses: this.dirty && !open,
				replaceNote: open ? "The earlier one takes its place. Undo in the design takes it back." : "The earlier one takes its place. The rest of the design stays as it is.",
				copyNote: `It stays, and “${name} (${short(c)})” is added beside ${beside ? beside.name : "it"}.`,
				run: (how) => this.restorePart(from, id, how, short(c)),
			});
		};
		const f = this.focus;
		const g = f ? this.frames[f.frame] : undefined;
		if (f && g) {
			const layer = f.layer === null ? null : g.layers[f.layer].id;
			if (layer && layer !== g.id) part("layer", layer);
			part("frame", g.id);
		}

		const content = await this.git.show(commit);
		let whole: Doc | null = null;
		try {
			whole = new Doc(parseFile(content));
		} catch {
			// Its frames may still come from a version that can be read.
		}
		if (whole) {
			const page = whole.get(this.pageId) ? this.pageId : whole.pages[0];
			const nowPage = now.get(page) ? page : now.pages[0];
			const tops = (d: Doc, p: string) => d.must(p).children.filter((id) => d.must(id).visible);
			const copyName = `${file.basename} (${short(commit)})`;
			out.push({
				key: "design",
				name: file.basename,
				when: long(commit),
				then: { doc: whole, ids: tops(whole, page) },
				now: { doc: now, ids: tops(now, nowPage) },
				same: JSON.stringify(now.toFile()) === JSON.stringify(whole.toFile()),
				loses: this.dirty,
				replaceNote: this.dirty ? "Every page goes back to the earlier version." : "Every page goes back to the earlier version. The current one stays in the history.",
				copyNote: `This design stays, and the earlier one is saved as “${copyName}”.`,
				run: (how) => this.restoreWhole(content, how, copyName, commit),
			});
		}
		return out;
	}

	/** Asks what to restore and how, with what is unsaved counted as part of how the design is now. */
	private async openRestore(): Promise<void> {
		const file = this.file();
		if (!file || !this.git) return;
		try {
			await this.openView()?.save();
			this.dirty = await this.git.changed(file.path);
			const choices = await this.restoreChoices();
			if (!choices.length) return void new Notice("This version couldn't be read, so there is nothing to restore.");
			const nodes = choices.flatMap((c) => [c.then, c.now].flatMap((p) => (p ? [...p.doc.nodes.values()] : [])));
			await Promise.all([...new Set(imagePathsIn(nodes))].map((p) => this.images.load(p)));
			new RestoreModal(this.app, choices, measurer, this.images).open();
		} catch (err) {
			new Notice(`Couldn't read this version: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** Puts one frame or layer back into the design as it is now, or adds it beside the current one. */
	private async restorePart(from: Doc, id: string, how: RestoreHow, label: string): Promise<void> {
		const file = this.file();
		if (!file) return;
		const name = from.must(id).name;
		try {
			const open = this.openView();
			const undo = open ? " Undo in the design takes it back." : "";
			const ed = open ? null : new Editor(parseFile(await this.app.vault.read(file)), measurer);
			let said: string;
			if (how === "copy") said = `Added ${open ? await open.copyFrom(from, id, label) : ed!.copyFrom(from, id, label)}.${undo}`;
			else said = (open ? await open.restoreFrom(from, id) : ed!.restoreFrom(from, id)) ? `Restored ${name}. The rest of ${file.basename} is as it was.${undo}` : `${name} is like that already.`;
			if (ed) await this.app.vault.modify(file, JSON.stringify(ed.doc.toFile(), null, "\t") + "\n");
			new Notice(said);
			await this.reload();
		} catch (err) {
			new Notice(`Couldn't restore ${name}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	private updateZoomLabel(): void {
		this.contentEl.querySelector(".dc-history-zoom-pct")?.setText(`${Math.round(this.cam.zoom * 100)}%`);
	}

	/** The list beside the panes: every frame with changes, the one in view opened to show each layer and what changed about it. */
	private renderChanges(): void {
		const el = this.contentEl.querySelector<HTMLElement>(".dc-history-changes");
		if (!el) return;
		el.empty();
		const head = el.createDiv({ cls: "dc-history-changes-head" });
		head.createSpan({ text: "Changes" });
		const total = this.frames.reduce((t, g) => t + g.layers.length, 0);
		if (total) head.createSpan({ cls: "dc-history-changes-n", text: String(total) });
		const whole = el.createDiv({ cls: "dc-history-change is-whole", attr: { role: "button", tabindex: "0" } });
		setIcon(whole.createSpan({ cls: "dc-history-change-icon" }), "scan");
		whole.createSpan({ cls: "dc-history-change-name", text: "Whole page" });
		whole.toggleClass("is-current", !this.focus);
		this.activate(whole, () => this.setFocus(null));
		if (!this.frames.length) {
			el.createDiv({ cls: "dc-history-changes-empty", text: this.newer ? "Nothing changed on this page." : "" });
			return;
		}
		this.frames.forEach((g, i) => {
			const open = this.focus?.frame === i;
			const row = el.createDiv({ cls: "dc-history-change", attr: { role: "button", tabindex: "0", "aria-expanded": String(open) } });
			row.toggleClass("is-current", open && this.focus?.layer === null);
			row.toggleClass("is-open", open);
			row.createSpan({ cls: "dc-history-dot" }).setCssStyles({ background: COLORS[g.kind] });
			const text = row.createDiv({ cls: "dc-history-change-text" });
			text.createDiv({ cls: "dc-history-change-name", text: g.name });
			text.createDiv({ cls: "dc-history-change-sub", text: frameSummary(g) });
			this.activate(row, () => this.setFocus({ frame: i, layer: null }));
			if (!open) return;
			const list = el.createDiv({ cls: "dc-history-change-layers" });
			g.layers.forEach((l, j) => {
				const lr = list.createDiv({ cls: "dc-history-change-layer", attr: { role: "button", tabindex: "0" } });
				lr.toggleClass("is-current", this.focus?.layer === j);
				const top = lr.createDiv({ cls: "dc-history-change-layer-top" });
				top.createSpan({ cls: "dc-history-dot is-small" }).setCssStyles({ background: COLORS[l.kind] });
				top.createSpan({ cls: "dc-history-change-layer-name", text: l.id === g.id ? `${l.name} (the frame)` : l.name });
				top.createSpan({ cls: "dc-history-change-kind", text: KIND_WORD[l.kind] });
				if (l.details.length) {
					const ul = lr.createEl("ul", { cls: "dc-history-change-details" });
					for (const d of l.details) ul.createEl("li", { text: d });
				}
				this.activate(lr, () => this.setFocus({ frame: i, layer: j }));
			});
		});
	}

	private activate(el: HTMLElement, run: () => void): void {
		el.addEventListener("click", (e) => {
			e.stopPropagation();
			run();
		});
		el.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				run();
			}
		});
	}

	// ------------------------------------------------------------ zoom and pan

	/** The size of a pane's drawing area: the right pane's, which is there in both modes. */
	private paneBox(): { width: number; height: number } {
		const host = this.panes?.right.parentElement;
		return { width: host?.clientWidth ?? 0, height: host?.clientHeight ?? 0 };
	}

	/** The part of the page in view: the whole page, a frame (as it was and as it is), or one layer with room around it. */
	private focusRect(): Rect | null {
		const f = this.focus;
		const both = (id: string) =>
			unionRects(
				[this.older, this.newer]
					.filter((d): d is Doc => !!d?.get(id))
					.map((d) => d.worldBounds(id))
					.filter((r) => r.width > 0 || r.height > 0),
			);
		if (!f) {
			const oldIds = this.topIds(this.older);
			const newIds = this.topIds(this.newer);
			const rects = [...(oldIds.length && this.older ? [exportBounds(this.older, oldIds)] : []), ...(newIds.length && this.newer ? [exportBounds(this.newer, newIds)] : [])];
			return unionRects(rects.filter((r) => r.width > 0 && r.height > 0));
		}
		const g = this.frames[f.frame];
		if (!g) return null;
		if (f.layer === null) return both(g.id);
		const r = both(g.layers[f.layer].id);
		if (!r) return null;
		// Some of what is around the layer, so it can be placed.
		const m = Math.max(24, Math.max(r.width, r.height) * 0.4);
		return { x: r.x - m, y: r.y - m, width: r.width + m * 2, height: r.height + m * 2 };
	}

	private fit(): boolean {
		const box = this.paneBox();
		const r = this.focusRect();
		if (!box.width || !box.height || !r) return false;
		const pad = Math.min(32, Math.min(box.width, box.height) * 0.1);
		// In a narrow tab the bar sits under the panes instead, and takes nothing from them.
		const bar = this.contentEl.querySelector(".dc-history-dock");
		const dock = bar && getComputedStyle(bar).position === "absolute" ? DOCK : 0;
		const max = this.focus?.layer !== null && this.focus ? 4 : 2;
		this.cam = {
			x: r.x + r.width / 2,
			y: r.y + r.height / 2,
			zoom: Math.min((box.width - pad * 2) / Math.max(1, r.width), Math.max(40, box.height - pad * 2 - dock) / Math.max(1, r.height), max),
		};
		// Centred in what the floating bar leaves free.
		this.cam.y += dock / 2 / this.cam.zoom;
		this.updateZoomLabel();
		return true;
	}

	private refit(): void {
		this.needsFit = true;
		this.draw();
	}

	/** Zooms keeping a point of the pane (its centre by default) where it is. */
	private zoomBy(factor: number, at?: { x: number; y: number }): void {
		const box = this.paneBox();
		const p = at ?? { x: box.width / 2, y: box.height / 2 };
		const wx = (p.x - box.width / 2) / this.cam.zoom + this.cam.x;
		const wy = (p.y - box.height / 2) / this.cam.zoom + this.cam.y;
		const zoom = Math.min(16, Math.max(0.02, this.cam.zoom * factor));
		this.cam = { zoom, x: wx - (p.x - box.width / 2) / zoom, y: wy - (p.y - box.height / 2) / zoom };
		this.needsFit = false;
		this.camMoved = true;
		this.updateZoomLabel();
		this.draw();
	}

	private toWorld(canvas: HTMLCanvasElement, clientX: number, clientY: number): { x: number; y: number; sx: number; sy: number } {
		const r = canvas.getBoundingClientRect();
		const sx = clientX - r.left;
		const sy = clientY - r.top;
		return { sx, sy, x: (sx - r.width / 2) / this.cam.zoom + this.cam.x, y: (sy - r.height / 2) / this.cam.zoom + this.cam.y };
	}

	/** Scroll pans, pinch or ⌘-scroll zooms, dragging pans, a click on a marked layer steps to it; arrow keys step through changes. */
	private wirePanes(panes: HTMLElement, handle: HTMLElement): void {
		panes.addEventListener(
			"wheel",
			(e) => {
				const canvas = (e.target as HTMLElement).closest(".dc-history-canvas")?.querySelector("canvas");
				if (!canvas) return;
				e.preventDefault();
				if (e.ctrlKey || e.metaKey) {
					const p = this.toWorld(canvas, e.clientX, e.clientY);
					this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), { x: p.sx, y: p.sy });
				} else {
					this.cam.x += e.deltaX / this.cam.zoom;
					this.cam.y += e.deltaY / this.cam.zoom;
					this.needsFit = false;
					this.camMoved = true;
					this.draw();
				}
			},
			{ passive: false },
		);
		panes.addEventListener("pointerdown", (down) => {
			if (down.button !== 0 || down.target === handle || handle.contains(down.target as Node)) return;
			const canvas = (down.target as HTMLElement).closest(".dc-history-canvas")?.querySelector("canvas");
			if (!canvas) return;
			panes.focus({ preventScroll: true });
			const start = { x: down.clientX, y: down.clientY, cx: this.cam.x, cy: this.cam.y };
			let moved = false;
			canvas.setPointerCapture(down.pointerId);
			const move = (e: PointerEvent) => {
				const dx = e.clientX - start.x;
				const dy = e.clientY - start.y;
				if (!moved && Math.hypot(dx, dy) < 4) return;
				moved = true;
				panes.addClass("is-panning");
				this.cam.x = start.cx - dx / this.cam.zoom;
				this.cam.y = start.cy - dy / this.cam.zoom;
				this.needsFit = false;
				this.camMoved = true;
				this.draw();
			};
			const up = (e: PointerEvent) => {
				canvas.removeEventListener("pointermove", move);
				panes.removeClass("is-panning");
				if (!moved) this.clickAt(canvas, e.clientX, e.clientY);
			};
			canvas.addEventListener("pointermove", move);
			canvas.addEventListener("pointerup", up, { once: true });
		});
		panes.addEventListener("dblclick", () => this.refit());
		panes.addEventListener("keydown", (e) => {
			if (e.target === handle) return;
			const k = e.key;
			let done = true;
			if (k === "ArrowRight") this.stepFrame(1);
			else if (k === "ArrowLeft") this.stepFrame(-1);
			else if (k === "ArrowDown") this.stepLayer(1);
			else if (k === "ArrowUp") this.stepLayer(-1);
			else if (k === "Escape") this.setFocus(null);
			else if (k === "+" || k === "=") this.zoomBy(1.25);
			else if (k === "-" || k === "_") this.zoomBy(1 / 1.25);
			else if (e.code === "Digit1" && e.shiftKey) this.refit();
			else done = false;
			if (done) e.preventDefault();
		});
		// Swipe: the divider follows the pointer, or the arrow keys while it has focus.
		handle.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			down.preventDefault();
			handle.setPointerCapture(down.pointerId);
			const host = handle.parentElement!;
			const move = (e: PointerEvent) => {
				const r = host.getBoundingClientRect();
				this.swipe = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
				this.draw();
			};
			handle.addEventListener("pointermove", move);
			handle.addEventListener("pointerup", () => handle.removeEventListener("pointermove", move), { once: true });
		});
		handle.addEventListener("keydown", (e) => {
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
			e.preventDefault();
			e.stopPropagation();
			this.swipe = Math.min(1, Math.max(0, this.swipe + (e.key === "ArrowRight" ? 0.05 : -0.05)));
			this.draw();
		});
	}

	/** A click on a marked layer steps to it: the smallest marked layer under the pointer, so one inside a frame wins over the frame. */
	private clickAt(canvas: HTMLCanvasElement, clientX: number, clientY: number): void {
		if (!this.highlight) return;
		const p = this.toWorld(canvas, clientX, clientY);
		const left = canvas === this.panes?.left || (this.mode === "swipe" && p.sx < this.paneBox().width * this.swipe);
		const doc = left ? this.older : this.newer;
		if (!doc) return;
		let best: { frame: number; layer: number; area: number } | null = null;
		this.frames.forEach((g, i) =>
			g.layers.forEach((l, j) => {
				if (!doc.get(l.id)) return;
				const r = doc.worldBounds(l.id);
				if (p.x < r.x || p.y < r.y || p.x > r.x + r.width || p.y > r.y + r.height) return;
				const area = r.width * r.height;
				if (!best || area < best.area) best = { frame: i, layer: j, area };
			}),
		);
		const hit = best as { frame: number; layer: number } | null;
		if (hit) this.setFocus({ frame: hit.frame, layer: hit.layer });
	}

	private summarize(hasLeft: boolean): void {
		const el = this.contentEl.querySelector<HTMLElement>(".dc-history-summary");
		if (!el) return;
		el.empty();
		const d = this.diff;
		if (!this.newer || !d) return void el.setText("This version couldn't be read.");
		if (!hasLeft) return void el.setText("The first commit of this design: everything in it is new.");
		// Counted as the list counts them: an added or removed frame once, not every layer in it.
		const count = (k: ChangeKind) => this.frames.reduce((t, g) => t + g.counts[k], 0);
		const total = d.added.length + d.removed.length + d.changed.length;
		if (!total) return void el.setText("No layers changed.");
		if (!this.frames.length) return void el.setText("Nothing changed on this page; the changes are on other pages.");
		const part = (n: number, word: string, color: string) => {
			if (!n) return;
			const s = el.createSpan({ cls: "dc-history-count" });
			s.createSpan({ cls: "dc-history-swatch" }).setCssStyles({ background: color });
			s.createSpan({ text: `${n} ${word}` });
		};
		part(count("changed"), "changed", COLORS.changed);
		part(count("added"), "added", COLORS.added);
		part(count("removed"), "removed", COLORS.removed);
	}

	private topIds(doc: Doc | null): string[] {
		const page = doc?.get(this.pageId);
		return page ? page.children.filter((id) => doc!.must(id).visible) : [];
	}

	/** Draws on the next frame, once however many times it is asked for. */
	private draw(): void {
		if (this.drawFrame) return;
		this.drawFrame = window.requestAnimationFrame(() => {
			this.drawFrame = 0;
			this.paintAll();
		});
	}

	private paintAll(): void {
		if (!this.panes) return;
		if (this.needsFit && this.fit()) {
			this.needsFit = false;
			this.camMoved = false;
		}
		const swipe = this.mode === "swipe";
		const before = { doc: this.older, ids: this.topIds(this.older), marks: this.marks(this.older, "before") };
		const after = { doc: this.newer, ids: this.topIds(this.newer), marks: this.marks(this.newer, "after") };
		if (swipe) {
			const w = this.paneBox().width;
			const at = Math.round(w * this.swipe);
			this.paint(this.panes.right, [
				{ ...before, clip: [0, at] },
				{ ...after, clip: [at, w] },
			]);
			const handle = this.contentEl.querySelector<HTMLElement>(".dc-history-swipe");
			handle?.setCssStyles({ left: `${at}px` });
			handle?.setAttr("aria-valuenow", String(Math.round(this.swipe * 100)));
		} else {
			this.paint(this.panes.left, [before]);
			this.paint(this.panes.right, [after]);
		}
	}

	/**
	 * The outlines on one side. Before shows what was removed or changed, after
	 * what was added or changed; each side also shows, dashed, where the other
	 * side's additions or removals are, so nothing seems to vanish.
	 */
	private marks(doc: Doc | null, side: "before" | "after"): Mark[] {
		if (!this.highlight || !doc || !this.older) return [];
		const out: Mark[] = [];
		const f = this.focus;
		this.frames.forEach((g, i) =>
			g.layers.forEach((l, j) => {
				const own = l.kind === "changed" || (side === "before" ? l.kind === "removed" : l.kind === "added");
				const ghost = !own;
				const src = ghost ? (l.kind === "removed" ? this.older : this.newer) : doc;
				if (!src?.get(l.id)) return;
				const current = !!f && f.frame === i && (f.layer === null || f.layer === j);
				const quiet = !!f && !current;
				out.push({ rect: src.worldBounds(l.id), color: COLORS[l.kind], dashed: ghost, strong: !!f && f.layer === j && f.frame === i, quiet });
			}),
		);
		return out;
	}

	private paint(canvas: HTMLCanvasElement, layers: { doc: Doc | null; ids: string[]; marks: Mark[]; clip?: [number, number] }[]): void {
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
		const { zoom } = this.cam;
		const ox = box.width / 2 - this.cam.x * zoom;
		const oy = box.height / 2 - this.cam.y * zoom;
		const view = { x: -ox / zoom, y: -oy / zoom, width: box.width / zoom, height: box.height / zoom };
		const visible = (r: Rect) => r.x < view.x + view.width && r.x + r.width > view.x && r.y < view.y + view.height && r.y + r.height > view.y;
		const bg = getComputedStyle(host).backgroundColor || "rgba(0,0,0,0)";
		const focused = this.focus ? this.frames[this.focus.frame]?.id : null;
		const changedTops = new Set(this.frames.map((g) => g.id));
		for (const layer of layers) {
			const { doc, ids, marks, clip } = layer;
			if (!doc) continue;
			ctx.save();
			if (clip) {
				ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
				ctx.beginPath();
				ctx.rect(clip[0], 0, clip[1] - clip[0], box.height);
				ctx.clip();
			}
			const scale = zoom * dpr;
			for (const id of ids) {
				const r = doc.worldBounds(id);
				if (!visible(r)) continue;
				const m = multiply([scale, 0, 0, scale, ox * dpr, oy * dpr], doc.parentMatrix(id));
				ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
				drawNode(ctx, doc, id, { measurer, scale, images: this.images });
				// What isn't being looked at steps back: frames without changes on the whole page, every other frame when one is in view.
				const dim = focused ? id !== focused : !changedTops.has(id);
				if (dim && this.highlight && this.older) {
					ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
					ctx.globalAlpha = 0.6;
					ctx.fillStyle = bg;
					ctx.fillRect(ox + r.x * zoom - 1, oy + r.y * zoom - 1, r.width * zoom + 2, r.height * zoom + 2);
					ctx.globalAlpha = 1;
				}
			}
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			// Quiet ones first, so the ones in view are drawn over them.
			for (const mk of [...marks].sort((a, b) => Number(!a.quiet) - Number(!b.quiet))) {
				const x = ox + mk.rect.x * zoom;
				const y = oy + mk.rect.y * zoom;
				const w = mk.rect.width * zoom;
				const h = mk.rect.height * zoom;
				ctx.globalAlpha = mk.quiet ? 0.35 : 1;
				if (!mk.dashed) {
					ctx.fillStyle = mk.color;
					ctx.globalAlpha *= mk.strong ? 0.18 : 0.12;
					ctx.fillRect(x, y, w, h);
					ctx.globalAlpha = mk.quiet ? 0.35 : 1;
				}
				ctx.strokeStyle = mk.color;
				ctx.lineWidth = mk.strong ? 3 : mk.dashed ? 1.5 : 2;
				ctx.setLineDash(mk.dashed ? [5, 4] : []);
				const o = ctx.lineWidth / 2;
				ctx.strokeRect(x - o, y - o, w + o * 2, h + o * 2);
				ctx.setLineDash([]);
			}
			ctx.globalAlpha = 1;
			ctx.restore();
		}
	}

	private async commitNow(): Promise<void> {
		const file = this.file();
		if (!file || !this.git) return;
		const message = await promptName(this.app, "Commit message", `Update ${file.basename}`, "Commit");
		if (!message) return;
		// Unsaved edits go in too.
		await this.openView()?.save();
		try {
			await this.git.commit(file.path, message);
			new Notice(`Committed ${file.basename}`);
		} catch (err) {
			new Notice(`Couldn't commit: ${err instanceof Error ? err.message : String(err)}`);
		}
		this.selected = null;
		await this.reload();
	}

	/** Puts the whole design back as it was in a commit, or saves that version as a design of its own. */
	private async restoreWhole(content: string, how: RestoreHow, copyName: string, commit: Commit): Promise<void> {
		const file = this.file();
		if (!file) return;
		try {
			if (how === "copy") {
				// Words that come from a note would be brought up to date: this copy keeps the ones it had.
				const doc = new Doc(parseFile(content));
				for (const n of doc.nodes.values()) delete n.textFrom;
				const made = await this.app.vault.create(availablePath(this.app, file.parent?.path ?? "", copyName), JSON.stringify(doc.toFile(), null, "\t") + "\n");
				await this.app.workspace.getLeaf("tab").openFile(made);
				new Notice(`Saved the earlier version as ${made.basename}. ${file.basename} is as it was.`);
				return;
			}
			await this.app.vault.modify(file, content);
			new Notice(`Restored ${file.basename} to ${commit.sha.slice(0, 7)}. Commit it to keep it in the history.`);
			this.selected = null;
			await this.reload();
		} catch (err) {
			new Notice(`Couldn't restore ${file.basename}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
}

interface Mark {
	rect: Rect;
	color: string;
	/** Where something is on the other side: added, seen before; removed, seen after. */
	dashed: boolean;
	/** The layer stepped to. */
	strong: boolean;
	/** Outside the frame or layer in view. */
	quiet: boolean;
}

const KIND_WORD: Record<ChangeKind, string> = { added: "Added", removed: "Removed", changed: "Changed" };

/** A frame's changes in a few words: "2 changed, 1 added", or that the frame itself is new or gone. */
function frameSummary(g: FrameChange): string {
	if (g.kind === "added") return "New frame";
	if (g.kind === "removed") return "Frame removed";
	return (["changed", "added", "removed"] as const)
		.filter((k) => g.counts[k])
		.map((k) => `${g.counts[k]} ${k}`)
		.join(", ");
}

class ConfirmModal extends Modal {
	constructor(plugin: DesignCanvasPlugin, private readonly heading: string, private readonly text: string, private readonly action: string, private readonly onYes: () => void) {
		super(plugin.app);
	}

	onOpen(): void {
		this.modalEl.addClass("dc-build-modal");
		this.setTitle(this.heading);
		this.contentEl.addClass("dc-build");
		this.contentEl.createDiv({ cls: "dc-restore-note", text: this.text });
		const row = this.contentEl.createDiv({ cls: "dc-restore-foot" });
		row.createEl("button", { cls: "dc-co-pill", text: "Cancel" }).addEventListener("click", () => this.close());
		row.createEl("button", { cls: "dc-co-pill is-main", text: this.action }).addEventListener("click", () => {
			this.close();
			this.onYes();
		});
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
