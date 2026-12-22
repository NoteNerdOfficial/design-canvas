import { App, Notice, setIcon } from "obsidian";
import { applyStyle, deleteStyle, renameStyle, sharedStyles, styleUsers } from "../engine/styles";
import { PopMenu } from "./popover";
import { promptName } from "./prompt";
import { assetMatches, componentAssets, tokenAssets } from "../engine/assets";
import { Editor } from "../engine/editor";
import { drawThumbnail } from "../engine/export";
import { ImageSource } from "../engine/images";
import { TextMeasurer } from "../engine/text";
import { collections } from "../engine/variables";

/** Drag data type for placing a component from the assets list. */
export const COMPONENT_DRAG_TYPE = "application/x-design-canvas-component";

export interface AssetsHost {
	app: App;
	measurer: TextMeasurer;
	images: ImageSource | null;
	openVariables(): void;
	openDesignSystems(): void;
}

const THUMB = 44;

/** The Assets tab: the design's components, with previews, and its tokens (variables). */
export class AssetsPanel {
	private readonly search: HTMLInputElement;
	private readonly body: HTMLElement;
	private signature = "";
	private frame = 0;
	private visible = false;

	constructor(private readonly el: HTMLElement, private readonly editor: Editor, private readonly host: AssetsHost) {
		el.addClass("dc-assets");
		const top = el.createDiv({ cls: "dc-assets-search" });
		setIcon(top.createSpan({ cls: "dc-assets-search-icon" }), "search");
		this.search = top.createEl("input", { type: "text", placeholder: "Search assets" });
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
	}

	/** Builds the list when the tab is shown, and keeps it current while it is. */
	setVisible(visible: boolean): void {
		this.visible = visible;
		if (visible) this.render();
	}

	dispose(): void {
		if (this.frame) window.cancelAnimationFrame(this.frame);
	}

