import { type App, Notice, type TFile, normalizePath } from "obsidian";
import type { Editor } from "../engine/editor";
import { partOf, pieceOf } from "../engine/flow";
import { putPiece } from "../engine/flow-kit";
import { renameSection, sheetSections } from "../engine/flow-sheets";
import { type AnnotationNote, cardsNote, headingText, isCard, partSource, renameHeading, sheetNote } from "../engine/flow-notes";
import type { Point } from "../engine/geometry";
import { splitLinkText } from "../engine/note-text";
import type { TextFrom } from "../engine/types";
import type { NoteTextSync } from "./note-sync";
import { availablePath } from "./notes";
import { makeFolder, noticeWith } from "./save-files";

/** The folder beside a design that its annotations are saved in. */
export const ANNOTATIONS = "Annotations";

/**
 * Sheets and annotations as notes: saved beside the design, then kept the
 * same both ways, since each text layer takes its words from its part of
 * the note.
 */
export class FlowNotes {
	constructor(
		private readonly app: App,
		private readonly ed: Editor,
		private readonly sync: NoteTextSync,
		private readonly design: () => TFile | null,
	) {}

	/** The note a piece was saved as, if it is still there. */
	noteOf(piece: string): TFile | null {
		const n = this.ed.doc.get(piece);
		const words = n && this.ed.doc.descendants(n.id).find((x) => x.textFrom);
		return words?.textFrom ? this.sync.sourceOf(words.textFrom) : null;
	}

	/** Where a piece's words are kept: its note, and the heading when the note holds several. */
	placeOf(piece: string): { file: string; subpath?: string } | null {
		const file = this.noteOf(piece);
		if (!file) return null;
		const words = this.ed.doc.get(piece)?.kit?.kind === "sheet" ? undefined : this.ed.doc.descendants(piece).find((x) => x.textFrom)?.textFrom;
		const part = words ? splitLinkText(words.link).subpath : "";
		return { file: file.path, ...(part ? { subpath: `#${part}` } : {}) };
	}

	/** The pieces in a selection that can be saved as notes and aren't yet. */
	unsaved(ids: string[]): { sheets: string[]; cards: string[] } {
		const { doc } = this.ed;
		const pieces = [...new Set(ids.map((id) => pieceOf(doc, id)?.id))].filter((id): id is string => !!id && !this.noteOf(id));
		return { sheets: pieces.filter((id) => doc.get(id)?.kit?.kind === "sheet"), cards: pieces.filter((id) => isCard(doc.get(id)?.kit?.kind)) };
	}

