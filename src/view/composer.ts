import { App, FuzzySuggestModal, Notice, TFile, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import type { DNode } from "../engine/types";
import { type Attachment, type RequestPart, cleanParts, isEmptyRequest, isImagePath } from "../engine/agent-requests";
import { passThrough } from "./capture-surface";
import { chip } from "./layer-chip";
import { layerIcon } from "./layers";
import { PopMenu } from "./popover";

/**
 * Writing on the canvas: the well that requests, comments and replies are
 * written in, with layers mentioned inline and files attached, and the layer
 * over the canvas that turns a click into a mention while one is open.
 */

export interface Skill {
	name: string;
	description: string;
}

/** Picks a file from the vault: notes, images, anything. */
class VaultFileModal extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly done: (path: string | null) => void,
	) {
		super(app);
		this.setPlaceholder("Attach a note, image or other file from the vault");
	}
	private chosen = false;
	getItems(): TFile[] {
		return this.app.vault.getFiles().sort((a, b) => b.stat.mtime - a.stat.mtime);
	}
	getItemText(f: TFile): string {
		return f.path;
	}
	onChooseItem(f: TFile): void {
		this.chosen = true;
		this.done(f.path);
	}
	onClose(): void {
		super.onClose();
		// A choice is made after the close: let it land first.
		window.setTimeout(() => !this.chosen && this.done(null), 0);
	}
}

/** Picks a skill for the agent to use. */
class SkillModal extends FuzzySuggestModal<Skill> {
	constructor(
		app: App,
		private readonly list: Skill[],
		private readonly done: (name: string | null) => void,
	) {
		super(app);
		this.setPlaceholder("Ask the agent to use a skill");
	}
	private chosen = false;
	getItems(): Skill[] {
		return this.list;
	}
	getItemText(s: Skill): string {
		return `${s.name} ${s.description}`;
	}
	renderSuggestion(m: { item: Skill }, el: HTMLElement): void {
		el.createDiv({ text: m.item.name });
		if (m.item.description) el.createEl("small", { cls: "dc-ask-skill-desc", text: m.item.description });
	}
	onChooseItem(s: Skill): void {
		this.chosen = true;
		this.done(s.name);
	}
	onClose(): void {
		super.onClose();
		window.setTimeout(() => !this.chosen && this.done(null), 0);
	}
}

/**
 * A text box that takes words and layer mentions. Mentions are chips that
 * go where the caret is: from a click on a layer, or by typing @ and part
 * of a name.
 */
class WordsEditor {
	readonly el: HTMLElement;
	private readonly list: HTMLElement;
	private saved: Range | null = null;
	/** The open suggestion list: layers after @, skills after /. */
	private at: { node: Text; start: number; end: number; hits: Suggestion[]; i: number } | null = null;
	/** Skills to offer after /; empty where there are none (or on mobile). */
	skills: () => Skill[] = () => [];
	/** Called with a skill picked from the / list. */
	onSkill: (name: string) => void = () => {};

