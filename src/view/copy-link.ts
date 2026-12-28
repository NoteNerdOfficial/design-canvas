import { App, FuzzyMatch, FuzzySuggestModal, Modal, Notice, Setting, TFile, setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import type { DNode, TextFrom } from "../engine/types";
import { copyRange, plainText, propertyText, splitLinkText } from "../engine/note-text";
import { describeFrom, matchPart, sameFrom } from "../engine/copy-match";
export { describeFrom };
import type { NoteTextSync } from "./note-sync";
import { dropdown } from "./popover";

/**
 * Linking a design's text to the copy in a note, by choosing rather than
 * typing: a note's parts (its headings, blocks and properties) listed with
 * their words, for one text layer, or as a table for every text in a frame.
 */

export interface CopyPart {
	from: TextFrom;
	kind: "heading" | "block" | "property";
	/** "Hero", "^tagline", "price". */
	label: string;
	/** The words it holds now. */
	words: string;
	level?: number;
}

/** The parts of a note a text layer can take its words from, in the order they appear. */
export async function noteParts(app: App, note: TFile, sourcePath: string): Promise<CopyPart[]> {
	const link = app.metadataCache.fileToLinktext(note, sourcePath, true);
	const cache = app.metadataCache.getFileCache(note);
	const content = await app.vault.cachedRead(note);
	const headings = (cache?.headings ?? []).map((h) => ({ heading: h.heading, level: h.level, start: h.position.start.offset, end: h.position.end.offset }));
	const blocks = Object.values(cache?.blocks ?? {}).map((b) => ({ id: b.id, start: b.position.start.offset, end: b.position.end.offset }));
	const words = (sub: string) => {
		const r = copyRange(content, headings, blocks, sub);
		return r ? plainText(content.slice(r.start, r.end)) : "";
	};
	const out: CopyPart[] = [];
	for (const [k, v] of Object.entries(cache?.frontmatter ?? {})) {
		const t = propertyText(v);
		if (k === "position" || t === null) continue;
		out.push({ from: { link, property: k }, kind: "property", label: k, words: t });
	}
	const ordered = [...headings.map((h) => ({ at: h.start, part: { from: { link: `${link}#${h.heading}` }, kind: "heading" as const, label: h.heading, words: words(h.heading), level: h.level } })), ...blocks.map((b) => ({ at: b.start, part: { from: { link: `${link}#^${b.id}` }, kind: "block" as const, label: `^${b.id}`, words: words(`^${b.id}`) } }))];
	ordered.sort((a, b) => a.at - b.at);
	return [...out, ...ordered.map((o) => o.part)];
}

class NotePicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly done: (f: TFile) => void, placeholder: string) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): TFile[] {
		return this.app.vault.getMarkdownFiles().sort((a, b) => b.stat.mtime - a.stat.mtime);
	}
	getItemText(f: TFile): string {
		return f.path.replace(/\.md$/, "");
	}
	onChooseItem(f: TFile): void {
		this.done(f);
	}
}

type PartItem = CopyPart | "other";

class PartPicker extends FuzzySuggestModal<PartItem> {
	constructor(app: App, private readonly note: TFile, private readonly parts: CopyPart[], private readonly done: (p: PartItem) => void) {
		super(app);
		this.setPlaceholder(`Choose the copy in ${note.basename}`);
		this.emptyStateText = "No headings, blocks or properties in that note.";
	}
	getItems(): PartItem[] {
		return [...this.parts, "other"];
	}
	getItemText(p: PartItem): string {
		return p === "other" ? "Another note…" : `${p.label} ${p.words}`;
	}
	renderSuggestion(m: FuzzyMatch<PartItem>, el: HTMLElement): void {
		const p = m.item;
		el.addClass("dc-copy-part");
		if (p === "other") {
			el.createDiv({ cls: "dc-copy-part-title", text: "Another note…" });
			return;
		}
		const head = el.createDiv({ cls: "dc-copy-part-title" });
		setIcon(head.createSpan({ cls: "dc-copy-part-icon" }), p.kind === "property" ? "list" : p.kind === "block" ? "square-asterisk" : "heading");
		head.createSpan({ text: p.label });
		el.createDiv({ cls: "dc-copy-part-words", text: p.words || "(empty)" });
	}
	onChooseItem(p: PartItem): void {
		this.done(p);
	}
}

