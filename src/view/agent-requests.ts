import { App, FuzzySuggestModal, Notice, Platform, Scope, TFile, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import type { DNode } from "../engine/types";
import { apply, invert, unionRects } from "../engine/geometry";
import { type AgentRequest, type Attachment, type PromptItem, type RequestPart, type RequestTarget, cleanParts, isEmptyRequest, isImagePath, requestText, requestsPrompt } from "../engine/agent-requests";
import { makeComment, markForAgent, readComment, replyToComment } from "../comments";
import type { NoteRef } from "../notes-context";
import { passThrough } from "./capture-surface";
import { audienceSwitch, chip, drawPin, placeBeside, rightLimit } from "./comments-layer";
import { layerIcon } from "./layers";
import { type DropdownOption, PopMenu, dropdown } from "./popover";

/** What the requests need from the design view and the plugin. */
export interface AgentRequestsHost {
	file(): TFile | null;
	load(): AgentRequest[];
	save(list: AgentRequest[]): void;
	target(): RequestTarget;
	setTarget(t: RequestTarget): void;
	/** The ask box adds to the list instead of sending. */
	listOnly(): boolean;
	setListOnly(on: boolean): void;
	author(): string;
	/** Why a new agent can't be started in Terminus, or null when it can. */
	terminusProblem(): { action: string; why: string } | null;
	fixTerminus(): void;
	startAgent(file: TFile, prompt: string): Promise<void>;
	/** Shows the requests in Review's panel. */
	openTab(): void;
	/** Opens the box for a comment instead, with the words already written. */
	commentInstead(layerId: string, at: { x: number; y: number }, text: string): void;
	/** Closes an open comment, to make room for the box. */
	closeComment(): void;
	/** A new request was just written. */
	added(): void;
	/** Claude sessions running in Terminus now; empty when Terminus can't list them. */
	runningAgents(): RunningAgent[];
	/** Sends a message to a running session; false when it has ended. */
	sendToAgent(id: string, text: string): Promise<boolean>;
	/** Skills the user's agents can use; empty where they can't be read (mobile). */
	skills(): Promise<Skill[]>;
	/** A vault path's full path on disk, on desktop. */
	fullPath(path: string): string | undefined;
	/** How many comments the design has: requests are numbered on from them, as each becomes one when sent. */
	commentCount(): number;
}

export interface RunningAgent {
	id: string;
	name: string;
	group: string | null;
	status: string;
}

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

function newId(): string {
	const b = new Uint8Array(6);
	window.crypto.getRandomValues(b);
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * A text box that takes words and layer mentions. Mentions are chips that
 * go where the caret is: from a click on a layer, or by typing @ and part
 * of a name.
 */
class RequestEditor {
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
		private readonly onEnter: () => void,
		private readonly onFiles: (files: File[]) => void = () => {},
	) {
		this.el = parent.createDiv({ cls: "dc-ask-input", attr: { contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Request", "data-placeholder": placeholder } });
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
			if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.isComposing) {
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

/**
 * Requests for an agent on one design view: the box beside the selection
 * that writes them, review mode that pins them where you click, the pins of
 * those not sent yet, and sending them. Review lists them with the comments.
 */
export class AgentRequests {
	/** Pins for agent requests are hidden on the canvas. */
	pinsHidden = false;
	/** Called when the list, where it is sent or the box changes. */
	onChange: () => void = () => {};
	private readonly pinsEl: HTMLElement;
	private readonly captureEl: HTMLElement;
	private pop: HTMLElement | null = null;
	private popCleanup: (() => void)[] = [];
	private box: RequestEditor | null = null;
	/** What the open box writes: a new request, or one already in the list. */
	private draft: { about: string[]; pin?: AgentRequest["pin"]; id?: string; onComment?: string } | null = null;
	/** What the open box sends along: files and skills. */
	/** What the box's send button and ⌘↵ do: send, copy or add to the list. */
	private sendNow: (() => void) | null = null;
	private attached: Attachment[] = [];
	private attachedEl: HTMLElement | null = null;
	private frame = 0;
	sending = false;
	private readonly off: (() => void)[] = [];

	constructor(
		private readonly stage: HTMLElement,
		canvas: HTMLElement,
		private readonly app: App,
		private readonly editor: Editor,
		private readonly host: AgentRequestsHost,
	) {
		this.pinsEl = createDiv({ cls: "dc-ask-pins" });
		this.captureEl = createDiv({ cls: "dc-ask-capture is-hidden" });
		// Above the layer that takes comments, so a click mentions a layer while the box is open; the pins go above both.
		(stage.querySelector(".dc-comment-capture") ?? canvas).insertAdjacentElement("afterend", this.captureEl);
		(stage.querySelector(".dc-comment-pins") ?? this.captureEl).insertAdjacentElement("afterend", this.pinsEl);
		passThrough(this.captureEl, canvas, editor);
		for (const ev of ["camera", "doc", "page"] as const) this.off.push(editor.on(ev, () => this.schedule()));
		this.captureEl.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			// Keeps the caret in the box: the press mentions a layer rather than taking focus.
			e.preventDefault();
			e.stopPropagation();
			const hit = this.layerAt(e);
			if (hit) this.mention(hit.node.id);
		});
		this.captureEl.addEventListener("pointermove", (e) => {
			const id = this.layerAt(e)?.node.id ?? null;
			if (editor.hover !== id) {
				editor.hover = id;
				editor.emit("overlay");
			}
		});
		this.captureEl.addEventListener("pointerleave", () => {
			if (!editor.hover) return;
			editor.hover = null;
			editor.emit("overlay");
		});
		this.schedule();
	}

	dispose(): void {
		for (const f of this.off) f();
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.closePop(false);
		this.pinsEl.remove();
		this.captureEl.remove();
	}

	// ---------------------------------------------------------- the list

	list(): AgentRequest[] {
		return this.host.load();
	}

	drafts(): AgentRequest[] {
		return this.list().filter((r) => !r.sent);
	}

	private save(list: AgentRequest[]): void {
		// Once sent, a request is its comment; nothing more is kept here.
		this.host.save(list.filter((r) => !r.sent));
		this.changed();
	}

	private changed(): void {
		this.schedule();
		this.onChange();
	}

	/** True while the box is open: clicks on layers (canvas or Layers) mention them. */
	get mentioning(): boolean {
		return !!this.pop && !!this.box;
	}

	/** Mentions a layer in the open box; false when no box is open. */
	mention(id: string): boolean {
		if (!this.box) return false;
		this.box.mention(id);
		return true;
	}

	/** Opens the box for a request about the layer under a mouse event, pinned there. */
	askAt(e: MouseEvent): void {
		const hit = this.layerAt(e);
		if (!hit) return void new Notice("Click on a layer to ask an agent about it.");
		const n = hit.node;
		const local = apply(invert(this.editor.doc.worldMatrix(n.id)), hit.world);
		this.compose([n.id], { layer: n.id, x: n.width ? local.x / n.width : 0.5, y: n.height ? local.y / n.height : 0.5 });
	}

	/** Opens the box pinned to a layer, with words already written. */
	askOn(layer: string, at: { x: number; y: number }, text: string): void {
		this.compose([layer], { layer, ...at }, undefined, text ? [text] : []);
		// It takes over from the comment box, so it doesn't arrive again.
		this.pop?.addClass("is-swapped");
	}

	/** The request waiting on a comment, if there is one. */
	private on(path: string): AgentRequest | undefined {
		return this.drafts().find((r) => r.onComment === path);
	}

	unsent(path: string): boolean {
		return !!this.on(path);
	}

	/** Opens the box to hand a comment to an agent, starting from what it says. */
	handOver(ref: NoteRef, text: string): void {
		const old = this.on(ref.path);
		if (old) return this.edit(old.id);
		if (ref.layerId) this.compose([ref.layerId], { layer: ref.layerId, ...(ref.at ?? { x: 1, y: 0 }) }, undefined, [text], ref.path);
	}

	/** Adds what was just said on an agent's thread to the list, to send. */
	followUp(ref: NoteRef, text: string): void {
		const old = this.on(ref.path);
		if (old) return this.save(this.list().map((r) => (r === old ? { ...r, parts: cleanParts([...r.parts, `\n${text}`]) } : r)));
		const layer = ref.layerId;
		if (!layer) return;
		this.save([...this.list(), { id: newId(), page: this.pageOf(layer) ?? this.editor.pageId, about: [layer], parts: [text], pin: { layer, ...(ref.at ?? { x: 1, y: 0 }) }, created: Date.now(), onComment: ref.path }]);
	}

	sendOn(path: string, to?: RequestTarget): void {
		const r = this.on(path);
		if (r) void this.send([r], to);
	}

	/**
	 * Where a reply on an agent's thread goes, chosen as in the box for a new
	 * request. It starts on the session that has been answering there while
	 * that is still running. Returns what is chosen; null keeps it in the list.
	 */
	pickTarget(parent: HTMLElement, path: string, answeredBy: string | undefined, list: boolean, changed: (label: string, to: RequestTarget | null) => void): () => RequestTarget | null {
		const LIST = "list" as RequestTarget;
		const running = this.host.runningAgents();
		const sentTo = this.list().filter((r) => r.comment === path && r.via?.startsWith("agent:")).map((r) => r.via);
		const same = running.find((a) => `agent:${a.id}` === sentTo[sentTo.length - 1]) ?? running.filter((a) => a.name === answeredBy).pop();
		let chosen: RequestTarget = list && this.host.listOnly() ? LIST : same ? `agent:${same.id}` : this.target();
		const label = () => (chosen === LIST ? "Keeps it in Review to send later" : this.targetLabel(chosen).replace(/^./, (c) => c.toUpperCase()));
		dropdown<RequestTarget>(
			parent,
			[...(list ? [{ value: LIST, label: "Don't send, add to list", icon: "list-plus", hint: "Send later" }] : []), ...this.targetOptions(list)],
			(v) => {
				chosen = v;
				if (list) this.host.setListOnly(v === LIST);
				if (v !== LIST) this.host.setTarget(v);
				changed(label(), v === LIST ? null : v);
				this.onChange();
			},
			{ title: "Send to", cls: "dc-ask-target" },
		).set(chosen);
		changed(label(), chosen === LIST ? null : chosen);
		return () => (chosen === LIST ? null : chosen);
	}

	private layerAt(e: MouseEvent): { node: DNode; world: { x: number; y: number } } | null {
		const ed = this.editor;
		const box = this.stage.getBoundingClientRect();
		const world = ed.screenToWorld({ x: e.clientX - box.left, y: e.clientY - box.top });
		const node = ed.resolveTarget(ed.hitPath(world), e.metaKey || e.ctrlKey);
		return node ? { node, world } : null;
	}

	/** Shows or hides the agent pins on the canvas: those waiting and those sent. */
	setPinsHidden(hidden: boolean): void {
		this.pinsHidden = hidden;
		this.pinsEl.toggleClass("is-hidden", hidden);
	}

	/** A waiting request's number: the one its comment will have if they are sent now, in order. */
	numberOf(r: AgentRequest): number {
		return this.host.commentCount() + this.drafts().filter((x) => !x.onComment).findIndex((x) => x.id === r.id) + 1;
	}

	/** Draws the pins again, after the comments they are numbered on from change. */
	renumber(): void {
		this.schedule();
	}

	private updateCapture(): void {
		this.captureEl.toggleClass("is-hidden", !this.pop);
		this.captureEl.setAttr("aria-label", "Click a layer to mention it");
	}

	// ---------------------------------------------------------- pins

	private schedule(): void {
		if (this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			this.draw();
		});
	}

	private pageOf(id: string): string | null {
		let n = this.editor.doc.get(id);
		while (n?.parent) n = this.editor.doc.get(n.parent);
		return n?.id ?? null;
	}

	/** Where a request's pin sits on screen: its point, else the top-right corner of what it's about. */
	private pinPoint(r: { about: string[]; pin?: AgentRequest["pin"] }): { x: number; y: number } | null {
		const ed = this.editor;
		if (r.pin && ed.doc.get(r.pin.layer)) {
			if (this.pageOf(r.pin.layer) !== ed.pageId) return null;
			const n = ed.doc.must(r.pin.layer);
			return ed.worldToScreen(apply(ed.doc.worldMatrix(n.id), { x: r.pin.x * n.width, y: r.pin.y * n.height }));
		}
		const ids = r.about.filter((id) => ed.doc.get(id) && this.pageOf(id) === ed.pageId);
		const b = unionRects(ids.map((id) => ed.doc.worldBounds(id)));
		return b ? ed.worldToScreen({ x: b.x + b.width, y: b.y }) : null;
	}

	private draw(): void {
		this.pinsEl.empty();
		for (const r of this.drafts()) {
			// On a comment, that comment's pin says it isn't sent.
			if (r.id === this.draft?.id || r.onComment) continue;
			const at = this.pinPoint(r);
			if (at) drawPin(this.pinsEl, { n: this.numberOf(r), standing: "ready", agent: true, label: `Request for an agent ${this.numberOf(r)}, not sent: ${this.textOf(r)}`, at, open: () => this.edit(r.id) });
		}
		// The open box's own pin.
		if (this.draft && !this.draft.onComment && this.draft.pin) {
			const at = this.pinPoint(this.draft);
			if (at) drawPin(this.pinsEl, { n: 0, standing: "ready", agent: true, label: "", at }).addClass("is-ghost");
		}
		if (this.pop && this.draft) this.placePop();
	}

	// ---------------------------------------------------------- the box

	/** Opens the box for a new request about the selection. */
	ask(): void {
		const ids = this.editor.topSelection();
		if (!ids.length) return void new Notice("Select the layers the request is about.");
		this.compose(ids);
	}

	/** What a request says, as plain text. */
	textOf(r: AgentRequest): string {
		return requestText(r.parts, this.nameOf) || "See attached";
	}

	/** Opens the box for a request already in the list. */
	edit(id: string): void {
		const r = this.list().find((x) => x.id === id && !x.sent);
		if (!r) return;
		if (r.page !== this.editor.pageId && this.editor.doc.get(r.page)) this.editor.showPage(r.page, false);
		this.compose(r.about, r.pin, r);
	}

	private compose(about: string[], pin?: AgentRequest["pin"], existing?: AgentRequest, words: RequestPart[] = [], onComment = existing?.onComment): void {
		this.closePop(true);
		this.host.closeComment();
		const ed = this.editor;
		this.draft = { about, pin, id: existing?.id, onComment };
		const pop = this.stage.createDiv({ cls: "dc-ask-pop", attr: { role: "dialog", "aria-label": "Ask an agent" } });
		pop.addEventListener("pointerdown", (e) => e.stopPropagation());
		pop.addEventListener("keydown", (e) => e.stopPropagation());
		this.pop = pop;

		if (pin && !existing && !onComment)
			audienceSwitch(pop.createDiv({ cls: "dc-ask-for" }), true, () => {
				const text = requestText(this.box?.parts() ?? [], this.nameOf);
				this.closePop(false);
				this.host.commentInstead(pin.layer, { x: pin.x, y: pin.y }, text);
			});
		const head = pop.createDiv({ cls: "dc-ask-head" });
		setIcon(head.createSpan({ cls: "dc-ask-head-icon" }), "sparkles");
		head.createSpan({ cls: "dc-ask-about-label", text: onComment ? "For an agent, about" : existing ? `Request ${this.numberOf(existing)} about` : "About" });
		const chips = head.createDiv({ cls: "dc-ask-about" });
		for (const id of about) chip(chips, ed.doc.get(id), id);
		if (existing) {
			const del = head.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": onComment ? "Don't send this" : "Delete this request" } });
			setIcon(del, "trash-2");
			del.addEventListener("click", () => {
				this.closePop(false);
				this.remove(existing.id);
			});
		}
		const close = head.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": "Close" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.closePop(true));

		const field = pop.createDiv({ cls: "dc-ask-field" });
		const body = field.createDiv({ cls: "dc-ask-body" });
		const skills = Platform.isDesktopApp;
		this.box = new RequestEditor(body, ed, skills ? "What should change?  @ layer  / skill" : "What should change?  @ layer", () => this.commit(), (files) => void this.attachFiles(files));
		if (skills) {
			let cache: Skill[] = [];
			void this.host.skills().then((list) => (cache = list));
			this.box.skills = () => cache;
			this.box.onSkill = (name) => this.addAttachment({ kind: "skill", name });
		}
		if (existing || words.length) this.box.setParts(existing?.parts ?? words);
		this.attached = [...(existing?.attachments ?? [])];
		this.attachedEl = field.createDiv({ cls: "dc-ask-attached" });
		this.drawAttached();

		const bar = field.createDiv({ cls: "dc-ask-bar" });
		const attach = bar.createEl("button", { cls: "dc-ask-icon-btn dc-ask-plus clickable-icon", attr: { "aria-label": "Attach an image, a note, a file or a skill", "aria-haspopup": "menu" } });
		setIcon(attach, "plus");
		attach.addEventListener("click", () => this.attachMenu(attach));
		const now = createEl("button", { cls: "dc-ask-send" });
		const LIST = "list" as RequestTarget;
		const target = dropdown<RequestTarget>(
			bar,
			[{ value: LIST, label: "Don't send, add to list", icon: "list-plus", hint: "Send later" }, ...this.targetOptions(true)],
			(v) => {
				this.host.setListOnly(v === LIST);
				if (v !== LIST) this.host.setTarget(v);
				drawNow();
				this.onChange();
			},
			{ title: "Send now to", cls: "dc-ask-target" },
		);
		bar.createDiv({ cls: "dc-ask-grow" });
		const add = bar.createEl("button", { cls: "dc-ask-add", text: existing ? "Save" : "Add to list" });
		setTooltip(add, existing ? "Save (↵)" : "Add to the list in Review to send later (↵)");
		add.addEventListener("click", () => this.commit());
		bar.appendChild(now);
		const drawNow = () => {
			const listOnly = this.host.listOnly();
			target.set(listOnly ? LIST : this.target());
			add.toggleClass("is-hidden", listOnly);
			const copy = this.target() === "copy";
			now.empty();
			setIcon(now, listOnly ? (existing ? "check" : "list-plus") : copy ? "copy" : "arrow-up");
			const label = listOnly ? (existing ? "Save" : "Add to list") : copy ? "Copy as a prompt" : "Send now";
			now.setAttr("aria-label", label);
			setTooltip(now, listOnly ? `${label} (↵)` : `${copy ? "Copy just this one" : "Send just this one"} (⌘↵): ${this.targetLabel()}`);
		};
		drawNow();
		this.sendNow = () => {
			if (this.host.listOnly()) return this.commit();
			const r = this.take();
			if (r) void this.send([r]);
		};
		now.addEventListener("click", () => this.sendNow?.());

		// The app's hotkeys catch ⌘↩ and Escape before a text box does; a scope of our own takes them first.
		const scope = new Scope(this.app.scope);
		scope.register(["Mod"], "Enter", () => {
			this.sendNow?.();
			return false;
		});
		scope.register([], "Escape", () => {
			if (!this.box?.closeList()) this.closePop(true);
			return false;
		});
		this.app.keymap.pushScope(scope);
		// A press outside the box, the canvas and the Layers list closes it, keeping what was written.
		const away = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			if (pop.contains(t) || t === this.captureEl || this.pinsEl.contains(t) || t.closest?.(".dc-layer, .dc-pop, .dc-agent-handle, .modal-container")) return;
			this.closePop(true);
		};
		window.setTimeout(() => activeDocument.addEventListener("pointerdown", away, true), 0);
		this.popCleanup.push(() => {
			activeDocument.removeEventListener("pointerdown", away, true);
			this.app.keymap.popScope(scope);
		});

		this.updateCapture();
		this.placePop();
		this.schedule();
		this.box.focus();
		this.onChange();
	}

	/** Beside what the request is about (past the agent button), or beside its pin; inside the canvas either way. */
	private placePop(): void {
		const pop = this.pop;
		const d = this.draft;
		if (!pop || !d) return;
		const at = d.pin ? this.pinPoint(d) : null;
		if (at) return placeBeside(this.stage, pop, at);
		const ed = this.editor;
		const room = this.stage.getBoundingClientRect();
		const w = pop.offsetWidth || 320;
		const h = pop.offsetHeight || 200;
		const b = unionRects(d.about.filter((id) => ed.doc.get(id)).map((id) => ed.doc.worldBounds(id)));
		const tl = b ? ed.worldToScreen({ x: b.x, y: b.y }) : { x: room.width / 2, y: 80 };
		const tr = b ? ed.worldToScreen({ x: b.x + b.width, y: b.y }) : tl;
		let x = tr.x + 44;
		let y = tr.y;
		// The right panel covers the canvas's right edge: keep clear of it.
		if (x + w > rightLimit(this.stage)) x = Math.max(8, tl.x - 12 - w);
		y = Math.max(8, Math.min(y, room.height - h - 8));
		pop.setCssStyles({ left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
	}

	/** The open box's request, closing the box; null when it's empty. */
	private take(): AgentRequest | null {
		const d = this.draft;
		const parts = this.box?.parts() ?? [];
		if (!d || (isEmptyRequest(parts) && !this.attached.length)) {
			new Notice("Write what should change first.");
			this.box?.focus(false);
			return null;
		}
		const list = this.list();
		const old = d.id ? list.find((r) => r.id === d.id) : undefined;
		const attachments = this.attached.length ? [...this.attached] : undefined;
		const r: AgentRequest = old ? { ...old, parts, attachments } : { id: newId(), page: this.editor.pageId, about: d.about, parts, attachments, pin: d.pin, created: Date.now(), onComment: d.onComment };
		this.save(old ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r]);
		this.closePop(false);
		if (!old) this.host.added();
		return r;
	}

	/** Adds the request to the list (or saves the one being edited). */
	private commit(): void {
		const isNew = !this.draft?.id;
		if (!this.take() || !isNew) return;
		const n = this.drafts().length;
		if (this.editor.panelMode !== "agent") new Notice(`Added to Review: ${n} waiting to be sent.`);
	}

	/** Closes the box; with keep, what was written stays in the list. */
	closePop(keep: boolean): void {
		if (keep && this.pop && this.box && this.draft && (!this.box.isEmpty() || this.attached.length)) {
			this.take();
			return;
		}
		for (const f of this.popCleanup) f();
		this.popCleanup = [];
		this.pop?.remove();
		this.pop = null;
		this.sendNow = null;
		this.box = null;
		this.draft = null;
		this.attached = [];
		this.attachedEl = null;
		if (this.editor.hover) {
			this.editor.hover = null;
			this.editor.emit("overlay");
		}
		this.updateCapture();
		this.schedule();
		this.onChange();
	}

	// ---------------------------------------------------------- attachments

	private attachMenu(anchor: HTMLElement): void {
		const menu = new PopMenu();
		menu.addItem((i) => i.setTitle("Image or file from your computer…").setIcon("upload").onClick(() => this.pickFromComputer()));
		menu.addItem((i) => i.setTitle("Note or file from the vault…").setIcon("file-text").onClick(() => new VaultFileModal(this.app, (path) => this.afterPick(path ? { kind: "file", path } : null)).open()));
		if (Platform.isDesktopApp) menu.addItem((i) => i.setTitle("Skill…").setIcon("zap").onClick(() => void this.pickSkill()));
		menu.showAt(anchor, "above");
	}

	private afterPick(a: Attachment | null): void {
		if (a) this.addAttachment(a);
		this.box?.focus();
	}

	private addAttachment(a: Attachment): void {
		const same = (x: Attachment) => (x.kind === "file" && a.kind === "file" ? x.path === a.path : x.kind === "skill" && a.kind === "skill" && x.name === a.name);
		if (!this.attached.some(same)) this.attached.push(a);
		this.drawAttached();
		this.placePop();
	}

	private pickFromComputer(): void {
		const input = createEl("input", { type: "file" });
		input.multiple = true;
		input.addEventListener("change", () => void this.attachFiles(Array.from(input.files ?? [])));
		input.click();
	}

	private async pickSkill(): Promise<void> {
		const list = await this.host.skills();
		if (!list.length) return void new Notice("No skills found. Skills are folders with a SKILL.md in ~/.claude/skills or a project's .claude/skills.");
		new SkillModal(this.app, list, (name) => this.afterPick(name ? { kind: "skill", name } : null)).open();
	}

	/** Saves files from the computer (chosen, pasted or dropped) in the vault's attachment folder, then attaches them. */
	private async attachFiles(files: File[]): Promise<void> {
		const design = this.host.file();
		for (const f of files) {
			try {
				const ext = f.name.includes(".") ? "" : `.${(f.type.split("/")[1] ?? "png").replace("jpeg", "jpg")}`;
				const name = f.name && f.name !== "image.png" ? f.name : `Pasted image ${window.moment().format("YYYYMMDDHHmmss")}.png`;
				const path = await this.app.fileManager.getAvailablePathForAttachment(name + ext, design?.path ?? "");
				const saved = await this.app.vault.createBinary(path, await f.arrayBuffer());
				this.addAttachment({ kind: "file", path: saved.path });
			} catch (err) {
				new Notice(`Couldn't attach ${f.name || "the file"}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		this.box?.focus();
	}

	/** An attachment's chip: an image's thumbnail, else an icon, and its name. */
	private attachmentChip(parent: HTMLElement, a: Attachment, onRemove?: () => void): void {
		const c = parent.createDiv({ cls: "dc-ask-file" });
		if (a.kind === "file") {
			const f = this.app.vault.getAbstractFileByPath(a.path);
			if (f instanceof TFile && isImagePath(a.path)) c.createEl("img", { cls: "dc-ask-file-thumb", attr: { src: this.app.vault.getResourcePath(f), alt: "" } });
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
		if (!el) return;
		el.empty();
		el.toggleClass("is-empty", !this.attached.length);
		for (const a of this.attached) {
			this.attachmentChip(el, a, () => {
				this.attached = this.attached.filter((x) => x !== a);
				this.drawAttached();
			});
		}
	}

	// ---------------------------------------------------------- where requests go

	/** The chosen target; a session that has ended falls back to a new agent. */
	/**
	 * Where requests can go, in groups: Terminus (a new agent, then each Claude
	 * session running there) and a copied prompt. With sep, Terminus starts a
	 * group of its own, below choices put above it.
	 */
	private targetOptions(sep = false): DropdownOption<RequestTarget>[] {
		const running = this.host.runningAgents();
		return [
			{ value: "terminus", label: "New agent in Terminus", icon: "square-terminal", sep },
			...running.map((a, i) => ({ value: `agent:${a.id}` as RequestTarget, label: a.name, icon: "bot", hint: [a.group, a.status].filter(Boolean).join(" · "), heading: i === 0 ? "Open in Terminus" : undefined })),
			{ value: "copy", label: "Copy prompt for any agent", icon: "copy", sep: true },
		];
	}

	private target(): RequestTarget {
		const t = this.host.target();
		if (t.startsWith("agent:") && !this.host.runningAgents().some((a) => `agent:${a.id}` === t)) return "terminus";
		return t;
	}

	private targetLabel(t: RequestTarget = this.target()): string {
		if (t === "copy") return "copies it as a prompt";
		if (t === "terminus") return "starts a new agent in Terminus";
		const a = this.host.runningAgents().find((x) => `agent:${x.id}` === t);
		return `sends it to ${a?.name ?? "the session"} in Terminus`;
	}

	clearDrafts(): void {
		this.save([]);
	}

	remove(id: string): void {
		this.save(this.list().filter((r) => r.id !== id));
	}

	// ---------------------------------------------------------- sending

	private nameOf = (id: string): string | undefined => this.editor.doc.get(id)?.name;

	async sendDrafts(): Promise<void> {
		if (this.pop) this.closePop(true);
		await this.send(this.drafts());
	}

	/**
	 * Pins each request as a comment, then starts an agent on them in
	 * Terminus or copies the prompt. The comments are what the agent answers.
	 */
	async send(reqs: AgentRequest[], via: RequestTarget = this.target()): Promise<void> {
		const file = this.host.file();
		if (!file || !reqs.length || this.sending) return;
		const agent = via.startsWith("agent:") ? this.host.runningAgents().find((a) => `agent:${a.id}` === via) : undefined;
		if (via.startsWith("agent:") && !agent) {
			new Notice("That session isn't running any more. Choose where to send them.");
			this.host.openTab();
			return;
		}
		const problem = via === "terminus" ? this.host.terminusProblem() : null;
		if (problem) {
			new Notice(`${problem.why} They are kept in Review.`);
			this.host.openTab();
			return;
		}
		this.sending = true;
		this.onChange();
		const ed = this.editor;
		// Which comment each became, so trying again after a failure doesn't pin a second one.
		const pinned = new Map<string, string>();
		try {
			const items: PromptItem[] = [];
			const done: AgentRequest[] = [];
			for (const r of reqs) {
				const about = r.about.filter((id) => ed.doc.get(id));
				const layer = r.pin && ed.doc.get(r.pin.layer) ? r.pin.layer : about[0];
				const text = requestText(r.parts, this.nameOf);
				const also = about.length > 1 ? ` (also about ${about.slice(1).map((id) => `"${ed.doc.must(id).name}"`).join(", ")})` : "";
				const files = (r.attachments ?? []).flatMap((a) => (a.kind === "file" ? [a.path] : []));
				const skills = (r.attachments ?? []).flatMap((a) => (a.kind === "skill" ? [a.name] : []));
				// The comment shows what was attached: images and notes embedded, skills named.
				const extra = [...files.map((f) => `![[${f}]]`), ...skills.map((n) => `Skill: ${n}`)].join("\n");
				const words = `${text || "See attached"}${also}${extra ? `\n\n${extra}` : ""}`;
				const on = r.onComment ? this.app.vault.getFileByPath(r.onComment) : null;
				let comment: string | undefined;
				if (on) {
					// On a comment that is there already: what is new is said as a reply.
					const said = await readComment(this.app, on);
					const flat = (t: string) => t.trim().replace(/\s+/g, " ");
					const before = [said.text, ...said.replies.map((x) => x.text)].map(flat);
					// Follow-ups gathered line by line are each in the thread already.
					const isSaid = before.includes(flat(words)) || words.split("\n").every((l) => !l.trim() || before.includes(flat(l)));
					if (!isSaid) await replyToComment(this.app, on, words, this.host.author() || undefined);
					await markForAgent(this.app, on);
					comment = on.path;
				} else if (layer) {
					const at = r.pin && r.pin.layer === layer ? { x: r.pin.x, y: r.pin.y } : { x: 1, y: 0 };
					const note = await makeComment(this.app, file, ed.doc, layer, at, words, { author: this.host.author() || undefined, forAgent: true });
					comment = note.path;
				}
				if (comment) pinned.set(r.id, comment);
				items.push({ earlier: !!on, about: about.map((id) => ({ id, name: ed.doc.must(id).name })), text: requestText(r.parts, this.nameOf, true) || "See the attachments.", files: files.map((path) => ({ path, full: this.host.fullPath(path) })), skills, comment });
				done.push({ ...r, sent: Date.now(), via, comment });
			}
			const prompt = requestsPrompt({ file: file.path, page: reqs.every((r) => r.page === ed.pageId) ? ed.page.name : undefined, items, existing: !!agent });
			const what = reqs.length === 1 ? "the request" : `${reqs.length} requests`;
			if (agent) {
				if (!(await this.host.sendToAgent(agent.id, prompt))) throw new Error(`${agent.name} isn't running any more`);
				new Notice(`Sent ${what} to ${agent.name} in Terminus. It picks ${reqs.length === 1 ? "it" : "them"} up as soon as it's free.`);
			} else if (via === "copy") {
				await navigator.clipboard.writeText(prompt);
				new Notice(`Copied ${reqs.length === 1 ? "the request" : `${reqs.length} requests`} as a prompt. Each is pinned as a comment for the agent to answer.`);
			} else {
				await this.host.startAgent(file, prompt);
				new Notice(`Started an agent in Terminus on ${reqs.length === 1 ? "the request" : `${reqs.length} requests`}.`);
			}
			const byId = new Map(done.map((r) => [r.id, r]));
			this.save(this.list().map((r) => byId.get(r.id) ?? r).concat(done.filter((r) => !this.list().some((x) => x.id === r.id))));
		} catch (err) {
			new Notice(`Couldn't send: ${err instanceof Error ? err.message : String(err)}`);
			this.save(this.list().map((r) => ({ ...r, onComment: pinned.get(r.id) ?? r.onComment })));
		} finally {
			this.sending = false;
			this.changed();
		}
	}

	// ---------------------------------------------------------- the bar that sends them

	/** Where to send what is waiting, and the button that does. Drawn at the foot of Review's list. */
	renderSend(parent: HTMLElement): void {
		const drafts = this.drafts();
		if (!drafts.length) return;
		const foot = parent.createDiv({ cls: "dc-agent-foot" });
		foot.createDiv({ cls: "dc-agent-foot-note", text: `${drafts.length} not sent` });
		const row = foot.createDiv({ cls: "dc-agent-foot-row" });
		const chosen = this.target();
		dropdown<RequestTarget>(
			row,
			this.targetOptions(),
			(v) => {
				this.host.setTarget(v);
				this.onChange();
			},
			{ title: "Send to", cls: "dc-agent-target" },
		).set(chosen);
		const problem = chosen === "terminus" ? this.host.terminusProblem() : null;
		const go = row.createEl("button", { cls: "mod-cta dc-agent-send" });
		if (problem) {
			go.setText(problem.action);
			setTooltip(go, problem.why);
			go.addEventListener("click", () => this.host.fixTerminus());
			return;
		}
		setIcon(go.createSpan({ cls: "dc-ask-btn-icon" }), chosen === "copy" ? "copy" : "send");
		go.createSpan({ text: `${chosen === "copy" ? "Copy" : "Send"} ${drafts.length}` });
		setTooltip(go, this.sendLabel());
		go.disabled = this.sending;
		go.addEventListener("click", () => void this.sendDrafts());
	}

	sendLabel(): string {
		return this.targetLabel().replace(/^./, (c) => c.toUpperCase());
	}
}
