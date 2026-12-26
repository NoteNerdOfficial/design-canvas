import { type App, FuzzySuggestModal, Modal, Notice, TFile, type FuzzyMatch, setIcon, setTooltip } from "obsidian";
import { componentAssets } from "../engine/assets";
import { Doc } from "../engine/document";
import type { Editor } from "../engine/editor";
import { drawThumbnail } from "../engine/export";
import type { Point } from "../engine/geometry";
import { type LibraryUpdate, applyUpdates, findLink, libraryId, libraryLinks, libraryUpdates, linkLibrary, linkOf, localId, moveLibrary, placeFromLibrary, swapFromLibrary, unlinkLibrary, useFromLibrary } from "../engine/libraries";
import type { TextMeasurer } from "../engine/text";
import type { DNode, LibraryLink } from "../engine/types";
import { DESIGN_EXTENSION, DesignView, VIEW_TYPE_DESIGN, parseFile } from "./DesignView";
import type { VaultImages } from "./images";
import { PopMenu } from "./popover";
import { fitBackdrop } from "./thumb-contrast";

/** A component to place or swap in, the design's own or a library's. */
export interface ComponentChoice {
	/** The component in this design, or the id it has here once it is used. */
	id: string;
	name: string;
	/** The library it is from; empty for the design's own. */
	from: string;
	variants: number;
	/** Where its picture is drawn from. */
	doc: Doc;
	drawId: string;
}

/** A linked library as it is now. */
export interface LibraryState {
	link: LibraryLink;
	/** The library's design, or null when it can't be read. */
	doc: Doc | null;
	/** Why it can't be read, in words; empty when it can. */
	problem: string;
	updates: LibraryUpdate[];
}

interface Read {
	mtime: number;
	doc: Doc | null;
	problem: string;
}

/** The libraries an open design is linked to: reads them, says what is new in them, and brings things over when asked. */
export class Libraries {
	private readonly read = new Map<string, Read>();
	private list: LibraryState[] = [];
	private timer = 0;
	private gone = false;

	constructor(
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: () => TFile | null,
		private readonly draw: { measurer: TextMeasurer; images: VaultImages },
		private readonly changed: () => void,
	) {}

	dispose(): void {
		this.gone = true;
		window.clearTimeout(this.timer);
	}

	get states(): LibraryState[] {
		return this.list;
	}

	get updateCount(): number {
		return this.list.reduce((n, s) => n + s.updates.length, 0);
	}

	/** Whether a file is one of the libraries. */
	uses(path: string): boolean {
		return libraryLinks(this.editor.doc).some((l) => l.path === path);
	}

