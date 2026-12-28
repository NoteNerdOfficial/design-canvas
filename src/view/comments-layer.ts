import { App, Component, Notice, Platform, Scope, TFile, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import { apply, invert } from "../engine/geometry";
import { type Attachment, type RequestPart, type RequestTarget, toWords } from "../engine/agent-requests";
import { type CommentPriority, type CommentThread, plainWords, unsigned } from "../engine/comment-text";
import { type LastWord, type Standing, lastWord, reviewOrder, standingOf } from "../engine/review";
import { designContext, type NoteRef } from "../notes-context";
import { deleteComment, makeComment, readComment, replyToComment, setPriority, setResolved } from "../comments";
import { passThrough } from "./capture-surface";
import { glide } from "./glide";
import { draggable, frameSides, placeBeside, rightLimit, titleBar } from "./ask-box";
import { Composer, type LayerPicker, type Skill } from "./composer";
import { chip } from "./layer-chip";
import { PopMenu, dropdown } from "./popover";
import { renderWords } from "./reply-text";

/** A rounded tag on a stem; its sharp corner, at (5, 27), is the point the comment is about. */
const MARK = "M13 3 L21 3 A8 8 0 0 1 29 11 L29 19 A8 8 0 0 1 21 27 L5 27 L5 11 A8 8 0 0 1 13 3 Z";
const PRIORITIES: { level: CommentPriority; label: string; mark: string; icon: string }[] = [
	{ level: "high", label: "High", mark: "↑", icon: "arrow-up" },
	{ level: "medium", label: "Medium", mark: "–", icon: "minus" },
	{ level: "low", label: "Low", mark: "↓", icon: "arrow-down" },
];

function markSvg(parent: HTMLElement): void {
	const NS = "http://www.w3.org/2000/svg";
	const svg = activeDocument.createElementNS(NS, "svg");
	svg.setAttribute("viewBox", "0 0 32 32");
	svg.setAttribute("fill", "none");
	const path = activeDocument.createElementNS(NS, "path");
	path.setAttribute("d", MARK);
	// The ring is painted first, so the fill covers its inner half and the visible ring sits outside the ink.
	path.setAttribute("stroke-width", "5");
	path.setAttribute("stroke-linejoin", "round");
	path.setAttribute("paint-order", "stroke");
	svg.appendChild(path);
	parent.appendChild(svg);
}

/**
 * A pin, the same shape for comments and requests. How it is filled says
 * where the thread stands: solid needs you, the colours swapped is waiting or
 * not sent, grey is resolved. A sparkle in the corner marks agents.
 */
export function drawPin(parent: HTMLElement, o: { n: number; standing: Standing; agent: boolean; label: string; at: { x: number; y: number }; selected?: boolean; open?: () => void }): HTMLElement {
	const pin = parent.createEl(o.open ? "button" : "div", { cls: "dc-comment-pin", attr: { "data-standing": o.standing, "aria-label": o.label } });
	if (o.selected) pin.dataset.selected = "";
	markSvg(pin);
	if (o.n) pin.createSpan({ cls: "dc-pin-n", text: String(o.n) });
	if (o.agent) setIcon(pin.createSpan({ cls: "dc-pin-spark" }), "sparkle");
	pin.setCssStyles({ left: `${o.at.x}px`, top: `${o.at.y}px` });
	const open = o.open;
	if (open) {
		pin.addEventListener("pointerdown", (e) => e.stopPropagation());
		pin.addEventListener("click", (e) => {
			e.stopPropagation();
			open();
		});
	}
	return pin;
}

/** The switch at the top of a new comment's box: who it is for. What was written goes along. */
export function audienceSwitch(parent: HTMLElement, agent: boolean, change: () => void): void {
	parent.addClass("has-audience");
	const seg = parent.createDiv({ cls: "dc-co-filter dc-co-audience", attr: { role: "group", "aria-label": "Who it is for" } });
	for (const [label, on] of [["Ask an agent", agent], ["Comment", !agent]] as const) {
		const b = seg.createEl("button", { cls: "dc-co-filter-opt", text: label, attr: { "aria-pressed": String(on) } });
		b.toggleClass("is-active", on);
		if (!on) b.addEventListener("click", change);
	}
	glide(seg, "audience")();
}

/** What comments need from requests for agents: a thread can be handed to one, and has its own way to be sent. */
export interface AgentHooks {
	/** Whether an agent can be asked here at all. */
	can(): boolean;
	/** New pins ask an agent rather than leaving a comment. */
	asking(): boolean;
	/** Opens the box for a request at a mouse event, or at a point on a layer with words already written. */
	askAt(e: MouseEvent): void;
	switchTo(layerId: string, at: { x: number; y: number }, parts: RequestPart[], attachments: Attachment[]): void;
	/** Whether something for an agent is written on this comment and not sent. */
	unsent(path: string): boolean;
	send(path: string, to?: RequestTarget): void;
	/** A menu of where to send it, starting on whoever answered; what it returns gives the choice, null to keep it in the list. */
	pickTarget(parent: HTMLElement, path: string, answeredBy: string | undefined, list: boolean, changed: (label: string, to: RequestTarget | null) => void): () => RequestTarget | null;
	handOver(ref: NoteRef, text: string): void;
	/** Something more for the agent on its own thread, waiting to be sent. */
	/** Skills the agents can use. */
	skills(): Promise<Skill[]>;
	followUp(ref: NoteRef, parts: RequestPart[], attachments: Attachment[]): void;
	/** A comment was just left. */
	posted(): void;
}

/** A badge in the pin's shape with someone's initial; agents get a sparkle instead. */
export function avatar(parent: HTMLElement, name: string, agent = false): HTMLElement {
	const a = parent.createSpan({ cls: "dc-co-avatar" });
	if (agent) setIcon(a, "sparkles");
	else a.setText((name.trim()[0] ?? "?").toUpperCase());
	return a;
}

/** A priority as its own hue with its arrow, so the level reads without the colour too. */
export function priorityPill(parent: HTMLElement, level: CommentPriority | undefined, tag: "span" | "button" = "span"): HTMLElement {
	const p = PRIORITIES.find((x) => x.level === level);
	const el = parent.createEl(tag, { cls: "dc-co-pri" });
	if (p) {
		el.dataset.level = p.level;
		el.createSpan({ cls: "dc-co-pri-mark", text: p.mark });
		el.createSpan({ text: p.label });
	}
	return el;
}

/**
 * Comment pins over the canvas, and comment mode: click a layer to pin a
 * comment to it. Each comment is a note; a pin opens its thread, where you
 * can reply, set its priority, resolve it and step to the next one.
 */
export class CommentsLayer {
	/** Saves the name comments are signed with. */
	setAuthor: (name: string) => Promise<void> = async () => {};
	private readonly pinsEl: HTMLElement;
	private readonly captureEl: HTMLElement;
	private pop: HTMLElement | null = null;
	private popCleanup: (() => void)[] = [];
	private send: (() => void) | null = null;
	/** Turns clicks on layers into mentions while something is being written. */
	picker: LayerPicker | null = null;
	/** The well of the open box: a new comment, or a reply. */
	private box: Composer | null = null;
	/** A new comment being written, to keep its pin and box in place as the canvas moves. */
	private placing: { layerId: string; at: { x: number; y: number }; ghost: HTMLElement } | null = null;
	private refs: NoteRef[] = [];
	private openPath: string | null = null;
	private frame = 0;
	private readonly off: (() => void)[] = [];
	active = false;
	/** Requests sent to agents are hidden apart from the other comments. */
	private hideForAgent = false;
	private hideComments = false;
	/** Resolved pins show only while the list shows what is resolved. */
	private showResolved = false;
	agents: AgentHooks | null = null;
	private threads = new Map<string, { mtime: number; thread: CommentThread }>();
	/** Agents' replies that came in while the design was open and haven't been looked at, by comment. */
	private readonly fresh = new Set<string>();
	/** Called when an agent answers. */
	onAnswer: (ref: NoteRef, said: LastWord) => void = () => {};
	/** The comment last opened, to step on from. */
	private lastPath: string | null = null;
	/** Called when comment mode turns on or off, and when the open count changes. */
	onChange: () => void = () => {};

	constructor(
		private readonly stage: HTMLElement,
		canvas: HTMLElement,
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: () => TFile | null,
		private readonly openNote: (path: string) => void,
		private readonly author: () => string,
	) {
		this.pinsEl = createDiv({ cls: "dc-comment-pins" });
		this.captureEl = createDiv({ cls: "dc-comment-capture is-hidden", attr: { "aria-label": "Click a layer to comment on it" } });
		// Pins sit above the layer that takes clicks, so a thread still opens while commenting.
		canvas.insertAdjacentElement("afterend", this.pinsEl);
		canvas.insertAdjacentElement("afterend", this.captureEl);
		passThrough(this.captureEl, canvas, editor);
		for (const ev of ["camera", "doc", "page"] as const) this.off.push(editor.on(ev, () => this.schedule()));
		this.captureEl.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			const mark = this.markAt(e);
			if (mark) return this.onMark?.(mark, e.metaKey || e.ctrlKey);
			this.place(e);
		});
		// What a click would be about.
		this.captureEl.addEventListener("pointermove", (e) => {
			const mark = this.markAt(e);
			this.captureEl.toggleClass("is-on-mark", !!mark);
			this.hover(mark ? null : (this.layersAt(e).pop()?.id ?? null), mark);
		});
		this.captureEl.addEventListener("pointerleave", () => this.hover(null));
	}

	/** Opens the notes behind a mark on the canvas, which can be read while commenting. */
	onMark: ((key: string, beside: boolean) => void) | null = null;

	private markAt(e: MouseEvent): string | null {
		const box = this.stage.getBoundingClientRect();
		return this.onMark ? this.editor.frameMarkAt({ x: e.clientX - box.left, y: e.clientY - box.top }) : null;
	}

	private hover(id: string | null, mark: string | null = null): void {
		if (this.editor.hover === id && this.editor.hoverFrameMark === mark) return;
		this.editor.hover = id;
		this.editor.hoverFrameMark = mark;
		this.editor.emit("overlay");
	}

	/** The layers under a mouse event, outermost first. */
	private layersAt(e: MouseEvent) {
		// Not the capture layer: it has no size while commenting is off.
		const box = this.stage.getBoundingClientRect();
		return this.editor.hitPath(this.editor.screenToWorld({ x: e.clientX - box.left, y: e.clientY - box.top }));
	}

	dispose(): void {
		for (const f of this.off) f();
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.closePop();
		this.pinsEl.remove();
		this.captureEl.remove();
	}

	/** Hides the pins (and any open thread) for a clear view of the design: comments, and requests sent to agents. */
	setPinsHidden(comments: boolean, forAgent: boolean): void {
		if (comments === this.hideComments && forAgent === this.hideForAgent) return;
		this.hideComments = comments;
		this.hideForAgent = forAgent;
		if (comments && forAgent) this.closePop();
		this.schedule();
	}

	setMode(on: boolean): void {
		if (this.active === on) return;
		this.active = on;
		this.captureEl.toggleClass("is-hidden", !on);
		this.stage.toggleClass("is-commenting", on);
		if (!on) this.hover(null);
		if (!on && this.pop?.hasClass("is-composer")) this.closePop();
		this.onChange();
	}

	/** Reads the comment notes again, after the vault changed. */
	refresh(): void {
		const file = this.file();
		this.refs = file ? designContext(this.app, file, this.editor.doc).comments : [];
		this.schedule();
		this.onChange();
		void this.readThreads();
		// A thread that is open follows its note: a reply or a resolve from elsewhere shows up.
		const open = this.openPath ? this.refs.find((r) => r.path === this.openPath) : undefined;
		if (open && this.pop?.hasClass("is-thread") && !this.box?.hasDraft() && !this.pop.contains(activeDocument.activeElement)) void this.showThread(open, false);
	}

	/** Reads what was said in each thread; the notes' properties alone don't say who wrote last. */
	private async readThreads(): Promise<void> {
		const refs = this.refs;
		const got = await Promise.all(
			refs.map(async (r) => {
				const file = this.app.vault.getFileByPath(r.path);
				const had = this.threads.get(r.path);
				if (!file || had?.mtime === file.stat.mtime) return false;
				const mtime = file.stat.mtime;
				const thread = await readComment(this.app, file);
				this.threads.set(r.path, { mtime, thread });
				const said = lastWord(thread, r);
				if (had && said.agent && thread.replies.length > had.thread.replies.length && r.path !== this.openPath) {
					this.fresh.add(r.path);
					this.onAnswer(r, said);
				} else if (!said.agent) this.fresh.delete(r.path);
				return true;
			}),
		);
		if (refs !== this.refs) return;
		for (const path of [...this.threads.keys()]) if (!refs.some((r) => r.path === path)) this.threads.delete(path);
		if (!got.some(Boolean)) return;
		this.schedule();
		this.onChange();
	}

	/** Every comment on the design, oldest first, as their pins are numbered. */
	get all(): readonly NoteRef[] {
		return this.refs;
	}

	/** The latest thing said in a comment's thread; null until its note is read. */
	last(r: NoteRef): LastWord | null {
		const t = this.threads.get(r.path)?.thread;
		return t ? lastWord(t, r) : null;
	}

	/** What an agent was last asked in a thread, to go above its answer. */
	asked(r: NoteRef): string {
		const t = this.threads.get(r.path)?.thread;
		if (!t) return "";
		const mine = t.replies.filter((x) => !/\s\(agent\)$/.test(x.author ?? "")).pop();
		return mine?.text ?? (r.agent ? "" : t.text);
	}

	standing(r: NoteRef): Standing {
		const last = this.last(r);
		// Not read yet: nothing is claimed to need anyone.
		if (!last) return r.resolved ? "done" : "waiting";
		return standingOf({ resolved: r.resolved, forAgent: r.forAgent, unsent: this.agents?.unsent(r.path), last }, this.author());
	}

	/** When a thread last had something said in it. */
	lastAt(r: NoteRef): number {
		const d = this.last(r)?.date;
		const m = d ? window.moment(d, ["YYYY-MM-DD HH:mm", "YYYY-MM-DD"], true) : null;
		return m?.isValid() ? m.valueOf() : (r.created ?? 0);
	}

	/** How many threads need the person reading. */
	yoursCount(): number {
		return this.refs.filter((r) => this.standing(r) === "yours").length;
	}

	/** Open comments that still have their layer, what needs you first. */
	private openInOrder(): NoteRef[] {
		return reviewOrder(this.refs.filter((r) => !r.resolved && r.layerId && this.editor.doc.get(r.layerId)).map((ref) => ({ ref, standing: this.standing(ref), at: this.lastAt(ref) }))).map((x) => x.ref);
	}

	setShowResolved(on: boolean): void {
		if (this.showResolved === on) return;
		this.showResolved = on;
		this.schedule();
	}

	/** Draws the pins again, after requests written on comments change. */
	redraw(): void {
		this.schedule();
	}

	/** The comment whose thread is open. */
	get opened(): string | null {
		return this.openPath;
	}

	/** Every comment on the design, resolved ones included. */
	get count(): number {
		return this.refs.length;
	}

	/** Opens the next (or previous) open comment, on from the one opened last, in the order Review lists them. */
	step(d: 1 | -1): void {
		const order = this.openInOrder();
		if (!order.length) return void new Notice("No open comments.");
		const at = order.findIndex((r) => r.path === (this.openPath ?? this.lastPath));
		void this.showThread(order[at < 0 ? (d > 0 ? 0 : order.length - 1) : (at + d + order.length) % order.length], true);
	}

	/** Shows a comment's thread at its pin, bringing the pin into view. */
	reveal(path: string, reply = false): void {
		const ref = this.refs.find((r) => r.path === path);
		if (!ref?.layerId || !this.editor.doc.get(ref.layerId)) return this.openNote(path);
		void this.showThread(ref, true, reply);
	}

	/** Marks a comment resolved, or open again. */
	async resolve(path: string, on: boolean): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (file) await setResolved(this.app, file, on);
	}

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

	private worldOf(r: NoteRef): { x: number; y: number } | null {
		const n = r.layerId ? this.editor.doc.get(r.layerId) : undefined;
		if (!n || !r.at) return null;
		return apply(this.editor.doc.worldMatrix(n.id), { x: r.at.x * n.width, y: r.at.y * n.height });
	}

	private screenOf(r: NoteRef): { x: number; y: number } | null {
		if (!r.layerId || this.pageOf(r.layerId) !== this.editor.pageId) return null;
		const w = this.worldOf(r);
		return w ? this.editor.worldToScreen(w) : null;
	}

	private draw(): void {
		// The open box's own pin stays.
		for (const el of Array.from(this.pinsEl.children)) if (!el.hasClass("is-ghost")) el.remove();
		this.refs.forEach((r, i) => {
			const at = this.screenOf(r);
			const selected = r.path === this.openPath;
			if (!at || (!selected && ((r.forAgent ? this.hideForAgent : this.hideComments) || (r.resolved && !this.showResolved)))) return;
			const standing = this.standing(r);
			const agent = !!r.forAgent || !!r.agent || !!this.agents?.unsent(r.path);
			const label = `${agent ? "Request for an agent" : "Comment"} ${i + 1}, ${{ yours: "needs you", ready: "not sent", waiting: "waiting", done: "resolved" }[standing]}`;
			drawPin(this.pinsEl, { n: i + 1, standing, agent, label, at, selected, open: () => void this.showThread(r, false) });
			if (this.fresh.has(r.path) && !selected && !r.resolved) this.answerBubble(r, at);
		});
		if (this.pop && this.openPath) {
			const ref = this.refs.find((r) => r.path === this.openPath);
			const p = ref && this.screenOf(ref);
			if (p) placeBeside(this.stage, this.pop, p);
		}
		if (this.pop && this.placing) {
			const { layerId, at, ghost } = this.placing;
			const n = this.editor.doc.get(layerId);
			if (!n || this.pageOf(layerId) !== this.editor.pageId) return;
			const p = this.editor.worldToScreen(apply(this.editor.doc.worldMatrix(layerId), { x: at.x * n.width, y: at.y * n.height }));
			ghost.setCssStyles({ left: `${p.x}px`, top: `${p.y}px` });
			placeBeside(this.stage, this.pop, p, frameSides(this.editor, layerId));
		}
	}

	/** The start of an agent's new answer beside its pin, until it is opened or put away. */
	private answerBubble(r: NoteRef, at: { x: number; y: number }): void {
		const said = this.last(r);
		if (!said) return;
		const b = this.pinsEl.createDiv({ cls: "dc-co-bubble", attr: { role: "button", tabindex: "0", "aria-label": "Read the answer" } });
		const head = b.createDiv({ cls: "dc-co-bubble-head" });
		setIcon(head.createSpan({ cls: "dc-co-bubble-icon" }), "sparkles");
		head.createSpan({ cls: "dc-co-author", text: said.author ?? "Agent" });
		const x = head.createEl("button", { cls: "clickable-icon dc-co-bubble-x", attr: { "aria-label": "Put away" } });
		setIcon(x, "x");
		b.createDiv({ cls: "dc-co-bubble-text", text: plainWords(said.text) });
		b.setCssStyles({ left: `${at.x}px`, top: `${at.y}px` });
		// On the pin's left where the right panel would cover it.
		b.toggleClass("is-left", at.x + 28 + 240 > rightLimit(this.stage));
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", () => void this.showThread(r, false));
		b.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && e.target === b) void this.showThread(r, false);
		});
		x.addEventListener("click", (e) => {
			e.stopPropagation();
			this.fresh.delete(r.path);
			this.schedule();
		});
	}

	/** Starts a comment on the layer under a mouse event, or a request for an agent when that is what pins are for. */
	place(e: MouseEvent, comment = false): void {
		if (!comment && this.agents?.can() && this.agents.asking()) return this.agents.askAt(e);
		const ed = this.editor;
		const layer = this.layersAt(e).pop();
		if (!layer) return void new Notice("Click on a layer to pin a comment to it.");
		const box = this.stage.getBoundingClientRect();
		const local = apply(invert(ed.doc.worldMatrix(layer.id)), ed.screenToWorld({ x: e.clientX - box.left, y: e.clientY - box.top }));
		this.compose(layer.id, { x: layer.width ? local.x / layer.width : 0.5, y: layer.height ? local.y / layer.height : 0.5 });
	}

	private makePop(cls: string): HTMLElement {
		this.closePop();
		const pop = this.stage.createDiv({ cls });
		pop.addEventListener("pointerdown", (e) => e.stopPropagation());
		pop.addEventListener("keydown", (e) => e.stopPropagation());
		draggable(this.stage, pop);
		const away = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			if (pop.contains(t) || this.pinsEl.contains(t) || this.picker?.owns(t) || t.closest?.(".dc-pop, .modal-container")) return;
			// A press on a row of Layers mentions it.
			if (this.picker?.serves(this.box) && t.closest?.(".dc-layer")) return;
			// What is written isn't lost to a press elsewhere; Escape and the box's own button close it.
			if (this.box?.hasDraft()) return;
			this.closePop();
		};
		window.setTimeout(() => activeDocument.addEventListener("pointerdown", away, true), 0);
		// The app's hotkeys catch ⌘↩ and Escape before a text box does; a scope of our own takes them first.
		const scope = new Scope(this.app.scope);
		scope.register(["Mod"], "Enter", () => {
			this.send?.();
			return false;
		});
		scope.register([], "Escape", () => {
			if (!this.box?.box.closeList()) this.closePop();
			return false;
		});
		this.app.keymap.pushScope(scope);
		this.pop = pop;
		this.popCleanup.push(() => {
			activeDocument.removeEventListener("pointerdown", away, true);
			this.app.keymap.popScope(scope);
			this.send = null;
		});
		return pop;
	}

	closePop(): void {
		for (const f of this.popCleanup) f();
		this.popCleanup = [];
		this.picker?.release(this.box);
		this.box = null;
		this.placing = null;
		this.pop?.remove();
		this.pop = null;
		if (this.openPath) {
			this.openPath = null;
			this.schedule();
			this.onChange();
		}
	}

	private iconButton(parent: HTMLElement, icon: string, label: string, run: () => void): HTMLButtonElement {
		const b = parent.createEl("button", { cls: "dc-co-icon clickable-icon", attr: { "aria-label": label } });
		setIcon(b, icon);
		setTooltip(b, label);
		b.addEventListener("click", run);
		return b;
	}

	private frameName(id: string): string | null {
		let n = this.editor.doc.get(id);
		while (n?.parent) {
			const p = this.editor.doc.get(n.parent);
			if (!p || p.type === "page") return n.name;
			n = p;
		}
		return null;
	}

	/** The well of a box, sent when asked. Clicks on layers go to it once it has the caret. */
	private well(field: HTMLElement, o: { placeholder: string; label: string; agent: boolean }, send: (words: string, parts: RequestPart[], attachments: Attachment[]) => Promise<void>): Composer {
		const box = new Composer(
			field,
			{ app: this.app, editor: this.editor, file: this.file },
			{ placeholder: o.placeholder, label: o.label, skills: o.agent && Platform.isDesktopApp ? () => this.agents?.skills() ?? Promise.resolve([]) : undefined, resized: () => this.schedule() },
		);
		this.box = box;
		box.box.el.addEventListener("focus", () => {
			if (this.box === box) this.picker?.use(box, () => this.closePop());
		});
		this.send = () => {
			if (box.busy) return void new Notice("Still attaching a file. Try again in a moment.");
			if (!box.hasDraft()) return box.box.focus();
			const parts = box.parts();
			const attachments = box.attachments;
			box.hold(true);
			void send(toWords(parts, attachments, (id) => this.editor.doc.get(id)?.name), parts, attachments).catch((err) => {
				box.hold(false);
				new Notice(`Couldn't save the comment: ${err instanceof Error ? err.message : String(err)}`);
			});
		};
		return box;
	}

	/**
	 * Opens the box for a new comment on a layer, at a point given as fractions of its size.
	 * It is laid out as the box for asking an agent is; `swapped` when it takes over from that one.
	 */
	compose(layerId: string, at: { x: number; y: number }, parts: RequestPart[] = [], attachments: Attachment[] = [], swapped = false): void {
		const n = this.editor.doc.get(layerId);
		if (!n) return;
		const screen = this.editor.worldToScreen(apply(this.editor.doc.worldMatrix(layerId), { x: at.x * n.width, y: at.y * n.height }));
		const pop = this.makePop("dc-ask-pop is-composer");
		pop.setAttrs({ role: "dialog", "aria-label": "New comment" });
		const ghost = drawPin(this.pinsEl, { n: 0, standing: "yours", agent: false, label: "", at: screen });
		ghost.addClass("is-ghost");
		pop.toggleClass("is-swapped", swapped);
		ghost.toggleClass("is-swapped", swapped);
		this.popCleanup.push(() => ghost.remove());
		this.placing = { layerId, at, ghost };
		let title: HTMLElement;
		if (this.agents?.can()) {
			title = pop.createDiv({ cls: "dc-ask-title" });
			audienceSwitch(title, false, () => {
				const written = box.parts();
				const attached = box.attachments;
				this.closePop();
				this.agents?.switchTo(layerId, at, written, attached);
			});
		} else title = titleBar(pop, "message-circle", "New comment");
		const head = pop.createDiv({ cls: "dc-ask-head" });
		head.createSpan({ cls: "dc-ask-about-label", text: "About" });
		chip(head.createDiv({ cls: "dc-ask-about" }), n, layerId);
		const close = title.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": "Cancel (Esc)" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.closePop());
		// No name yet: ask for one here, once, so the comment is signed.
		let nameInput: HTMLInputElement | null = null;
		if (!this.author()) {
			nameInput = pop.createEl("input", { cls: "dc-co-name-input", attr: { type: "text", placeholder: "Your name (so others know who wrote this)", "aria-label": "Your name", spellcheck: "false" } });
		}
		const field = pop.createDiv({ cls: "dc-ask-field" });
		let priority: CommentPriority | null = null;
		const box = this.well(field, { placeholder: "Add a comment  @ layer", label: "Comment", agent: false }, async (words) => {
			const file = this.file();
			if (!file) return;
			const typed = nameInput?.value.trim();
			if (typed) await this.setAuthor(typed);
			const author = this.author();
			await makeComment(this.app, file, this.editor.doc, layerId, at, words, { author: author || undefined, priority });
			// Commenting stays on, ready for the next one; Escape or another tool ends it.
			if (this.pop === pop) this.closePop();
			this.agents?.posted();
		});
		box.set(parts, attachments);
		const bar = field.createDiv({ cls: "dc-ask-bar" });
		box.plus(bar);
		const pick = dropdown<CommentPriority | "none">(
			bar,
			[{ value: "none", label: "No priority", short: "Priority" }, ...PRIORITIES.map((p) => ({ value: p.level, label: p.label, icon: p.icon }))],
			(v) => {
				priority = v === "none" ? null : v;
				if (priority) pick.el.dataset.level = priority;
				else delete pick.el.dataset.level;
			},
			{ title: "Priority", cls: "dc-ask-target dc-ask-priority" },
		);
		pick.set("none");
		bar.createDiv({ cls: "dc-ask-grow" });
		const submit = bar.createEl("button", { cls: "dc-ask-send", attr: { "aria-label": "Comment" } });
		setIcon(submit, "arrow-up");
		setTooltip(submit, "Comment (⌘↩)");
		submit.addEventListener("click", () => this.send?.());
		placeBeside(this.stage, pop, screen, frameSides(this.editor, layerId));
		box.box.focus();
	}

	private async showThread(ref: NoteRef, bringIntoView: boolean, write = false): Promise<void> {
		const file = this.app.vault.getFileByPath(ref.path);
		if (!file) return;
		if (bringIntoView) this.bringIntoView(ref);
		const thread = await readComment(this.app, file);
		const index = this.refs.findIndex((r) => r.path === ref.path);
		const pop = this.makePop("dc-ask-pop dc-co-pop is-thread");
		this.openPath = ref.path;
		this.lastPath = ref.path;
		this.fresh.delete(ref.path);
		this.onChange();
		const words = new Component();
		words.load();
		this.popCleanup.push(() => words.unload());

		const agents = this.agents?.can() ? this.agents : null;
		const toAgent = ref.forAgent ? agents : null;
		// Laid out as the box it was written in: a title, what it is about, what was said, then a well to answer in.
		const kind = ref.forAgent ? "Agent request" : "Comment";
		const many = this.refs.length > 1;
		pop.setAttrs({ role: "dialog", "aria-label": `${kind} ${index + 1}` });
		const title = titleBar(pop, ref.forAgent ? "sparkles" : "message-circle", `${kind} ${index + 1}`, many ? ` of ${this.refs.length}` : "");
		const head = pop.createDiv({ cls: "dc-ask-head" });
		const about = head.createDiv({ cls: "dc-ask-about" });
		const layer = ref.layerId ? this.editor.doc.get(ref.layerId) : undefined;
		const onLayer = chip(about, layer, ref.layerId ?? "");
		if (layer) {
			const frame = this.frameName(layer.id);
			setTooltip(onLayer, `Select ${layer.name}`);
			onLayer.addEventListener("click", () => this.editor.select([layer.id]));
			if (frame && frame !== layer.name) about.createSpan({ cls: "dc-ask-about-label dc-co-in", text: `in ${frame}` });
		}
		const priorities = (menu: PopMenu) => {
			for (const p of PRIORITIES) menu.addItem((i) => i.setTitle(p.label).setChecked(ref.priority === p.level).onClick(() => void setPriority(this.app, file, p.level)));
			if (ref.priority) menu.addItem((i) => i.setTitle("No priority").onClick(() => void setPriority(this.app, file, null)));
		};
		if (ref.priority) {
			const pri = priorityPill(head, ref.priority, "button");
			setTooltip(pri, "Priority");
			pri.addEventListener("click", () => {
				const menu = new PopMenu();
				priorities(menu);
				menu.showAt(pri);
			});
		}
		const round = (icon: string, label: string, run: () => void) => {
			const b = this.iconButton(title, icon, label, run);
			b.addClass("dc-ask-icon-btn");
			return b;
		};
		const step = (d: number) => {
			const next = this.refs[(index + d + this.refs.length) % this.refs.length];
			if (next) void this.showThread(next, true);
		};
		if (many) {
			round("chevron-up", "Previous comment", () => step(-1));
			round("chevron-down", "Next comment", () => step(1));
		}
		const more = round("more-horizontal", "More", () => {
			const menu = new PopMenu();
			menu.addHeading("Priority");
			priorities(menu);
			menu.addSeparator();
			menu.addItem((i) =>
				i.setTitle("Open note").setIcon("file-text").onClick(() => {
					this.closePop();
					this.openNote(ref.path);
				}),
			);
			menu.addItem((i) => i.setTitle("Copy link to comment").setIcon("link").onClick(() => void navigator.clipboard.writeText(this.app.fileManager.generateMarkdownLink(file, ""))));
			menu.addSeparator();
			menu.addItem((i) =>
				i.setTitle("Delete comment").setIcon("trash-2").onClick(() => {
					this.closePop();
					void deleteComment(this.app, file);
				}),
			);
			menu.showAt(more, "below");
		});
		round("x", "Close (Esc)", () => this.closePop());

		const list = pop.createDiv({ cls: "dc-co-thread" });
		let latest: HTMLElement | null = null;
		// The latest thing said is what the thread was opened for: start there, once its size is known.
		const settle = () => {
			if (this.pop !== pop) return;
			if (latest && thread.replies.length) list.scrollTop = latest.offsetTop - list.offsetTop;
			const p = this.screenOf(ref);
			if (p) placeBeside(this.stage, pop, p);
		};
		let before = "";
		const entry = (author: string, agent: boolean, at: ReturnType<typeof window.moment> | null, text: string, timed = true) => {
			// A line joins each face to the next, so the thread reads as one conversation.
			const e = list.createDiv({ cls: "dc-co-entry" });
			// One person saying a few things in a row is named once.
			const same = before === `${author} ${agent}`;
			before = `${author} ${agent}`;
			e.toggleClass("is-next", same);
			// The line runs down to the next face, past everything the same person said.
			if (!same) for (const was of Array.from(list.children)) if (was !== e) was.addClass("has-line");
			const meta = e.createDiv({ cls: "dc-co-meta" });
			const face = avatar(meta, author, agent);
			face.toggleClass("is-agent", agent);
			if (agent) setTooltip(face, "Agent");
			meta.createSpan({ cls: "dc-co-author", text: author });
			if (at?.isValid()) {
				const today = at.isSame(window.moment(), "day");
				const time = meta.createSpan({ cls: "dc-co-time", text: today && timed ? at.format("HH:mm") : today ? "Today" : at.format("D MMM") });
				setTooltip(time, at.format(timed ? "D MMMM YYYY, HH:mm" : "D MMMM YYYY"));
			}
			renderWords(this.app, e.createDiv({ cls: "dc-co-text" }), text, ref.path, words, this.editor, settle);
			latest = e;
		};
		entry(ref.author ?? (ref.agent ? "Agent" : unsigned(this.author())), !!ref.agent, ref.created ? window.moment(ref.created) : null, thread.text || "(empty)");
		for (const r of thread.replies) {
			const m = window.moment(r.date, ["YYYY-MM-DD HH:mm", "YYYY-MM-DD"], true);
			const agent = /\s\(agent\)$/.test(r.author ?? "");
			entry((r.author ?? unsigned(this.author())).replace(/\s\(agent\)$/, ""), agent, m, r.text, r.date.length > 10);
		}
		const answeredBy = thread.replies.map((r) => r.author ?? "").filter((a) => /\s\(agent\)$/.test(a)).pop()?.replace(/\s\(agent\)$/, "");
		if (agents?.unsent(ref.path)) {
			const bar = pop.createDiv({ cls: "dc-co-unsent" });
			bar.createSpan({ text: "Not sent to an agent yet" });
			const row = bar.createDiv({ cls: "dc-co-unsent-row" });
			const go = createEl("button", { cls: "dc-co-pill is-main", text: "Send now" });
			const to = agents.pickTarget(row, ref.path, answeredBy, false, (label) => setTooltip(go, label));
			row.appendChild(go);
			go.addEventListener("click", () => {
				const where = to() ?? undefined;
				this.closePop();
				agents.send(ref.path, where);
			});
		}
		const field = pop.createDiv({ cls: "dc-ask-field" });
		let sendTo: (() => RequestTarget | null) | null = null;
		const box = this.well(field, { placeholder: ref.resolved ? "Reply to reopen" : toAgent ? "Ask for a change" : "Reply", label: "Reply", agent: !!toAgent }, async (said, parts, attachments) => {
			const author = this.author();
			const to = sendTo?.();
			await replyToComment(this.app, file, said, author || undefined);
			if (ref.resolved) await setResolved(this.app, file, false);
			// An agent only sees what it is sent.
			if (toAgent) {
				toAgent.followUp(ref, parts, attachments);
				if (to) toAgent.send(ref.path, to);
			}
			if (this.box !== box) return;
			// The thread is drawn again with the reply in it, and an empty well.
			box.set([]);
			box.hold(false);
			(activeDocument.activeElement as HTMLElement | null)?.blur();
			this.refresh();
		});
		const bar = field.createDiv({ cls: "dc-ask-bar" });
		box.plus(bar);
		const submit = createEl("button", { cls: "dc-ask-send", attr: { "aria-label": "Send" } });
		setIcon(submit, "arrow-up");
		setTooltip(submit, "Send (⌘↩)");
		submit.addEventListener("click", () => this.send?.());
		const pill = (icon: string, label: string, tip: string, run: () => void) => {
			const b = bar.createEl("button", { cls: "dc-co-pill" });
			setIcon(b.createSpan({ cls: "dc-co-btn-icon" }), icon);
			b.createSpan({ text: label });
			setTooltip(b, tip);
			b.addEventListener("click", run);
		};
		if (toAgent)
			sendTo = toAgent.pickTarget(bar, ref.path, answeredBy, true, (label, to) => {
				submit.empty();
				setIcon(submit, to === null ? "list-plus" : to === "copy" ? "copy" : "arrow-up");
				submit.setAttr("aria-label", label);
				setTooltip(submit, `${label} (⌘↩)`);
			});
		else if (agents && !ref.resolved && !agents.unsent(ref.path))
			pill("sparkles", "Hand to agent", "Ask an agent to do this; it answers here", () => {
				this.closePop();
				agents.handOver(ref, thread.text);
			});
		bar.createDiv({ cls: "dc-ask-grow" });
		const nextOpen = () => {
			const order = this.openInOrder();
			const at = order.findIndex((r) => r.path === ref.path);
			return order.length > 1 ? order[(at + 1) % order.length] : null;
		};
		pill(ref.resolved ? "rotate-ccw" : "check", ref.resolved ? "Reopen" : "Resolve", ref.resolved ? "Open it again" : nextOpen() ? "Resolve, and go to the next" : "Resolve", () => {
			const next = ref.resolved ? null : nextOpen();
			void setResolved(this.app, file, !ref.resolved).then(() => {
				if (next) void this.showThread(next, true);
				else this.closePop();
			});
		});
		bar.appendChild(submit);

		this.schedule();
		const p = this.screenOf(ref);
		if (p) placeBeside(this.stage, pop, p);
		if (write) box.box.focus();
	}

	/** Pans the view to a pin that is off screen, switching page when it is on another. */
	private bringIntoView(ref: NoteRef): void {
		const ed = this.editor;
		if (!ref.layerId) return;
		ed.jump(() => this.panTo(ref));
	}

	private panTo(ref: NoteRef): void {
		const ed = this.editor;
		const page = ref.layerId ? this.pageOf(ref.layerId) : null;
		if (page && page !== ed.pageId) ed.showPage(page);
		const w = this.worldOf(ref);
		if (!w) return;
		const s = ed.worldToScreen(w);
		const margin = 80;
		if (s.x > margin && s.y > margin && s.x < ed.viewport.width - 380 && s.y < ed.viewport.height - margin) return;
		const c = ed.visibleCenter();
		ed.setCamera({ zoom: ed.camera.zoom, x: ed.camera.x + (c.x - s.x), y: ed.camera.y + (c.y - s.y) });
	}
}