/** Lets the user choose the note and the part of it a text layer takes its words from. */
export function chooseCopy(app: App, sourcePath: string, current: TextFrom | undefined, done: (from: TextFrom) => void): void {
	const parts = (note: TFile) =>
		void noteParts(app, note, sourcePath).then((ps) =>
			new PartPicker(app, note, ps, (p) => {
				if (p === "other") pickNote();
				else done(p.from);
			}).open(),
		);
	const pickNote = () => new NotePicker(app, parts, "Choose the note that holds the copy").open();
	const note = current ? app.metadataCache.getFirstLinkpathDest(splitLinkText(current.link).path, sourcePath) : null;
	if (note) parts(note);
	else pickNote();
}

/** Text layers inside a layer, in reading order (top to bottom, then left to right). */
function textsIn(ed: Editor, id: string): DNode[] {
	const out: DNode[] = [];
	const walk = (nid: string) => {
		const n = ed.doc.get(nid);
		if (!n) return;
		if (n.type === "text") out.push(n);
		n.children.forEach(walk);
	};
	walk(id);
	const pos = (n: DNode) => ed.doc.worldBounds(n.id);
	return out.sort((a, b) => pos(a).y - pos(b).y || pos(a).x - pos(b).x);
}

/** Opens the table that links every text in a frame to a note, after asking for the note. */
export function linkFrameText(app: App, ed: Editor, sync: NoteTextSync, design: TFile, frameId: string): void {
	const texts = textsIn(ed, frameId);
	if (!texts.length) return void new Notice("There's no text in that frame to link.");
	const linked = texts.find((t) => t.textFrom)?.textFrom;
	const current = linked ? app.metadataCache.getFirstLinkpathDest(splitLinkText(linked.link).path, design.path) : null;
	const open = (note: TFile) => void noteParts(app, note, design.path).then((parts) => new LinkTextModal(app, ed, sync, design, frameId, note, parts, texts).open());
	if (current) open(current);
	else new NotePicker(app, open, "Choose the note that holds the copy for this frame").open();
}

const NONE = "";
const NEW = "\u0000new";

/** One row per text layer, each with the part of the note it takes its words from. */
class LinkTextModal extends Modal {
	private choice = new Map<string, string>();
	private fromDesign = false;

	constructor(
		app: App,
		private readonly ed: Editor,
		private readonly sync: NoteTextSync,
		private readonly design: TFile,
		private readonly frameId: string,
		private readonly note: TFile,
		private readonly parts: CopyPart[],
		private readonly texts: DNode[],
	) {
		super(app);
		for (const t of texts) {
			const own = parts.find((p) => sameFrom(t.textFrom, p.from));
			const match = own ?? matchPart(parts, t.name);
			this.choice.set(t.id, match ? key(match.from) : NONE);
		}
	}

