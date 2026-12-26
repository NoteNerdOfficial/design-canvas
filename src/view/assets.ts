import { emptyState } from "./empty-state";
import { App, Notice, setIcon } from "obsidian";
import { applyStyle, createStyle, deleteStyle, nextStyleName, renameStyle, sharedStyles, styleUsers } from "../engine/styles";
import { PopMenu, dropdown } from "./popover";
import { promptName } from "./prompt";
import { type TokenAsset, assetMatches, componentAssets, tokenAssets } from "../engine/assets";
import { instanceRootOf } from "../engine/components";
import { Editor } from "../engine/editor";
import { drawThumbnail } from "../engine/export";
import { ImageSource } from "../engine/images";
import { TextMeasurer, fontString, lineHeightOf } from "../engine/text";
import { textOptionsCss } from "../engine/text-options";
import { SharedStyle, TextStyle, Variable, VariableCollection } from "../engine/types";
import { collections, distinctValues, modeFor, modeValues, tokenFamilies, TokenFamily } from "../engine/variables";
import { type ComponentChoice, type Libraries, type LibraryState, updatesButton } from "./libraries";
import { fitBackdrop } from "./thumb-contrast";
import { modeSwatches, showValue } from "./token-swatch";

/** Drag data type for placing a component from the assets list. */
export const COMPONENT_DRAG_TYPE = "application/x-design-canvas-component";

export interface AssetsHost {
	app: App;
	measurer: TextMeasurer;
	images: ImageSource | null;
	/** Opens the tokens window, at a set or one of its tokens. */
	openVariables(at?: { set: string; find?: string }): void;
	openDesignSystems(): void;
	libraries: Libraries;
}

/** A card's preview height, in CSS pixels; its width is the card's. */
const THUMB = 88;
/** The most room the hover preview takes. */
const PEEK = { width: 320, height: 240 };

/** The Assets tab: the design's own components, with previews, its styles and its tokens. Or the Libraries tab: the same from each linked library. */
export class AssetsPanel {
	private readonly search: HTMLInputElement;
	private readonly body: HTMLElement;
	private signature = "";
	/** Library components in the list, by the id their previews carry. */
	private drawn = new Map<string, ComponentChoice>();
	/** The modes the tokens were last shown in, and which ones the selection used. */
	private modes = "";
	private frame = 0;
	private visible = false;
	private peekEl: HTMLElement | null = null;
	private peekTimer = 0;
	/** A jump to another page, waiting to see whether the click becomes a double-click. */
	private jumpTimer = 0;
	private readonly resize: ResizeObserver;

