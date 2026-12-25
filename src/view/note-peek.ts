import { App, Keymap, TFile, setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { plainWords } from "../engine/comment-text";
import { type NoteRef, designContext, readNotePart } from "../notes-context";

const WAIT_MS = 220;
/** Time to get from the mark onto the popup before it goes. */
const LEAVE_MS = 350;
/** Notes shown before the rest are only counted. */
const MOST = 3;
const WORDS = 150;

/** Resting on the note mark beside a frame's name shows the start of the notes behind it, which open from there. */
export class NotePeek {
	private el: HTMLElement | null = null;
	private timer = 0;
	private leaving = 0;
	private on: string | null = null;

	constructor(private readonly app: App, private readonly stage: HTMLElement, private readonly editor: Editor, private readonly file: () => TFile | null, private readonly open: (ref: NoteRef, beside: boolean) => void) {}

	/** Follows the mark under the pointer. */
	update(): void {
		const key = this.editor.hoverFrameMark;
		if (!key) return this.leave();
		this.stay();
		if (key === this.on) return;
		// One already open stays until the next is ready.
		window.clearTimeout(this.timer);
		this.on = key;
		this.timer = window.setTimeout(() => void this.show(key), WAIT_MS);
	}

	/** Goes shortly, unless the pointer reaches the popup or comes back. */
	leave(): void {
		if (!this.on || this.leaving) return;
		if (!this.el) return this.hide();
		this.leaving = window.setTimeout(() => this.hide(), LEAVE_MS);
	}

	private stay(): void {
		window.clearTimeout(this.leaving);
		this.leaving = 0;
	}

	hide(): void {
		window.clearTimeout(this.timer);
		this.stay();
		this.on = null;
		this.el?.remove();
		this.el = null;
	}

	private async show(key: string): Promise<void> {
		const [frame, kind] = key.split("|");
		const file = this.file();
		if (!file || !this.editor.doc.get(frame)) return;
		const ctx = designContext(this.app, file, this.editor.doc, frame);
		const refs = kind === "decisions" ? ctx.decisions.filter((r) => r.frameId === frame) : ctx.fromLayers;
		const words = await Promise.all(refs.slice(0, MOST).map(async (r) => plainWords(((await readNotePart(this.app, r.path, r.subpath)) ?? "").replace(/^---\n[\s\S]*?\n---\n?/, ""))));
		const at = this.editor.frameMarks.get(key);
		// The pointer may have moved on while the notes were read.
		if (this.on !== key || !at || !this.stage.isConnected) return;
		this.el?.remove();
		const el = (this.el = this.stage.createDiv({ cls: "dc-note-peek" }));
		el.addEventListener("pointerenter", () => this.stay());
		el.addEventListener("pointerleave", () => this.leave());
		// The canvas under it isn't clicked too.
		el.addEventListener("pointerdown", (e) => e.stopPropagation());
		refs.slice(0, MOST).forEach((r, i) => {
			const row = el.createEl("button", { cls: "dc-note-peek-row", attr: { "aria-label": `Open ${r.title}` } });
			row.addEventListener("click", (e) => {
				this.hide();
				this.open(r, !!Keymap.isModEvent(e));
			});
			setIcon(row.createSpan({ cls: "dc-note-peek-icon" }), kind === "decisions" ? "scale" : "file-text");
			const text = row.createDiv({ cls: "dc-note-peek-text" });
			text.createDiv({ cls: "dc-note-peek-title", text: r.subpath ? `${r.title} › ${r.subpath.replace(/^\^/, "")}` : r.title });
			// A note often opens with its own name.
			const own = words[i].startsWith(r.title) ? words[i].slice(r.title.length).trim() : words[i];
			if (own) text.createDiv({ cls: "dc-note-peek-words", text: own.length > WORDS ? `${own.slice(0, WORDS).trimEnd()}…` : own });
		});
		const more = refs.length - MOST;
		if (!refs.length) el.createDiv({ cls: "dc-note-peek-none", text: "Layers here link outside your notes" });
		if (more > 0) el.createDiv({ cls: "dc-note-peek-none", text: `${more} more` });
		const x = Math.max(8, Math.min(at.x, this.stage.clientWidth - el.offsetWidth - 8));
		const below = at.y + at.height + 6;
		el.setCssStyles({ left: `${x}px`, top: `${below + el.offsetHeight > this.stage.clientHeight - 8 ? Math.max(8, at.y - el.offsetHeight - 6) : below}px` });
	}
}
