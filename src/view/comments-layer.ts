import { App, Notice, Scope, TFile, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import { apply, invert } from "../engine/geometry";
import { type CommentPriority, unsigned } from "../engine/comment-text";
import { designContext, type NoteRef } from "../notes-context";
import { deleteComment, makeComment, readComment, replyToComment, setPriority, setResolved } from "../comments";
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
	/** Requests sent to agents are hidden with the Agent tab's pins toggle. */
	hideForAgent = false;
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
		canvas.insertAdjacentElement("afterend", this.captureEl);
		canvas.insertAdjacentElement("afterend", this.pinsEl);
		for (const ev of ["camera", "doc", "page"] as const) this.off.push(editor.on(ev, () => this.schedule()));
		this.captureEl.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			this.place(e);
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
	}

	dispose(): void {
		for (const f of this.off) f();
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.closePop();
		this.pinsEl.remove();
		this.captureEl.remove();
	}

	/** Hides the pins (and any open thread) for a clear view of the design. */
	setPinsHidden(hidden: boolean): void {
		this.pinsEl.toggleClass("is-hidden", hidden);
		if (hidden) this.closePop();
	}

	setHideForAgent(hidden: boolean): void {
		this.hideForAgent = hidden;
		this.schedule();
	}

	setMode(on: boolean): void {
		if (this.active === on) return;
		this.active = on;
		this.captureEl.toggleClass("is-hidden", !on);
		this.stage.toggleClass("is-commenting", on);
		if (!on && this.pop?.hasClass("is-composer")) this.closePop();
		this.onChange();
	}

	/** Reads the comment notes again, after the vault changed. */
	refresh(): void {
		const file = this.file();
		this.refs = file ? designContext(this.app, file, this.editor.doc).comments : [];
		this.schedule();
		this.onChange();
		// A thread that is open follows its note: a reply or a resolve from elsewhere shows up.
		const open = this.openPath ? this.refs.find((r) => r.path === this.openPath) : undefined;
		if (open && this.pop?.hasClass("is-thread") && !this.pop.contains(activeDocument.activeElement)) void this.showThread(open, false);
	}

	openCount(): number {
		return this.refs.filter((r) => !r.resolved).length;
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
		this.pinsEl.empty();
		this.refs.forEach((r, i) => {
			const p = this.screenOf(r);
			if (!p) return;
			if (r.forAgent) {
				// A request sent to an agent: the agent pin's pill, solid now it's sent.
				if (this.hideForAgent) return;
				const pin = this.pinsEl.createEl("button", { cls: `dc-ask-pin is-sent${r.resolved ? " is-done" : ""}`, attr: { "aria-label": `Request for an agent, comment ${i + 1}${r.resolved ? ", done" : ""}` } });
				if (r.path === this.openPath) pin.dataset.selected = "";
				setIcon(pin.createSpan({ cls: "dc-ask-pin-icon" }), r.resolved ? "check" : "sparkles");
				pin.createSpan({ text: String(i + 1) });
				pin.setCssStyles({ left: `${p.x}px`, top: `${p.y}px` });
				pin.addEventListener("pointerdown", (e) => e.stopPropagation());
				pin.addEventListener("click", (e) => {
					e.stopPropagation();
					void this.showThread(r, false);
				});
				return;
			}
			const pin = this.pinsEl.createEl("button", { cls: "dc-comment-pin", attr: { "aria-label": `Comment ${i + 1}${r.resolved ? ", resolved" : ""}` } });
			if (r.resolved) pin.dataset.resolved = "";
			if (r.path === this.openPath) pin.dataset.selected = "";
			markSvg(pin);
			pin.createSpan({ text: String(i + 1) });
			pin.setCssStyles({ left: `${p.x}px`, top: `${p.y}px` });
			pin.addEventListener("pointerdown", (e) => e.stopPropagation());
			pin.addEventListener("click", (e) => {
				e.stopPropagation();
				void this.showThread(r, false);
			});
		});
		if (this.pop && this.openPath) {
			const ref = this.refs.find((r) => r.path === this.openPath);
			const p = ref && this.screenOf(ref);
			if (p) this.placePop(this.pop, p);
		}
	}

	private place(e: PointerEvent): void {
		const ed = this.editor;
		const box = this.captureEl.getBoundingClientRect();
		const screen = { x: e.clientX - box.left, y: e.clientY - box.top };
		const world = ed.screenToWorld(screen);
		const path = ed.hitPath(world);
		const layer = path[path.length - 1];
		if (!layer) return void new Notice("Click on a layer to pin a comment to it.");
		const local = apply(invert(ed.doc.worldMatrix(layer.id)), world);
		const at = { x: layer.width ? local.x / layer.width : 0.5, y: layer.height ? local.y / layer.height : 0.5 };
		this.compose(layer.id, at, screen);
	}

	private placePop(pop: HTMLElement, at: { x: number; y: number }): void {
		const room = this.stage.getBoundingClientRect();
		const w = pop.offsetWidth || 340;
		const h = pop.offsetHeight || 300;
		const right = at.x + 30 + w <= room.width - 8;
		const left = right ? at.x + 30 : Math.max(8, at.x - w - 12);
		const top = Math.max(8, Math.min(at.y - 30, room.height - h - 8));
		pop.setCssStyles({ left: `${left}px`, top: `${top}px` });
	}

	private makePop(cls: string): HTMLElement {
		this.closePop();
		const pop = this.stage.createDiv({ cls: `dc-co-pop ${cls}` });
		pop.addEventListener("pointerdown", (e) => e.stopPropagation());
		pop.addEventListener("keydown", (e) => e.stopPropagation());
		const away = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			if (!pop.contains(t) && !t.closest?.(".dc-comment-pin, .dc-popmenu")) this.closePop();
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

	private closePop(): void {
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
	private writer(parent: HTMLElement, placeholder: string, send: (text: string) => Promise<void>, sendLabel?: string): HTMLTextAreaElement {
		const row = parent.createDiv({ cls: "dc-co-write" });
		avatar(row, this.author() || "You");
		const field = row.createDiv({ cls: "dc-co-field" });
		const input = field.createEl("textarea", { attr: { placeholder, rows: "1" } });
		const grow = () => {
			input.setCssStyles({ height: "auto" });
			input.setCssStyles({ height: `${Math.min(140, input.scrollHeight)}px` });
		};
		input.addEventListener("input", grow);
		const btn = sendLabel ? null : this.iconButton(field, "arrow-up", "Send (⌘↩)", () => go());
		btn?.addClass("dc-co-send");
		const go = () => {
			const text = input.value.trim();
			if (!text) return input.focus();
			input.disabled = true;
			void send(text).catch((err) => {
				input.disabled = false;
				new Notice(`Couldn't save the comment: ${err instanceof Error ? err.message : String(err)}`);
			});
		};
		this.send = go;
		return input;
	}

	private compose(layerId: string, at: { x: number; y: number }, screen: { x: number; y: number }): void {
		const pop = this.makePop("is-composer");
		const ghost = this.pinsEl.createDiv({ cls: "dc-comment-pin is-ghost" });
		markSvg(ghost);
		ghost.setCssStyles({ left: `${screen.x}px`, top: `${screen.y}px` });
		this.popCleanup.push(() => ghost.remove());
		const head = pop.createDiv({ cls: "dc-co-head" });
		head.createSpan({ cls: "dc-co-pos", text: "New comment" });
		const acts = head.createDiv({ cls: "dc-co-acts" });
		this.iconButton(acts, "x", "Cancel (Esc)", () => this.closePop());
		this.band(pop, layerId);
		let priority: CommentPriority | null = null;
		const body = pop.createDiv({ cls: "dc-co-compose" });
		// No name yet: ask for one here, once, so the comment is signed.
		let nameInput: HTMLInputElement | null = null;
		if (!this.author()) {
			nameInput = body.createEl("input", { cls: "dc-co-name-input", attr: { type: "text", placeholder: "Your name (so others know who wrote this)", "aria-label": "Your name", spellcheck: "false" } });
		}
		const input = this.writer(body, "Add a comment", async (text) => {
			const file = this.file();
			if (!file) return;
			const typed = nameInput?.value.trim();
			if (typed) await this.setAuthor(typed);
			const author = this.author();
			await makeComment(this.app, file, this.editor.doc, layerId, at, text, { author: author || undefined, priority });
			this.closePop();
			this.setMode(false);
		}, "Comment");
		const foot = pop.createDiv({ cls: "dc-co-foot" });
		const pris = foot.createDiv({ cls: "dc-co-pri-pick" });
		for (const p of PRIORITIES) {
			const b = priorityPill(pris, p.level, "button");
			b.addClass("is-option");
			b.addEventListener("click", () => {
				priority = priority === p.level ? null : p.level;
				for (const el of Array.from(pris.children)) el.toggleClass("is-on", (el as HTMLElement).dataset.level === priority);
			});
		}
		const submit = foot.createEl("button", { cls: "mod-cta dc-co-primary", text: "Comment" });
		submit.addEventListener("click", () => this.send?.());
		this.placePop(pop, screen);
		input.focus();
	}

	private async showThread(ref: NoteRef, bringIntoView: boolean): Promise<void> {
		const file = this.app.vault.getFileByPath(ref.path);
		if (!file) return;
		if (bringIntoView) this.bringIntoView(ref);
		const thread = await readComment(this.app, file);
		const index = this.refs.findIndex((r) => r.path === ref.path);
		const pop = this.makePop("is-thread");
		this.openPath = ref.path;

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
		const reply = pop.createDiv({ cls: "dc-co-reply" });
		this.writer(reply, ref.resolved ? "Reply to reopen…" : "Reply…", async (text) => {
			const author = this.author();
			await replyToComment(this.app, file, text, author || undefined);
			if (ref.resolved) await setResolved(this.app, file, false);
		});

		const foot = pop.createDiv({ cls: "dc-co-foot" });
		const nextOpen = () => {
			for (let k = 1; k <= this.refs.length; k++) {
				const r = this.refs[(index + k) % this.refs.length];
				if (r && !r.resolved && r.path !== ref.path) return r;
			}
			return null;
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
		const note = foot.createEl("button", { cls: "dc-co-secondary" });
		setIcon(note.createSpan({ cls: "dc-co-btn-icon" }), "file-text");
		note.createSpan({ text: "Open note" });
		note.addEventListener("click", () => {
			this.closePop();
			this.openNote(ref.path);
		});
		const more = this.iconButton(foot, "more-horizontal", "More", () => {
			const menu = new PopMenu();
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
		if (p) this.placePop(pop, p);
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
