import { parseThread, unsigned } from "../engine/comment-text";
import { App, FuzzySuggestModal, Keymap, Menu, Notice, PaneType, TFile, TFolder, WorkspaceLeaf, normalizePath, setIcon, setTooltip } from "obsidian";
import { DEFAULT_DECISION_TEMPLATE, type DecisionBody, fillDecisionBody, fillDecisionTemplate } from "../engine/decision-template";
import type { Editor } from "../engine/editor";
import { type NoteRef, designContext, topFrameOf } from "../notes-context";
import { availablePath } from "./notes";
import { PopMenu } from "./popover";

/**
 * The Notes tab: the notes behind the design, or behind the selected frame.
 * Decisions about it, the notes that embed or link it, and the notes its
 * layers point to, so the reasons for a design are one click away.
 */
export class NotesPanel {
	private visible = false;
	/** Shows a comment's thread at its pin. */
	onComment: (path: string) => void = () => {};
	/** Whether comment pins are hidden on the canvas, and the way to change it, for the Comments tab's eye. */
	pinsHidden: () => boolean = () => false;
	setPinsShown: (show: boolean) => void = () => {};
	/** Who new comments are signed as, and whether that name came from Git rather than being set here. */
	author: () => { name: string; fromGit: boolean } = () => ({ name: "", fromGit: false });
	setAuthor: (name: string) => Promise<void> = async () => {};
	private editingName = false;
	private frame = 0;
	private signature = "";

	constructor(
		private readonly el: HTMLElement,
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: () => TFile | null,
		private readonly hoverParent: unknown,
		/** Starts a decision about a frame (or the whole design), from a template. */
		private readonly onNewDecision: (frame: string | null) => void,
		/** The folder decision templates are kept in. */
		private readonly templateFolder: () => string,
		/** Notes shows decisions and the notes around the design; Comments shows its comment threads. */
		private readonly kind: "notes" | "comments" = "notes",
	) {
		el.addClass("dc-notes");
		if (kind === "comments") el.addClass("dc-comments-tab");
	}

	setVisible(v: boolean): void {
		this.visible = v;
		if (v) this.refresh(true);
	}

	/** Re-reads the context on the next frame, when the tab is showing. */
	refresh(force = false): void {
		if (!this.visible) return;
		if (force) this.signature = "";
		cancelAnimationFrame(this.frame);
		this.frame = requestAnimationFrame(() => this.render());
	}

	/** The frame the tab is about: the selection's top-level frame, if there is one. */
	private scope(): string | null {
		const sel = this.editor.selection;
		if (!sel.length) return null;
		const tops = new Set(sel.map((id) => topFrameOf(this.editor.doc, id)));
		const [only] = [...tops];
		return tops.size === 1 && only ? only : null;
	}

	private render(): void {
		const file = this.file();
		if (!file) return;
		if (this.kind === "comments") return this.renderComments(file);
		const ed = this.editor;
		const scope = this.scope();
		const ctx = designContext(this.app, file, ed.doc, scope);
		const sig = JSON.stringify([scope, scope ? ed.doc.get(scope)?.name : file.path, ctx]);
		if (sig === this.signature) return;
		this.signature = sig;
		this.el.empty();

		const head = this.el.createDiv({ cls: "dc-notes-head" });
		const what = head.createDiv({ cls: "dc-notes-scope" });
		setIcon(what.createSpan({ cls: "dc-notes-scope-icon" }), scope ? "frame" : "pen-tool");
		what.createSpan({ cls: "dc-notes-scope-name", text: scope ? ed.doc.must(scope).name : file.basename });
		head.createDiv({ cls: "dc-notes-hint", text: scope ? "Notes about this frame, and about the whole design." : "Select a frame to see the notes about it." });

		const frame = scope ? ed.doc.must(scope).name : null;
		const split = head.createDiv({ cls: "dc-notes-decide-split" });
		const add = split.createEl("button", { cls: "dc-notes-decide" });
		setIcon(add.createSpan(), "scale");
		add.createSpan({ text: scope ? "New decision for this frame" : "New decision" });
		add.addEventListener("click", () => this.onNewDecision(frame));
		// Which template to start from, and the way to change the template: where decisions are made, not only in settings.
		const more = split.createEl("button", { cls: "dc-notes-decide-more", attr: { "aria-label": "Decision templates" } });
		setIcon(more, "chevron-down");
		more.addEventListener("click", () => this.templateMenu(more, frame));

		const total = ctx.decisions.length + ctx.usedIn.length + ctx.fromLayers.length;
		if (!total) return this.renderEmpty(frame);
		this.group("Decisions", "scale", ctx.decisions);
		this.group("Used in", "file-text", ctx.usedIn);
		this.group("Linked from layers", "link", ctx.fromLayers);
	}

