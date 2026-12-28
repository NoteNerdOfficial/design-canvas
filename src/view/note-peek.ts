import { App, Keymap, TFile, setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { plainWords } from "../engine/comment-text";
import { type NoteTarget, noteTargets } from "../engine/frame-links";
import { linkTitle } from "../engine/references";
import { designContext, linkEnd, readNotePart } from "../notes-context";

/** A note in the popup: where it is, or the link to follow when it is a web page. */
export type PeekNote = Pick<NoteTarget, "path" | "subpath" | "link" | "saved">;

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

	constructor(private readonly app: App, private readonly stage: HTMLElement, private readonly editor: Editor, private readonly file: () => TFile | null, private readonly open: (note: PeekNote, beside: boolean) => void, private readonly openTab: (layer: string) => void) {}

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

	/** A click on a mark: its note, or the list straight away when it has several. */
	click(key: string, beside: boolean): void {
		const notes = this.notes(key);
		if (notes.length === 1) {
			this.hide();
			return this.open(notes[0], beside);
		}
		if (this.on === key && this.el) return;
		window.clearTimeout(this.timer);
		this.stay();
		this.on = key;
		void this.show(key);
	}

	private notes(key: string): PeekNote[] {
		const [id, kind] = key.split("|");
		const file = this.file();
		const { doc } = this.editor;
		if (!file || !doc.get(id)) return [];
		if (kind === "links") return noteTargets(doc, [id], (l) => linkEnd(this.app, l, file.path));
		return designContext(this.app, file, doc, id).decisions.filter((r) => r.frameId === id).map((r) => ({ path: r.path, subpath: "", link: r.path, saved: false }));
	}

	/** How a note begins, without its headings, which run together on one line. */
	private async begins(n: PeekNote): Promise<string> {
		const text = n.path ? ((await readNotePart(this.app, n.path, n.subpath)) ?? "").replace(/^---\n[\s\S]*?\n---\n?/, "") : "";
		return plainWords(text.replace(/^#{1,6}\s.*$/gm, "")) || plainWords(text);
	}

	private async show(key: string): Promise<void> {
		const [id, kind] = key.split("|");
		const refs = this.notes(key);
		if (!refs.length) return;
		const words = await Promise.all(refs.slice(0, MOST).map((r) => this.begins(r)));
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
			const title = r.path ? (r.path.split("/").pop() ?? r.path).replace(/\.md$/, "") : linkTitle(r.link);
			const row = el.createEl("button", { cls: "dc-note-peek-row", attr: { "aria-label": `Open ${title}` } });
			row.addEventListener("click", (e) => {
				this.hide();
				this.open(r, !!Keymap.isModEvent(e));
			});
			setIcon(row.createSpan({ cls: "dc-note-peek-icon" }), !r.path ? "globe" : kind === "decisions" ? "scale" : "file-text");
			const text = row.createDiv({ cls: "dc-note-peek-text" });
			text.createDiv({ cls: "dc-note-peek-title", text: r.subpath ? `${title} › ${r.subpath.replace(/^\^/, "")}` : title });
			// A note often opens with its own name.
			const own = words[i].startsWith(title) ? words[i].slice(title.length).trim() : words[i];
			if (own) text.createDiv({ cls: "dc-note-peek-words", text: own.length > WORDS ? `${own.slice(0, WORDS).trimEnd()}…` : own });
		});
		const more = refs.length - MOST;
		if (more > 0) {
			const row = el.createEl("button", { cls: "dc-note-peek-more", text: `${more} more in the Notes tab` });
			row.addEventListener("click", () => {
				this.hide();
				this.openTab(id);
			});
		}
		const x = Math.max(8, Math.min(at.x, this.stage.clientWidth - el.offsetWidth - 8));
		const below = at.y + at.height + 6;
		el.setCssStyles({ left: `${x}px`, top: `${below + el.offsetHeight > this.stage.clientHeight - 8 ? Math.max(8, at.y - el.offsetHeight - 6) : below}px` });
	}
}