	/** Looks again soon: after the design or a library changed. */
	schedule(): void {
		if (!this.list.length && !libraryLinks(this.editor.doc).length) return;
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.refresh(), 300);
	}

	/** Reads the libraries that changed, and works out what is new in them. */
	async refresh(): Promise<void> {
		for (const l of libraryLinks(this.editor.doc)) await this.load(l.path);
		if (!this.gone) this.settle();
	}

	private async load(path: string): Promise<Read> {
		const f = this.app.vault.getAbstractFileByPath(path);
		const had = this.read.get(path);
		let now: Read;
		if (!(f instanceof TFile)) now = { mtime: 0, doc: null, problem: "The library's file is missing. What you use from it stays in this design." };
		else if (had?.doc && had.mtime === f.stat.mtime) return had;
		else {
			const mtime = f.stat.mtime;
			try {
				now = { mtime, doc: new Doc(parseFile(await this.app.vault.cachedRead(f))), problem: "" };
			} catch {
				now = { mtime, doc: null, problem: "The library's file can't be read. What you use from it stays in this design." };
			}
		}
		this.read.set(path, now);
		return now;
	}

	private settle(): void {
		const doc = this.editor.doc;
		this.list = libraryLinks(doc).map((link) => {
			const r = this.read.get(link.path);
			return { link, doc: r?.doc ?? null, problem: r?.problem ?? "", updates: r?.doc ? libraryUpdates(doc, link.id, r.doc) : [] };
		});
		this.changed();
	}

	private docOf(linkId: string): Doc | null {
		return this.list.find((s) => s.link.id === linkId)?.doc ?? null;
	}

	// ------------------------------------------------------------ components

	/** A library's components: as the library has them, or the copies here when it can't be read. */
	components(s: LibraryState): ComponentChoice[] {
		const here = this.editor.doc;
		if (!s.doc) return componentAssets(here, s.link.id).map((c) => ({ id: c.mainId, name: c.name, from: s.link.name, variants: c.variants, doc: here, drawId: c.mainId }));
		const doc = s.doc;
		return componentAssets(doc).map((c) => ({ id: localId(s.link.id, c.mainId), name: c.name, from: s.link.name, variants: c.variants, doc, drawId: c.mainId }));
	}

	/** Every component there is to choose from, the design's own first. */
	choices(): ComponentChoice[] {
		const doc = this.editor.doc;
		const own = componentAssets(doc).map((c) => ({ id: c.mainId, name: c.name, from: "", variants: c.variants, doc, drawId: c.mainId }));
		return [...own, ...this.list.flatMap((s) => this.components(s))];
	}

	/** The library design a component id leads to, when it can be read. */
	private source(id: string): { link: LibraryLink; doc: Doc; mainId: string } | null {
		for (const link of libraryLinks(this.editor.doc)) {
			const mainId = libraryId(link.id, id);
			const doc = mainId ? this.docOf(link.id) : null;
			if (mainId && doc?.get(mainId)?.isComponent) return { link, doc, mainId };
		}
		return null;
	}

	/** A component by the id it has, or will have, in this design. */
	main(id: string): DNode | undefined {
		const s = this.source(id);
		return this.editor.doc.get(id) ?? s?.doc.get(s.mainId);
	}

	/** Places an instance of a component, the design's own or a library's. */
	place(id: string, at: Point | undefined, onPage = false): void {
		const s = this.source(id);
		if (s && at) placeFromLibrary(this.editor, s.link.id, s.doc, s.mainId, at, onPage);
		else this.editor.createInstanceOf(id, at, onPage);
	}

	/** Places an instance in the middle of the view, on the page rather than in a frame. */
	placeInView(id: string): void {
		const ed = this.editor;
		const main = this.main(id);
		const mid = ed.screenToWorld(ed.visibleCenter());
		this.place(id, main ? { x: mid.x - main.width / 2, y: mid.y - main.height / 2 } : mid, true);
	}

	/** Asks for a component to take the place of the selected instances. */
	swap(): void {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const list = ed.selectedInstances();
		if (!list.length) return void new Notice("Select an instance to swap. One inside another instance is swapped in the main component.");
		const sets = (id: string | undefined) => {
			const parent = ed.doc.get(ed.doc.get(id)?.parent);
			return parent?.isComponentSet ? parent.id : id;
		};
		const now = new Set(list.map((n) => sets(n.instanceOf)));
		const all = this.choices().filter((c) => !(now.size === 1 && now.has(sets(c.id))) && !ed.swapRefused(c.id));
		if (!all.length) return void new Notice("There is no other component to swap to.");
		new ComponentModal(this.app, all, this.draw, (c) => {
			const s = this.source(c.id);
			if (s) swapFromLibrary(ed, s.link.id, s.doc, s.mainId);
			else ed.swapInstances(c.id);
		}).open();
	}

	/** Turns some instances into instances of a component, the design's own or a library's. */
	swapTo(ids: string[], componentId: string): void {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const picked = ed.selectedInstances().map((n) => n.id);
		// The selected ones take the new component's name too; those inside others keep theirs.
		const use = (id: string) => (ids.length === picked.length && ids.every((x) => picked.includes(x)) ? ed.swapInstances(id) : ed.swapNested(ids, id));
		const s = this.source(componentId);
		if (s) useFromLibrary(ed, s.link.id, s.doc, s.mainId, use);
		else use(componentId);
	}

	/** Draws a component's picture, on a backdrop it shows up against. */
	picture(parent: HTMLElement, c: ComponentChoice, w: number, h: number): void {
		fitBackdrop(thumb(parent, c.doc, c.drawId, w, h, this.draw));
	}

	// ----------------------------------------------------------------- links

	/** Asks for a design to use as a library, and links it. */
	link(done?: () => void): void {
		if (!this.editor.allowEdit()) return;
		const mine = this.file()?.path;
		const files = this.designs().filter((f) => f.path !== mine && !this.uses(f.path));
		if (!files.length) return void new Notice("There is no other design in this vault to link.");
		new DesignModal(this.app, files, "Choose a design to use as a library", (f) => {
			void (async () => {
				const r = await this.load(f.path);
				if (this.gone) return;
				if (!r.doc) return void new Notice(`Could not read ${f.name}.`);
				linkLibrary(this.editor, f.path, f.basename, r.doc);
				this.settle();
				done?.();
				const n = componentAssets(r.doc).length;
				new Notice(`Linked ${f.basename}: ${n} ${n === 1 ? "component" : "components"}, with its tokens and styles.`);
			})();
		}).open();
	}

	private designs(): TFile[] {
		return this.app.vault.getFiles().filter((f) => f.extension === DESIGN_EXTENSION).sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	/** Shows what is new in a library, to choose what to take. */
	review(linkId: string): void {
		const s = this.list.find((x) => x.link.id === linkId);
		if (!s?.doc || !this.editor.allowEdit()) return;
		if (!s.updates.length) return void new Notice(`${s.link.name} has nothing new.`);
		const from = s.doc;
		new UpdatesModal(this.app, this.editor.doc, s, this.draw, (ids) => {
			applyUpdates(this.editor, linkId, from, ids);
			this.settle();
			new Notice(`Took ${ids.length} ${ids.length === 1 ? "update" : "updates"} from ${s.link.name}.`);
		}).open();
	}

	/** Reviews the first library with something new. */
	async reviewAny(): Promise<void> {
		await this.refresh();
		if (!this.list.length) return void new Notice("This design has no linked libraries. Link one from the Libraries tab.");
		const s = this.list.find((x) => x.updates.length);
		if (s) this.review(s.link.id);
		else new Notice(this.list.find((x) => x.problem)?.problem ?? "Everything from your libraries is up to date.");
	}

	/** Opens a library, at one of its components when given its id here. */
	open(link: LibraryLink, id?: string): void {
		const f = this.app.vault.getAbstractFileByPath(link.path);
		if (!(f instanceof TFile)) return void new Notice(`${link.name} is missing. The copy in this design still works.`);
		const at = id ? libraryId(link.id, id) : null;
		// Going back from there returns here, to the same page, view and selection.
		const here = this.file();
		const eState = { ...(at ? { subpath: `#${at}` } : {}), ...(here ? { from: { ...this.editor.here(), name: here.basename, away: here } } : {}) };
		const open = this.app.workspace.getLeavesOfType(VIEW_TYPE_DESIGN).find((l) => l.view instanceof DesignView && l.view.file === f);
		if (open) {
			this.app.workspace.setActiveLeaf(open, { focus: true });
			open.view.setEphemeralState(eState);
			return;
		}
		void this.app.workspace.getLeaf("tab").openFile(f, { eState });
	}

	/** Opens the library a component came from. False when it is the design's own. */
	openMain(mainId: string | undefined): boolean {
		const link = linkOf(this.editor.doc, mainId);
		if (link) this.open(link, mainId);
		return !!link;
	}

	menu(s: LibraryState, e: MouseEvent): void {
		const ed = this.editor;
		const menu = new PopMenu();
		menu.addItem((i) => i.setTitle(`Open ${s.link.name}`).setIcon("arrow-up-right").onClick(() => this.open(s.link)));
		if (s.updates.length) menu.addItem((i) => i.setTitle("Review updates…").setIcon("refresh-cw").onClick(() => this.review(s.link.id)));
		if (ed.canEdit) {
			menu.addItem((i) =>
				i.setTitle("Use another file…").setDescription("For a library that was moved or replaced").setIcon("file-symlink").onClick(() => {
					const mine = this.file()?.path;
					const files = this.designs().filter((f) => f.path !== mine && !this.uses(f.path));
					if (!files.length) return void new Notice("There is no other design in this vault to use.");
					new DesignModal(this.app, files, `Choose the file ${s.link.name} is now`, (f) => {
						moveLibrary(ed, s.link.id, f.path, f.basename);
						void this.refresh();
					}).open();
				}),
			);
			menu.addSeparator();
			menu.addItem((i) =>
				i.setTitle("Unlink").setDescription("What you use becomes this design's own").setIcon("unlink").onClick(() => {
					if (!findLink(ed.doc, s.link.id)) return;
					unlinkLibrary(ed, s.link.id);
					this.settle();
					new Notice(`Unlinked ${s.link.name}. What you used from it stays.`);
				}),
			);
		}
		menu.showAtMouseEvent(e);
	}
}

