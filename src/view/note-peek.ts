import { App, TFile, setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { plainWords } from "../engine/comment-text";
import { designContext, readNotePart } from "../notes-context";

const WAIT_MS = 220;
/** Notes shown before the rest are only counted. */
const MOST = 3;
const WORDS = 150;

/** Resting on the note mark beside a frame's name shows the start of the notes behind it. */
export class NotePeek {
	private el: HTMLElement | null = null;
	private timer = 0;
	private on: string | null = null;

	constructor(private readonly app: App, private readonly stage: HTMLElement, private readonly editor: Editor, private readonly file: () => TFile | null) {}

	/** Follows the mark under the pointer. */
	update(): void {
		const key = this.editor.hoverFrameMark;
		if (key === this.on) return;
		this.hide();
		this.on = key;
		if (key) this.timer = window.setTimeout(() => void this.show(key), WAIT_MS);
	}

	hide(): void {
		window.clearTimeout(this.timer);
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
		const el = (this.el = this.stage.createDiv({ cls: "dc-note-peek", attr: { "aria-hidden": "true" } }));
		refs.slice(0, MOST).forEach((r, i) => {
			const row = el.createDiv({ cls: "dc-note-peek-row" });
			setIcon(row.createSpan({ cls: "dc-note-peek-icon" }), kind === "decisions" ? "scale" : "file-text");
			const text = row.createDiv({ cls: "dc-note-peek-text" });
			text.createDiv({ cls: "dc-note-peek-title", text: r.subpath ? `${r.title} › ${r.subpath.replace(/^\^/, "")}` : r.title });
			// A note often opens with its own name.
			const own = words[i].startsWith(r.title) ? words[i].slice(r.title.length).trim() : words[i];
			if (own) text.createDiv({ cls: "dc-note-peek-words", text: own.length > WORDS ? `${own.slice(0, WORDS).trimEnd()}…` : own });
		});
		const more = refs.length - MOST;
		el.createDiv({ cls: "dc-note-peek-foot", text: !refs.length ? "Layers here link outside your notes" : more > 0 ? `${more} more. Click to see them all` : "Click to open Notes" });
		const x = Math.max(8, Math.min(at.x, this.stage.clientWidth - el.offsetWidth - 8));
		const below = at.y + at.height + 6;
		el.setCssStyles({ left: `${x}px`, top: `${below + el.offsetHeight > this.stage.clientHeight - 8 ? Math.max(8, at.y - el.offsetHeight - 6) : below}px` });
	}
}