	constructor(
		parent: HTMLElement,
		private readonly editor: Editor,
		placeholder: string,
		label: string,
		/** What Enter does; null leaves it to start a new line. */
		private readonly onEnter: (() => void) | null,
		private readonly onFiles: (files: File[]) => void = () => {},
	) {
		this.el = parent.createDiv({ cls: "dc-ask-input", attr: { contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": label, "data-placeholder": placeholder } });
		this.list = parent.createDiv({ cls: "dc-ask-mentions is-hidden", attr: { role: "listbox" } });
		this.el.addEventListener("keyup", () => this.remember());
		this.el.addEventListener("mouseup", () => this.remember());
		this.el.addEventListener("input", () => {
			this.remember();
			this.el.toggleClass("is-empty", this.isEmpty());
			this.searchAt();
		});
		this.el.addEventListener("keydown", (e) => {
			if (this.at && this.listKey(e)) return;
			if (this.onEnter && e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.isComposing) {
				e.preventDefault();
				this.onEnter();
			}
		});
		this.el.addEventListener("drop", (e) => {
			const files = Array.from(e.dataTransfer?.files ?? []);
			if (!files.length) return;
			e.preventDefault();
			this.onFiles(files);
		});
		this.el.addEventListener("paste", (e) => {
			// A pasted screenshot or file is attached rather than typed.
			const files = Array.from(e.clipboardData?.files ?? []);
			if (files.length) {
				e.preventDefault();
				this.onFiles(files);
				return;
			}
			// Plain text only: pasted formatting would come back as stray markup.
			e.preventDefault();
			const text = e.clipboardData?.getData("text/plain") ?? "";
			this.insertNode(activeDocument.createTextNode(text));
		});
		this.el.addEventListener("click", (e) => {
			const c = (e.target as HTMLElement).closest<HTMLElement>(".dc-mention");
			if (c?.dataset.layer && editor.doc.get(c.dataset.layer)) editor.select([c.dataset.layer]);
		});
		this.el.addClass("is-empty");
	}

	focus(atEnd = true): void {
		this.el.focus();
		if (!atEnd) return;
		const r = activeDocument.createRange();
		r.selectNodeContents(this.el);
		r.collapse(false);
		const sel = activeWindow.getSelection();
		sel?.removeAllRanges();
		sel?.addRange(r);
		this.saved = r.cloneRange();
	}

	private remember(): void {
		const sel = activeWindow.getSelection();
		if (sel?.rangeCount && this.el.contains(sel.getRangeAt(0).startContainer)) this.saved = sel.getRangeAt(0).cloneRange();
	}

	/** Puts a node at the caret (or the end) and the caret after it. */
	private insertNode(node: Node, space = false): void {
		const sel = activeWindow.getSelection();
		if (!sel) return;
		const live = sel.rangeCount > 0 && this.el.contains(sel.getRangeAt(0).startContainer);
		if (activeDocument.activeElement !== this.el) this.el.focus();
		if (!live) {
			const r = this.saved && this.el.contains(this.saved.startContainer) ? this.saved : null;
			sel.removeAllRanges();
			if (r) sel.addRange(r);
			else {
				const end = activeDocument.createRange();
				end.selectNodeContents(this.el);
				end.collapse(false);
				sel.addRange(end);
			}
		}
		const r = sel.getRangeAt(0);
		r.deleteContents();
		const after = space ? activeDocument.createTextNode("\u00a0") : null;
		if (after) r.insertNode(after);
		r.insertNode(node);
		r.setStartAfter(after ?? node);
		r.collapse(true);
		sel.removeAllRanges();
		sel.addRange(r);
		this.saved = r.cloneRange();
		this.el.removeClass("is-empty");
	}

	mention(id: string): void {
		const holder = createSpan();
		const c = chip(holder, this.editor.doc.get(id), id);
		c.setAttr("contenteditable", "false");
		this.insertNode(c, true);
	}

	setParts(parts: RequestPart[]): void {
		this.el.empty();
		for (const p of parts) {
			if (typeof p === "string") this.el.appendText(p);
			else chip(this.el, this.editor.doc.get(p.layer), p.layer).setAttr("contenteditable", "false");
		}
		this.el.toggleClass("is-empty", this.isEmpty());
	}

	parts(): RequestPart[] {
		const out: RequestPart[] = [];
		const walk = (node: Node, top: boolean) => {
			node.childNodes.forEach((c) => {
				if (c.nodeType === Node.TEXT_NODE) out.push(c.textContent ?? "");
				else if (c.nodeType === Node.ELEMENT_NODE) {
					const el = c as HTMLElement;
					if (el.dataset.layer) out.push({ layer: el.dataset.layer });
					else if (el.tagName === "BR") out.push("\n");
					else if (el.tagName === "DIV" && el.childNodes.length === 1 && el.firstChild?.nodeName === "BR") out.push("\n");
					else {
						// A new line, as the browser writes it: a block of its own.
						if (top && (el.tagName === "DIV" || el.tagName === "P") && out.length) out.push("\n");
						walk(el, false);
					}
				}
			});
		};
		walk(this.el, true);
		return cleanParts(out);
	}

	isEmpty(): boolean {
		return isEmptyRequest(this.parts());
	}

	// ---------------------------------------------------------- @ search

	private layersOnPage(): DNode[] {
		const ed = this.editor;
		const out: DNode[] = [];
		const visit = (id: string) => {
			const n = ed.doc.get(id);
			if (!n) return;
			for (const c of n.children) {
				const k = ed.doc.get(c);
				if (k) out.push(k);
				visit(c);
			}
		};
		visit(ed.pageId);
		return out;
	}

	private searchAt(): void {
		const sel = activeWindow.getSelection();
		const r = sel?.rangeCount ? sel.getRangeAt(0) : null;
		const node = r?.startContainer;
		if (!r || !(node instanceof Text) || !this.el.contains(node)) return void this.closeList();
		const before = (node.textContent ?? "").slice(0, r.startOffset).replace(/\u00a0/g, " ");
		const at = /(?:^|\s)@([^@\n]{0,30})$/.exec(before);
		const slash = at ? null : /(?:^|\s)\/([^\s/]{0,40})$/.exec(before);
		const m = at ?? slash;
		if (!m) return void this.closeList();
		const q = m[1].toLowerCase().trim();
		const hits: Suggestion[] = at
			? this.layersOnPage()
					.filter((n) => n.name.toLowerCase().includes(q))
					.slice(0, 7)
					.map((n) => ({ label: n.name, icon: layerIcon(n), pick: () => this.mention(n.id) }))
			: this.skills()
					.filter((k) => k.name.toLowerCase().includes(q))
					.sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
					.slice(0, 7)
					.map((k) => ({ label: k.name, icon: "zap", hint: k.description, pick: () => this.onSkill(k.name) }));
		if (!hits.length) return void this.closeList();
		this.at = { node, start: r.startOffset - m[1].length - 1, end: r.startOffset, hits, i: 0 };
		this.drawList();
	}

	private drawList(): void {
		const a = this.at;
		this.list.empty();
		if (!a) return;
		this.list.removeClass("is-hidden");
		a.hits.forEach((n, i) => {
			const row = this.list.createDiv({ cls: "dc-ask-mention-row", attr: { role: "option", "aria-selected": String(i === a.i) } });
			row.toggleClass("is-active", i === a.i);
			setIcon(row.createSpan({ cls: "dc-ask-mention-icon" }), n.icon);
			const text = row.createSpan({ cls: "dc-ask-mention-text" });
			text.createSpan({ cls: "dc-ask-mention-name", text: n.label });
			if (n.hint) text.createSpan({ cls: "dc-ask-mention-hint", text: n.hint });
			row.addEventListener("pointerdown", (e) => {
				e.preventDefault();
				this.pickAt(n);
			});
		});
	}

	private listKey(e: KeyboardEvent): boolean {
		const a = this.at;
		if (!a) return false;
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			a.i = (a.i + (e.key === "ArrowDown" ? 1 : -1) + a.hits.length) % a.hits.length;
			this.drawList();
		} else if (e.key === "Enter" || e.key === "Tab") this.pickAt(a.hits[a.i]);
		else return false;
		e.preventDefault();
		return true;
	}

	/** Closes the @ list; true when it was open. */
	closeList(): boolean {
		const was = !!this.at;
		this.at = null;
		this.list.empty();
		this.list.addClass("is-hidden");
		return was;
	}

	private pickAt(hit: Suggestion): void {
		const a = this.at;
		if (!a) return;
		const r = activeDocument.createRange();
		r.setStart(a.node, Math.max(0, a.start));
		r.setEnd(a.node, Math.min(a.end, a.node.length));
		r.deleteContents();
		const sel = activeWindow.getSelection();
		sel?.removeAllRanges();
		sel?.addRange(r);
		this.saved = r.cloneRange();
		this.closeList();
		this.el.toggleClass("is-empty", this.isEmpty());
		hit.pick();
	}
}

/** A row of the @ or / list. */
interface Suggestion {
	label: string;
	icon: string;
	hint?: string;
	pick: () => void;
}


export interface ComposerHost {
	app: App;
	editor: Editor;
	/** The design being written on: attachments are saved where its own would be. */
	file(): TFile | null;
}

/** The well something is written in: the words, what is attached, and the plus button for its bar. */
export class Composer {
	readonly box: WordsEditor;
	private attached: Attachment[] = [];
	private readonly attachedEl: HTMLElement;
	/** Files being saved to the vault, about to be attached. */
	private saving = 0;
	/** What was written is on its way: it isn't a draft any more. */
	private sending = false;

	constructor(
		field: HTMLElement,
		private readonly host: ComposerHost,
		private readonly o: {
			placeholder: string;
			label: string;
			/** What Enter does; left out, it starts a new line. */
			onEnter?: () => void;
			/** Skills an agent can use; left out where there is no agent, or none can be read. */
			skills?: () => Promise<Skill[]>;
			/** Its size changed. */
			resized?: () => void;
		},
	) {
		this.box = new WordsEditor(field.createDiv({ cls: "dc-ask-body" }), host.editor, o.placeholder, o.label, o.onEnter ?? null, (files) => void this.attachFiles(files));
		if (o.skills) {
			let cache: Skill[] = [];
			void o.skills().then((list) => (cache = list));
			this.box.skills = () => cache;
			this.box.onSkill = (name) => this.addAttachment({ kind: "skill", name });
		}
		this.attachedEl = field.createDiv({ cls: "dc-ask-attached" });
		this.drawAttached();
	}

	set(parts: RequestPart[], attachments: Attachment[] = []): void {
		this.box.setParts(parts);
		this.attached = attachments.filter((a) => a.kind === "file" || !!this.o.skills);
		this.drawAttached();
	}

	parts(): RequestPart[] {
		return this.box.parts();
	}

	get attachments(): Attachment[] {
		return [...this.attached];
	}

	isEmpty(): boolean {
		return this.box.isEmpty() && !this.attached.length;
	}

	/** Something is written, or about to be attached, that closing would lose. */
	hasDraft(): boolean {
		return !this.sending && (this.saving > 0 || !this.isEmpty());
	}

	/** Files are still being saved. */
	get busy(): boolean {
		return this.saving > 0;
	}

	/** Held while what was written is saved. */
	hold(on: boolean): void {
		this.sending = on;
		this.box.el.setAttr("contenteditable", String(!on));
		if (on) this.box.el.blur();
	}

	mention(id: string): void {
		this.box.mention(id);
	}

	/** The button that attaches things, for the well's bar. */
	plus(bar: HTMLElement): void {
		const b = bar.createEl("button", { cls: "dc-ask-icon-btn dc-ask-plus clickable-icon", attr: { "aria-label": this.o.skills ? "Attach an image, a note, a file or a skill" : "Attach an image, a note or a file", "aria-haspopup": "menu" } });
		setIcon(b, "plus");
		b.addEventListener("click", () => this.attachMenu(b));
	}

	private attachMenu(anchor: HTMLElement): void {
		const menu = new PopMenu();
		menu.addItem((i) => i.setTitle("Image or file from your computer…").setIcon("upload").onClick(() => this.pickFromComputer()));
		menu.addItem((i) => i.setTitle("Note or file from the vault…").setIcon("file-text").onClick(() => new VaultFileModal(this.host.app, (path) => this.afterPick(path ? { kind: "file", path } : null)).open()));
		if (this.o.skills) menu.addItem((i) => i.setTitle("Skill…").setIcon("zap").onClick(() => void this.pickSkill()));
		menu.showAt(anchor, "above");
	}

	private afterPick(a: Attachment | null): void {
		if (a) this.addAttachment(a);
		this.box.focus();
	}

	private addAttachment(a: Attachment): void {
		const same = (x: Attachment) => (x.kind === "file" && a.kind === "file" ? x.path === a.path : x.kind === "skill" && a.kind === "skill" && x.name === a.name);
		if (!this.attached.some(same)) this.attached.push(a);
		this.drawAttached();
		this.o.resized?.();
	}

	private pickFromComputer(): void {
		const input = createEl("input", { type: "file" });
		input.multiple = true;
		input.addEventListener("change", () => void this.attachFiles(Array.from(input.files ?? [])));
		input.click();
	}

	private async pickSkill(): Promise<void> {
		const list = (await this.o.skills?.()) ?? [];
		if (!list.length) return void new Notice("No skills found. Skills are folders with a SKILL.md in ~/.claude/skills or a project's .claude/skills.");
		new SkillModal(this.host.app, list, (name) => this.afterPick(name ? { kind: "skill", name } : null)).open();
	}

	/** Saves files from the computer (chosen, pasted or dropped) in the vault's attachment folder, then attaches them. */
	private async attachFiles(files: File[]): Promise<void> {
		const design = this.host.file();
		this.saving++;
		for (const f of files) {
			try {
				const ext = f.name.includes(".") ? "" : `.${(f.type.split("/")[1] ?? "png").replace("jpeg", "jpg")}`;
				const name = f.name && f.name !== "image.png" ? f.name : `Pasted image ${window.moment().format("YYYYMMDDHHmmss")}.png`;
				const path = await this.host.app.fileManager.getAvailablePathForAttachment(name + ext, design?.path ?? "");
				const saved = await this.host.app.vault.createBinary(path, await f.arrayBuffer());
				this.addAttachment({ kind: "file", path: saved.path });
			} catch (err) {
				new Notice(`Couldn't attach ${f.name || "the file"}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		this.saving--;
		this.box.focus();
	}

	/** An attachment's chip: an image's thumbnail, else an icon, and its name. */
	private attachmentChip(parent: HTMLElement, a: Attachment, onRemove?: () => void): void {
		const c = parent.createDiv({ cls: "dc-ask-file" });
		if (a.kind === "file") {
			const f = this.host.app.vault.getAbstractFileByPath(a.path);
			if (f instanceof TFile && isImagePath(a.path)) c.createEl("img", { cls: "dc-ask-file-thumb", attr: { src: this.host.app.vault.getResourcePath(f), alt: "" } });
			else setIcon(c.createSpan({ cls: "dc-ask-file-icon" }), /\.md$/i.test(a.path) ? "file-text" : "file");
			c.createSpan({ cls: "dc-ask-file-name", text: a.path.split("/").pop() ?? a.path });
			setTooltip(c, a.path);
			if (!(f instanceof TFile)) c.addClass("is-missing");
		} else {
			setIcon(c.createSpan({ cls: "dc-ask-file-icon" }), "zap");
			c.createSpan({ cls: "dc-ask-file-name", text: a.name });
			setTooltip(c, `Use the skill "${a.name}"`);
		}
		if (onRemove) {
			const x = c.createEl("button", { cls: "dc-ask-file-remove clickable-icon", attr: { "aria-label": "Remove" } });
			setIcon(x, "x");
			x.addEventListener("click", (e) => {
				e.stopPropagation();
				onRemove();
			});
		}
	}

	private drawAttached(): void {
		const el = this.attachedEl;
		el.empty();
		el.toggleClass("is-empty", !this.attached.length);
		for (const a of this.attached) {
			this.attachmentChip(el, a, () => {
				this.attached = this.attached.filter((x) => x !== a);
				this.drawAttached();
				this.o.resized?.();
			});
		}
	}
}

/**
 * The layer over the canvas while something is being written: a click on a
 * layer mentions it there, instead of selecting it.
 */
export class LayerPicker {
	/** Called when clicks start or stop mentioning layers. */
	onChange: () => void = () => {};
	private readonly el: HTMLElement;
	private to: Composer | null = null;
	private onEmpty: (() => void) | null = null;

	constructor(
		private readonly stage: HTMLElement,
		canvas: HTMLElement,
		private readonly editor: Editor,
	) {
		this.el = createDiv({ cls: "dc-ask-capture is-hidden", attr: { "aria-label": "Click a layer to mention it" } });
		// Above the layer that takes comments, so a click mentions a layer while something is being written.
		(stage.querySelector(".dc-comment-capture") ?? canvas).insertAdjacentElement("afterend", this.el);
		passThrough(this.el, canvas, editor);
		this.el.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			// Keeps the caret in the box: the press mentions a layer rather than taking focus.
			e.preventDefault();
			e.stopPropagation();
			const hit = this.layerAt(e);
			if (hit) this.mention(hit.node.id);
			else if (this.to && !this.to.hasDraft()) this.onEmpty?.();
		});
		this.el.addEventListener("pointermove", (e) => this.hover(this.layerAt(e)?.node.id ?? null));
		this.el.addEventListener("pointerleave", () => this.hover(null));
	}

	private hover(id: string | null): void {
		if (this.editor.hover === id) return;
		this.editor.hover = id;
		this.editor.emit("overlay");
	}

	/** The layer a click at a mouse event is for, a step at a time into groups and frames, or the deepest with ⌘. */
	layerAt(e: MouseEvent): { node: DNode; world: { x: number; y: number } } | null {
		const ed = this.editor;
		const box = this.stage.getBoundingClientRect();
		const world = ed.screenToWorld({ x: e.clientX - box.left, y: e.clientY - box.top });
		const node = ed.resolveTarget(ed.hitPath(world), e.metaKey || e.ctrlKey);
		return node ? { node, world } : null;
	}

	/** Clicks mention layers in `to`; one on nothing calls `onEmpty` while nothing is written. */
	use(to: Composer, onEmpty: () => void): void {
		this.to = to;
		this.onEmpty = onEmpty;
		this.el.removeClass("is-hidden");
		this.onChange();
	}

	/** Stops, when it is `from` that clicks go to. */
	release(from: Composer | null): void {
		if (!from || this.to !== from) return;
		this.to = null;
		this.onEmpty = null;
		this.el.addClass("is-hidden");
		this.hover(null);
		this.onChange();
	}

	get active(): boolean {
		return !!this.to;
	}

	/** Whether clicks go to this one now. */
	serves(c: Composer | null): boolean {
		return !!c && this.to === c;
	}

	owns(el: HTMLElement): boolean {
		return el === this.el;
	}

	/** Mentions a layer in what is being written; false when nothing is. */
	mention(id: string): boolean {
		if (!this.to) return false;
		this.to.mention(id);
		return true;
	}

	dispose(): void {
		this.el.remove();
	}
}