	/** The Comments tab: every thread on the design, whatever is selected. */
	private renderComments(file: TFile): void {
		const refs = designContext(this.app, file, this.editor.doc, null).comments;
		const sig = JSON.stringify([this.commentFilter, this.pinsHidden(), refs, this.author(), this.editingName]);
		if (sig === this.signature) return;
		this.signature = sig;
		this.el.empty();
		this.identity();
		if (!refs.length) {
			const empty = this.el.createDiv({ cls: "dc-notes-empty dc-co-start" });
			setIcon(empty.createDiv({ cls: "dc-co-start-icon" }), "message-circle");
			empty.createDiv({ cls: "dc-co-start-title", text: "No comments yet" });
			empty.createDiv({ cls: "dc-co-start-text", text: "Press C, then click a layer to pin a comment to it. Each one is a note beside the design, so agents and teammates can reply." });
			return;
		}
		this.comments(refs);
	}

	/**
	 * Who new comments are signed as, at the top of the tab. Designs are often
	 * shared through a synced vault or a Git repository, so a name tells others
	 * who wrote what. Without one, it asks inline.
	 */
	private identity(): void {
		const { name, fromGit } = this.author();
		const box = this.el.createDiv({ cls: "dc-co-me" });
		if (!name || this.editingName) {
			box.addClass("is-editing");
			const input = box.createEl("input", { cls: "dc-co-me-input", attr: { type: "text", placeholder: "Your name", "aria-label": "Your name for comments", spellcheck: "false" } });
			input.value = name;
			const done = box.createEl("button", { cls: "dc-co-me-save mod-cta", text: "Save" });
			if (!name) box.createDiv({ cls: "dc-co-me-hint", text: "Signs your comments and replies, so others syncing this vault know who wrote what." });
			const save = async () => {
				const v = input.value.trim();
				this.editingName = false;
				if (v !== name || !fromGit) await this.setAuthor(v);
				this.signature = "";
				this.render();
			};
			done.addEventListener("click", () => void save());
			input.addEventListener("keydown", (e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					void save();
				} else if (e.key === "Escape" && name) {
					e.preventDefault();
					e.stopPropagation();
					this.editingName = false;
					this.signature = "";
					this.render();
				}
			});
			if (this.editingName) window.setTimeout(() => input.select());
			return;
		}
		box.createSpan({ cls: "dc-co-avatar", text: (name.trim()[0] ?? "?").toUpperCase() });
		const label = box.createDiv({ cls: "dc-co-me-label" });
		label.createSpan({ cls: "dc-co-me-pre", text: "Commenting as " });
		label.createSpan({ cls: "dc-co-me-name", text: name });
		if (fromGit) label.createSpan({ cls: "dc-co-me-src", text: " · from Git" });
		const edit = box.createEl("button", { cls: "dc-co-me-edit clickable-icon", attr: { "aria-label": "Change your name" } });
		setIcon(edit, "pencil");
		setTooltip(edit, "Change your name");
		edit.addEventListener("click", () => {
			this.editingName = true;
			this.signature = "";
			this.render();
		});
	}

	/** Which comments the Comments tab shows: all of them, or only open or resolved ones. */
	private commentFilter: "all" | "open" | "resolved" = "all";

	/**
	 * Comments, numbered as their pins are: a count of what is left, a filter,
	 * and a row per comment with who wrote it, its priority and what it is on.
	 * A click shows the thread at its pin.
	 */
	private comments(refs: NoteRef[]): void {
		if (!refs.length) return;
		const open = refs.filter((r) => !r.resolved).length;
		const resolved = refs.length - open;
		const g = this.el.createDiv({ cls: "dc-notes-group dc-co-panel" });
		// One row of controls: which comments to list, and whether their pins show on the canvas.
		const bar = g.createDiv({ cls: "dc-co-bar" });
		const seg = bar.createDiv({ cls: "dc-co-filter", attr: { role: "tablist", "aria-label": "Show comments" } });
		for (const [key, label, n] of [["all", "All", refs.length], ["open", "Open", open], ["resolved", "Resolved", resolved]] as const) {
			const b = seg.createEl("button", { cls: "dc-co-filter-opt", attr: { role: "tab", "aria-selected": String(this.commentFilter === key) } });
			b.createSpan({ text: label });
			b.createSpan({ cls: "dc-co-filter-n", text: String(n) });
			b.toggleClass("is-active", this.commentFilter === key);
			b.addEventListener("click", () => {
				this.commentFilter = key;
				this.signature = "";
				this.render();
			});
		}
		const hidden = this.pinsHidden();
		const eye = bar.createEl("button", { cls: "dc-co-eye clickable-icon", attr: { "aria-pressed": String(hidden), "aria-label": hidden ? "Show comments on the canvas (⇧C)" : "Hide comments on the canvas (⇧C)" } });
		setIcon(eye, hidden ? "eye-off" : "eye");
		setTooltip(eye, hidden ? "Show comments on the canvas (⇧C)" : "Hide comments on the canvas (⇧C)");
		eye.toggleClass("is-active", hidden);
		eye.addEventListener("click", () => this.setPinsShown(hidden));
		if (hidden) {
			const note = g.createDiv({ cls: "dc-co-hidden-note" });
			setIcon(note.createSpan({ cls: "dc-co-hidden-icon" }), "eye-off");
			note.createSpan({ text: "Hidden on the canvas" });
			const show = note.createEl("button", { cls: "dc-co-hidden-show", text: "Show" });
			show.addEventListener("click", () => this.setPinsShown(true));
		}
		const shown = refs.filter((r) => this.commentFilter === "all" || (this.commentFilter === "open") === !r.resolved);
		if (!shown.length) g.createDiv({ cls: "dc-co-empty", text: this.commentFilter === "open" ? "Nothing left open." : "Nothing resolved yet." });
		const list = g.createDiv({ cls: "dc-co-list" });
		for (const r of shown) {
			const num = refs.indexOf(r) + 1;
			const row = list.createDiv({ cls: "dc-co-row", attr: { tabindex: "0", role: "button" } });
			if (r.resolved) row.dataset.resolved = "";
			const badge = row.createSpan({ cls: "dc-co-num", text: String(num) });
			badge.setAttr("aria-label", `Comment ${num}`);
			const main = row.createDiv({ cls: "dc-co-row-main" });
			const meta = main.createDiv({ cls: "dc-co-meta" });
			meta.createSpan({ cls: "dc-co-author", text: r.author ?? (r.agent ? "Agent" : unsigned(this.author().name)) });
			if (r.agent) meta.createSpan({ cls: "dc-co-agent", text: "Agent" });
			if (r.created) meta.createSpan({ cls: "dc-co-time", text: window.moment(r.created).format("D MMM") });
			const text = main.createDiv({ cls: "dc-co-row-text", text: r.title.replace(/^.*? - /, "") });
			const file = this.app.vault.getFileByPath(r.path);
			if (file) void this.app.vault.cachedRead(file).then((c) => text.setText(parseThread(c).text || text.getText()));
			// What it is on, how much it matters, and whether it is done, in one quiet line.
			const foot = main.createDiv({ cls: "dc-co-row-foot" });
			const on = foot.createSpan({ cls: "dc-co-on" });
			setIcon(on.createSpan({ cls: "dc-co-foot-icon" }), r.layerName ? "square-dashed-mouse-pointer" : "circle-off");
			on.createSpan({ cls: "dc-co-on-name", text: r.layerName ?? "Removed layer" });
			if (r.priority) {
				const p = foot.createSpan({ cls: "dc-co-row-pri" });
				p.dataset.level = r.priority;
				p.setText(r.priority[0].toUpperCase() + r.priority.slice(1));
			}
			if (r.resolved) {
				const done = foot.createSpan({ cls: "dc-co-done-tag" });
				setIcon(done.createSpan({ cls: "dc-co-foot-icon" }), "check");
				done.createSpan({ text: "Resolved" });
			}
			setTooltip(row, "Show it on the canvas · right-click for more", { delay: 600 });
			const showIt = () => this.onComment(r.path);
			row.addEventListener("click", showIt);
			row.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					showIt();
				}
			});
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.menu(r, e);
			});
		}
	}

	/** Start from a chosen template, or edit the templates, from beside the New decision button. */
	private templateMenu(anchor: HTMLElement, frame: string | null): void {
		const design = this.file();
		if (!design) return;
		const folder = this.templateFolder();
		const templates = decisionTemplates(this.app, folder);
		const go = (t: TFile | null) => void newDecision(this.app, design, frame, t).catch((err) => new Notice(`Couldn't start the decision: ${err instanceof Error ? err.message : String(err)}`));
		const menu = new PopMenu();
		for (const t of templates) menu.addItem((i) => i.setTitle(`Start from ${t.basename}`).setIcon("file-text").onClick(() => go(t)));
		if (!templates.length) menu.addItem((i) => i.setTitle("Start from the built-in template").setIcon("file-text").onClick(() => go(null)));
		menu.addSeparator();
		if (templates.length === 1) menu.addItem((i) => i.setTitle("Edit the template").setIcon("pencil").onClick(() => openTemplate(this.app, templates[0])));
		else if (templates.length > 1) for (const t of templates) menu.addItem((i) => i.setTitle(`Edit “${t.basename}”`).setIcon("pencil").onClick(() => openTemplate(this.app, t)));
		else menu.addItem((i) => i.setTitle("Edit the template").setIcon("pencil").onClick(() => void addDecisionTemplate(this.app, folder)));
		if (templates.length) menu.addItem((i) => i.setTitle("Add another template").setIcon("plus").onClick(() => void addDecisionTemplate(this.app, folder)));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(`Templates live in ${normalizePath(folder)}`).setIcon("folder").setDisabled(true));
		anchor.addClass("is-open");
		menu.onClose(() => anchor.removeClass("is-open"));
		menu.showAt(anchor.parentElement ?? anchor, "below", true);
	}

	private group(title: string, icon: string, refs: NoteRef[]): void {
		if (!refs.length) return;
		const g = this.el.createDiv({ cls: "dc-notes-group" });
		const h = g.createDiv({ cls: "dc-notes-group-title" });
		h.createSpan({ text: title });
		h.createSpan({ cls: "dc-notes-count", text: String(refs.length) });
		for (const r of refs) {
			const row = g.createDiv({ cls: "dc-notes-row", attr: { tabindex: "0", role: "button" } });
			setIcon(row.createSpan({ cls: "dc-notes-row-icon" }), r.via === "embed" ? "image" : r.via === "text" ? "type" : icon);
			const t = row.createDiv({ cls: "dc-notes-row-text" });
			t.createDiv({ cls: "dc-notes-row-title", text: r.subpath ? `${r.title} › ${r.subpath.replace(/^\^/, "")}` : r.title });
			const sub = this.describe(r);
			if (sub) t.createDiv({ cls: "dc-notes-row-sub", text: sub });
			setTooltip(row, `${r.path}\nClick to open · ⌘-click to open to the right · right-click for more`);
			row.addEventListener("click", (e) => void this.open(r, Keymap.isModEvent(e) ? "split" : null));
			row.addEventListener("auxclick", (e) => {
				if (e.button === 1) void this.open(r, "tab");
			});
			row.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					void this.open(r, Keymap.isModEvent(e) ? "split" : null);
				}
			});
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.menu(r, e);
			});
			row.addEventListener("mouseover", (e) => this.app.workspace.trigger("hover-link", { event: e, source: "design-canvas", hoverParent: this.hoverParent, targetEl: row, linktext: r.path }));
			// Shows the layer the note is linked from.
			const layer = r.layerId;
			if (layer) row.addEventListener("dblclick", () => this.editor.doc.get(layer) && this.editor.select([layer]));
		}
	}

	/**
	 * Opens a note where it can be edited. A plain click goes to the tab already
	 * showing it, or a new tab, and never replaces the design; the menu offers the rest.
	 */
	private async open(r: NoteRef, where: PaneType | "below" | null): Promise<void> {
		const file = this.app.vault.getFileByPath(r.path);
		if (!file) return void new Notice(`${r.path} isn't in the vault any more.`);
		let leaf: WorkspaceLeaf | null = null;
		if (where === null) {
			this.app.workspace.iterateAllLeaves((l) => {
				if (!leaf && (l.view as { file?: TFile }).file?.path === file.path) leaf = l;
			});
			leaf ??= this.app.workspace.getLeaf("tab");
		} else if (where === "below") leaf = this.app.workspace.getLeaf("split", "horizontal");
		else if (where === "split") leaf = this.app.workspace.getLeaf("split", "vertical");
		else leaf = this.app.workspace.getLeaf(where);
		const l = leaf;
		const subpath = r.subpath ? `#${r.subpath}` : "";
		if ((l.view as { file?: TFile }).file?.path !== file.path || subpath) await l.openFile(file, { active: true, state: { mode: "source" }, ...(subpath ? { eState: { subpath } } : {}) });
		this.app.workspace.setActiveLeaf(l, { focus: true });
	}

	/** The plugin's own menu for a note row; Obsidian's full file menu, with other plugins' items, is one step away. */
	private menu(r: NoteRef, e: MouseEvent): void {
		const menu = new PopMenu();
		const item = (title: string, icon: string, run: () => void) => menu.addItem((i) => i.setTitle(title).setIcon(icon).onClick(run));
		item("Open", "file-text", () => void this.open(r, null));
		item("Open in new tab", "file-plus", () => void this.open(r, "tab"));
		item("Open to the right", "separator-vertical", () => void this.open(r, "split"));
		item("Open below", "separator-horizontal", () => void this.open(r, "below"));
		item("Open in new window", "picture-in-picture-2", () => void this.open(r, "window"));
		menu.addSeparator();
		const file = this.app.vault.getFileByPath(r.path);
		const layer = r.layerId;
		if (layer && this.editor.doc.get(layer)) item(`Select “${r.layerName}”`, "mouse-pointer-2", () => this.editor.select([layer]));
		if (file) {
			item("Copy link", "link", () => void navigator.clipboard.writeText(this.app.fileManager.generateMarkdownLink(file, this.file()?.path ?? "", r.subpath ? `#${r.subpath}` : "")));
			menu.addSeparator();
			// Obsidian's own file items (reveal, move, bookmark) and other plugins' items live in its file menu.
			const at = { x: e.clientX, y: e.clientY };
			item("More file actions…", "more-horizontal", () => {
				const more = new Menu();
				this.app.workspace.trigger("file-menu", more, file, "design-canvas-notes");
				more.showAtPosition(at);
			});
		}
		menu.showAtMouseEvent(e);
	}

	private describe(r: NoteRef): string {
		const name = (id: string) => this.editor.doc.get(id)?.name ?? "a missing frame";
		if (r.via === "layer") return `Linked from “${r.layerName}”`;
		if (r.via === "text") return `Text of “${r.layerName}”`;
		const verb = r.via === "embed" ? "Embeds" : r.via === "decision" ? "About" : "Links to";
		return r.frameId ? `${verb} “${name(r.frameId)}”` : `${verb} the whole design`;
	}

	/** What to do when no note mentions the design yet: each tip says how, and the embed is ready to copy. */
	private renderEmpty(frame: string | null): void {
		const box = this.el.createDiv({ cls: "dc-notes-empty" });
		box.createDiv({ cls: "dc-notes-empty-title", text: "No notes yet" });
		const ul = box.createEl("ul");
		const design = this.file();
		const embed = ul.createEl("li");
		embed.createDiv({ text: frame ? "Embed this frame in a note:" : "Embed a frame in a note:" });
		const code = `![[${design?.name ?? "Design.design"}#${frame ?? "Frame"}]]`;
		const chip = embed.createEl("button", { cls: "dc-notes-embed", attr: { "aria-label": `Copy ${code}` } });
		chip.createEl("code", { text: code });
		const icon = chip.createSpan({ cls: "dc-notes-embed-icon" });
		setIcon(icon, "copy");
		chip.addEventListener("click", () => {
			void navigator.clipboard.writeText(code).then(() => {
				setIcon(icon, "check");
				window.setTimeout(() => setIcon(icon, "copy"), 1200);
			});
		});
		ul.createEl("li", { text: "Link a layer to a brief or spec under Context, in the right panel." });
		ul.createEl("li", { text: "Record why a frame looks the way it does with New decision." });
		box.createDiv({ cls: "dc-notes-empty-foot", text: "Agents read these notes before they design." });
	}
}