/** Draws a component into a canvas of a set size. */
function thumb(parent: HTMLElement, doc: Doc, id: string, w: number, h: number, draw: { measurer: TextMeasurer; images: VaultImages }): HTMLCanvasElement {
	const canvas = parent.createEl("canvas", { cls: "dc-lib-thumb", attr: { "aria-hidden": "true" } });
	const dpr = Math.max(1, window.devicePixelRatio || 1);
	canvas.width = Math.round(w * dpr);
	canvas.height = Math.round(h * dpr);
	canvas.setCssStyles({ width: `${w}px`, height: `${h}px` });
	drawThumbnail(canvas, doc, id, draw.measurer, draw.images, 6 * dpr);
	return canvas;
}

class DesignModal extends FuzzySuggestModal<TFile> {
	constructor(app: App, private readonly files: TFile[], placeholder: string, private readonly choose: (f: TFile) => void) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): TFile[] {
		return this.files;
	}
	getItemText(f: TFile): string {
		return f.path.replace(/\.design$/, "");
	}
	renderSuggestion(m: FuzzyMatch<TFile>, el: HTMLElement): void {
		el.createDiv({ text: m.item.basename });
		if (m.item.parent && !m.item.parent.isRoot()) el.createDiv({ cls: "suggestion-note", text: m.item.parent.path });
	}
	onChooseItem(f: TFile): void {
		this.choose(f);
	}
}