	onOpen(): void {
		this.modalEl.addClass("dc-link-text-modal");
		this.setTitle(`Link text in “${this.ed.doc.get(this.frameId)?.name ?? "frame"}”`);
		this.render();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		const head = contentEl.createDiv({ cls: "dc-link-text-note" });
		setIcon(head.createSpan({ cls: "dc-link-text-note-icon" }), "file-text");
		head.createSpan({ text: this.note.basename });
		const change = head.createEl("button", { cls: "clickable-icon dc-link-text-change", text: "Change note" });
		change.addEventListener("click", () => {
			this.close();
			new NotePicker(this.app, (f) => void noteParts(this.app, f, this.design.path).then((ps) => new LinkTextModal(this.app, this.ed, this.sync, this.design, this.frameId, f, ps, this.texts).open()), "Choose the note that holds the copy for this frame").open();
		});

		const source = new Setting(contentEl)
			.setName("Words come from")
			.setDesc(this.fromDesign ? "Each layer's words are written into the note. After that, a change in either updates the other." : "Each layer takes the note's words. After that, a change in either updates the other.");
		dropdown<"note" | "design">(
			source.controlEl,
			[
				{ value: "note", label: "The note" },
				{ value: "design", label: "The design" },
			],
			(v) => {
				this.fromDesign = v === "design";
				this.render();
			},
			{ title: "Words come from", cls: "dc-link-text-source" },
		).set(this.fromDesign ? "design" : "note");

		const table = contentEl.createDiv({ cls: "dc-link-text-rows" });
		for (const t of this.texts) {
			const row = table.createDiv({ cls: "dc-link-text-row" });
			const left = row.createDiv({ cls: "dc-link-text-layer" });
			left.createDiv({ cls: "dc-link-text-name", text: t.name });
			left.createDiv({ cls: "dc-link-text-words", text: (t.text ?? "").slice(0, 80) || "(empty)" });
			setIcon(row.createSpan({ cls: "dc-link-text-arrow" }), this.fromDesign ? "arrow-right" : "arrow-left");
			const options = [
				{ value: NONE, label: "Not linked" },
				...this.parts.map((p) => ({
					value: key(p.from),
					label: `${p.label}${p.words ? `: ${p.words.slice(0, 40)}` : ""}`,
					icon: p.kind === "property" ? "list" : p.kind === "block" ? "square-asterisk" : "heading",
				})),
				{ value: NEW, label: `New heading “${t.name}”`, icon: "plus" },
			];
			dropdown<string>(row.createDiv({ cls: "dc-link-text-part" }), options, (v) => this.choice.set(t.id, v), { title: `Copy for ${t.name}`, cls: "dc-grow" }).set(this.choice.get(t.id) ?? NONE);
		}

		const n = [...this.choice.values()].filter((v) => v !== NONE).length;
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Link")
					.setCta()
					.setTooltip(`${n} of ${this.texts.length} linked`)
					.onClick(() => void this.apply()),
			);
	}

	private async apply(): Promise<void> {
		const link = this.app.metadataCache.fileToLinktext(this.note, this.design.path, true);
		const byKey = new Map(this.parts.map((p) => [key(p.from), p]));
		const existing = new Set(this.parts.filter((p) => p.kind === "heading").map((p) => p.label.toLowerCase()));
		const plan: { id: string; from: TextFrom | null; words: string; write: boolean }[] = [];
		const added: string[] = [];
		for (const t of this.texts) {
			const v = this.choice.get(t.id) ?? NONE;
			if (v === NONE) {
				if (t.textFrom && splitLinkText(t.textFrom.link).path === link) plan.push({ id: t.id, from: null, words: t.text ?? "", write: false });
				continue;
			}
			if (v === NEW) {
				// A heading of its own, named after the layer, holding the layer's words.
				let name = t.name.replace(/[#^[\]|]/g, " ").trim() || "Text";
				for (let i = 2; existing.has(name.toLowerCase()); i++) name = `${t.name} ${i}`;
				existing.add(name.toLowerCase());
				added.push(`## ${name}\n\n${(t.text ?? "").trim()}\n`);
				plan.push({ id: t.id, from: { link: `${link}#${name}` }, words: t.text ?? "", write: false });
				continue;
			}
			const p = byKey.get(v);
			if (p) plan.push({ id: t.id, from: p.from, words: this.fromDesign ? (t.text ?? "") : p.words, write: this.fromDesign });
		}
		try {
			if (added.length) await this.app.vault.process(this.note, (c) => `${c.replace(/\s*$/, "")}\n\n${added.join("\n")}`);
			const writes = plan.filter((p) => p.write && p.from) as { id: string; from: TextFrom; words: string }[];
			if (writes.length) await this.sync.pushToNote(this.note, writes.map((w) => ({ from: w.from, text: w.words })));
			this.ed.transact("Link text to a note", (tx) => {
				for (const p of plan) {
					tx.mutate(p.id, (n) => {
						if (p.from) n.textFrom = p.from;
						else delete n.textFrom;
						if (p.from) n.text = p.words;
					});
				}
			});
			for (const p of plan) if (p.from) this.sync.agree(p.id, p.from, p.words);
			this.sync.schedule();
			const linked = plan.filter((p) => p.from).length;
			new Notice(`Linked ${linked} text${linked === 1 ? "" : "s"} to ${this.note.basename}.`);
			this.close();
		} catch (err) {
			new Notice(`Couldn't link the text: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

const key = (f: TextFrom) => `${f.link}|${f.property ?? ""}`;

/** A heading or block dragged from a note or the Outline: the link it carries, if any. */
export function draggedCopyLink(app: App, e: DragEvent, sourcePath: string): TextFrom | null {
	const dm = (app as unknown as { dragManager?: { draggable?: { type?: string; linktext?: string; file?: TFile } | null } }).dragManager;
	const d = dm?.draggable;
	let text = d?.type === "link" && d.linktext ? d.linktext : (e.dataTransfer?.getData("text/plain") ?? "");
	const m = /^\s*!?\[\[([^\]]+)\]\]\s*$/.exec(text);
	if (m) text = m[1];
	if (!text || /\s{2,}|\n/.test(text)) return null;
	const { path, subpath } = splitLinkText(text);
	const note = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
	if (!note || note.extension !== "md" || !subpath) return null;
	return { link: `${app.metadataCache.fileToLinktext(note, sourcePath, true)}#${subpath}` };
}