/** Writes the built-in decision template into the folder, under a free name, and opens it to change. */
export async function addDecisionTemplate(app: App, folder: string): Promise<TFile> {
	const dir = normalizePath(folder);
	for (let at = "", parts = dir.split("/"), k = 0; k < parts.length; k++) {
		at = at ? `${at}/${parts[k]}` : parts[k];
		if (!app.vault.getAbstractFileByPath(at)) await app.vault.createFolder(at);
	}
	let path = normalizePath(`${dir}/Decision.md`);
	for (let i = 2; app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${dir}/Decision ${i}.md`);
	const file = await app.vault.create(path, DEFAULT_DECISION_TEMPLATE);
	await app.workspace.getLeaf("tab").openFile(file, { active: true, state: { mode: "source" } });
	return file;
}

/** Opens a template note for editing, in a tab of its own. */
function openTemplate(app: App, t: TFile): void {
	void app.workspace.getLeaf("tab").openFile(t, { active: true, state: { mode: "source" } });
}

/** The decision templates in a folder: every note in it, by name. */
export function decisionTemplates(app: App, folder: string): TFile[] {
	const f = app.vault.getAbstractFileByPath(normalizePath(folder));
	if (!(f instanceof TFolder)) return [];
	const out: TFile[] = [];
	const walk = (d: TFolder) => d.children.forEach((c) => (c instanceof TFolder ? walk(c) : c instanceof TFile && c.extension === "md" && out.push(c)));
	walk(f);
	return out.sort((a, b) => a.basename.localeCompare(b.basename));
}

class TemplatePicker extends FuzzySuggestModal<TFile | null> {
	constructor(app: App, private readonly templates: TFile[], private readonly choose: (t: TFile | null) => void) {
		super(app);
		this.setPlaceholder("Choose a decision template");
	}
	getItems(): (TFile | null)[] {
		return [...this.templates, null];
	}
	getItemText(t: TFile | null): string {
		return t ? t.basename : "Built-in template";
	}
	onChooseItem(t: TFile | null): void {
		this.choose(t);
	}
}

/**
 * Starts a decision about a frame or the whole design: from the only
 * template, or one the user picks when there are several, or the built-in one.
 */
export function startDecision(app: App, design: TFile, frame: string | null, folder: string): void {
	const templates = decisionTemplates(app, folder);
	const go = (t: TFile | null) => void newDecision(app, design, frame, t).catch((err) => new Notice(`Couldn't start the decision: ${err instanceof Error ? err.message : String(err)}`));
	if (templates.length > 1) new TemplatePicker(app, templates, go).open();
	else go(templates[0] ?? null);
}

/** Writes a decision note beside the design from a template, linked to it (or to one frame). */
export async function makeDecision(app: App, design: TFile, frame: string | null, template: TFile | null, body?: DecisionBody): Promise<TFile> {
	const target = `${design.path}${frame ? `#${frame}` : ""}`;
	const source = template ? await app.vault.read(template) : DEFAULT_DECISION_TEMPLATE;
	let text = fillDecisionTemplate(source, { frame, design: design.basename, target, formatDate: (p) => window.moment().format(p) });
	if (body) text = fillDecisionBody(text, body);
	const path = availablePath(app, design.parent?.path ?? "", `${frame ?? design.basename} decision ${window.moment().format("YYYY-MM-DD")}`, "md");
	const file = await app.vault.create(normalizePath(path), text);
	// Whatever the template says, the note is a decision linked to the design: that's how the Notes tab finds it.
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		const tags = ([] as unknown[]).concat(fm.tags ?? []).map((t) => String(t).replace(/^#/, "").toLowerCase());
		if ((typeof fm.type === "string" ? fm.type.toLowerCase() : "") !== "decision" && !tags.includes("decision")) fm.type = "decision";
		fm.design = `[[${target}]]`;
	});
	return file;
}

/** Makes a decision note and opens it for writing. */
export async function newDecision(app: App, design: TFile, frame: string | null, template: TFile | null): Promise<TFile> {
	const file = await makeDecision(app, design, frame, template);
	const leaf = app.workspace.getLeaf("tab");
	await leaf.openFile(file, { active: true, state: { mode: "source" } });
	return file;
}