/** Picks a component by name, with a picture of each. */
class ComponentModal extends FuzzySuggestModal<ComponentChoice> {
	constructor(app: App, private readonly all: ComponentChoice[], private readonly draw: { measurer: TextMeasurer; images: VaultImages }, private readonly choose: (c: ComponentChoice) => void) {
		super(app);
		this.setPlaceholder("Swap to…");
	}
	getItems(): ComponentChoice[] {
		return this.all;
	}
	getItemText(c: ComponentChoice): string {
		return c.from ? `${c.name} ${c.from}` : c.name;
	}
	renderSuggestion(m: FuzzyMatch<ComponentChoice>, el: HTMLElement): void {
		const c = m.item;
		el.addClass("dc-lib-choice");
		thumb(el, c.doc, c.drawId, 56, 40, this.draw);
		const text = el.createDiv();
		text.createDiv({ text: c.name });
		const note = [c.from, c.variants ? `${c.variants} variants` : ""].filter(Boolean).join(" · ");
		if (note) text.createDiv({ cls: "suggestion-note", text: note });
	}
	onChooseItem(c: ComponentChoice): void {
		this.choose(c);
	}
}

const KIND_ICON: Record<LibraryUpdate["kind"], string> = { tokens: "palette", text: "type", effect: "sparkles", component: "component" };
const CHANGE = { changed: "Changed", new: "New", removed: "Removed" } as const;

/** What is new in a library: each change with a picture or a few words, ticked to be taken. */
class UpdatesModal extends Modal {
	private readonly picked: Set<string>;

	constructor(app: App, private readonly here: Doc, private readonly state: LibraryState, private readonly draw: { measurer: TextMeasurer; images: VaultImages }, private readonly take: (ids: string[]) => void) {
		super(app);
		this.picked = new Set(state.updates.map((u) => u.id));
	}

	onOpen(): void {
		const { link, updates, doc } = this.state;
		this.modalEl.addClass("dc-lib-modal");
		this.setTitle(`Updates from ${link.name}`);
		const el = this.contentEl;
		el.createDiv({ cls: "dc-hint", text: "Instances keep the changes you made to them. You can undo this." });
		const list = el.createDiv({ cls: "dc-lib-updates" });
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		const ok = buttons.createEl("button", { cls: "mod-cta" });
		buttons.createEl("button", { text: "Not now" }).addEventListener("click", () => this.close());
		const count = () => {
			ok.setText(this.picked.size === updates.length ? (updates.length === 1 ? "Update" : `Update all ${updates.length}`) : `Update ${this.picked.size}`);
			ok.disabled = !this.picked.size;
		};
		for (const u of updates) {
			const row = list.createEl("label", { cls: "dc-lib-update" });
			const box = row.createEl("input", { type: "checkbox" });
			box.checked = true;
			box.addEventListener("change", () => {
				if (box.checked) this.picked.add(u.id);
				else this.picked.delete(u.id);
				count();
			});
			setIcon(row.createSpan({ cls: "dc-lib-kind" }), KIND_ICON[u.kind]);
			const text = row.createDiv({ cls: "dc-lib-text" });
			const name = text.createDiv({ cls: "dc-lib-name", text: u.name });
			name.createSpan({ cls: "dc-lib-change", text: CHANGE[u.change] }).dataset.change = u.change;
			for (const d of u.details) text.createDiv({ cls: "dc-lib-detail", text: d });
			if (u.kind !== "component") continue;
			const pics = row.createDiv({ cls: "dc-lib-pics" });
			thumb(pics, this.here, u.was ?? localId(link.id, u.id), 84, 60, this.draw);
			if (u.change === "removed" || !doc) continue;
			setIcon(pics.createSpan({ cls: "dc-lib-arrow", attr: { "aria-label": "becomes" } }), "arrow-right");
			thumb(pics, doc, u.id, 84, 60, this.draw);
		}
		count();
		ok.addEventListener("click", () => {
			this.close();
			this.take(updates.map((u) => u.id).filter((id) => this.picked.has(id)));
		});
		window.setTimeout(() => ok.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** A small button that says how much is new, or nothing when all is up to date. */
export function updatesButton(parent: HTMLElement, s: LibraryState, open: () => void): void {
	if (!s.updates.length) return;
	const n = s.updates.length;
	const b = parent.createEl("button", { cls: "dc-lib-badge", text: `${n} ${n === 1 ? "update" : "updates"}` });
	setTooltip(b, `See what is new in ${s.link.name}`);
	b.addEventListener("click", open);
}
