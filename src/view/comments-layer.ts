import { App, Notice, Scope, TFile, setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { apply, invert } from "../engine/geometry";
import { designContext, type NoteRef } from "../notes-context";
import { makeComment, readComment, replyToComment, setResolved } from "../comments";

/**
 * Comment pins over the canvas, and comment mode: click a layer to pin a
 * comment to it. Each comment is a note; a pin opens its thread, where you
 * can reply, resolve it or open the note.
 */
export class CommentsLayer {
	private readonly pinsEl: HTMLElement;
	private readonly captureEl: HTMLElement;
	private pop: HTMLElement | null = null;
	/** Undoes what the open popover set up: its outside-click listener, the composer's dot. */
	private popCleanup: (() => void)[] = [];
	/** Sends what is written in the open popover. */
	private send: (() => void) | null = null;
	private refs: NoteRef[] = [];
	private frame = 0;
	private readonly off: (() => void)[] = [];
	active = false;
	/** Called when comment mode turns on or off, for the toolbar button. */
	onMode: (on: boolean) => void = () => {};

	constructor(
		private readonly stage: HTMLElement,
		canvas: HTMLElement,
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: () => TFile | null,
		private readonly openNote: (path: string) => void,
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
		this.captureEl.addEventListener("wheel", (e) => {
			// Let the canvas still scroll and zoom underneath.
			canvas.dispatchEvent(new WheelEvent("wheel", e));
			e.preventDefault();
		}, { passive: false });
	}

	dispose(): void {
		for (const f of this.off) f();
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.closePop();
		this.pinsEl.remove();
		this.captureEl.remove();
	}

	setMode(on: boolean): void {
		if (this.active === on) return;
		this.active = on;
		this.captureEl.toggleClass("is-hidden", !on);
		this.stage.toggleClass("is-commenting", on);
		if (!on && this.pop?.hasClass("is-composer")) this.closePop();
		this.onMode(on);
	}

	/** Reads the comment notes again, after the vault changed. */
	refresh(): void {
		const file = this.file();
		this.refs = file ? designContext(this.app, file, this.editor.doc).comments : [];
		this.schedule();
	}

	/** Open comments on the design, for the toolbar badge. */
	openCount(): number {
		return this.refs.filter((r) => !r.resolved).length;
	}

	/** Shows a comment's thread at its pin. */
	reveal(path: string): void {
		const i = this.refs.findIndex((r) => r.path === path);
		const ref = this.refs[i];
		if (!ref?.layerId || !this.editor.doc.get(ref.layerId)) return this.openNote(path);
		const p = this.screenOf(ref);
		if (p) void this.showThread(ref, i + 1, p);
	}

	private schedule(): void {
		if (this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			this.draw();
		});
	}

	private onPage(id: string): boolean {
		let n = this.editor.doc.get(id);
		while (n?.parent) n = this.editor.doc.get(n.parent);
		return n?.id === this.editor.pageId;
	}

	private screenOf(r: NoteRef): { x: number; y: number } | null {
		const n = r.layerId ? this.editor.doc.get(r.layerId) : undefined;
		if (!n || !r.at || !this.onPage(n.id)) return null;
		const world = apply(this.editor.doc.worldMatrix(n.id), { x: r.at.x * n.width, y: r.at.y * n.height });
		return this.editor.worldToScreen(world);
	}

	private draw(): void {
		this.pinsEl.empty();
		this.refs.forEach((r, i) => {
			if (r.resolved) return;
			const p = this.screenOf(r);
			if (!p) return;
			const pin = this.pinsEl.createEl("button", { cls: "dc-comment-pin", text: String(i + 1), attr: { "aria-label": `Comment ${i + 1}: ${r.title}` } });
			pin.setCssStyles({ left: `${p.x}px`, top: `${p.y}px` });
			pin.addEventListener("pointerdown", (e) => e.stopPropagation());
			pin.addEventListener("click", (e) => {
				e.stopPropagation();
				void this.showThread(r, i + 1, p);
			});
		});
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
		this.compose(layer.id, layer.name, at, screen);
	}

	private popAt(screen: { x: number; y: number }, cls: string): HTMLElement {
		this.closePop();
		const pop = this.stage.createDiv({ cls: `dc-comment-pop ${cls}` });
		const room = this.stage.getBoundingClientRect();
		pop.setCssStyles({ left: `${Math.min(screen.x + 18, room.width - 300)}px`, top: `${Math.max(8, Math.min(screen.y - 12, room.height - 260))}px` });
		pop.addEventListener("pointerdown", (e) => e.stopPropagation());
		pop.addEventListener("keydown", (e) => e.stopPropagation());
		const away = (e: PointerEvent) => {
			if (!pop.contains(e.target as Node)) this.closePop();
		};
		window.setTimeout(() => activeDocument.addEventListener("pointerdown", away, true), 0);
		this.pop = pop;
		// The app's hotkeys catch ⌘↩ and Escape before the text box does; a scope of our own takes them first.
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
	}

	/** A text box to write and send something, with ⌘↩ to send. */
	private writer(parent: HTMLElement, placeholder: string, label: string, send: (text: string) => Promise<void>): HTMLTextAreaElement {
		const input = parent.createEl("textarea", { cls: "dc-comment-input", attr: { placeholder, rows: "3" } });
		const row = parent.createDiv({ cls: "dc-comment-actions" });
		row.createSpan({ cls: "dc-comment-hint", text: "⌘↩" });
		const btn = row.createEl("button", { cls: "mod-cta", text: label });
		const go = () => {
			const text = input.value.trim();
			if (!text) return input.focus();
			btn.disabled = true;
			void send(text).catch((err) => {
				btn.disabled = false;
				new Notice(`Couldn't save the comment: ${err instanceof Error ? err.message : String(err)}`);
			});
		};
		btn.addEventListener("click", go);
		this.send = go;
		return input;
	}

	private compose(layerId: string, layerName: string, at: { x: number; y: number }, screen: { x: number; y: number }): void {
		const pop = this.popAt(screen, "is-composer");
		const dot = this.stage.createDiv({ cls: "dc-comment-pin is-new" });
		dot.setCssStyles({ left: `${screen.x}px`, top: `${screen.y}px` });
		this.popCleanup.push(() => dot.remove());
		pop.createDiv({ cls: "dc-comment-about", text: `On ${layerName}` });
		const input = this.writer(pop, "Add a comment", "Comment", async (text) => {
			const file = this.file();
			if (!file) return;
			await makeComment(this.app, file, this.editor.doc, layerId, at, text);
			this.closePop();
			this.setMode(false);
		});
		input.focus();
	}

	private async showThread(ref: NoteRef, num: number, screen: { x: number; y: number }): Promise<void> {
		const file = this.app.vault.getFileByPath(ref.path);
		if (!file) return;
		const thread = await readComment(this.app, file);
		const pop = this.popAt(screen, "is-thread");
		const head = pop.createDiv({ cls: "dc-comment-head" });
		head.createSpan({ cls: "dc-comment-num", text: String(num) });
		head.createSpan({ cls: "dc-comment-about", text: ref.layerName ? `On ${ref.layerName}` : ref.title });
		const tools = head.createDiv({ cls: "dc-comment-tools" });
		const tool = (icon: string, label: string, run: () => void) => {
			const b = tools.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", run);
		};
		tool(ref.resolved ? "rotate-ccw" : "check", ref.resolved ? "Reopen" : "Resolve", () => {
			void setResolved(this.app, file, !ref.resolved).then(() => this.closePop());
		});
		tool("file-text", "Open the note", () => {
			this.closePop();
			this.openNote(ref.path);
		});
		const list = pop.createDiv({ cls: "dc-comment-thread" });
		const entry = (when: string, text: string) => {
			const e = list.createDiv({ cls: "dc-comment-entry" });
			if (when) e.createDiv({ cls: "dc-comment-when", text: when });
			e.createDiv({ cls: "dc-comment-text", text });
		};
		const created = ref.created ? window.moment(ref.created).format("D MMM, HH:mm") : "";
		entry(created, thread.text || "(empty)");
		for (const r of thread.replies) {
			const m = window.moment(r.date, ["YYYY-MM-DD HH:mm", "YYYY-MM-DD"], true);
			entry(m.isValid() ? m.format(r.date.length > 10 ? "D MMM, HH:mm" : "D MMM") : r.date, r.text);
		}
		this.writer(pop, "Reply", "Reply", async (text) => {
			await replyToComment(this.app, file, text);
			await this.showThread(ref, num, screen);
		});
	}
}
