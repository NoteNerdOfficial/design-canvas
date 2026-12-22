import { App, Keymap, TFile, normalizePath, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import { type NoteRef, designContext, topFrameOf } from "../notes-context";
import { availablePath } from "./notes";

/**
 * The Notes tab: the notes behind the design, or behind the selected frame.
 * Decisions about it, the notes that embed or link it, and the notes its
 * layers point to, so the reasons for a design are one click away.
 */
export class NotesPanel {
	private visible = false;
	private frame = 0;
	private signature = "";

	constructor(
		private readonly el: HTMLElement,
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: () => TFile | null,
		private readonly hoverParent: unknown,
	) {
		el.addClass("dc-notes");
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

		const add = head.createEl("button", { cls: "dc-notes-decide" });
		setIcon(add.createSpan(), "scale");
		add.createSpan({ text: scope ? "New decision for this frame" : "New decision" });
		add.addEventListener("click", () => void newDecision(this.app, file, scope ? ed.doc.must(scope).name : null));

		const total = ctx.decisions.length + ctx.usedIn.length + ctx.fromLayers.length;
		if (!total) return this.renderEmpty();
		this.group("Decisions", "scale", ctx.decisions);
		this.group("Used in", "file-text", ctx.usedIn);
		this.group("Linked from layers", "link", ctx.fromLayers);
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
			setTooltip(row, `${r.path}\nClick to open, ⌘-click for a new tab`);
			const open = (e: MouseEvent | KeyboardEvent) => void this.app.workspace.openLinkText(r.path + (r.subpath ? `#${r.subpath}` : ""), "", Keymap.isModEvent(e) ? "tab" : false);
			row.addEventListener("click", open);
			row.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					open(e);
				}
			});
			row.addEventListener("mouseover", (e) => this.app.workspace.trigger("hover-link", { event: e, source: "design-canvas", hoverParent: this.hoverParent, targetEl: row, linktext: r.path }));
			// Shows the layer the note is linked from.
			const layer = r.layerId;
			if (layer) row.addEventListener("dblclick", () => this.editor.doc.get(layer) && this.editor.select([layer]));
		}
	}

	private describe(r: NoteRef): string {
		const name = (id: string) => this.editor.doc.get(id)?.name ?? "a missing frame";
		if (r.via === "layer") return `Linked from “${r.layerName}”`;
		if (r.via === "text") return `Text of “${r.layerName}”`;
		const verb = r.via === "embed" ? "Embeds" : r.via === "decision" ? "About" : "Links to";
		return r.frameId ? `${verb} “${name(r.frameId)}”` : `${verb} the whole design`;
	}

	private renderEmpty(): void {
		const box = this.el.createDiv({ cls: "dc-notes-empty" });
		box.createDiv({ cls: "dc-notes-empty-title", text: "No notes yet" });
		const ul = box.createEl("ul");
		ul.createEl("li", { text: "Embed a frame in a note with ![[Design.design#Frame]]." });
		ul.createEl("li", { text: "Link a layer to a note from Link in the right panel." });
		ul.createEl("li", { text: "Record why a frame looks the way it does with a decision." });
		box.createDiv({ cls: "dc-notes-empty-foot", text: "Agents read these notes before they design." });
	}
}

/** Starts a decision note beside the design, linked to it (or to one frame), and opens it. */
export async function newDecision(app: App, design: TFile, frame: string | null): Promise<TFile> {
	const folder = design.parent?.path ?? "";
	const date = window.moment().format("YYYY-MM-DD");
	const path = availablePath(app, folder, `${frame ?? design.basename} decision ${date}`, "md");
	const target = `${design.path}${frame ? `#${frame}` : ""}`;
	const body = [
		"---",
		"type: decision",
		`design: "[[${target}]]"`,
		`date: ${date}`,
		"status: decided",
		"---",
		"",
		"## What we decided",
		"",
		"",
		"",
		"## Why",
		"",
		"",
		"",
		"## What we considered",
		"",
		"- ",
		"",
	].join("\n");
	const file = await app.vault.create(normalizePath(path), body);
	const leaf = app.workspace.getLeaf("tab");
	await leaf.openFile(file, { active: true, eState: { line: 8 } });
	return file;
}
