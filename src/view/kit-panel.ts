import { type App, Notice, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import { isFlowShape, joinsOf, pieceOf, statusLook } from "../engine/flow";
import { connect, setLook } from "../engine/flow-kit";
import { addSheets, sheetFor } from "../engine/flow-sheets";
import { FLOW_TEMPLATES, type FlowTemplate, TEMPLATE_GROUPS } from "../engine/flow-templates";
import type { Point } from "../engine/geometry";
import { LOOKS, lookOf, skinOf } from "../engine/kit-parts";
import { GESTURES, MARKERS, PIECES, type PieceDef, type PieceSet, pieceDef } from "../engine/kit-pieces";
import { flowFrames, topFrameOf } from "../engine/prototype";
import { emptyState } from "./empty-state";
import { glide } from "./glide";
import { KIT_DRAG_TYPE, type KitPictures, placeFromKit } from "./kit-pictures";
import type { MyKit } from "./my-kit";
import { HoverPeek, peekPicture } from "./peek";
import { PopMenu } from "./popover";
import { promptName } from "./prompt";
import { noticeWith } from "./save-files";

export type KitView = "flow" | "annotate" | "templates" | "mine";

const VIEWS: [id: KitView, label: string][] = [
	["flow", "Flow"],
	["annotate", "Annotate"],
	["templates", "Templates"],
	["mine", "Mine"],
];

/** The lists under Annotate, after sheets. */
const SETS: [set: PieceSet, title: string][] = [
	["cards", "Notes"],
	["statuses", "Statuses"],
	["markers", "Markers"],
	["gestures", "Gestures"],
];

/** The wireframe palette's lists. */
export const WIRE_SETS: [set: PieceSet, title: string][] = [
	["screens", "Screens"],
	["simple", "Blocks"],
	["parts", "Detailed"],
];

export interface KitHost {
	app: App;
	pictures: KitPictures;
	mine: MyKit;
	view(): KitView;
	setView(view: KitView): void;
	openWireframe(): void;
	folded(key: string): boolean;
	setFolded(key: string, folded: boolean): void;
	openFile(path: string): void;
	/** Puts the keyboard back on the canvas. */
	focus(): void;
}

/** The Kit tab: everything a flow is made of, to click or drag onto the canvas. */
export class KitPanel {
	private readonly search: HTMLInputElement;
	private readonly body: HTMLElement;
	private visible = false;
	private frame = 0;
	private signature = "";
	private readonly bar: HTMLElement;
	private readonly lookButton: HTMLElement;
	private readonly peek: HoverPeek;
	/** The list drawn last: another one starts at its top. */
	private drawn: KitView | null = null;
	private readonly resize: ResizeObserver;

	constructor(private readonly el: HTMLElement, private readonly ed: Editor, private readonly host: KitHost) {
		el.addClass("dc-assets", "dc-kit");
		this.peek = new HoverPeek(el);
		const head = el.createDiv({ cls: "dc-kit-top" });
		const find = head.createDiv({ cls: "dc-kit-find" });
		const top = find.createDiv({ cls: "dc-assets-search" });
		setIcon(top.createSpan({ cls: "dc-assets-search-icon" }), "search");
		this.search = top.createEl("input", { type: "text", placeholder: "Search the kit", attr: { "aria-label": "Search the kit" } });
		this.search.spellcheck = false;
		this.search.addEventListener("input", () => this.render());
		this.search.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key !== "Escape") return;
			this.search.value = "";
			this.render();
		});
		this.lookButton = find.createEl("button", { cls: "dc-kit-look clickable-icon", attr: { "aria-label": "Colours of the pieces" } });
		this.lookButton.createSpan({ cls: "dc-kit-look-dot" });
		setTooltip(this.lookButton, "Colours of the pieces");
		this.lookButton.addEventListener("click", () => this.lookMenu());
		this.bar = head.createDiv({ cls: "dc-co-filter", attr: { role: "tablist", "aria-label": "Kit" } });
		this.body = el.createDiv({ cls: "dc-assets-body" });
		for (const ev of ["doc", "selection", "page"] as const) ed.on(ev, () => this.schedule());
		let width = 0;
		this.resize = new ResizeObserver(() => {
			if (!this.body.clientWidth || this.body.clientWidth === width) return;
			width = this.body.clientWidth;
			this.draw();
		});
		this.resize.observe(this.body);
	}

	setVisible(visible: boolean): void {
		this.visible = visible;
		if (!visible) return this.peek.hide();
		this.render();
		void this.host.mine.load().then((changed) => changed && this.redo());
	}

	dispose(): void {
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.resize.disconnect();
		this.peek.hide();
	}

	/** Lists the user's own pieces again after their design changed. */
	refreshMine(): void {
		if (this.visible) void this.host.mine.load().then((changed) => changed && this.redo());
	}

	/** Pictures again, once fonts have loaded or saved pieces changed. */
	redo(): void {
		this.host.pictures.clear();
		this.signature = "";
		this.render();
	}

	private schedule(): void {
		if (!this.visible || this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			this.render();
		});
	}

	/** The screens a sheet can be added to: those selected, or all of them. */
	private screens(): { all: string[]; without: string[]; picked: boolean } {
		const { doc, pageId } = this.ed;
		const all = flowFrames(doc, pageId);
		const picked = [...new Set(this.ed.selection.map((id) => topFrameOf(doc, id)))].filter((id): id is string => !!id && all.includes(id));
		const from = picked.length ? picked : all;
		return { all, without: from.filter((id) => !sheetFor(doc, id)), picked: picked.length > 0 };
	}

	/** Selected layers that can be joined in a row, left to right. */
	private joinable(): string[] {
		const { doc } = this.ed;
		const ids = this.ed.topSelection().filter((id) => {
			const n = doc.must(id);
			return n.kit ? isFlowShape(n.kit.kind) : n.type === "frame" && n.parent === this.ed.pageId;
		});
		const at = new Map(ids.map((id) => [id, doc.worldBounds(id)]));
		return ids.sort((a, b) => (at.get(a)?.x ?? 0) - (at.get(b)?.x ?? 0) || (at.get(a)?.y ?? 0) - (at.get(b)?.y ?? 0));
	}

	private render(): void {
		if (!this.visible) return;
		const ed = this.ed;
		const look = lookOf(ed.doc, ed.pageId);
		const skin = skinOf(ed.doc, ed.pageId);
		const q = this.search.value.trim().toLowerCase();
		const s = this.screens();
		const row = this.joinable();
		const mine = this.host.mine.items;
		const view = this.host.view();
		const sig = JSON.stringify([view, skin, q, s, row, mine.map((m) => [m.id, m.name]), ed.selection.length > 0]);
		if (sig === this.signature) return;
		this.signature = sig;
		this.peek.hide();
		this.lookButton.dataset.look = look.toLowerCase();
		// The panel scrolls, not the list, and emptying it would send it back to the top.
		const top = view === this.drawn ? this.el.scrollTop : 0;
		this.drawn = view;
		this.tabs(view, !!q);
		this.body.empty();
		if (q) this.found(q, mine);
		else if (view === "annotate") this.annotate(s);
		else if (view === "templates") this.templates(FLOW_TEMPLATES);
		else if (view === "mine") this.own(mine);
		else this.flow(row);
		this.draw();
		this.el.scrollTop = top;
	}

	private tabs(view: KitView, searching: boolean): void {
		this.bar.empty();
		for (const [id, label] of VIEWS) {
			const on = id === view && !searching;
			const b = this.bar.createEl("button", { cls: `dc-co-filter-opt${on ? " is-active" : ""}`, text: label, attr: { role: "tab", "aria-selected": String(on) } });
			b.addEventListener("click", () => {
				this.search.value = "";
				this.host.setView(id);
				this.render();
			});
		}
		glide(this.bar, "kit-views")();
	}

	private flow(row: string[]): void {
		const grid = this.body.createDiv({ cls: "dc-asset-grid dc-kit-grid" });
		for (const p of PIECES.filter((x) => x.group === "flow")) this.card(grid, `piece:${p.id}`, p.name, p.about);
		const more = this.body.createDiv({ cls: "dc-kit-more" });
		if (row.length > 1) this.button(more, "spline", `Connect the ${row.length} selected`, () => this.join(row));
		else more.createDiv({ cls: "dc-hint", text: "Select a step on the canvas and use its pluses to add or connect the next one." });
		this.button(more, "panels-top-left", "Wireframe screens and parts", () => this.host.openWireframe());
	}

	private annotate(s: { all: string[]; without: string[]; picked: boolean }): void {
		const sheets = this.section("Sheets", "sheets");
		if (!s.all.length) sheets.createDiv({ cls: "dc-hint", text: "A sheet sits under a screen with its status, ticket and notes. Add a screen first." });
		else if (!s.without.length) sheets.createDiv({ cls: "dc-hint", text: s.picked ? "The selected screen has its sheet." : "Every screen has its sheet." });
		else {
			const n = s.without.length;
			this.button(sheets, "clipboard-list", s.picked ? (n === 1 ? "Add a sheet to this screen" : `Add ${n} sheets`) : n === 1 ? "Add a sheet" : `Add sheets to all ${n} screens`, () => this.ed.allowEdit() && addSheets(this.ed, s.without));
		}
		for (const [set, title] of SETS) this.pieces(this.section(title, set), PIECES.filter((p) => p.set === set && !p.hidden));
	}

	/** Pieces of one kind, each kind in the form that tells its pieces apart. */
	private pieces(sec: HTMLElement, list: PieceDef[]): void {
		const set = list[0]?.set;
		if (set === "statuses") {
			const rows = sec.createDiv({ cls: "dc-kit-statuses" });
			for (const p of list) {
				const b = rows.createEl("button", { cls: "dc-kit-status" });
				statusTile(b, p.name);
				b.createSpan({ text: p.name });
				this.places(b, `piece:${p.id}`);
			}
		} else if (set === "markers" || set === "gestures") {
			const grid = sec.createDiv({ cls: "dc-kit-signs" });
			for (const p of list) {
				const sign = set === "markers" ? MARKERS.find((m) => m[0] === p.name) : null;
				const b = grid.createEl("button", { cls: "dc-kit-sign", attr: { "aria-label": p.name } });
				const t = b.createSpan({ cls: `dc-status-tile${sign?.[3] ? " is-round" : ""}` });
				t.setCssProps({ "--dc-swatch": sign?.[2] ?? "#3366e0", "--dc-swatch-ink": "#ffffff" });
				setIcon(t, sign?.[1] ?? GESTURES.find((g) => g[0] === p.name)?.[1] ?? "pointer");
				setTooltip(b, p.name, { delay: 200 });
				this.places(b, `piece:${p.id}`);
			}
		} else {
			const grid = sec.createDiv({ cls: "dc-asset-grid dc-kit-grid" });
			for (const p of list) this.card(grid, `piece:${p.id}`, p.name, p.about);
		}
	}

	private templates(list: FlowTemplate[]): void {
		for (const g of TEMPLATE_GROUPS) {
			const own = list.filter((t) => t.group === g.id);
			if (!own.length) continue;
			const grid = this.section(g.title, `templates-${g.id}`).createDiv({ cls: "dc-asset-grid" });
			for (const t of own) this.card(grid, `template:${t.id}`, t.name, t.about);
		}
	}

	private own(mine: MyKit["items"]): void {
		if (mine.length) this.mineCards(this.body, mine);
		else emptyState(this.body, { text: "Save any layers here to use them again in every design." });
		const more = this.body.createDiv({ cls: "dc-kit-more" });
		if (this.ed.selection.length) this.button(more, "plus", "Save the selection", () => void this.saveSelection());
		else more.createDiv({ cls: "dc-hint", text: "Select layers on the canvas to save them." });
	}

	private mineCards(parent: HTMLElement, mine: MyKit["items"]): void {
		const grid = parent.createDiv({ cls: "dc-asset-grid" });
		for (const m of mine) this.card(grid, `mine:${m.id}`, m.name, "", (e) => this.mineMenu(e, m.id, m.name));
	}

	/** Everything that matches, whichever list it is in. */
	private found(q: string, mine: MyKit["items"]): void {
		const finds = (words: string) => q.split(/\s+/).every((w) => words.toLowerCase().includes(w));
		let shown = 0;
		const group = <T>(title: string, key: string, list: T[], draw: (sec: HTMLElement) => void) => {
			if (!list.length) return;
			shown += list.length;
			draw(this.section(title, key));
		};
		const match = (p: PieceDef, title: string) => !p.hidden && finds(`${p.name} ${p.about} ${p.also ?? ""} ${title}`);
		const flow = PIECES.filter((p) => p.group === "flow" && match(p, "flow"));
		group("Flow", "flow", flow, (sec) => this.pieces(sec, flow));
		for (const [set, title] of [...SETS, ...WIRE_SETS]) {
			const list = PIECES.filter((p) => p.set === set && match(p, title));
			group(title, set, list, (sec) => this.pieces(sec, list));
		}
		const templates = FLOW_TEMPLATES.filter((t) => finds(`${t.name} ${t.about} template ${t.group}`));
		if (templates.length) {
			shown += templates.length;
			this.templates(templates);
		}
		const own = mine.filter((m) => finds(m.name));
		group("Mine", "mine", own, (sec) => this.mineCards(sec, own));
		if (!shown) emptyState(this.body, { text: "Nothing in the kit matches." });
	}

	private section(title: string, key: string): HTMLElement {
		const sec = this.body.createDiv({ cls: "dc-asset-section" });
		const head = sec.createEl("button", { cls: "dc-section-toggle dc-kit-head" });
		setIcon(head.createSpan({ cls: "dc-section-chevron" }), "chevron-right");
		head.createSpan({ cls: "dc-asset-title", text: title });
		const body = sec.createDiv({ cls: "dc-kit-body" });
		// A search looks in folded sections too.
		const apply = (folded: boolean) => {
			sec.toggleClass("is-folded", folded);
			head.setAttr("aria-expanded", String(!folded));
		};
		apply(!this.search.value.trim() && this.host.folded(`kit-${key}`));
		head.addEventListener("click", () => {
			const folded = !sec.hasClass("is-folded");
			this.host.setFolded(`kit-${key}`, folded);
			apply(folded);
			if (!folded) this.draw();
		});
		return body;
	}

	/** The colours every piece on the page takes, from the button beside the search. */
	private lookMenu(): void {
		const now = lookOf(this.ed.doc, this.ed.pageId);
		const menu = new PopMenu().setCheckAtEnd();
		menu.addHeading("Colours of every piece on this page");
		for (const name of LOOKS)
			menu.addItem((i) =>
				i
					.setTitle(name)
					.setChecked(name === now)
					.setPreview((el) => (el.createSpan({ cls: "dc-kit-look-dot" }).dataset.look = name.toLowerCase()))
					.onClick(() => this.ed.allowEdit() && setLook(this.ed, name)),
			);
		menu.showAt(this.lookButton, "below");
	}

	private card(grid: HTMLElement, what: string, name: string, about: string, menu?: (e: MouseEvent) => void): void {
		const item = grid.createEl("button", { cls: "dc-asset-card" });
		item.createEl("canvas", { cls: "dc-asset-thumb" }).dataset.what = what;
		item.createDiv({ cls: "dc-asset-name" }).createSpan({ text: name });
		this.peek.on(item, () =>
			this.peek.show(item, (el) => {
				peekPicture(el, this.host.pictures.of(what, skinOf(this.ed.doc, this.ed.pageId)), name, what.startsWith("piece:") ? undefined : "");
				if (about) el.createDiv({ cls: "dc-kit-peek-about", text: about });
			}, "dc-kit-peek"),
		);
		this.places(item, what);
		if (menu)
			item.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.peek.hide();
				menu(e);
			});
	}

	/** Makes something place a piece: where it is dropped, or on a click near what is in use. */
	private places(el: HTMLElement, what: string): void {
		el.draggable = true;
		el.addEventListener("click", () => {
			if (!this.ed.allowEdit()) return;
			this.peek.hide();
			const { at, about } = this.spot(what);
			placeFromKit(this.ed, this.host.mine, what, at, about);
			this.host.focus();
		});
		el.addEventListener("dragstart", (e) => {
			this.peek.hide();
			if (!this.ed.allowEdit()) return e.preventDefault();
			e.dataTransfer?.setData(KIT_DRAG_TYPE, what);
			if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
		});
	}

	/** Where a clicked piece goes: an annotation on the selected layer, else the middle of the view, clear of other pieces. */
	private spot(what: string): { at: Point; about?: string } {
		const ed = this.ed;
		const picked = ed.selection.length === 1 ? ed.doc.get(ed.selection[0]) : undefined;
		if (picked && !pieceOf(ed.doc, picked.id) && !picked.join && pieceDef(what.replace("piece:", ""))?.group === "annotate") {
			const b = ed.doc.worldBounds(picked.id);
			return { at: { x: b.x + b.width, y: b.y }, about: picked.id };
		}
		const at = ed.screenToWorld(ed.visibleCenter());
		for (let i = 0; i < 40; i++) {
			const hit = ed.hitPath(at)[0];
			if (!hit?.kit || hit.kit.kind === "area") break;
			const b = ed.doc.worldBounds(hit.id);
			at.y = b.y + b.height + 60;
		}
		return { at };
	}

	private button(parent: HTMLElement, icon: string, text: string, run: () => void): void {
		const b = parent.createEl("button", { cls: "dc-btn dc-wide" });
		setIcon(b.createSpan({ cls: "dc-btn-icon" }), icon);
		b.createSpan({ text });
		b.addEventListener("click", run);
	}

	/** Joins each selected piece to the next one along. */
	private join(ids: string[]): void {
		const ed = this.ed;
		if (!ed.allowEdit()) return;
		ed.transact("Connect", (tx) => {
			for (let i = 1; i < ids.length; i++) if (!joinsOf(ed.doc, ids[i - 1]).some((j) => j.join?.from === ids[i] || j.join?.to === ids[i])) connect(ed, tx, ids[i - 1], ids[i]);
		});
	}

	/** Saves the selected layers under a name, for every design. */
	async saveSelection(): Promise<void> {
		const ed = this.ed;
		const copied = ed.copySelection();
		if (!copied) return void new Notice("Select the layers to save first.");
		const first = ed.doc.get(ed.selection[0])?.name ?? "Piece";
		const name = await promptName(this.host.app, "Save to My kit", first, "Save");
		if (!name) return;
		try {
			await this.host.mine.save(name, copied);
			this.redo();
			new Notice(`Saved “${name}” to My kit`);
		} catch (err) {
			new Notice(`Couldn't save it: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	private mineMenu(e: MouseEvent, id: string, name: string): void {
		const { mine, app } = this.host;
		const fail = (err: unknown) => void new Notice(`Couldn't change My kit: ${err instanceof Error ? err.message : String(err)}`);
		const menu = new PopMenu();
		menu.addItem((i) => i.setTitle("Rename…").setIcon("pencil").onClick(() => void promptName(app, "Rename", name, "Rename").then((n) => (n ? mine.rename(id, n).then(() => this.redo()) : undefined)).catch(fail)));
		menu.addItem((i) => i.setTitle("Edit in its design").setIcon("square-pen").onClick(() => mine.file && this.host.openFile(mine.file.path)));
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle("Remove from My kit")
				.setIcon("trash-2")
				.onClick(() =>
					void mine
						.remove(id)
						.then((back) => {
							this.redo();
							noticeWith(`Removed “${name}” from My kit.`, "Put it back", () => void back().then(() => this.redo()).catch(fail));
						})
						.catch(fail),
				),
		);
		menu.showAtMouseEvent(e);
	}

	private draw(): void {
		if (!this.visible) return;
		const look = skinOf(this.ed.doc, this.ed.pageId);
		this.body.querySelectorAll<HTMLCanvasElement>("canvas[data-what]").forEach((c) => this.host.pictures.draw(c, c.dataset.what ?? "", look));
	}
}

/** A status's icon on its colour. */
export function statusTile(parent: HTMLElement, status: string): HTMLElement {
	const look = statusLook(status);
	const el = parent.createSpan({ cls: "dc-status-tile", attr: { "aria-hidden": "true" } });
	el.setCssProps({ "--dc-swatch": look.color, "--dc-swatch-ink": look.ink });
	setIcon(el, look.icon);
	return el;
}
