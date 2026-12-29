import { linksOf } from "../engine/node-links";
import { emptyState } from "./empty-state";
import { setIcon } from "obsidian";
import { Editor } from "../engine/editor";
import { hasLayout, listedChildren } from "../engine/layout";
import { isArea } from "../engine/areas";
import { DNode, isContainer } from "../engine/types";

const ICONS: Record<string, string> = {
	frame: "frame",
	group: "group",
	rect: "square",
	ellipse: "circle",
	polygon: "triangle",
	path: "spline",
	line: "minus",
	text: "type",
	icon: "smile",
};

/** Auto layout frames show which way they flow, so they read apart from plain frames at a glance. */
const LAYOUT_ICONS = { vertical: "align-vertical-justify-start", horizontal: "align-horizontal-justify-start", grid: "layout-grid" } as const;

const BOOLEAN_ICONS = { union: "squares-unite", subtract: "squares-subtract", intersect: "squares-intersect", exclude: "squares-exclude" } as const;

/** The icon for a layer, in the layers list and at the top of the properties panel. */
export function layerIcon(n: DNode): string {
	if (isArea(n)) return "square-dashed";
	if (n.isMask) return "venetian-mask";
	if (n.booleanOp) return BOOLEAN_ICONS[n.booleanOp];
	if (n.isComponentSet) return "boxes";
	if (n.isComponent) return "component";
	if (n.instanceOf) return "diamond";
	if (n.type === "frame" && n.layout) return LAYOUT_ICONS[n.layout.direction] ?? "frame";
	if (n.type === "polygon" && n.innerRadius) return "star";
	return ICONS[n.type] ?? "square";
}

/** What the icon means, for its tooltip: auto layout and its direction, or the kind of layer. */
export function layerKind(n: DNode): string {
	if (isArea(n)) return "Area";
	if (n.type === "frame" && n.layout) return n.layout.direction === "grid" ? "Auto layout: grid" : `Auto layout: ${n.layout.direction}`;
	if (n.isComponentSet) return "Component set";
	if (n.isComponent) return "Component";
	if (n.instanceOf) return "Instance";
	if (n.isMask) return "Mask";
	if (n.booleanOp) return `Boolean: ${n.booleanOp}`;
	return n.type === "rect" ? "Rectangle" : n.type[0].toUpperCase() + n.type.slice(1);
}

type DropPlace = "above" | "below" | "inside";

/** The left-hand panel: the layer tree, top of the stack first. */
export class LayersPanel {
	private readonly list: HTMLElement;
	/** Goes to Design with the frame tool ready. */
	drawFrame?: () => void;
	private readonly expanded = new Set<string>();
	/** A click's open or close of a row, held back a moment so a double-click (rename) can cancel it. */
	private toggleTimer = 0;
	private frame = 0;
	private renaming: string | null = null;
	private dragIds: string[] = [];
	private anchor: string | null = null;
	private lastStructure = "";
	/** Mentions a layer in an open request box; true when it did. */
	mention: ((id: string) => boolean) | null = null;
	private swallowClick = false;

	constructor(private readonly el: HTMLElement, private readonly editor: Editor) {
		el.addClass("dc-layers");
		this.list = el.createDiv({ cls: "dc-layer-list" });
		this.list.addEventListener("click", (e) => {
			if (e.target === this.list) editor.select([]);
		});
		editor.on("doc", () => this.schedule());
		editor.on("selection", () => {
			this.revealSelection();
			// Selection alone only changes highlights; rebuilding rows would break double-click to rename.
			if (this.structure() === this.lastStructure) this.updateSelection();
			else this.schedule();
		});
		editor.on("overlay", () => this.updateHover());
		this.render();
	}

	dispose(): void {
		if (this.frame) window.cancelAnimationFrame(this.frame);
		window.clearTimeout(this.toggleTimer);
	}