	constructor(private readonly el: HTMLElement, private readonly editor: Editor, private readonly host: AssetsHost, private readonly linked = false) {
		el.addClass("dc-assets");
		const top = el.createDiv({ cls: "dc-assets-search" });
		setIcon(top.createSpan({ cls: "dc-assets-search-icon" }), "search");
		this.search = top.createEl("input", { type: "text", placeholder: linked ? "Search libraries" : "Search assets" });
		this.search.spellcheck = false;
		this.search.addEventListener("input", () => this.render());
		this.search.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Escape") {
				this.search.value = "";
				this.render();
			}
		});
		this.body = el.createDiv({ cls: "dc-assets-body" });
		editor.on("doc", () => this.schedule());
		// Tokens show their value in the mode the selection sees.
		const follow = () => {
			if (this.modesInUse() !== this.modes) this.schedule();
		};
		editor.on("selection", follow);
		editor.on("page", follow);
		// Previews are drawn at the size they show, so they stay sharp when the panel is widened.
		let width = 0;
		this.resize = new ResizeObserver(() => {
			const w = this.body.clientWidth;
			if (!w || w === width) return;
			width = w;
			this.redrawThumbs();
		});
		this.resize.observe(this.body);
	}

	/** Builds the list when the tab is shown, and keeps it current while it is. */
	setVisible(visible: boolean): void {
		this.visible = visible;
		if (visible) this.render();
	}

	dispose(): void {
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.resize.disconnect();
		window.clearTimeout(this.jumpTimer);
		this.hidePeek();
	}

	private redrawThumbs(): void {
		this.body.querySelectorAll<HTMLCanvasElement>("canvas[data-id]").forEach((c) => this.drawThumb(c, c.dataset.id ?? ""));
	}

	/** Shows the libraries again after something in them changed. */
	refresh(): void {
		this.schedule();
	}

	private schedule(): void {
		if (!this.visible || this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			// Previews follow edits to components; the list itself changes rarely.
			this.render();
		});
	}

	/** The mode a token set is seen in: the selected layer's, or the page's with nothing selected. */
	private modeOf(col: VariableCollection): string {
		return modeFor(this.editor.doc, this.editor.selection[0] ?? this.editor.pageId, col);
	}

	private modesInUse(): string {
		return [...collections(this.editor.doc).map((c) => this.modeOf(c)), ...this.usedTokens()].join();
	}

	private render(): void {
		const ed = this.editor;
		const q = this.search.value;
		const comps = this.linked ? [] : componentAssets(ed.doc).filter((c) => assetMatches(c.name, q));
		const tokens = tokenAssets(ed.doc).filter((t) => !!t.collection.library === this.linked && assetMatches(`${t.collection.name} ${t.variable.name}`, q));
		const styles = sharedStyles(ed.doc).filter((st) => !!st.library === this.linked && assetMatches(st.name, q));
		const libs = !this.linked ? [] : this.host.libraries.states.map((s) => ({ s, list: this.host.libraries.components(s).filter((c) => assetMatches(c.name, q)) }));
		this.modes = this.modesInUse();
		this.drawn = new Map(libs.flatMap(({ list }) => list.map((c) => [c.id, c])));
		const sig = JSON.stringify([q, AssetsPanel.setId, this.modes, comps, tokens.map((t) => [t.variable.id, t.variable.name, t.variable.values, t.collection.modes]), styles, libs.map(({ s, list }) => [s.link.id, s.link.name, s.problem, s.updates.length, list.map((c) => [c.id, c.name, c.variants])])]);
		if (sig === this.signature) {
			// Same list: only the previews may need redrawing.
			this.redrawThumbs();
			return;
		}
		this.signature = sig;
		// What a preview is of is about to be rebuilt, so nothing would hide it.
		this.hidePeek();
		this.body.empty();
		if (this.linked) return this.renderLibraries(libs, styles, tokens, q);

		const compSec = this.section("Components", comps.length);
		if (!comps.length) {
			if (q) compSec.createDiv({ cls: "dc-hint", text: "No components match." });
			else emptyState(compSec, { art: "component", text: "Design it once, reuse it anywhere.", action: { icon: "component", label: "Create component", run: () => this.makeComponent() } });
		}
		const grid = compSec.createDiv({ cls: "dc-asset-grid" });
		for (const c of comps) {
			const item = grid.createDiv({ cls: "dc-asset-card", attr: { draggable: "true", "aria-label": c.name } });
			const canvas = item.createEl("canvas", { cls: "dc-asset-thumb" });
			canvas.dataset.id = c.mainId;
			const label = item.createDiv({ cls: "dc-asset-name" });
			label.createSpan({ text: c.name });
			if (c.variants) label.createSpan({ cls: "dc-asset-count", text: `${c.variants}` });
			item.title = `${c.name}${c.variants ? ` (${c.variants} variants)` : ""}\nClick to show it; drag onto the canvas, or double-click, to place an instance.`;
			item.addEventListener("click", () => {
				this.hidePeek();
				this.reveal(c.id, c.pageId);
			});
			// Resting on a card shows it larger beside the panel, where details too small for the card can be seen.
			this.peekOnHover(item, () => this.showPeek(item, c.mainId, c.name));
			item.addEventListener("dblclick", () => {
				// The instance goes on the page in view, not the component's own.
				window.clearTimeout(this.jumpTimer);
				if (!ed.allowEdit()) return;
				// Centred in view, on the canvas rather than inside whatever frame is there.
				const main = ed.doc.get(c.mainId);
				const mid = ed.screenToWorld(ed.visibleCenter());
				ed.createInstanceOf(c.mainId, main ? { x: mid.x - main.width / 2, y: mid.y - main.height / 2 } : mid, true);
			});
			item.addEventListener("dragstart", (e) => {
				this.hidePeek();
				if (!ed.allowEdit()) return e.preventDefault();
				e.dataTransfer?.setData(COMPONENT_DRAG_TYPE, c.mainId);
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
			});
		}

		// Drawn once the cards are laid out, at their real size.
		window.requestAnimationFrame(() => this.redrawThumbs());

		const styleSec = this.section("Styles", styles.length);
		if (!styles.length) {
			if (q) styleSec.createDiv({ cls: "dc-hint", text: "No styles match." });
			else emptyState(styleSec, { art: "style", text: "Keep text and effects consistent.", action: { icon: "plus", label: "Create style", run: () => void this.makeStyle() } });
		}
		for (const st of styles) this.styleRow(styleSec, st);

		// One set at a time; a search looks through them all.
		const sets = collections(ed.doc).filter((c) => c.variables.length && !c.library);
		const set = sets.find((c) => c.id === AssetsPanel.setId) ?? sets[0];
		const tokSec = this.section("Tokens", q.trim() ? tokens.length : set?.variables.length ?? 0, (head) => {
			const sys = head.createEl("button", { cls: "dc-asset-edit clickable-icon", attr: { "aria-label": "Add a design system" } });
			setIcon(sys, "palette");
			sys.addEventListener("click", () => this.host.openDesignSystems());
			const edit = head.createEl("button", { cls: "dc-asset-edit clickable-icon", attr: { "aria-label": "Edit tokens" } });
			setIcon(edit, "square-pen");
			edit.addEventListener("click", () => this.host.openVariables(set && { set: set.id }));
		});
		if (!tokens.length) {
			if (q) tokSec.createDiv({ cls: "dc-hint", text: "No tokens match." });
			else emptyState(tokSec, { art: "token", text: "Named colours and sizes for light and dark.", action: { icon: "palette", label: "Add a design system", run: () => this.host.openDesignSystems() } });
		}
		if (q.trim()) {
			// Looking for a name: whole rows, from every set.
			for (const c of sets) {
				const found = tokens.filter((t) => t.collection.id === c.id);
				if (!found.length) continue;
				if (sets.length > 1) tokSec.createDiv({ cls: "dc-asset-group", text: c.name });
				for (const t of found) this.tokenRow(tokSec, c, t.variable);
			}
			return;
		}
		if (!set) return;
		if (sets.length > 1) {
			const pick = dropdown(
				tokSec,
				sets.map((c) => ({ value: c.id, label: c.name, hint: String(c.variables.length) })),
				(id) => {
					AssetsPanel.setId = id;
					this.render();
				},
				{ cls: "dc-token-set-pick" },
			);
			pick.set(set.id);
		}
		const list = tokSec.createDiv({ cls: "dc-families" });
		for (const f of tokenFamilies(set.variables)) this.familyRow(list, set, f);
	}

	/** Each linked library, with its components, styles and tokens. */
	private renderLibraries(libs: { s: LibraryState; list: ComponentChoice[] }[], styles: SharedStyle[], tokens: TokenAsset[], q: string): void {
		const link = () => this.host.libraries.link();
		if (!libs.length) {
			emptyState(this.body, { art: "component", text: "Use the components, styles and tokens of another design here.", action: { icon: "plus", label: "Link a library", run: link } });
			return;
		}
		for (const { s, list } of libs) {
			const sec = this.section(s.link.name, 0, (head) => {
				updatesButton(head, s, () => this.host.libraries.review(s.link.id));
				const more = head.createEl("button", { cls: "dc-asset-edit clickable-icon", attr: { "aria-label": `More for ${s.link.name}` } });
				setIcon(more, "ellipsis");
				more.addEventListener("click", (e) => this.host.libraries.menu(s, e));
				head.addEventListener("contextmenu", (e) => {
					e.preventDefault();
					this.host.libraries.menu(s, e);
				});
			});
			sec.addClass("dc-lib-section");
			if (s.problem) sec.createDiv({ cls: "dc-hint", text: s.problem });
			const mine = styles.filter((st) => st.library === s.link.id);
			const sets = collections(this.editor.doc).filter((c) => c.library === s.link.id);
			const found = tokens.filter((t) => t.collection.library === s.link.id);
			if (!list.length && !mine.length && !found.length && !s.problem) sec.createDiv({ cls: "dc-hint", text: q ? "Nothing here matches." : "This library is empty." });
			const group = (name: string) => sec.createDiv({ cls: "dc-asset-group", text: name });
			if (list.length) {
				group("Components");
				const cards = sec.createDiv({ cls: "dc-asset-grid" });
				for (const c of list) this.libraryCard(cards, c);
			}
			if (mine.length) {
				group("Styles");
				for (const st of mine) this.styleRow(sec, st);
			}
			for (const c of sets) {
				const some = found.filter((t) => t.collection.id === c.id);
				if (!some.length) continue;
				group(sets.length > 1 ? `Tokens: ${c.name}` : "Tokens");
				if (q.trim()) for (const t of some) this.tokenRow(sec, c, t.variable);
				else {
					const rows = sec.createDiv({ cls: "dc-families" });
					for (const f of tokenFamilies(c.variables)) this.familyRow(rows, c, f);
				}
			}
		}
		const add = this.body.createDiv({ cls: "dc-asset-section" }).createEl("button", { cls: "dc-btn dc-wide" });
		setIcon(add.createSpan({ cls: "dc-btn-icon" }), "plus");
		add.createSpan({ text: "Link a library" });
		add.addEventListener("click", link);
		window.requestAnimationFrame(() => this.redrawThumbs());
	}

	/** A text or effect style: click to give it to the selection. */
	private styleRow(parent: HTMLElement, st: SharedStyle): void {
		const ed = this.editor;
		const row = parent.createDiv({ cls: "dc-token-row dc-style-asset is-clickable", attr: { "aria-label": `Apply ${st.name}` } });
		if (st.text) {
			const sample = row.createSpan({ cls: "dc-style-sample", text: "Ag" });
			sample.setCssStyles({ fontFamily: st.text.fontFamily, fontWeight: String(st.text.fontWeight) });
		} else setIcon(row.createSpan({ cls: "dc-token-icon" }), "sparkles");
		row.createSpan({ cls: "dc-token-name", text: st.name });
		row.createSpan({ cls: "dc-token-value", text: st.text ? `${st.text.fontFamily} ${st.text.fontSize}` : `${st.effects?.length ?? 0} effect${st.effects?.length === 1 ? "" : "s"}` });
		const ts = st.text;
		if (ts) this.peekOnHover(row, () => this.showTypePeek(row, st.name, ts));
		row.addEventListener("click", () => {
			if (!ed.allowEdit()) return;
			const ids = ed.selectedNodes().filter((n) => st.kind === "effect" || n.type === "text").map((n) => n.id);
			if (!ids.length) return void new Notice(st.kind === "text" ? `Select text layers to give them ${st.name}.` : `Select layers to give them ${st.name}.`);
			applyStyle(ed, ids, st.id);
		});
		row.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			const menu = new PopMenu();
			menu.addItem((i) => i.setTitle("Select layers using it").setIcon("mouse-pointer-2").onClick(() => ed.select(styleUsers(ed.doc, st.id).filter((n) => ed.doc.pageOf(n.id)?.id === ed.pageId).map((n) => n.id))));
			// A library's style is changed in the library.
			if (!ed.canEdit || st.library) return menu.showAtMouseEvent(e);
			menu.addItem((i) =>
				i.setTitle("Rename…").setIcon("pencil").onClick(() => {
					void promptName(this.host.app, "Rename style", st.name, "Rename").then((name) => name && renameStyle(ed, st.id, name));
				}),
			);
			menu.addItem((i) => i.setTitle("Delete").setIcon("trash-2").onClick(() => deleteStyle(ed, st.id)));
			menu.showAtMouseEvent(e);
		});
	}

	/** A library's component: drag or double-click to place it. */
	private libraryCard(grid: HTMLElement, c: ComponentChoice): void {
		const ed = this.editor;
		const libs = this.host.libraries;
		const item = grid.createDiv({ cls: "dc-asset-card", attr: { draggable: "true", "aria-label": `${c.name}, from ${c.from}` } });
		const canvas = item.createEl("canvas", { cls: "dc-asset-thumb" });
		canvas.dataset.id = c.id;
		const label = item.createDiv({ cls: "dc-asset-name" });
		label.createSpan({ text: c.name });
		if (c.variants) label.createSpan({ cls: "dc-asset-count", text: `${c.variants}` });
		item.title = `${c.name}${c.variants ? ` (${c.variants} variants)` : ""}\nDrag onto the canvas, or double-click, to place an instance.`;
		this.peekOnHover(item, () => this.showPeek(item, c.id, c.name));
		item.addEventListener("dblclick", () => {
			this.hidePeek();
			if (ed.allowEdit()) libs.placeInView(c.id);
		});
		item.addEventListener("dragstart", (e) => {
			this.hidePeek();
			if (!ed.allowEdit()) return e.preventDefault();
			e.dataTransfer?.setData(COMPONENT_DRAG_TYPE, c.id);
			if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
		});
		item.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.hidePeek();
			const s = libs.states.find((x) => x.link.name === c.from && libs.components(x).some((y) => y.id === c.id));
			const menu = new PopMenu();
			menu.addItem((i) => i.setTitle("Place an instance").setIcon("diamond").onClick(() => ed.allowEdit() && libs.placeInView(c.id)));
			if (s) menu.addItem((i) => i.setTitle(`Open in ${s.link.name}`).setIcon("arrow-up-right").onClick(() => libs.open(s.link, c.id)));
			menu.showAtMouseEvent(e);
		});
	}

	/** Makes the selection a component, or says what to select first. */
	private makeComponent(): void {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const nodes = ed.selectedNodes();
		if (!nodes.length) return void new Notice("Select a frame or some layers first, then create the component.");
		if (nodes.some((n) => n.isComponent || n.isComponentSet || n.instanceOf || instanceRootOf(ed.doc, n.id))) return void new Notice("This is already part of a component. Select something else.");
		ed.createComponent();
	}

	/** Saves the selected layer's text style, or its effects, under a name. */
	private async makeStyle(): Promise<void> {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const nodes = ed.selectedNodes();
		const n = nodes.length === 1 ? nodes[0] : null;
		if (!n || (n.type !== "text" && !n.effects.length)) return void new Notice("Select one text layer, or a layer with effects, then create the style.");
		const kind = n.type === "text" ? "text" : "effect";
		const name = await promptName(this.host.app, kind === "text" ? "New text style" : "New effect style", nextStyleName(ed.doc, kind), "Create");
		if (name && ed.doc.get(n.id)) createStyle(ed, kind, n.id, name);
	}

	/** The token set last shown, kept while Obsidian runs. */
	private static setId = "";

	/** Tokens that belong together on one row: colours as swatches, numbers as their values. */
	private familyRow(parent: HTMLElement, col: VariableCollection, f: TokenFamily): void {
		const row = parent.createDiv({ cls: "dc-family", attr: { role: "group", "aria-labelledby": `dc-family-${f.tokens[0].variable.id}` } });
		row.dataset.type = f.type;
		row.createSpan({ cls: "dc-family-name", text: f.name, attr: { id: `dc-family-${f.tokens[0].variable.id}` } });
		const items = row.createDiv({ cls: "dc-family-items" });
		const mode = this.modeOf(col);
		const used = this.usedTokens();
		for (const { variable: v, leaf } of f.tokens) {
			const values = distinctValues(v, col, mode);
			const now = values[0];
			const b = items.createEl("button", { cls: v.type === "color" ? "dc-token-tile" : "dc-token-chip" });
			b.toggleClass("is-used", used.has(v.id));
			if (v.type === "color") {
				// The corner is the colour of another mode, when there is one.
				b.setCssProps({ "--dc-swatch": String(now ?? "transparent"), "--dc-other": String(values[1] ?? now ?? "transparent") });
				b.toggleClass("has-modes", values.length > 1);
				b.createSpan({ cls: "dc-sr", text: `${v.name} ${showValue(now)}` });
			} else {
				if (leaf && leaf !== String(now)) b.createSpan({ cls: "dc-token-chip-name", text: leaf });
				b.createSpan({ text: showValue(now) });
			}
			this.tokenActions(b, col, v);
		}
		const only = f.tokens.length === 1 && f.type === "color" ? distinctValues(f.tokens[0].variable, col, mode)[0] : undefined;
		if (only !== undefined) items.createSpan({ cls: "dc-family-value", text: showValue(only), attr: { "aria-hidden": "true" } });
	}

	/** Tokens the selected layers use. */
	private usedTokens(): Set<string> {
		return new Set(this.editor.selectedNodes().flatMap((n) => Object.values(n.bindings ?? {})));
	}

	private tokenRow(parent: HTMLElement, col: VariableCollection, v: Variable): void {
		const values = distinctValues(v, col, this.modeOf(col));
		const row = parent.createEl("button", { cls: "dc-inspect-row dc-token-line" });
		row.createSpan({ cls: "dc-inspect-label", text: v.name });
		const val = row.createSpan({ cls: "dc-inspect-value" });
		if (v.type === "color") modeSwatches(row, val, values);
		val.createSpan({ cls: "dc-inspect-text", text: showValue(values[0]) });
		this.tokenActions(row, col, v);
	}

	/** What every token does: its name and values on hover, a click to use it, and a menu. */
	private tokenActions(el: HTMLElement, col: VariableCollection, v: Variable): void {
		const mode = this.modeOf(col);
		const each = modeValues(v, col);
		const values = distinctValues(v, col, mode);
		const value = values[0];
		if (col.modes.length > 1) el.setAttribute("aria-description", each.map((m) => `${m.name}: ${showValue(m.value)}`).join(", "));
		// A size for type shows as type; anything else says its full name, and its value in each mode.
		if (v.type === "number" && typeof value === "number" && this.isFontSize(v)) {
			this.peekOnHover(el, () => this.showTypePeek(el, v.name, { fontFamily: this.mainFont(), fontSize: value, fontWeight: 400, lineHeight: null, letterSpacing: 0, align: "left" }, `${value} px`, values.length > 1 ? (peek) => this.modeList(peek, v, each, mode) : undefined));
		} else {
			this.peekOnHover(el, () => {
				if (!el.isConnected) return;
				this.peekEl?.remove();
				const peek = el.doc.body.createDiv({ cls: "dc-asset-peek dc-mode-peek", attr: { "aria-hidden": "true" } });
				this.peekEl = peek;
				peek.createDiv({ cls: "dc-mode-peek-name", text: v.name });
				const same = each.length > 1 && values.length < 2;
				this.modeList(peek, v, same ? [{ id: mode, name: "Every mode", value }] : each, each.length > 1 && !same ? mode : "");
				this.placePeek(peek, el);
			});
		}
		el.addEventListener("click", () => {
			this.hidePeek();
			if (v.type === "color") return this.applyColor(v.id, v.name);
			if (this.isFontSize(v)) return this.applyFontSize(v.id, v.name);
			new Notice(`Use ${v.name} from the diamond beside a number in the panel on the right.`);
		});
		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.hidePeek();
			const copy = (what: string) => {
				void navigator.clipboard.writeText(what);
				new Notice(`Copied ${what}`);
			};
			new PopMenu()
				.addItem((i) => i.setTitle("Copy name").setIcon("copy").onClick(() => copy(v.name)))
				.addItem((i) => i.setTitle("Copy value").setIcon("clipboard").setHint(showValue(value)).onClick(() => copy(showValue(value))))
				.addSeparator()
				.addItem((i) => i.setTitle("Edit token…").setIcon("square-pen").onClick(() => this.host.openVariables({ set: col.id, find: v.name })))
				.showAtMouseEvent(e);
		});
	}

	/** A token's value in each mode, the one in use ticked. */
	private modeList(parent: HTMLElement, v: Variable, each: { id: string; name: string; value: string | number | undefined }[], mode: string): void {
		const list = parent.createDiv({ cls: "dc-mode-list" });
		for (const m of each) {
			const line = list.createDiv({ cls: "dc-mode-line" });
			line.toggleClass("is-current", m.id === mode);
			if (v.type === "color") line.createSpan({ cls: "dc-swatch" }).setCssProps({ "--dc-swatch": String(m.value ?? "transparent") });
			line.createSpan({ cls: "dc-mode-line-name", text: m.name });
			line.createSpan({ cls: "dc-mode-line-value", text: showValue(m.value) });
			const tick = line.createSpan({ cls: "dc-mode-line-tick" });
			if (m.id === mode) setIcon(tick, "check");
		}
	}

	/** Whether a number is for type: text uses it as its size, or it is named as one. */
	private isFontSize(v: Variable): boolean {
		if (/font.?size|text.?size|type.?size|^(text|type|font)[/ -]/i.test(v.name)) return true;
		for (const n of this.editor.doc.nodes.values()) if (n.bindings?.["textStyle.fontSize"] === v.id) return true;
		return false;
	}

	/** The font most of the design's text is in, for showing sizes. */
	private mainFont(): string {
		const count = new Map<string, number>();
		for (const n of this.editor.doc.nodes.values()) if (n.textStyle) count.set(n.textStyle.fontFamily, (count.get(n.textStyle.fontFamily) ?? 0) + 1);
		return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "Inter";
	}

	/** Binds the selected text's size to a token. */
	private applyFontSize(id: string, name: string): void {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const ids = ed.selectedNodes().filter((n) => n.type === "text").map((n) => n.id);
		if (!ids.length) return void new Notice(`Select text layers to size them with ${name}.`);
		ed.bindVariable(ids, "textStyle.fontSize", id);
	}

	private section(title: string, count: number, actions?: (head: HTMLElement) => void): HTMLElement {
		const sec = this.body.createDiv({ cls: "dc-asset-section" });
		const head = sec.createDiv({ cls: "dc-asset-head" });
		head.createSpan({ cls: "dc-asset-title", text: title });
		if (count) head.createSpan({ cls: "dc-asset-count", text: `${count}` });
		head.createSpan({ cls: "dc-grow" });
		actions?.(head);
		return sec;
	}

	private drawThumb(canvas: HTMLCanvasElement, id: string): void {
		const dpr = window.devicePixelRatio || 1;
		const w = canvas.clientWidth || THUMB * 1.5;
		const h = canvas.clientHeight || THUMB;
		canvas.width = Math.round(w * dpr);
		canvas.height = Math.round(h * dpr);
		const lib = this.drawn.get(id);
		drawThumbnail(canvas, lib?.doc ?? this.editor.doc, lib?.drawId ?? id, this.host.measurer, this.host.images, 8 * dpr, this.editor.shaders);
		fitBackdrop(canvas);
	}

	/** A larger picture of a component beside the panel, with its name and size. */
	private showPeek(card: HTMLElement, id: string, name: string): void {
		const lib = this.drawn.get(id);
		const from = lib?.doc ?? this.editor.doc;
		const main = from.get(lib?.drawId ?? id);
		if (!main || !card.isConnected) return;
		this.peekEl?.remove();
		const doc = card.doc;
		const peek = doc.body.createDiv({ cls: "dc-asset-peek", attr: { "aria-hidden": "true" } });
		this.peekEl = peek;
		const scale = Math.min(PEEK.width / Math.max(1, main.width), PEEK.height / Math.max(1, main.height), 2);
		const w = Math.max(120, Math.round(main.width * scale) + 24);
		const h = Math.max(60, Math.round(main.height * scale) + 24);
		const canvas = peek.createEl("canvas", { cls: "dc-asset-peek-canvas" });
		canvas.setCssStyles({ width: `${w}px`, height: `${h}px` });
		const dpr = window.devicePixelRatio || 1;
		canvas.width = Math.round(w * dpr);
		canvas.height = Math.round(h * dpr);
		drawThumbnail(canvas, from, main.id, this.host.measurer, this.host.images, 12 * dpr, this.editor.shaders);
		fitBackdrop(canvas);
		const meta = peek.createDiv({ cls: "dc-asset-peek-meta" });
		meta.createSpan({ cls: "dc-asset-peek-name", text: name });
		meta.createSpan({ cls: "dc-asset-peek-size", text: `${Math.round(main.width)} × ${Math.round(main.height)}` });
		this.placePeek(peek, card);
	}

	/** Shows a preview while the pointer rests on something. */
	private peekOnHover(el: HTMLElement, show: () => void): void {
		el.addEventListener("mouseenter", () => {
			window.clearTimeout(this.peekTimer);
			this.peekTimer = window.setTimeout(show, this.peekEl ? 0 : 350);
		});
		el.addEventListener("mouseleave", () => {
			window.clearTimeout(this.peekTimer);
			this.peekTimer = window.setTimeout(() => this.hidePeek(), 80);
		});
		el.addEventListener("focus", () => {
			if (el.matches(":focus-visible")) show();
		});
		el.addEventListener("blur", () => this.hidePeek());
	}

	/** Type set in a style beside the panel, with its name and numbers. */
	private showTypePeek(row: HTMLElement, name: string, style: TextStyle, detail?: string, more?: (peek: HTMLElement) => void): void {
		if (!row.isConnected) return;
		this.peekEl?.remove();
		const peek = row.doc.body.createDiv({ cls: "dc-asset-peek dc-type-peek", attr: { "aria-hidden": "true" } });
		this.peekEl = peek;
		// At its own size, up to what the preview has room for.
		const size = Math.max(8, Math.min(64, style.fontSize));
		const k = size / Math.max(1, style.fontSize);
		const lh = lineHeightOf(style) * k;
		const sample = peek.createDiv({ cls: "dc-type-peek-text", text: size > 28 ? "Ag" : "The quick brown fox jumps over the lazy dog" });
		if (size > 28) sample.createDiv({ cls: "dc-type-peek-line", text: "Aa Bb Cc 123" });
		const plain = { ...style, fontSize: size, maxLines: undefined, valign: undefined, trim: undefined };
		sample.style.cssText = `font: ${fontString(plain)}; line-height: ${lh}px; letter-spacing: ${style.letterSpacing * k}px; ${textOptionsCss(plain, lh, 0).join(" ")}`;
		const meta = peek.createDiv({ cls: "dc-asset-peek-meta" });
		meta.createSpan({ cls: "dc-asset-peek-name", text: name });
		meta.createSpan({ cls: "dc-asset-peek-size", text: detail ?? `${style.fontFamily} · ${style.fontWeight} · ${style.fontSize}/${style.lineHeight ?? "auto"}` });
		more?.(peek);
		this.placePeek(peek, row);
	}

	/** Puts a preview beside the panel, level with what it is of. */
	private placePeek(peek: HTMLElement, card: HTMLElement): void {
		// Beside the panel, level with the card, kept inside the window.
		const panel = (this.el.closest(".dc-float") ?? this.el).getBoundingClientRect();
		const r = card.getBoundingClientRect();
		const box = peek.getBoundingClientRect();
		const win = card.doc.win;
		const room = win.innerWidth - panel.right - 12;
		const left = room >= box.width ? panel.right + 10 : Math.max(8, panel.left - box.width - 10);
		const top = Math.min(Math.max(8, r.top + r.height / 2 - box.height / 2), win.innerHeight - box.height - 8);
		peek.setCssStyles({ left: `${left}px`, top: `${top}px` });
	}

	private hidePeek(): void {
		window.clearTimeout(this.peekTimer);
		this.peekEl?.remove();
		this.peekEl = null;
	}

	/** Selects a component and brings it into view, on its own page. */
	private reveal(id: string, pageId: string): void {
		window.clearTimeout(this.jumpTimer);
		if (pageId === this.editor.pageId) return this.show(id);
		this.jumpTimer = window.setTimeout(() => this.show(id), 250);
	}

	private show(id: string): void {
		const ed = this.editor;
		const page = ed.pageOf(id);
		if (!page) return;
		ed.jump(() => {
			ed.showPage(page);
			ed.select([id]);
			const box = ed.selectionBounds();
			if (box) ed.zoomToRect(box, 96, 2);
		});
	}

	/** Binds the selection's fill (text colour for text) to a colour token. */
	private applyColor(variableId: string, name: string): void {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const ids = ed.selectedNodes().filter((n) => n.fills[0]?.type === "solid").map((n) => n.id);
		if (!ed.selection.length) {
			new Notice(`Select layers to colour them with ${name}.`);
			return;
		}
		if (!ids.length) {
			new Notice("The selected layers have no colour fill to set.");
			return;
		}
		ed.bindVariable(ids, "fills.0.color", variableId);
	}
}
