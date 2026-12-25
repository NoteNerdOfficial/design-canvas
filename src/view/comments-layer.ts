import { App, Notice, Scope, TFile, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import type { DNode } from "../engine/types";
import { apply, invert } from "../engine/geometry";
import { type CommentPriority, type CommentThread, unsigned } from "../engine/comment-text";
import { type LastWord, type Standing, lastWord, reviewOrder, standingOf } from "../engine/review";
import { designContext, type NoteRef } from "../notes-context";
import { deleteComment, makeComment, readComment, replyToComment, setPriority, setResolved } from "../comments";
import { passThrough } from "./capture-surface";
import { layerIcon } from "./layers";
import { PopMenu } from "./popover";

/** A rounded tag on a stem; its sharp corner, at (5, 27), is the point the comment is about. */
const MARK = "M13 3 L21 3 A8 8 0 0 1 29 11 L29 19 A8 8 0 0 1 21 27 L5 27 L5 11 A8 8 0 0 1 13 3 Z";
const PRIORITIES: { level: CommentPriority; label: string; mark: string }[] = [
	{ level: "high", label: "High", mark: "↑" },
	{ level: "medium", label: "Medium", mark: "–" },
	{ level: "low", label: "Low", mark: "↓" },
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
	if (o.agent) setIcon(pin.createSpan({ cls: "dc-pin-spark" }), "sparkles");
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

/** A layer's chip: its kind's icon and its name. */
export function chip(parent: HTMLElement, n: DNode | undefined, id: string, tag: "span" | "button" = "span"): HTMLElement {
	const c = parent.createEl(tag, { cls: "dc-mention", attr: { "data-layer": id } });
	setIcon(c.createSpan({ cls: "dc-mention-icon" }), n ? layerIcon(n) : "circle-off");
	c.createSpan({ text: n?.name ?? "Deleted layer" });
	if (!n) c.addClass("is-missing");
	return c;
}

/** How far right a box can go: the right panel covers the canvas's edge. */
export function rightLimit(stage: HTMLElement): number {
	return stage.clientWidth - 8 - (parseFloat(getComputedStyle(stage).getPropertyValue("--dc-inset-right")) || 0);
}

/** Puts a box beside a pin, on its right when there is room. Comments and requests share it, so switching between them doesn't move the box. */
export function placeBeside(stage: HTMLElement, pop: HTMLElement, at: { x: number; y: number }): void {
	const w = pop.offsetWidth;
	const x = at.x + 28 + w <= rightLimit(stage) ? at.x + 28 : Math.max(8, at.x - 12 - w);
	const y = Math.max(8, Math.min(at.y - 24, stage.clientHeight - pop.offsetHeight - 8));
	pop.setCssStyles({ left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
}

/** The switch at the top of a new comment's box: who it is for. What was written goes along. */
export function audienceSwitch(parent: HTMLElement, agent: boolean, change: () => void): void {
	const seg = parent.createDiv({ cls: "dc-co-filter dc-co-audience", attr: { role: "group", "aria-label": "Who it is for" } });
	for (const [label, on] of [["Ask an agent", agent], ["Comment", !agent]] as const) {
		const b = seg.createEl("button", { cls: "dc-co-filter-opt", text: label, attr: { "aria-pressed": String(on) } });
		b.toggleClass("is-active", on);
		if (!on) b.addEventListener("click", change);
	}
}

/** What comments need from requests for agents: a thread can be handed to one, and has its own way to be sent. */
export interface AgentHooks {
	/** Whether an agent can be asked here at all. */
	can(): boolean;
	/** New pins ask an agent rather than leaving a comment. */
	asking(): boolean;
	/** Opens the box for a request at a mouse event, or at a point on a layer with words already written. */
	askAt(e: MouseEvent): void;
	switchTo(layerId: string, at: { x: number; y: number }, text: string): void;
	/** Whether something for an agent is written on this comment and not sent. */
	unsent(path: string): boolean;
	send(path: string): void;
	sendLabel(): string;
	handOver(ref: NoteRef, text: string): void;
	/** Something more for the agent on its own thread, waiting to be sent. */
	followUp(ref: NoteRef, text: string): void;
	/** A comment was just left. */
	posted(): void;
}

/** A round badge with someone's initial; agents get a sparkle instead. */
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
	} else el.setText("Priority");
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
			this.place(e);
		});
		// What a click would be about.
		this.captureEl.addEventListener("pointermove", (e) => this.hover(this.layersAt(e).pop()?.id ?? null));
		this.captureEl.addEventListener("pointerleave", () => this.hover(null));
	}

	private hover(id: string | null): void {
		if (this.editor.hover === id) return;
		this.editor.hover = id;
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
		if (open && this.pop?.hasClass("is-thread") && !this.pop.contains(activeDocument.activeElement)) void this.showThread(open, false);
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
				this.threads.set(r.path, { mtime, thread: await readComment(this.app, file) });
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
	reveal(path: string): void {
		const ref = this.refs.find((r) => r.path === path);
		if (!ref?.layerId || !this.editor.doc.get(ref.layerId)) return this.openNote(path);
		void this.showThread(ref, true);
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
		});
		if (this.pop && this.openPath) {
			const ref = this.refs.find((r) => r.path === this.openPath);
			const p = ref && this.screenOf(ref);
			if (p) placeBeside(this.stage, this.pop, p);
		}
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
		const away = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			if (!pop.contains(t) && !this.pinsEl.contains(t) && !t.closest?.(".dc-pop")) this.closePop();
		};
		window.setTimeout(() => activeDocument.addEventListener("pointerdown", away, true), 0);
		// The app's hotkeys catch ⌘↩ and Escape before a text box does; a scope of our own takes them first.
		const scope = new Scope(this.app.scope);
		scope.register(["Mod"], "Enter", () => {
			this.send?.();
			return false;
		});
		scope.register([], "Escape", () => {
			this.closePop();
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
		this.pop?.remove();
		this.pop = null;
		if (this.openPath) {
			this.openPath = null;
			this.schedule();
		}
	}

	private iconButton(parent: HTMLElement, icon: string, label: string, run: () => void): HTMLButtonElement {
		const b = parent.createEl("button", { cls: "dc-co-icon clickable-icon", attr: { "aria-label": label } });
		setIcon(b, icon);
		setTooltip(b, label);
		b.addEventListener("click", run);
		return b;
	}

	/** What the comment is about, quoted in a band above it. */
	private band(parent: HTMLElement, layerId: string | undefined, resolved = false): void {
		const n = layerId ? this.editor.doc.get(layerId) : undefined;
		const band = parent.createDiv({ cls: "dc-co-band" });
		if (resolved) band.dataset.resolved = "";
		setIcon(band.createSpan({ cls: "dc-co-band-icon" }), n?.type === "text" ? "type" : n?.type === "frame" ? "frame" : "square");
		const frame = n ? this.frameName(n.id) : null;
		band.createSpan({ cls: "dc-co-band-text", text: n ? `${n.name}${frame && frame !== n.name ? ` · ${frame}` : ""}` : "A layer that was removed" });
		if (n) {
			band.addClass("is-link");
			setTooltip(band, "Select the layer");
			band.addEventListener("click", () => this.editor.select([n.id]));
		}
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

	/** An auto-growing box with a send arrow inside; ⌘↩ sends too. */
	private writer(parent: HTMLElement, placeholder: string, send: (text: string) => Promise<void>): void {
		const row = parent.createDiv({ cls: "dc-co-write" });
		avatar(row, this.author() || "You");
		const field = row.createDiv({ cls: "dc-co-field" });
		const input = field.createEl("textarea", { attr: { placeholder, rows: "1" } });
		this.takes(input, send);
		this.iconButton(field, "arrow-up", "Send (⌘↩)", () => this.send?.()).addClass("dc-co-send");
	}

	/** Makes a text box grow with what is written, and sends it when asked. */
	private takes(input: HTMLTextAreaElement, send: (text: string) => Promise<void>): void {
		input.addEventListener("input", () => {
			input.setCssStyles({ height: "auto" });
			input.setCssStyles({ height: `${Math.min(200, input.scrollHeight)}px` });
		});
		this.send = () => {
			const text = input.value.trim();
			if (!text) return input.focus();
			input.disabled = true;
			void send(text).catch((err) => {
				input.disabled = false;
				new Notice(`Couldn't save the comment: ${err instanceof Error ? err.message : String(err)}`);
			});
		};
	}

	/**
	 * Opens the box for a new comment on a layer, at a point given as fractions of its size.
	 * It is laid out as the box for asking an agent is; `swapped` when it takes over from that one.
	 */
	compose(layerId: string, at: { x: number; y: number }, words = "", swapped = false): void {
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
		if (this.agents?.can())
			audienceSwitch(pop.createDiv({ cls: "dc-ask-for" }), false, () => {
				const text = input.value;
				this.closePop();
				this.agents?.switchTo(layerId, at, text);
			});
		const head = pop.createDiv({ cls: "dc-ask-head" });
		setIcon(head.createSpan({ cls: "dc-ask-head-icon" }), "message-circle");
		head.createSpan({ cls: "dc-ask-about-label", text: "About" });
		chip(head.createDiv({ cls: "dc-ask-about" }), n, layerId);
		const close = head.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": "Cancel (Esc)" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.closePop());
		// No name yet: ask for one here, once, so the comment is signed.
		let nameInput: HTMLInputElement | null = null;
		if (!this.author()) {
			nameInput = pop.createEl("input", { cls: "dc-co-name-input", attr: { type: "text", placeholder: "Your name (so others know who wrote this)", "aria-label": "Your name", spellcheck: "false" } });
		}
		const field = pop.createDiv({ cls: "dc-ask-field" });
		const input = field.createEl("textarea", { cls: "dc-ask-input", attr: { placeholder: "Add a comment", rows: "1" } });
		let priority: CommentPriority | null = null;
		this.takes(input, async (text) => {
			const file = this.file();
			if (!file) return;
			const typed = nameInput?.value.trim();
			if (typed) await this.setAuthor(typed);
			const author = this.author();
			await makeComment(this.app, file, this.editor.doc, layerId, at, text, { author: author || undefined, priority });
			// Commenting stays on, ready for the next one; Escape or another tool ends it.
			this.closePop();
			this.agents?.posted();
		});
		const bar = field.createDiv({ cls: "dc-ask-bar" });
		const pris = bar.createDiv({ cls: "dc-co-pri-pick", attr: { role: "group", "aria-label": "Priority" } });
		for (const p of PRIORITIES) {
			const b = priorityPill(pris, p.level, "button");
			b.addClass("is-option");
			b.setAttr("aria-pressed", "false");
			b.addEventListener("click", () => {
				priority = priority === p.level ? null : p.level;
				for (const el of Array.from(pris.children)) {
					const on = (el as HTMLElement).dataset.level === priority;
					el.toggleClass("is-on", on);
					el.setAttr("aria-pressed", String(on));
				}
			});
		}
		const submit = bar.createEl("button", { cls: "dc-ask-send", attr: { "aria-label": "Comment" } });
		setIcon(submit, "arrow-up");
		setTooltip(submit, "Comment (⌘↩)");
		submit.addEventListener("click", () => this.send?.());
		if (words) {
			input.value = words;
			input.trigger("input");
		}
		placeBeside(this.stage, pop, screen);
		input.focus();
	}

	private async showThread(ref: NoteRef, bringIntoView: boolean): Promise<void> {
		const file = this.app.vault.getFileByPath(ref.path);
		if (!file) return;
		if (bringIntoView) this.bringIntoView(ref);
		const thread = await readComment(this.app, file);
		const index = this.refs.findIndex((r) => r.path === ref.path);
		const pop = this.makePop("dc-co-pop is-thread");
		this.openPath = ref.path;
		this.lastPath = ref.path;

		const head = pop.createDiv({ cls: "dc-co-head" });
		const pos = head.createSpan({ cls: "dc-co-pos", text: String(index + 1) });
		pos.createSpan({ text: ` of ${this.refs.length}` });
		const pri = priorityPill(head, ref.priority, "button");
		pri.addEventListener("click", () => {
			const menu = new PopMenu();
			for (const p of PRIORITIES) menu.addItem((i) => i.setTitle(p.label).setChecked(ref.priority === p.level).onClick(() => void setPriority(this.app, file, p.level)));
			menu.addSeparator();
			menu.addItem((i) => i.setTitle("No priority").setChecked(!ref.priority).onClick(() => void setPriority(this.app, file, null)));
			menu.showAt(pri);
		});
		const acts = head.createDiv({ cls: "dc-co-acts" });
		const step = (d: number) => {
			const next = this.refs[(index + d + this.refs.length) % this.refs.length];
			if (next) void this.showThread(next, true);
		};
		this.iconButton(acts, "chevron-up", "Previous comment", () => step(-1)).disabled = this.refs.length < 2;
		this.iconButton(acts, "chevron-down", "Next comment", () => step(1)).disabled = this.refs.length < 2;
		this.iconButton(acts, "x", "Close (Esc)", () => this.closePop());

		this.band(pop, ref.layerId, ref.resolved);
		const list = pop.createDiv({ cls: "dc-co-thread" });
		const entry = (author: string, agent: boolean, when: string, text: string) => {
			const e = list.createDiv({ cls: "dc-co-entry" });
			avatar(e, author, agent);
			const main = e.createDiv({ cls: "dc-co-entry-main" });
			const meta = main.createDiv({ cls: "dc-co-meta" });
			meta.createSpan({ cls: "dc-co-author", text: author });
			if (agent) meta.createSpan({ cls: "dc-co-agent", text: "Agent" });
			if (when) meta.createSpan({ cls: "dc-co-time", text: when });
			main.createDiv({ cls: "dc-co-text", text });
		};
		entry(ref.author ?? (ref.agent ? "Agent" : unsigned(this.author())), !!ref.agent, ref.created ? window.moment(ref.created).format("D MMM, HH:mm") : "", thread.text || "(empty)");
		for (const r of thread.replies) {
			const m = window.moment(r.date, ["YYYY-MM-DD HH:mm", "YYYY-MM-DD"], true);
			const agent = /\s\(agent\)$/.test(r.author ?? "");
			entry((r.author ?? unsigned(this.author())).replace(/\s\(agent\)$/, ""), agent, m.isValid() ? m.format(r.date.length > 10 ? "D MMM, HH:mm" : "D MMM") : r.date, r.text);
		}
		const agents = this.agents?.can() ? this.agents : null;
		if (agents?.unsent(ref.path)) {
			const bar = pop.createDiv({ cls: "dc-co-unsent" });
			bar.createSpan({ text: "Not sent to an agent yet" });
			const go = bar.createEl("button", { cls: "dc-co-primary", text: "Send now" });
			setTooltip(go, agents.sendLabel());
			go.addEventListener("click", () => {
				this.closePop();
				agents.send(ref.path);
			});
		}
		const reply = pop.createDiv({ cls: "dc-co-reply" });
		const toAgent = ref.forAgent ? agents : null;
		this.writer(reply, ref.resolved ? "Reply to reopen…" : toAgent ? "Ask for a change…" : "Reply…", async (text) => {
			const author = this.author();
			await replyToComment(this.app, file, text, author || undefined);
			if (ref.resolved) await setResolved(this.app, file, false);
			// An agent only sees what it is sent.
			if (toAgent) toAgent.followUp(ref, text);
		});

		const foot = pop.createDiv({ cls: "dc-co-foot" });
		const nextOpen = () => {
			const order = this.openInOrder();
			const at = order.findIndex((r) => r.path === ref.path);
			return order.length > 1 ? order[(at + 1) % order.length] : null;
		};
		const primary = foot.createEl("button", { cls: "mod-cta dc-co-primary" });
		setIcon(primary.createSpan({ cls: "dc-co-btn-icon" }), ref.resolved ? "rotate-ccw" : "check");
		primary.createSpan({ text: ref.resolved ? "Reopen" : nextOpen() ? "Resolve & next" : "Resolve" });
		primary.addEventListener("click", () => {
			const next = ref.resolved ? null : nextOpen();
			void setResolved(this.app, file, !ref.resolved).then(() => {
				if (next) void this.showThread(next, true);
				else this.closePop();
			});
		});
		if (agents && !ref.forAgent && !ref.resolved && !agents.unsent(ref.path)) {
			const hand = foot.createEl("button", { cls: "dc-co-secondary" });
			setIcon(hand.createSpan({ cls: "dc-co-btn-icon" }), "sparkles");
			hand.createSpan({ text: "Hand to agent" });
			setTooltip(hand, "Ask an agent to do this; it answers here");
			hand.addEventListener("click", () => {
				this.closePop();
				agents.handOver(ref, thread.text);
			});
		}
		const more = this.iconButton(foot, "more-horizontal", "More", () => {
			const menu = new PopMenu();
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
			menu.showAt(more, "above");
		});
		more.addClass("dc-co-more");

		this.schedule();
		const p = this.screenOf(ref);
		if (p) placeBeside(this.stage, pop, p);
	}

	/** Pans the view to a pin that is off screen, switching page when it is on another. */
	private bringIntoView(ref: NoteRef): void {
		const ed = this.editor;
		if (!ref.layerId) return;
		const page = this.pageOf(ref.layerId);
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