	private schedule(): void {
		if (!this.visible || this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			// Previews follow edits to components; the list itself changes rarely.
			this.render();
		});
	}

	private render(): void {
		const ed = this.editor;
		const q = this.search.value;
		const comps = componentAssets(ed.doc).filter((c) => assetMatches(c.name, q));
		const tokens = tokenAssets(ed.doc).filter((t) => assetMatches(`${t.collection.name} ${t.variable.name}`, q));
		const styles = sharedStyles(ed.doc).filter((st) => assetMatches(st.name, q));
		const sig = JSON.stringify([q, comps, tokens.map((t) => [t.variable.id, t.variable.name, t.variable.values, t.collection.modes]), styles]);
		if (sig === this.signature) {
			// Same list: only the previews may need redrawing.
			this.body.querySelectorAll<HTMLCanvasElement>("canvas[data-id]").forEach((c) => this.drawThumb(c, c.dataset.id ?? ""));
			return;
		}
		this.signature = sig;
		this.body.empty();

		const compSec = this.section("Components", comps.length);
		if (!comps.length) {
			compSec.createDiv({
				cls: "dc-hint",
				text: q ? "No components match." : "Turn a frame into a component (⌥⌘K) to reuse it. Captured websites add their repeated parts here.",
			});
		}
		const grid = compSec.createDiv({ cls: "dc-asset-grid" });
		for (const c of comps) {
			const item = grid.createDiv({ cls: "dc-asset-card", attr: { draggable: "true", "aria-label": c.name } });
			const canvas = item.createEl("canvas", { cls: "dc-asset-thumb" });
			canvas.dataset.id = c.mainId;
			const dpr = window.devicePixelRatio || 1;
			canvas.width = Math.round(THUMB * 2 * dpr);
			canvas.height = Math.round(THUMB * dpr);
			this.drawThumb(canvas, c.mainId);
			const label = item.createDiv({ cls: "dc-asset-name" });
			label.createSpan({ text: c.name });
			if (c.variants) label.createSpan({ cls: "dc-asset-count", text: `${c.variants}` });
			item.title = `${c.name}${c.variants ? ` (${c.variants} variants)` : ""}\nClick to show it; drag onto the canvas, or double-click, to place an instance.`;
			item.addEventListener("click", () => this.reveal(c.id, c.pageId));
			item.addEventListener("dblclick", () => {
				// Centred in view, on the canvas rather than inside whatever frame is there.
				const main = ed.doc.get(c.mainId);
				const mid = ed.screenToWorld(ed.visibleCenter());
				ed.createInstanceOf(c.mainId, main ? { x: mid.x - main.width / 2, y: mid.y - main.height / 2 } : mid, true);
			});
			item.addEventListener("dragstart", (e) => {
				e.dataTransfer?.setData(COMPONENT_DRAG_TYPE, c.mainId);
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
			});
		}

		const styleSec = this.section("Styles", styles.length);
		if (!styles.length) {
			styleSec.createDiv({
				cls: "dc-hint",
				text: q ? "No styles match." : "Save a text style or a set of effects to reuse: select a layer, open the style menu in Text or Effects, and choose Create style.",
			});
		}
		for (const st of styles) {
			const row = styleSec.createDiv({ cls: "dc-token-row dc-style-asset is-clickable", attr: { "aria-label": `Apply ${st.name}` } });
			if (st.text) {
				const sample = row.createSpan({ cls: "dc-style-sample", text: "Ag" });
				sample.setCssStyles({ fontFamily: st.text.fontFamily, fontWeight: String(st.text.fontWeight) });
			} else setIcon(row.createSpan({ cls: "dc-token-icon" }), "sparkles");
			row.createSpan({ cls: "dc-token-name", text: st.name });
			row.createSpan({ cls: "dc-token-value", text: st.text ? `${st.text.fontFamily} ${st.text.fontSize}` : `${st.effects?.length ?? 0} effect${st.effects?.length === 1 ? "" : "s"}` });
			row.addEventListener("click", () => {
				const ids = ed.selectedNodes().filter((n) => st.kind === "effect" || n.type === "text").map((n) => n.id);
				if (!ids.length) return void new Notice(st.kind === "text" ? `Select text layers to give them ${st.name}.` : `Select layers to give them ${st.name}.`);
				applyStyle(ed, ids, st.id);
			});
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				const menu = new PopMenu();
				menu.addItem((i) => i.setTitle("Select layers using it").setIcon("mouse-pointer-2").onClick(() => ed.select(styleUsers(ed.doc, st.id).filter((n) => ed.doc.pageOf(n.id)?.id === ed.pageId).map((n) => n.id))));
				menu.addItem((i) =>
					i.setTitle("Rename…").setIcon("pencil").onClick(() => {
						void promptName(this.host.app, "Rename style", st.name, "Rename").then((name) => name && renameStyle(ed, st.id, name));
					}),
				);
				menu.addItem((i) => i.setTitle("Delete").setIcon("trash-2").onClick(() => deleteStyle(ed, st.id)));
				menu.showAtMouseEvent(e);
			});
		}

		const tokSec = this.section("Tokens", tokens.length, (head) => {
			const sys = head.createEl("button", { cls: "dc-asset-edit clickable-icon", attr: { "aria-label": "Add a design system" } });
			setIcon(sys, "palette");
			sys.addEventListener("click", () => this.host.openDesignSystems());
			const edit = head.createEl("button", { cls: "dc-asset-edit clickable-icon", attr: { "aria-label": "Edit tokens" } });
			setIcon(edit, "square-pen");
			edit.addEventListener("click", () => this.host.openVariables());
		});
		if (!tokens.length) {
			tokSec.createDiv({
				cls: "dc-hint",
				text: q ? "No tokens match." : "Tokens are named colours and sizes you can reuse and switch between modes. Start from a ready-made design system, capture a website, or add your own with the edit button.",
			});
			if (!q) {
				const start = tokSec.createEl("button", { cls: "dc-btn dc-wide", text: "Add a design system" });
				setIcon(start.createSpan({ cls: "dc-btn-icon" }), "palette");
				start.prepend(start.lastChild as Node);
				start.addEventListener("click", () => this.host.openDesignSystems());
			}
		}
		let lastCol = "";
		const multi = collections(ed.doc).length > 1;
		for (const t of tokens) {
			if (multi && t.collection.id !== lastCol) {
				lastCol = t.collection.id;
				tokSec.createDiv({ cls: "dc-asset-group", text: t.collection.name });
			}
			const mode = t.collection.modes[0];
			const value = mode ? t.variable.values[mode.id] : undefined;
			const row = tokSec.createDiv({ cls: "dc-token-row" });
			if (t.variable.type === "color") {
				const sw = row.createSpan({ cls: "dc-swatch" });
				sw.style.setProperty("--dc-swatch", String(value ?? "transparent"));
			} else {
				setIcon(row.createSpan({ cls: "dc-token-icon" }), "ruler");
			}
			row.createSpan({ cls: "dc-token-name", text: t.variable.name });
			const vals = row.createSpan({ cls: "dc-token-value" });
			// Show every mode's value, so light and dark can be compared at a glance.
			t.collection.modes.forEach((m, i) => {
				const v = t.variable.values[m.id];
				if (i) vals.createSpan({ cls: "dc-token-sep", text: " / " });
				vals.createSpan({ text: v === undefined ? "–" : typeof v === "number" ? `${v}` : String(v).toUpperCase().replace(/^#/, "") });
			});
			if (t.collection.modes.length > 1) row.title = t.collection.modes.map((m) => `${m.name}: ${t.variable.values[m.id] ?? "–"}`).join("\n");
			if (t.variable.type === "color") {
				row.addClass("is-clickable");
				row.addEventListener("click", () => this.applyColor(t.variable.id, t.variable.name));
			}
		}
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
		drawThumbnail(canvas, this.editor.doc, id, this.host.measurer, this.host.images, 6 * (window.devicePixelRatio || 1), this.editor.shaders);
	}

	/** Selects a component and brings it into view. */
	private reveal(id: string, pageId: string): void {
		const ed = this.editor;
		if (pageId !== ed.pageId) {
			new Notice("That component is on another page.");
			return;
		}
		ed.select([id]);
		const box = ed.selectionBounds();
		if (box) ed.zoomToRect(box, 96, 2);
	}

	/** Binds the selection's fill (text colour for text) to a colour token. */
	private applyColor(variableId: string, name: string): void {
		const ed = this.editor;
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