	/** Saves what is selected: a note for each sheet, and one for the cards together. */
	async save(ids: string[]): Promise<TFile[]> {
		const design = this.design();
		if (!design) return [];
		const { sheets, cards } = this.unsaved(ids);
		const { doc } = this.ed;
		const place = (id: string) => doc.worldBounds(id);
		const inOrder = [...cards].sort((a, b) => place(a).y - place(b).y || place(a).x - place(b).x);
		const notes = [...sheets.map((id) => sheetNote(doc, id)), cardsNote(doc, inOrder, design.basename)].filter((n): n is AnnotationNote => !!n);
		const made: { note: AnnotationNote; file: TFile }[] = [];
		try {
			const folder = notes.length ? await makeFolder(this.app, normalizePath(`${design.parent?.path ?? ""}/${ANNOTATIONS}`)) : null;
			for (const note of notes) {
				const file = await this.app.vault.create(normalizePath(availablePath(this.app, folder?.path ?? "", note.name.replace(/[\\/:*?"<>|]/g, "-"), "md")), note.body);
				await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
					Object.assign(fm, note.properties);
					fm.design = `[[${this.app.metadataCache.fileToLinktext(design, file.path, false)}]]`;
				});
				made.push({ note, file });
			}
		} catch (err) {
			new Notice(`Couldn't save the note: ${err instanceof Error ? err.message : String(err)}`);
		}
		if (!made.length) return [];
		// The words as they are now: some may have been typed while the notes were being written.
		this.ed.transact(made.length > 1 ? "Save as notes" : "Save as a note", (tx) => {
			for (const { note, file } of made) {
				const link = this.app.metadataCache.fileToLinktext(file, design.path, true);
				for (const p of note.parts) {
					if (!doc.get(p.id)) continue;
					const from = partSource(link, p);
					this.sync.agree(p.id, from, p.text);
					tx.update(p.id, { textFrom: from });
				}
			}
		});
		this.say(made.map((m) => m.file));
		return made.map((m) => m.file);
	}

	private say(files: TFile[]): void {
		if (files.length > 1) new Notice(`Saved ${files.length} notes in ${files[0].parent?.path ?? "the vault"}.`);
		else noticeWith(`Saved as ${files[0].path}.`, "Open it", () => this.open(files[0]));
	}

	open(file: TFile, part = ""): void {
		void this.app.workspace.openLinkText(`${file.path}${part ? `#${part}` : ""}`, this.design()?.path ?? "", "split");
	}

	/** Stops a piece following its note. The words stay on the canvas, and the note is left as it is. */
	unlink(piece: string): void {
		const { doc } = this.ed;
		this.ed.transact("Stop following the note", (tx) => {
			for (const n of doc.descendants(piece)) if (n.textFrom) tx.mutate(n.id, (x) => delete x.textFrom);
		});
	}

	/** Renames a section in sheets and in the notes they follow. */
	async renameSection(sheets: string[], from: string, to: string): Promise<void> {
		const { doc } = this.ed;
		const name = headingText(to);
		if (!name || name === from) return;
		const links = sheets.flatMap((id) => sheetSections(doc, id).filter((s) => s.heading === from).map((s) => ({ id: s.wordsId, from: doc.get(s.wordsId)?.textFrom })));
		renameSection(this.ed, sheets, from, name);
		for (const l of links) {
			const file = l.from && this.sync.sourceOf(l.from);
			if (!l.from || !file) continue;
			const { path, subpath } = splitLinkText(l.from.link);
			let done = false;
			await this.app.vault.process(file, (text) => {
				const next = renameHeading(text, subpath, name);
				done = next !== null;
				return next ?? text;
			});
			if (done) this.follow(l.id, { link: `${path}#${name}` });
		}
	}

	/** Gives sections added to a sheet since it was saved a heading in its note. */
	async addMissing(sheets: string[]): Promise<void> {
		const { doc } = this.ed;
		for (const id of sheets) {
			const file = this.noteOf(id);
			const link = doc.descendants(id).find((n) => n.textFrom)?.textFrom?.link;
			if (!file || !link) continue;
			for (const s of sheetSections(doc, id)) {
				const layer = doc.get(s.wordsId);
				if (!layer || layer.textFrom) continue;
				const heading = headingText(s.heading);
				await this.app.vault.process(file, (text) => `${text.trimEnd()}\n\n## ${heading}\n${s.text.trim() ? `\n${s.text.trim()}\n` : ""}`);
				this.follow(s.wordsId, { link: `${splitLinkText(link).path}#${heading}` });
			}
		}
	}

	private follow(id: string, from: TextFrom): void {
		const n = this.ed.doc.get(id);
		if (!n) return;
		this.sync.agree(id, from, n.text ?? "");
		this.ed.updateNodes([id], (x) => (x.textFrom = from), undefined, "Follow the note");
	}

	/** A card that shows a note, or a part of it. */
	async card(from: TextFrom, at: Point): Promise<void> {
		const ed = this.ed;
		const text = (await this.sync.textFor(from)) ?? "";
		ed.transact("Add a note", (tx) => {
			const root = putPiece(ed, tx, "note", { at, text });
			const body = partOf(ed.doc, root.id, "body");
			if (body) {
				this.sync.agree(body.id, from, text);
				tx.update(body.id, { textFrom: from });
			}
			ed.selection = [root.id];
		});
	}
}
