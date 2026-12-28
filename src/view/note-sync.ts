import { App, TFile, debounce } from "obsidian";
import type { Editor } from "../engine/editor";
import type { DNode, TextFrom } from "../engine/types";
import { copyRange, plainText, propertyText, replaceCopy, splitLinkText, type NoteBlock, type NoteHeading } from "../engine/note-text";

/**
 * Text layers whose words live in a note, kept the same both ways: change
 * the note and the layer follows; change the layer on the canvas (or let an
 * agent change it) and the words go back into the note. The layer keeps the
 * last words it had, so it still reads right when the note is missing.
 */
export class NoteTextSync {
	private running = false;
	private again = false;
	/** The words each layer and its note last agreed on: a layer that differs from this was edited on the canvas. */
	private agreed = new Map<string, string>();
	/** Layers whose part of the note has links or formatting, which typing on the canvas would lose. */
	private rich = new Set<string>();
	readonly schedule = debounce(() => void this.run(), 250, true);

	constructor(
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: () => TFile | null,
	) {}

	/** Records that a layer and its note hold the same words now, so neither overwrites the other. */
	agree(id: string, from: TextFrom, text: string): void {
		this.agreed.set(agreeKey(id, from), text);
	}

	/**
	 * Writes several layers' words into one note at once: properties into the
	 * frontmatter, the rest into their sections and blocks, last first so the
	 * earlier places keep their offsets.
	 */
	async pushToNote(note: TFile, items: { from: TextFrom; text: string }[]): Promise<void> {
		const props = items.filter((i) => i.from.property);
		const rest = items.filter((i) => !i.from.property);
		if (rest.length) {
			const { headings, blocks } = this.parts(note);
			await this.app.vault.process(note, (content) => {
				const places = rest
					.map((i) => ({ i, sub: splitLinkText(i.from.link).subpath }))
					.filter((x) => fits(content, headings, blocks, x.sub))
					.map((x) => ({ ...x, r: copyRange(content, headings, blocks, x.sub) }))
					.filter((x): x is typeof x & { r: { start: number; end: number } } => !!x.r)
					.sort((a, b) => b.r.start - a.r.start);
				let out = content;
				for (const x of places) out = replaceCopy(out, headings, blocks, x.sub, x.i.text) ?? out;
				return out;
			});
		}
		if (props.length)
			await this.app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => {
				for (const p of props) fm[p.from.property!] = p.text;
			});
	}

	/** Forgets what was agreed, after the design is read from disk: the notes win again. */
	reset(): void {
		this.agreed.clear();
	}

	/** The note a layer's words come from, when it resolves. */
	sourceOf(from: TextFrom): TFile | null {
		const here = this.file()?.path ?? "";
		const { path } = splitLinkText(from.link);
		const f = path ? this.app.metadataCache.getFirstLinkpathDest(path, here) : null;
		return f?.extension === "md" ? f : null;
	}

	private parts(note: TFile): { headings: NoteHeading[]; blocks: NoteBlock[] } {
		const cache = this.app.metadataCache.getFileCache(note);
		return {
			headings: (cache?.headings ?? []).map((h) => ({ heading: h.heading, level: h.level, start: h.position.start.offset, end: h.position.end.offset })),
			blocks: Object.values(cache?.blocks ?? {}).map((b) => ({ id: b.id, start: b.position.start.offset, end: b.position.end.offset })),
		};
	}

	/** The words a source gives now, or null when it can't be read. */
	async textFor(from: TextFrom): Promise<string | null> {
		const note = this.sourceOf(from);
		if (!note) return null;
		if (from.property) return propertyText(this.app.metadataCache.getFileCache(note)?.frontmatter?.[from.property]);
		const content = await this.app.vault.cachedRead(note);
		const { headings, blocks } = this.parts(note);
		const r = copyRange(content, headings, blocks, splitLinkText(from.link).subpath);
		return r ? plainText(content.slice(r.start, r.end)) : null;
	}

	/** Whether a layer's words have links or formatting in their note. */
	isRich(id: string): boolean {
		return this.rich.has(id);
	}

	private async formatted(from: TextFrom): Promise<boolean> {
		const note = from.property ? null : this.sourceOf(from);
		if (!note) return false;
		const content = await this.app.vault.cachedRead(note);
		const { headings, blocks } = this.parts(note);
		const r = copyRange(content, headings, blocks, splitLinkText(from.link).subpath);
		const raw = r ? content.slice(r.start, r.end) : "";
		return !!r && plainText(raw) !== raw.trim();
	}

	/** Puts a layer's words into its note. False when the note, or its heading or block, isn't there. */
	private async writeBack(from: TextFrom, text: string): Promise<boolean> {
		const note = this.sourceOf(from);
		if (!note) return false;
		if (from.property) {
			const key = from.property;
			await this.app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => {
				fm[key] = text;
			});
			return true;
		}
		const { headings, blocks } = this.parts(note);
		const subpath = splitLinkText(from.link).subpath;
		let done = false;
		await this.app.vault.process(note, (content) => {
			// Obsidian's cache can lag an edit made a moment ago: write only when its offsets still fit
			// this content. Otherwise the next run tries again, once the cache has caught up.
			if (!fits(content, headings, blocks, subpath)) return content;
			const next = replaceCopy(content, headings, blocks, subpath, text);
			if (next === null) return content;
			done = true;
			return next;
		});
		return done;
	}

	/** True when some text layer in the design takes its words from this note. */
	uses(note: TFile): boolean {
		for (const n of this.editor.doc.nodes.values()) if (n.textFrom && this.sourceOf(n.textFrom)?.path === note.path) return true;
		return false;
	}

	/**
	 * Brings layers and notes into agreement. A layer edited since they last
	 * agreed sends its words to the note; otherwise the note's words come to
	 * the layer, as one undo step when anything changed.
	 */
	async run(): Promise<void> {
		if (this.running) {
			this.again = true;
			return;
		}
		this.running = true;
		try {
			const layers = [...this.editor.doc.nodes.values()].filter((n): n is DNode & { textFrom: TextFrom } => n.type === "text" && !!n.textFrom);
			const live = new Set(layers.map((n) => n.id));
			for (const key of [...this.agreed.keys()]) if (!live.has(key.split("|")[0])) this.agreed.delete(key);
			const toLayers: [string, string][] = [];
			for (const n of layers) {
				const key = agreeKey(n.id, n.textFrom);
				const agreed = this.agreed.get(key);
				if (agreed !== undefined && n.text !== agreed) {
					// Edited on the canvas: the note takes the new words.
					const words = n.text ?? "";
					if (await this.writeBack(n.textFrom, words)) this.agreed.set(key, words);
					continue;
				}
				const t = await this.textFor(n.textFrom);
				if (t === null) continue;
				this.agreed.set(key, t);
				if (await this.formatted(n.textFrom)) this.rich.add(n.id);
				else this.rich.delete(n.id);
				if (t !== n.text) toLayers.push([n.id, t]);
			}
			const still = toLayers.filter(([id]) => this.editor.doc.get(id)?.textFrom);
			if (still.length) this.editor.transact("Update text from notes", (tx) => still.forEach(([id, text]) => tx.update(id, { text })), "note-text");
		} finally {
			this.running = false;
			if (this.again) {
				this.again = false;
				this.schedule();
			}
		}
	}
}

/** Whether cached headings and blocks still sit where they say in this content. */
function fits(content: string, headings: NoteHeading[], blocks: NoteBlock[], subpath: string): boolean {
	if (!subpath) return true;
	if (subpath.startsWith("^")) return blocks.some((b) => b.id === subpath.slice(1) && content.slice(b.start, b.end).includes(`^${b.id}`));
	return headings.every((h) => content.slice(h.start, h.end).includes(h.heading));
}

const agreeKey = (id: string, from: TextFrom) => `${id}|${from.link}|${from.property ?? ""}`;