	private schedule(): void {
		if (this.frame || this.renaming) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			// Most edits (moving, resizing, recolouring) leave the rows as they are.
			if (this.structure() === this.lastStructure) this.updateSelection();
			else this.render();
		});
	}

	/** Opens the ancestors of selected layers so they are visible in the tree. */
	private revealSelection(): void {
		for (const id of this.editor.selection) {
			for (const a of this.editor.doc.ancestors(id)) if (a.type !== "page") this.expanded.add(a.id);
		}
	}

	/** Rows in display order, for range selection. */
	private visibleRows(): string[] {
		const out: string[] = [];
		const visit = (n: DNode) => {
			for (const id of listedChildren(n)) {
				const c = this.editor.doc.get(id);
				if (!c) continue;
				out.push(c.id);
				if (this.expanded.has(c.id)) visit(c);
			}
		};
		visit(this.editor.page);
		return out;
	}

	/** What the rows show, apart from selection. */
	private structure(): string {
		const ed = this.editor;
		return JSON.stringify(
			this.visibleRows().map((id) => {
				const n = ed.doc.must(id);
				return [id, n.name, n.type, n.visible, n.locked, n.children.length, this.expanded.has(id), linksOf(n).join("|"), !!n.isComponent, !!n.isComponentSet, !!n.instanceOf, !!n.sourceId, n.booleanOp ?? "", !!n.isMask, n.type === "frame" ? (n.layout?.direction ?? "") : "", n.innerRadius ?? 0];
			}),
		);
	}

	private updateSelection(): void {
		const ed = this.editor;
		const sel = new Set(ed.selection);
		this.list.querySelectorAll<HTMLElement>(".dc-layer").forEach((row) => {
			const id = row.dataset.id ?? "";
			row.toggleClass("is-selected", sel.has(id));
			row.toggleClass("is-parent-selected", !sel.has(id) && ed.doc.nodes.has(id) && ed.doc.ancestors(id).some((a) => sel.has(a.id)));
		});
		const first = this.list.querySelector<HTMLElement>(".dc-layer.is-selected");
		if (first && ed.selection.length === 1) first.scrollIntoView({ block: "nearest" });
	}

	render(): void {
		const ed = this.editor;
		this.lastStructure = this.structure();
		const scroll = this.list.scrollTop;
		this.list.empty();
		const page = ed.page;
		if (!page.children.length) {
			emptyState(this.list, { art: "frame", title: "No layers yet", action: this.drawFrame && { icon: "frame", label: "Draw a frame", run: this.drawFrame } });
			return;
		}
		const sel = new Set(ed.selection);
		const walk = (n: DNode, depth: number, hiddenParent: boolean) => {
			for (const id of listedChildren(n)) {
				const c = ed.doc.get(id);
				if (!c) continue;
				this.row(c, depth, sel, hiddenParent);
				if (this.expanded.has(c.id) && c.children.length) walk(c, depth + 1, hiddenParent || !c.visible);
			}
		};
		walk(page, 0, false);
		this.list.scrollTop = scroll;
		const first = this.list.querySelector(".dc-layer.is-selected");
		if (first && ed.selection.length === 1) (first as HTMLElement).scrollIntoView({ block: "nearest" });
	}

	private row(n: DNode, depth: number, sel: Set<string>, hiddenParent: boolean): void {
		const ed = this.editor;
		const row = this.list.createDiv({ cls: "dc-layer" });
		row.dataset.id = n.id;
		row.setCssProps({ "--dc-depth": String(depth) });
		row.toggleClass("is-selected", sel.has(n.id));
		row.toggleClass("is-parent-selected", !sel.has(n.id) && ed.doc.ancestors(n.id).some((a) => sel.has(a.id)));
		row.toggleClass("is-hidden", !n.visible || hiddenParent);
		row.toggleClass("is-top-frame", n.type === "frame" && n.parent === ed.pageId);
		row.draggable = true;
		// Thin guides show which container a nested layer is in.
		if (depth) row.createSpan({ cls: "dc-layer-guides" });

		const twisty = row.createSpan({ cls: "dc-layer-twisty" });
		if (isContainer(n) && n.children.length) {
			setIcon(twisty, this.expanded.has(n.id) ? "chevron-down" : "chevron-right");
			twisty.addEventListener("click", (e) => {
				e.stopPropagation();
				if (this.expanded.has(n.id)) this.expanded.delete(n.id);
				else this.expanded.add(n.id);
				this.render();
			});
		}
		const iconEl = row.createSpan({ cls: "dc-layer-icon" });
		setIcon(iconEl, layerIcon(n));
		iconEl.toggleClass("is-auto-layout", n.type === "frame" && !!n.layout);
		iconEl.setAttr("title", layerKind(n));
		if (n.isComponent || n.isComponentSet || n.instanceOf) row.addClass("is-component");
		else if (n.sourceId) row.addClass("in-instance");
		const name = row.createSpan({ cls: "dc-layer-name", text: n.name });
		if (n.link) {
			const badge = row.createSpan({ cls: "dc-layer-link", attr: { "aria-label": `Links to ${linksOf(n).join(", ")}` } });
			setIcon(badge, "link");
		}

		const tools = row.createSpan({ cls: "dc-layer-tools" });
		const lock = tools.createSpan({ cls: "dc-layer-tool clickable-icon" + (n.locked ? " is-on" : "") });
		setIcon(lock, n.locked ? "lock" : "lock-open");
		lock.setAttr("aria-label", n.locked ? "Unlock" : "Lock");
		lock.addEventListener("click", (e) => {
			e.stopPropagation();
			if (ed.allowEdit()) ed.setLocked([n.id], !n.locked);
		});
		const eye = tools.createSpan({ cls: "dc-layer-tool clickable-icon" + (!n.visible ? " is-on" : "") });
		setIcon(eye, n.visible ? "eye" : "eye-off");
		eye.setAttr("aria-label", n.visible ? "Hide" : "Show");
		eye.addEventListener("click", (e) => {
			e.stopPropagation();
			if (ed.allowEdit()) ed.setVisible([n.id], !n.visible);
		});

		// While a request box is open, a press on a row mentions the layer instead of selecting it.
		row.addEventListener("pointerdown", (e) => {
			if (e.button !== 0 || !this.mention?.(n.id)) return;
			e.preventDefault();
			this.swallowClick = true;
		});
		row.addEventListener("click", (e) => {
			if (this.swallowClick) {
				this.swallowClick = false;
				return;
			}
			this.onRowClick(n.id, e);
		});
		row.addEventListener("dblclick", (e) => {
			e.stopPropagation();
			window.clearTimeout(this.toggleTimer);
			if (ed.allowEdit()) this.startRename(n.id, name);
		});
		row.addEventListener("mouseenter", () => {
			ed.hover = n.id;
			ed.emit("overlay");
		});
		row.addEventListener("mouseleave", () => {
			if (ed.hover === n.id) {
				ed.hover = null;
				ed.emit("overlay");
			}
		});

		row.addEventListener("dragstart", (e) => {
			if (!ed.allowEdit()) return e.preventDefault();
			this.dragIds = ed.selection.includes(n.id) ? [...ed.selection] : [n.id];
			e.dataTransfer?.setData("text/plain", n.name);
			if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
			row.addClass("is-dragging");
		});
		row.addEventListener("dragend", () => {
			this.dragIds = [];
			this.clearDropMarks();
		});
		row.addEventListener("dragover", (e) => {
			if (!this.dragIds.length) return;
			const place = this.dropPlace(n, row, e);
			if (!place) return;
			e.preventDefault();
			this.clearDropMarks();
			row.addClass(`is-drop-${place}`);
		});
		row.addEventListener("dragleave", () => row.removeClass("is-drop-above", "is-drop-below", "is-drop-inside"));
		row.addEventListener("drop", (e) => {
			e.preventDefault();
			const place = this.dropPlace(n, row, e);
			const ids = this.dragIds;
			this.dragIds = [];
			this.clearDropMarks();
			if (!place || !ids.length) return;
			if (place === "inside") {
				this.expanded.add(n.id);
				ed.moveInTree(ids, n.id, n.children.length);
				return;
			}
			const parentId = n.parent as string;
			const parent = ed.doc.must(parentId);
			const index = parent.children.indexOf(n.id);
			// Auto layout is listed first to last, so "below" comes later. Anything else shows the front first, so "above" does.
			const later = place === (hasLayout(parent) ? "below" : "above");
			ed.moveInTree(ids, parentId, later ? index + 1 : index);
		});
	}

	private dropPlace(n: DNode, row: HTMLElement, e: DragEvent): DropPlace | null {
		if (this.dragIds.includes(n.id) || this.dragIds.some((id) => this.editor.doc.isAncestor(id, n.id))) return null;
		const r = row.getBoundingClientRect();
		const y = (e.clientY - r.top) / r.height;
		if (isContainer(n) && y > 0.25 && y < 0.75) return "inside";
		return y < 0.5 ? "above" : "below";
	}

	private clearDropMarks(): void {
		this.list.querySelectorAll(".is-drop-above, .is-drop-below, .is-drop-inside, .is-dragging").forEach((el) => {
			el.removeClass("is-drop-above", "is-drop-below", "is-drop-inside", "is-dragging");
		});
	}

	private onRowClick(id: string, e: MouseEvent): void {
		const ed = this.editor;
		if (e.shiftKey && this.anchor) {
			const rows = this.visibleRows();
			const a = rows.indexOf(this.anchor);
			const b = rows.indexOf(id);
			if (a >= 0 && b >= 0) {
				const range = rows.slice(Math.min(a, b), Math.max(a, b) + 1);
				// Keep a range at one level so it can be moved and grouped.
				const parent = ed.doc.get(id)?.parent;
				ed.select(range.filter((r) => ed.doc.get(r)?.parent === parent));
				return;
			}
		}
		if (e.metaKey || e.ctrlKey) ed.toggleSelect(id);
		else {
			// A plain click on a layer that holds others opens it; clicking it again while it is the selection closes it.
			const again = ed.selection.length === 1 && ed.selection[0] === id;
			ed.select([id]);
			// Bring it into view: the frame or layer fills the canvas, up to 200% so a small icon isn't blown up.
			if (!again) {
				const box = ed.selectionBounds();
				const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
				if (box) ed.glideToRect(box, 72, 2, still ? undefined : { request: (cb) => window.requestAnimationFrame(cb), cancel: (id) => window.cancelAnimationFrame(id) });
			}
			const n = ed.doc.get(id);
			if (n && isContainer(n) && n.children.length && (again || !this.expanded.has(id))) {
				window.clearTimeout(this.toggleTimer);
				this.toggleTimer = window.setTimeout(() => {
					if (this.renaming) return;
					if (again && this.expanded.has(id)) this.expanded.delete(id);
					else this.expanded.add(id);
					this.render();
				}, 250);
			}
		}
		this.anchor = id;
	}

	startRename(id: string, nameEl?: HTMLElement): void {
		const el = nameEl ?? this.list.querySelector<HTMLElement>(`[data-id="${id}"] .dc-layer-name`);
		const n = this.editor.doc.get(id);
		if (!el || !n) return;
		this.renaming = id;
		const input = createEl("input", { type: "text", cls: "dc-layer-rename", value: n.name });
		el.replaceWith(input);
		input.focus();
		input.select();
		let done = false;
		const finish = (save: boolean) => {
			if (done) return;
			done = true;
			this.renaming = null;
			if (save && input.value.trim() && input.value !== n.name) this.editor.rename(id, input.value);
			this.render();
		};
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") finish(true);
			if (e.key === "Escape") finish(false);
		});
		input.addEventListener("blur", () => finish(true));
		input.addEventListener("click", (e) => e.stopPropagation());
	}

	private updateHover(): void {
		const hover = this.editor.hover;
		this.list.querySelectorAll(".dc-layer").forEach((el) => {
			(el as HTMLElement).toggleClass("is-hover", (el as HTMLElement).dataset.id === hover);
		});
	}
}
