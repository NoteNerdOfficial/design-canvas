import { App, TFile, debounce } from "obsidian";
import type { Editor } from "../engine/editor";
import type { DNode, TextFrom } from "../engine/types";
import { plainText, propertyText, splitLinkText } from "../engine/note-text";
import { readNotePart } from "../notes-context";

/**
 * Text layers that take their words from a note: the copy is written and
 * edited in notes, and every design that uses it follows. The layer keeps
 * the last words it was given, so it still reads right when the note is
 * missing or the design is opened somewhere without it.
 */
export class NoteTextSync {
	private running = false;
	private again = false;
	readonly schedule = debounce(() => void this.run(), 250, true);

	constructor(
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: () => TFile | null,
	) {}

	/** The note a layer's words come from, when it resolves. */
	sourceOf(from: TextFrom): TFile | null {
		const here = this.file()?.path ?? "";
		const { path } = splitLinkText(from.link);
		const f = path ? this.app.metadataCache.getFirstLinkpathDest(path, here) : null;
		return f?.extension === "md" ? f : null;
	}

	/** The words a source gives now, or null when it can't be read. */
	async textFor(from: TextFrom): Promise<string | null> {
		const note = this.sourceOf(from);
		if (!note) return null;
		if (from.property) return propertyText(this.app.metadataCache.getFileCache(note)?.frontmatter?.[from.property]);
		const part = await readNotePart(this.app, note.path, splitLinkText(from.link).subpath);
		return part === null ? null : plainText(part);
	}

	/** True when some text layer in the design takes its words from this note. */
	uses(note: TFile): boolean {
		for (const n of this.editor.doc.nodes.values()) if (n.textFrom && this.sourceOf(n.textFrom)?.path === note.path) return true;
		return false;
	}

	/** Brings every linked text layer up to date with its note, as one undo step when anything changed. */
	async run(): Promise<void> {
		if (this.running) {
			this.again = true;
			return;
		}
		this.running = true;
		try {
			const layers = [...this.editor.doc.nodes.values()].filter((n): n is DNode & { textFrom: TextFrom } => n.type === "text" && !!n.textFrom);
			const changes: [string, string][] = [];
			for (const n of layers) {
				const t = await this.textFor(n.textFrom);
				if (t !== null && t !== n.text) changes.push([n.id, t]);
			}
			// Edited meanwhile: only layers still linked to the same source take the new words.
			const live = changes.filter(([id]) => this.editor.doc.get(id)?.textFrom);
			if (live.length) this.editor.transact("Update text from notes", (tx) => live.forEach(([id, text]) => tx.update(id, { text })), "note-text");
		} finally {
			this.running = false;
			if (this.again) {
				this.again = false;
				this.schedule();
			}
		}
	}
}
