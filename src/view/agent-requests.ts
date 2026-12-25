import { App, FuzzySuggestModal, Notice, Platform, Scope, TFile, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import type { DNode } from "../engine/types";
import { apply, invert, unionRects } from "../engine/geometry";
import { type AgentRequest, type Attachment, type PromptItem, type RequestPart, type RequestTarget, cleanParts, isEmptyRequest, isImagePath, requestText, requestsPrompt } from "../engine/agent-requests";
import { parseThread } from "../engine/comment-text";
import { deleteComment, makeComment } from "../comments";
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
	/** Shows the Agent tab in the right panel. */
	openTab(): void;
	revealComment(path: string): void;
	/** Claude sessions running in Terminus now; empty when Terminus can't list them. */
	runningAgents(): RunningAgent[];
	/** Sends a message to a running session; false when it has ended. */
	sendToAgent(id: string, text: string): Promise<boolean>;
	/** Skills the user's agents can use; empty where they can't be read (mobile). */
	skills(): Promise<Skill[]>;
	/** A vault path's full path on disk, on desktop. */
	fullPath(path: string): string | undefined;
	/** Remembers whether agent pins are hidden, and hides sent ones among the comments. */
	setPinsHidden(hidden: boolean): void;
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

/** A layer's chip: its kind's icon and its name. */
function chip(parent: HTMLElement, n: DNode | undefined, id: string, tag: "span" | "button" = "span"): HTMLElement {
	const c = parent.createEl(tag, { cls: "dc-mention", attr: { "data-layer": id } });
	setIcon(c.createSpan({ cls: "dc-mention-icon" }), n ? layerIcon(n) : "circle-off");
	c.createSpan({ text: n?.name ?? "Deleted layer" });
	if (!n) c.addClass("is-missing");
	return c;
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
 * those not sent yet, and the Agent tab that lists and sends them.
 */
export class AgentRequests {
	review = false;
	/** Pins for agent requests are hidden on the canvas (the Agent tab's eye). */
	pinsHidden = false;
	/** Called when the list, review mode or the box changes. */
	onChange: () => void = () => {};
	private readonly pinsEl: HTMLElement;
	private readonly captureEl: HTMLElement;
	private banner: HTMLElement | null = null;
	private pop: HTMLElement | null = null;
	private popCleanup: (() => void)[] = [];
	private box: RequestEditor | null = null;
	/** What the open box writes: a new request, or one already in the list. */
	private draft: { about: string[]; pin?: AgentRequest["pin"]; id?: string } | null = null;
	/** What the open box sends along: files and skills. */
	/** What the box's send button and ⌘↵ do: send, copy or add to the list. */
	private sendNow: (() => void) | null = null;
	private attached: Attachment[] = [];
	private attachedEl: HTMLElement | null = null;
	private frame = 0;
	private sending = false;
	private tabEl: HTMLElement | null = null;
	private replies = new Map<string, { mtime: number; text: string; author?: string }>();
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
		canvas.insertAdjacentElement("afterend", this.captureEl);
		canvas.insertAdjacentElement("afterend", this.pinsEl);
		for (const ev of ["camera", "doc", "page"] as const) this.off.push(editor.on(ev, () => this.schedule()));
		this.captureEl.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			// Keeps the caret in the box: the press mentions a layer rather than taking focus.
			e.preventDefault();
			e.stopPropagation();
			const hit = this.layerAt(e);
			if (this.pop && this.box) {
				if (hit) this.mention(hit.node.id);
				return;
			}
			if (!this.review) return;
			if (!hit) return void new Notice("Click on a layer to leave a request about it.");
			const n = hit.node;
			const local = apply(invert(editor.doc.worldMatrix(n.id)), hit.world);
			const pin = { layer: n.id, x: n.width ? local.x / n.width : 0.5, y: n.height ? local.y / n.height : 0.5 };
			this.compose([n.id], pin);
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
		this.captureEl.addEventListener(
			"wheel",
			(e) => {
				// The canvas still scrolls and zooms underneath.
				canvas.dispatchEvent(new WheelEvent("wheel", e));
				e.preventDefault();
			},
			{ passive: false },
		);
		this.schedule();
	}

	dispose(): void {
		for (const f of this.off) f();
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.closePop(false);
		this.banner?.remove();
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
		this.host.save(list);
		this.changed();
	}

	private changed(): void {
		this.schedule();
		this.updateBanner();
		this.renderTab();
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

	private layerAt(e: PointerEvent): { node: DNode; world: { x: number; y: number } } | null {
		const ed = this.editor;
		const box = this.captureEl.getBoundingClientRect();
		const world = ed.screenToWorld({ x: e.clientX - box.left, y: e.clientY - box.top });
		const node = ed.resolveTarget(ed.hitPath(world), e.metaKey || e.ctrlKey);
		return node ? { node, world } : null;
	}

	/** Shows or hides the agent pins on the canvas: those waiting and those sent. */
	setPinsHidden(hidden: boolean): void {
		this.pinsHidden = hidden;
		this.pinsEl.toggleClass("is-hidden", hidden);
		this.host.setPinsHidden(hidden);
		this.renderTab();
		this.onChange();
	}

	// ---------------------------------------------------------- review mode

	setReview(on: boolean): void {
		if (this.review === on) return;
		this.review = on;
		if (!on && this.pop) this.closePop(true);
		// Reviewing with the pins hidden would leave each new one invisible.
		if (on && this.pinsHidden) this.setPinsHidden(false);
		this.updateCapture();
		this.updateBanner();
		this.stage.toggleClass("is-reviewing", on);
		this.renderTab();
		this.onChange();
	}

	private updateCapture(): void {
		this.captureEl.toggleClass("is-hidden", !this.review && !this.pop);
		this.captureEl.toggleClass("is-mentioning", !!this.pop);
		this.captureEl.setAttr("aria-label", this.pop ? "Click a layer to mention it" : "Click a layer to leave a request about it");
	}

	private updateBanner(): void {
		if (!this.review) {
			this.banner?.remove();
			this.banner = null;
			return;
		}
		if (!this.banner) {
			this.banner = this.stage.createDiv({ cls: "dc-ask-banner", attr: { role: "status" } });
			this.banner.addEventListener("pointerdown", (e) => e.stopPropagation());
		}
		const b = this.banner;
		b.empty();
		setIcon(b.createSpan({ cls: "dc-ask-banner-icon" }), "dc-agent-review");
		b.createSpan({ cls: "dc-ask-banner-title", text: "Reviewing" });
		const n = this.drafts().length;
		b.createSpan({ cls: "dc-ask-banner-count", text: n ? `${n} request${n === 1 ? "" : "s"}` : "Click layers to leave requests" });
		const send = b.createEl("button", { cls: "dc-ask-banner-send", text: n ? `Send ${n}` : "Send" });
		send.disabled = !n || this.sending;
		setTooltip(send, `Send them: ${this.targetLabel()}`);
		send.addEventListener("click", () => void this.sendDrafts());
		const done = b.createEl("button", { cls: "dc-ask-banner-done", text: "Done" });
		setTooltip(done, "Stop reviewing (Esc). Requests stay in the Agent tab.");
		done.addEventListener("click", () => this.setReview(false));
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
		this.drafts().forEach((r, i) => {
			if (r.id === this.draft?.id) return;
			const p = this.pinPoint(r);
			if (!p) return;
			const pin = this.pinsEl.createEl("button", { cls: "dc-ask-pin", attr: { "aria-label": `Request for an agent ${i + 1}, not sent yet: ${requestText(r.parts, (id) => this.editor.doc.get(id)?.name)}` } });
			setIcon(pin.createSpan({ cls: "dc-ask-pin-icon" }), "sparkles");
			pin.createSpan({ text: String(i + 1) });
			pin.setCssStyles({ left: `${p.x}px`, top: `${p.y}px` });
			pin.addEventListener("pointerdown", (e) => e.stopPropagation());
			pin.addEventListener("click", (e) => {
				e.stopPropagation();
				this.edit(r.id);
			});
		});
		// The open box's own pin, for a new request in review mode.
		if (this.draft && !this.draft.id && this.draft.pin) {
			const p = this.pinPoint(this.draft);
			if (p) {
				const pin = this.pinsEl.createDiv({ cls: "dc-ask-pin is-new" });
				setIcon(pin.createSpan({ cls: "dc-ask-pin-icon" }), "sparkles");
				pin.createSpan({ text: String(this.drafts().length + 1) });
				pin.setCssStyles({ left: `${p.x}px`, top: `${p.y}px` });
			}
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

	/** Opens the box for a request already in the list. */
	edit(id: string): void {
		const r = this.list().find((x) => x.id === id && !x.sent);
		if (!r) return;
		if (r.page !== this.editor.pageId && this.editor.doc.get(r.page)) this.editor.showPage(r.page, false);
		this.compose(r.about, r.pin, r);
	}

	private compose(about: string[], pin?: AgentRequest["pin"], existing?: AgentRequest): void {
		this.closePop(true);
		const ed = this.editor;
		this.draft = { about, pin, id: existing?.id };
		const pop = this.stage.createDiv({ cls: "dc-ask-pop", attr: { role: "dialog", "aria-label": "Ask an agent" } });
		pop.addEventListener("pointerdown", (e) => e.stopPropagation());
		pop.addEventListener("keydown", (e) => e.stopPropagation());
		this.pop = pop;

		const head = pop.createDiv({ cls: "dc-ask-head" });
		setIcon(head.createSpan({ cls: "dc-ask-head-icon" }), "sparkles");
		const index = existing ? this.drafts().findIndex((x) => x.id === existing.id) + 1 : 0;
		head.createSpan({ cls: "dc-ask-about-label", text: existing ? `Request ${index} about` : "About" });
		const chips = head.createDiv({ cls: "dc-ask-about" });
		for (const id of about) chip(chips, ed.doc.get(id), id);
		if (existing) {
			const del = head.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": "Delete this request" } });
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
		if (existing) this.box.setParts(existing.parts);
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
				this.renderTab();
				this.updateBanner();
			},
			{ title: "Send now to", cls: "dc-ask-target" },
		);
		bar.createDiv({ cls: "dc-ask-grow" });
		const add = bar.createEl("button", { cls: "dc-ask-add", text: existing ? "Save" : "Add to list" });
		setTooltip(add, existing ? "Save (↵)" : "Add to the Agent tab to send later (↵)");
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
			if (pop.contains(t) || t === this.captureEl || t.closest?.(".dc-layer, .dc-ask-pin, .dc-pop, .dc-agent-handle, .modal-container")) return;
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
		const ed = this.editor;
		const room = this.stage.getBoundingClientRect();
		const w = pop.offsetWidth || 320;
		const h = pop.offsetHeight || 200;
		let x: number;
		let y: number;
		let leftEdge: number;
		const p = d.pin ? this.pinPoint(d) : null;
		if (p) {
			x = p.x + 28;
			y = p.y - 24;
			leftEdge = p.x - 12;
		} else {
			const b = unionRects(d.about.filter((id) => ed.doc.get(id)).map((id) => ed.doc.worldBounds(id)));
			const tl = b ? ed.worldToScreen({ x: b.x, y: b.y }) : { x: room.width / 2, y: 80 };
			const tr = b ? ed.worldToScreen({ x: b.x + b.width, y: b.y }) : tl;
			x = tr.x + 44;
			y = tr.y;
			leftEdge = tl.x - 12;
		}
		// The right panel covers the canvas's right edge: keep clear of it.
		const rightLimit = room.width - 8 - (parseFloat(getComputedStyle(this.stage).getPropertyValue("--dc-inset-right")) || 0);
		if (x + w > rightLimit) x = Math.max(8, leftEdge - w);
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
		const r: AgentRequest = old ? { ...old, parts, attachments } : { id: newId(), page: this.editor.pageId, about: d.about, parts, attachments, pin: d.pin, created: Date.now() };
		this.save(old ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r]);
		this.closePop(false);
		return r;
	}

	/** Adds the request to the list (or saves the one being edited). */
	private commit(): void {
		const isNew = !this.draft?.id;
		if (!this.take() || !isNew) return;
		const n = this.drafts().length;
		if (!this.review) new Notice(`Added to the Agent tab: ${n} waiting.`);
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
			new Notice(`${problem.why} The requests are kept in the Agent tab.`);
			this.host.openTab();
			return;
		}
		this.sending = true;
		this.updateBanner();
		const ed = this.editor;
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
				let comment: string | undefined;
				if (layer) {
					const at = r.pin && r.pin.layer === layer ? { x: r.pin.x, y: r.pin.y } : { x: 1, y: 0 };
					const note = await makeComment(this.app, file, ed.doc, layer, at, `${text || "See attached"}${also}${extra ? `\n\n${extra}` : ""}`, { author: this.host.author() || undefined, forAgent: true });
					comment = note.path;
				}
				items.push({ about: about.map((id) => ({ id, name: ed.doc.must(id).name })), text: requestText(r.parts, this.nameOf, true) || "See the attachments.", files: files.map((path) => ({ path, full: this.host.fullPath(path) })), skills, comment });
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
		} finally {
			this.sending = false;
			this.changed();
		}
	}

	// ---------------------------------------------------------- the Agent tab

	/** Draws the Agent tab into the panel; it redraws itself as requests change. */
	renderTab(el?: HTMLElement): void {
		if (el) this.tabEl = el;
		const root = this.tabEl;
		if (!root?.isConnected) return;
		root.empty();
		root.addClass("dc-agent-tab");
		const ed = this.editor;
		const drafts = this.drafts();
		const sent = this.list().filter((r) => r.sent);

		const top = root.createDiv({ cls: "dc-agent-actions" });
		const ask = top.createEl("button", { cls: "dc-agent-action" });
		setIcon(ask.createSpan({ cls: "dc-ask-btn-icon" }), "sparkles");
		ask.createSpan({ text: "Ask an agent" });
		ask.disabled = !ed.selection.length;
		setTooltip(ask, ed.selection.length ? "Write a request about the selected layers" : "Select layers first");
		ask.addEventListener("click", () => this.ask());
		const rev = top.createEl("button", { cls: "dc-agent-action" });
		rev.toggleClass("is-active", this.review);
		setIcon(rev.createSpan({ cls: "dc-ask-btn-icon" }), "dc-agent-review");
		rev.createSpan({ text: this.review ? "Reviewing" : "Review" });
		setTooltip(rev, this.review ? "Stop reviewing (Esc)" : "Click layers on the canvas to leave requests");
		rev.addEventListener("click", () => this.setReview(!this.review));
		const eye = top.createEl("button", { cls: "dc-ask-icon-btn clickable-icon dc-agent-eye", attr: { "aria-label": this.pinsHidden ? "Show agent pins on the canvas" : "Hide agent pins on the canvas", "aria-pressed": String(this.pinsHidden) } });
		setIcon(eye, this.pinsHidden ? "eye-off" : "eye");
		setTooltip(eye, this.pinsHidden ? "Show agent pins on the canvas" : "Hide agent pins on the canvas");
		eye.addEventListener("click", () => this.setPinsHidden(!this.pinsHidden));

		const list = root.createDiv({ cls: "dc-agent-list" });
		if (!drafts.length && !sent.length) {
			const empty = list.createDiv({ cls: "dc-agent-empty" });
			empty.createDiv({ cls: "dc-agent-empty-title", text: "Nothing for agents yet" });
			empty.createDiv({ text: "Select layers and ask about them, or start a review and click layers to leave requests. They gather here so you can send them together." });
		}
		if (drafts.length) {
			const h = list.createDiv({ cls: "dc-agent-subhead" });
			h.createSpan({ text: "To send" });
			h.createSpan({ cls: "dc-agent-subhead-count", text: String(drafts.length) });
			const clear = h.createEl("button", { cls: "dc-agent-clear", text: "Clear" });
			setTooltip(clear, "Remove every request waiting to be sent");
			clear.addEventListener("click", () => this.save(this.list().filter((r) => r.sent)));
			drafts.forEach((r, i) => this.card(list, r, i + 1));
		}
		if (sent.length) {
			const h = list.createDiv({ cls: "dc-agent-subhead" });
			h.createSpan({ text: "Sent" });
			h.createSpan({ cls: "dc-agent-subhead-count", text: String(sent.length) });
			const clear = h.createEl("button", { cls: "dc-agent-clear", text: "Clear" });
			setTooltip(clear, "Take sent requests off this list. Their comments stay on the canvas.");
			clear.addEventListener("click", () => this.save(this.list().filter((r) => !r.sent)));
			const more = h.createEl("button", { cls: "dc-ask-icon-btn clickable-icon dc-agent-clear-more", attr: { "aria-label": "More ways to clear" } });
			setIcon(more, "more-horizontal");
			more.addEventListener("click", () => {
				const m = new PopMenu();
				const done = sent.filter((r) => this.isDone(r));
				m.addItem((i) => i.setTitle(`Clear done only (${done.length})`).setIcon("check-check").setDisabled(!done.length).onClick(() => this.save(this.list().filter((r) => !done.includes(r)))));
				m.addItem((i) => i.setTitle("Clear and move their comments to the trash").setIcon("trash-2").onClick(() => void this.clearWithComments(sent)));
				m.showAt(more, "below");
			});
			[...sent].reverse().forEach((r) => this.card(list, r, 0));
		}

		const foot = root.createDiv({ cls: "dc-agent-foot" });
		const row = foot.createDiv({ cls: "dc-agent-foot-row" });
		const target = dropdown<RequestTarget>(
			row,
			this.targetOptions(),
			(v) => {
				this.host.setTarget(v);
				this.renderTab();
				this.updateBanner();
			},
			{ title: "Send to", cls: "dc-agent-target" },
		);
		const chosen = this.target();
		target.set(chosen);
		const problem = chosen === "terminus" ? this.host.terminusProblem() : null;
		const go = row.createEl("button", { cls: "mod-cta dc-agent-send" });
		if (problem) {
			go.setText(problem.action);
			setTooltip(go, problem.why);
			go.addEventListener("click", () => this.host.fixTerminus());
		} else {
			const verb = chosen === "copy" ? "Copy" : "Send";
			setIcon(go.createSpan({ cls: "dc-ask-btn-icon" }), chosen === "copy" ? "copy" : "send");
			go.createSpan({ text: drafts.length ? `${verb} ${drafts.length}` : verb });
			setTooltip(go, this.targetLabel(chosen).replace(/^./, (c) => c.toUpperCase()));
			go.disabled = !drafts.length || this.sending;
			go.addEventListener("click", () => void this.sendDrafts());
		}
		foot.createDiv({ cls: "dc-agent-foot-note", text: "Each request is pinned as a comment; the agent answers there." });
	}

	/** Takes sent requests off the list and moves the comments they became to the trash. */
	private async clearWithComments(reqs: AgentRequest[]): Promise<void> {
		const ids = new Set(reqs.map((r) => r.id));
		this.save(this.list().filter((r) => !ids.has(r.id)));
		let n = 0;
		for (const r of reqs) {
			const f = r.comment ? this.app.vault.getAbstractFileByPath(r.comment) : null;
			if (f instanceof TFile) {
				await deleteComment(this.app, f);
				n++;
			}
		}
		new Notice(n ? `Cleared, and moved ${n} comment${n === 1 ? "" : "s"} to the trash.` : "Cleared.");
	}

	private isDone(r: AgentRequest): boolean {
		if (!r.comment) return true;
		const f = this.app.vault.getAbstractFileByPath(r.comment);
		if (!(f instanceof TFile)) return true;
		return this.app.metadataCache.getFileCache(f)?.frontmatter?.resolved === true;
	}

	private card(parent: HTMLElement, r: AgentRequest, n: number): void {
		const ed = this.editor;
		const card = parent.createDiv({ cls: "dc-agent-card" });
		const head = card.createDiv({ cls: "dc-agent-card-head" });
		if (n) head.createSpan({ cls: "dc-agent-num", text: String(n) });
		for (const id of r.about) {
			const c = chip(head, ed.doc.get(id), id, "button");
			c.addEventListener("click", () => ed.doc.get(id) && ed.select([id]));
		}
		if (r.sent) {
			const done = this.isDone(r);
			const missing = !!r.comment && !(this.app.vault.getAbstractFileByPath(r.comment) instanceof TFile);
			head.createSpan({ cls: `dc-agent-status${done ? " is-done" : ""}`, text: missing ? "Comment gone" : done ? "Done" : r.via === "copy" ? "Copied" : "With agent" });
		} else {
			const tools = head.createDiv({ cls: "dc-agent-card-tools" });
			const edit = tools.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": "Edit" } });
			setIcon(edit, "pencil");
			edit.addEventListener("click", () => this.edit(r.id));
			const del = tools.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": "Delete" } });
			setIcon(del, "trash-2");
			del.addEventListener("click", () => this.remove(r.id));
		}
		const text = card.createDiv({ cls: "dc-agent-text" });
		for (const p of r.parts) {
			if (typeof p === "string") text.appendText(p);
			else {
				const c = chip(text, ed.doc.get(p.layer), p.layer, "button");
				c.addEventListener("click", (e) => {
					e.stopPropagation();
					if (ed.doc.get(p.layer)) ed.select([p.layer]);
				});
			}
		}
		if (r.attachments?.length) {
			const files = card.createDiv({ cls: "dc-ask-attached" });
			for (const a of r.attachments) this.attachmentChip(files, a);
		}
		if (r.sent && r.comment) {
			const path = r.comment;
			const reply = card.createDiv({ cls: "dc-agent-reply is-hidden" });
			void this.lastReply(path).then((last) => {
				if (!last) return;
				reply.removeClass("is-hidden");
				reply.createSpan({ cls: "dc-agent-reply-who", text: (last.author ?? "Reply").replace(/\s\(agent\)$/, "") });
				reply.createSpan({ text: last.text });
			});
			card.addClass("is-link");
			setTooltip(card, "Open its comment");
			card.addEventListener("click", (e) => {
				if ((e.target as HTMLElement).closest(".dc-mention")) return;
				this.host.revealComment(path);
			});
		} else if (!r.sent) {
			card.addEventListener("dblclick", () => this.edit(r.id));
		}
	}

	private async lastReply(path: string): Promise<{ text: string; author?: string } | null> {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) return null;
		const cached = this.replies.get(path);
		if (cached && cached.mtime === f.stat.mtime) return cached.text ? cached : null;
		const thread = parseThread(await this.app.vault.cachedRead(f));
		const last = thread.replies[thread.replies.length - 1];
		this.replies.set(path, { mtime: f.stat.mtime, text: last?.text ?? "", author: last?.author });
		return last ? { text: last.text, author: last.author } : null;
	}

	/** Comments changed in the vault: sent requests' status and replies follow. */
	refresh(): void {
		if (this.list().some((r) => r.sent)) this.renderTab();
	}
}
