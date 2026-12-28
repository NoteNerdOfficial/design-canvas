import { type App, TFile, normalizePath } from "obsidian";
import { Doc, emptyFile } from "../engine/document";
import { Editor } from "../engine/editor";
import { type Point, unionRects } from "../engine/geometry";
import type { TextMeasurer } from "../engine/text";
import type { DNode, DesignFile } from "../engine/types";
import { parseFile } from "./DesignView";
import { makeFolder } from "./save-files";

/** The design in the templates folder that holds the user's own pieces, one to a page. */
export const MY_KIT = "Flow kit";

/**
 * The user's own kit: any selection, saved to reuse in every design. Each
 * piece is a page of one design, so it can be opened and changed like any other.
 */
export class MyKit {
	doc: Doc | null = null;
	private stamp = 0;

	constructor(
		private readonly app: App,
		private readonly folder: () => string,
		private readonly measurer: TextMeasurer,
	) {}

	private get path(): string {
		return normalizePath(`${this.folder()}/${MY_KIT}.design`);
	}

	get file(): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(this.path);
		return f instanceof TFile ? f : null;
	}

	/** Reads the kit again if it changed. True when it did. */
	async load(): Promise<boolean> {
		const f = this.file;
		if (!f) {
			const had = !!this.doc;
			this.doc = null;
			this.stamp = 0;
			return had;
		}
		if (f.stat.mtime === this.stamp) return false;
		this.stamp = f.stat.mtime;
		this.doc = new Doc(parseFile(await this.app.vault.cachedRead(f)));
		return true;
	}

	/** The saved pieces: pages with something on them. */
	get items(): { id: string; name: string; layers: string[] }[] {
		return (this.doc?.pages ?? []).map((id) => (this.doc as Doc).must(id)).filter((p) => p.children.length).map((p) => ({ id: p.id, name: p.name, layers: p.children }));
	}

	private async change(fn: (ed: Editor) => void): Promise<void> {
		const f = this.file;
		const edit = (from: DesignFile) => {
			const ed = new Editor(from, this.measurer);
			fn(ed);
			return `${JSON.stringify(ed.doc.toFile(), null, "\t")}\n`;
		};
		if (f) await this.app.vault.process(f, (text) => edit(parseFile(text)));
		else {
			await makeFolder(this.app, this.folder());
			await this.app.vault.create(this.path, edit(emptyFile()));
		}
		await this.load();
	}

	/** Saves copied layers as a piece. */
	async save(name: string, copied: string): Promise<void> {
		await this.change((ed) => {
			const blank = ed.doc.pages.find((id) => !ed.doc.must(id).children.length);
			if (blank) {
				ed.showPage(blank);
				ed.renamePage(blank, name);
			} else ed.addPage(name, ed.doc.pages[ed.doc.pages.length - 1]);
			ed.select([]);
			ed.paste(copied);
		});
	}

	async rename(id: string, name: string): Promise<void> {
		await this.change((ed) => ed.renamePage(id, name));
	}

	/** Takes a piece out. Returns a way to put it back. */
	async remove(id: string): Promise<() => Promise<void>> {
		const name = this.doc?.get(id)?.name ?? MY_KIT;
		const copied = this.copy(id);
		await this.change((ed) => {
			// A design keeps one page, so the last piece leaves an empty one.
			if (ed.doc.pages.length > 1) return ed.deletePage(id);
			ed.showPage(id);
			ed.selectAll();
			ed.deleteSelection();
		});
		return async () => {
			if (copied) await this.save(name, copied);
		};
	}

	/** A piece's layers, as copied. */
	private copy(id: string): string | null {
		if (!this.doc) return null;
		const ed = new Editor(this.doc.toFile(), this.measurer);
		ed.showPage(id);
		ed.select([...ed.page.children]);
		return ed.copySelection();
	}

	/** Puts a piece in a design, its middle at a point. */
	place(ed: Editor, id: string, at: Point): void {
		const copied = this.copy(id);
		const kit = this.doc;
		const box = kit && unionRects(kit.must(id).children.map((c) => kit.worldBounds(c)));
		if (!copied || !box) return;
		const data = JSON.parse(copied) as { roots: string[]; nodes: Record<string, DNode> };
		for (const r of data.roots) {
			data.nodes[r].x += Math.round(at.x - box.x - box.width / 2);
			data.nodes[r].y += Math.round(at.y - box.y - box.height / 2);
		}
		ed.select([]);
		ed.paste(JSON.stringify(data));
	}
}
