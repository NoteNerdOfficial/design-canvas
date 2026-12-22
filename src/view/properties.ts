import { Menu, setIcon } from "obsidian";
import { Editor } from "../engine/editor";
import { instanceRootOf, parseVariant, variantProperties } from "../engine/components";
import { collections, findVariable, getPath } from "../engine/variables";
import { hasLayout, sizingOf } from "../engine/layout";
import { apply } from "../engine/geometry";
import { AutoLayout, VariableType, DNode, DropShadow, Effect, HConstraint, VConstraint, ImagePaint, ImageScaleMode, LayerBlur, LayoutAlign, LayoutDirection, SizingMode, TextResize, TextStyle } from "../engine/types";
import { Field, colorField, iconButton, numberField, segmented } from "./fields";

export interface PropertiesHost {
	exportSelection(format: "png" | "svg" | "code"): void;
	/** Lets the user choose a vault image; resolves to its path. */
	chooseImage(): Promise<string | null>;
	/** A URL the panel can show as a thumbnail. */
	imageUrl(path: string): string | null;
	openVariables(): void;
	/** Starts editing a path layer's points on the canvas. */
	editPath(id: string): void;
	/** Suggests notes as the user types a link; calls back with the chosen link text. */
	attachLinkSuggest(input: HTMLInputElement, onChoose: (link: string) => void): void;
	openLink(link: string, split: boolean): void;
	/** True when link text points at a file that exists. */
	linkResolves(link: string): boolean;
}

const FONT_SUGGESTIONS = ["Inter", "system-ui", "Helvetica Neue", "Arial", "Georgia", "Times New Roman", "Menlo", "SF Pro Display", "Roboto", "Segoe UI"];
const WEIGHTS: [number, string][] = [
	[100, "Thin"],
	[200, "Extra light"],
	[300, "Light"],
	[400, "Regular"],
	[500, "Medium"],
	[600, "Semibold"],
	[700, "Bold"],
	[800, "Extra bold"],
	[900, "Black"],
];

/** Converts rgb()/rgba() from computed styles to #rrggbb for the colour field. */
function toHex(color: string): string {
	const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color);
	if (!m) return color.startsWith("#") ? color : "#f0f0f0";
	return "#" + [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("");
}

/** Common value of a property across nodes, or null when they differ. */
function common<T>(nodes: DNode[], get: (n: DNode) => T): T | null {
	if (!nodes.length) return null;
	const first = get(nodes[0]);
	return nodes.every((n) => JSON.stringify(get(n)) === JSON.stringify(first)) ? first : null;
}

const TYPE_LABELS: Record<string, string> = {
	frame: "Frame",
	group: "Group",
	rect: "Rectangle",
	ellipse: "Ellipse",
	polygon: "Polygon",
	path: "Path",
	line: "Line",
	text: "Text",
};

/** The right-hand panel: properties of the selection. */
export class PropertiesPanel {
	private fields: Field[] = [];
	private signature = "";
	private frame = 0;

	constructor(private readonly el: HTMLElement, private readonly editor: Editor, private readonly host: PropertiesHost) {
		el.addClass("dc-props");
		editor.on("selection", () => this.schedule());
		editor.on("doc", () => this.schedule());
		this.render();
	}

	private schedule(): void {
		if (this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			this.refresh();
		});
	}

	dispose(): void {
		if (this.frame) window.cancelAnimationFrame(this.frame);
	}

	private nodes(): DNode[] {
		return this.editor.selectedNodes();
	}

	/** Rebuilds when the shape of the panel changes, otherwise just updates values. */
	refresh(): void {
		const nodes = this.nodes();
		const sig = this.signatureOf(nodes);
		if (sig !== this.signature) this.render();
		else this.fields.forEach((f) => f.update());
	}

	private ids(): string[] {
		return [...this.editor.selection];
	}

	private edit(fn: (n: DNode) => void, key: string): void {
		this.editor.updateNodes(this.ids(), fn, key);
	}

	/** Changes that need the panel rebuilt rather than just refreshed. */
	private signatureOf(nodes: DNode[]): string {
		return JSON.stringify(
			nodes.map((n) => [n.id, n.type, n.fills.map((f) => f.type), n.strokes.length, n.effects.map((e) => e.type), n.parent, !!n.layout, hasLayout(this.editor.doc.get(n.parent)), !!n.isComponent, !!n.isComponentSet, n.instanceOf, n.sourceId]),
		);
	}

	private section(title: string, actions?: (header: HTMLElement) => void): HTMLElement {
		const sec = this.el.createDiv({ cls: "dc-section" });
		const header = sec.createDiv({ cls: "dc-section-header" });
		header.createSpan({ cls: "dc-section-title", text: title });
		if (actions) actions(header.createDiv({ cls: "dc-section-actions" }));
		return sec.createDiv({ cls: "dc-section-body" });
	}

	private add(f: Field): Field {
		this.fields.push(f);
		return f;
	}

	render(): void {
		const nodes = this.nodes();
		this.signature = this.signatureOf(nodes);
		this.fields = [];
		this.el.empty();
		if (!nodes.length) return this.renderEmpty();

		const ed = this.editor;
		const head = this.el.createDiv({ cls: "dc-props-head" });
		const types = new Set(nodes.map((n) => n.type));
		head.createSpan({
			cls: "dc-props-kind",
			text: nodes.length === 1 ? (nodes[0].isComponentSet ? "Component set" : nodes[0].isComponent ? "Component" : nodes[0].instanceOf ? "Instance" : nodes[0].type === "polygon" && nodes[0].innerRadius ? "Star" : TYPE_LABELS[nodes[0].type] ?? "Layer") : types.size === 1 ? `${nodes.length} × ${TYPE_LABELS[nodes[0].type]}` : `${nodes.length} layers`,
		});

		// Alignment.
		const align = this.el.createDiv({ cls: "dc-align-row" });
		const canAlign = ed.topSelection().length > 1 || nodes.some((n) => ed.doc.get(n.parent)?.type !== "page");
		const alignButtons: [Parameters<Editor["align"]>[0], string, string][] = [
			["left", "align-start-vertical", "Align left (⌥A)"],
			["hcenter", "align-center-vertical", "Align horizontal centres (⌥H)"],
			["right", "align-end-vertical", "Align right (⌥D)"],
			["top", "align-start-horizontal", "Align top (⌥W)"],
			["vcenter", "align-center-horizontal", "Align vertical centres (⌥V)"],
			["bottom", "align-end-horizontal", "Align bottom (⌥S)"],
		];
		for (const [kind, icon, tip] of alignButtons) {
			const b = iconButton(align, icon, tip, () => ed.align(kind));
			if (!canAlign) b.addClass("is-disabled");
		}
		if (ed.topSelection().length >= 3) {
			iconButton(align, "align-horizontal-distribute-center", "Distribute horizontally", () => ed.distribute("x"));
			iconButton(align, "align-vertical-distribute-center", "Distribute vertically", () => ed.distribute("y"));
		}

		this.renderComponent(nodes);
		this.renderLayout(nodes);
		if (nodes.every((n) => n.type === "frame")) this.renderAutoLayout(nodes);
		if (nodes.every((n) => { const p = ed.doc.get(n.parent); return p?.type === "frame" && !p.layout; })) this.renderConstraints();
		this.renderLayer(nodes);
		if (nodes.every((n) => n.type === "polygon")) this.renderPolygon();
		if (nodes.every((n) => n.type === "line")) this.renderLineEnds();
		if (nodes.length === 1 && nodes[0].type === "path") this.renderPath(nodes[0]);
		if (nodes.every((n) => n.type === "text")) this.renderText(nodes);
		if (nodes.every((n) => n.type !== "group" && n.type !== "line")) this.renderFills(nodes);
		if (nodes.every((n) => n.type !== "group")) this.renderStrokes(nodes);
		this.renderEffects(nodes);
		this.renderLink();

		const exp = this.section("Export");
		const row = exp.createDiv({ cls: "dc-row" });
		const png = row.createEl("button", { text: "PNG 2x", cls: "dc-btn" });
		png.addEventListener("click", () => this.host.exportSelection("png"));
		const svg = row.createEl("button", { text: "SVG", cls: "dc-btn" });
		svg.addEventListener("click", () => this.host.exportSelection("svg"));
		const code = row.createEl("button", { text: "Code", cls: "dc-btn" });
		code.addEventListener("click", () => this.host.exportSelection("code"));
	}

	private renderEmpty(): void {
		const ed = this.editor;
		const body = this.section("Canvas");
		body.createDiv({ cls: "dc-hint", text: "Select a layer to edit it, or pick a tool from the toolbar to draw." });
		const vars = body.createDiv({ cls: "dc-row" });
		const vb = vars.createEl("button", { cls: "dc-btn dc-grow" });
		setIcon(vb.createSpan({ cls: "dc-instance-icon" }), "variable");
		const count = collections(ed.doc)[0]?.variables.length ?? 0;
		vb.createSpan({ text: count ? `Variables (${count})` : "Variables" });
		vb.addEventListener("click", () => this.host.openVariables());
		this.modeRow(body, () => [ed.pageId]);
		const bg = body.createDiv({ cls: "dc-paint-row" });
		bg.createSpan({ cls: "dc-grow", text: "Background" });
		const page = () => ed.page;
		const pageFill = () => {
			const f = page().fills.find((p) => p.visible);
			return f && f.type === "solid" ? f.color : null;
		};
		const field = colorField(bg, {
			get: () => pageFill() ?? toHex(ed.themeCanvas),
			set: (hex) => ed.updateNodes([ed.pageId], (n) => (n.fills = [{ type: "solid", color: hex, opacity: 1, visible: true }]), "canvas-color", "Canvas colour"),
		});
		this.add(field);
		const reset = iconButton(bg, "rotate-ccw", "Follow the theme", () => ed.updateNodes([ed.pageId], (n) => (n.fills = []), undefined, "Canvas colour"));
		const resetField: Field = { el: reset, update: () => reset.toggleClass("is-disabled", pageFill() === null) };
		resetField.update();
		this.add(resetField);
		const row = body.createDiv({ cls: "dc-row dc-check-row" });
		const cb = row.createEl("input", { type: "checkbox" });
		cb.checked = ed.snapToPixels;
		cb.id = "dc-snap-pixels";
		row.createEl("label", { text: "Snap to pixel grid", attr: { for: "dc-snap-pixels" } });
		cb.addEventListener("change", () => (ed.snapToPixels = cb.checked));
		const keys = this.section("Shortcuts");
		const list: [string, string][] = [
			["V / H", "Move / hand"],
			["F R O L T", "Frame, rectangle, ellipse, line, text"],
			["⇧L / N", "Arrow / sticky note"],
			["P", "Pen: click for corners, drag for curves, Enter to finish; double-click a path to edit its points"],
			["Space + drag", "Pan"],
			["⌘ scroll / pinch", "Zoom"],
			["⇧1 / ⇧2", "Zoom to fit / selection"],
			["⌘G / ⌘⇧G", "Group / ungroup"],
			["⌘⌥G", "Frame selection"],
			["⌘D / ⌥ drag", "Duplicate"],
			["⌘ click", "Select inside groups"],
			["Enter / Esc", "Select children / parent"],
			["⇧A", "Add auto layout"],
			["⌥⌘K / ⌥⌘B", "Create component / detach"],
			["⌥ hover", "Measure distances"],
			["⇧⌘K", "Place image"],
			["⌘F", "Find layers and text"],
			["⌘\\", "Hide or show panels and toolbar"],
		];
		for (const [k, v] of list) {
			const r = keys.createDiv({ cls: "dc-key-row" });
			r.createSpan({ cls: "dc-kbd", text: k });
			r.createSpan({ text: v });
		}
	}

	private renderLayout(nodes: DNode[]): void {
		const ed = this.editor;
		const body = this.section("Layout");
		const ids = () => this.ids();
		const rel = (n: DNode) => {
			const parent = ed.doc.get(n.parent);
			const origin = parent && parent.type !== "page" ? apply(ed.doc.worldMatrix(parent.id), { x: 0, y: 0 }) : { x: 0, y: 0 };
			const b = ed.doc.worldBounds(n.id);
			return { x: b.x - origin.x, y: b.y - origin.y };
		};
		const grid = body.createDiv({ cls: "dc-grid2" });
		this.add(numberField(grid, ed, { label: "X", get: () => common(this.nodes(), (n) => Math.round(rel(n).x * 100) / 100), set: (v) => ed.setWorldPosition(ids(), v, null, "x") }));
		this.add(numberField(grid, ed, { label: "Y", get: () => common(this.nodes(), (n) => Math.round(rel(n).y * 100) / 100), set: (v) => ed.setWorldPosition(ids(), null, v, "y") }));
		this.add(numberField(grid, ed, { label: "W", min: 0, get: () => common(this.nodes(), (n) => n.width), set: (v) => ed.resizeTo(ids(), v, null, "w") }));
		if (!nodes.every((n) => n.type === "line")) {
			this.add(numberField(grid, ed, { label: "H", min: 1, get: () => common(this.nodes(), (n) => n.height), set: (v) => ed.resizeTo(ids(), null, v, "h") }));
		}
		this.add(numberField(grid, ed, { label: "icon:rotate-cw", tooltip: "Rotation", suffix: "°", precision: 1, get: () => common(this.nodes(), (n) => n.rotation), set: (v) => ed.setRotation(ids(), v, "rot") }));
		if (nodes.every((n) => n.type === "rect" || n.type === "frame")) {
			const radius = grid.createDiv({ cls: "dc-bindable" });
			this.add(numberField(radius, ed, { label: "icon:square-dashed", tooltip: "Corner radius", min: 0, get: () => common(this.nodes(), (n) => n.cornerRadius), set: (v) => this.edit((n) => (n.cornerRadius = v), "radius") }));
			this.bindButton(radius, "cornerRadius", "number");
		}
		this.renderSizing(body, nodes);
		if (nodes.every((n) => n.type === "frame")) this.modeRow(body, () => this.ids());
		if (nodes.every((n) => n.type === "frame")) {
			const row = body.createDiv({ cls: "dc-row dc-check-row" });
			const cb = row.createEl("input", { type: "checkbox" });
			cb.id = "dc-clip";
			row.createEl("label", { text: "Clip content", attr: { for: "dc-clip" } });
			const f: Field = { el: row, update: () => (cb.checked = common(this.nodes(), (n) => !!n.clipsContent) ?? false) };
			cb.addEventListener("change", () => this.edit((n) => (n.clipsContent = cb.checked), "clip"));
			f.update();
			this.add(f);
		}
	}

	/** Fixed / hug / fill pickers, where at least one choice besides fixed applies. */
	private renderSizing(body: HTMLElement, nodes: DNode[]): void {
		const ed = this.editor;
		const parentLayout = nodes.every((n) => hasLayout(ed.doc.get(n.parent)) && !n.absolute);
		const canHug = nodes.every((n) => hasLayout(n) || n.type === "text");
		if (!parentLayout && !canHug) return;
		const grid = body.createDiv({ cls: "dc-grid2 dc-sizing" });
		const labels: Record<SizingMode, string> = { fixed: "Fixed", hug: "Hug", fill: "Fill" };
		for (const axis of ["h", "v"] as const) {
			const wrap = grid.createDiv({ cls: "dc-sizing-field" });
			wrap.createSpan({ cls: "dc-sizing-label", text: axis === "h" ? "W" : "H" });
			const sel = wrap.createEl("select", { cls: "dropdown" });
			const modes: SizingMode[] = ["fixed", ...(canHug ? (["hug"] as const) : []), ...(parentLayout ? (["fill"] as const) : [])];
			for (const m of modes) sel.createEl("option", { value: m, text: labels[m] });
			const mixed = sel.createEl("option", { value: "", text: "Mixed" });
			mixed.disabled = true;
			sel.title = axis === "h" ? "Width: fixed, hug contents or fill container" : "Height: fixed, hug contents or fill container";
			sel.addEventListener("change", () => sel.value && ed.setSizing(axis, sel.value as SizingMode));
			const f: Field = {
				el: wrap,
				update: () => {
					const v = common(this.nodes(), (n) => sizingOf(n, ed.doc.get(n.parent))[axis]);
					sel.value = v ?? "";
				},
			};
			f.update();
			this.add(f);
		}
		if (nodes.every((n) => hasLayout(ed.doc.get(n.parent)))) {
			const row = body.createDiv({ cls: "dc-row dc-check-row" });
			const cb = row.createEl("input", { type: "checkbox" });
			cb.id = "dc-absolute";
			row.createEl("label", { text: "Ignore auto layout", attr: { for: "dc-absolute" } });
			const f: Field = { el: row, update: () => (cb.checked = common(this.nodes(), (n) => !!n.absolute) ?? false) };
			cb.addEventListener("change", () => this.edit((n) => (n.absolute = cb.checked || undefined), "absolute"));
			f.update();
			this.add(f);
		}
	}

	private renderAutoLayout(nodes: DNode[]): void {
		const ed = this.editor;
		const on = nodes.every((n) => hasLayout(n));
		const off = nodes.every((n) => !n.layout);
		const body = this.section("Auto layout", (actions) => {
			if (off) iconButton(actions, "plus", "Add auto layout (⇧A)", () => ed.addAutoLayout());
			else if (on) iconButton(actions, "minus", "Remove auto layout", () => ed.removeAutoLayout());
		});
		if (!on) {
			if (!off) body.createDiv({ cls: "dc-hint", text: "Some frames use auto layout and some do not." });
			return;
		}
		const layout = (n: DNode) => n.layout as AutoLayout;
		const get = <T>(fn: (l: AutoLayout) => T) => common(this.nodes(), (n) => fn(layout(n)));
		const set = (fn: (l: AutoLayout) => void, key: string) => this.edit((n) => n.layout && fn(n.layout), key);

		const row = body.createDiv({ cls: "dc-row dc-al-row" });
		this.add(
			segmented<LayoutDirection>(
				row,
				[
					{ value: "vertical", icon: "arrow-down", tooltip: "Vertical" },
					{ value: "horizontal", icon: "arrow-right", tooltip: "Horizontal" },
				],
				() => get((l) => l.direction),
				(v) => set((l) => (l.direction = v), "al-dir"),
			),
		);
		this.add(numberField(row, ed, { label: "icon:space", tooltip: "Gap between items", min: 0, get: () => get((l) => l.gap), set: (v) => set((l) => (l.gap = v), "al-gap") }));
		this.bindButton(row, "layout.gap", "number");
		const between = iconButton(row, "align-horizontal-space-between", "Space between", () =>
			set((l) => (l.justify = l.justify === "space-between" ? "start" : "space-between"), "al-justify"),
		);
		this.add({ el: between, update: () => between.toggleClass("is-active", get((l) => l.justify) === "space-between") }).update();

		// A 3 by 3 pad: one dot per placement, laid out like the frame itself.
		const lower = body.createDiv({ cls: "dc-row dc-al-row" });
		const pad = lower.createDiv({ cls: "dc-align-pad" });
		const spots: LayoutAlign[] = ["start", "center", "end"];
		const dots: { el: HTMLElement; col: LayoutAlign; row: LayoutAlign }[] = [];
		for (const r of spots) {
			for (const c of spots) {
				const dot = pad.createDiv({ cls: "dc-align-dot", attr: { "aria-label": `Align ${r === "center" ? "middle" : r === "start" ? "top" : "bottom"} ${c === "center" ? "centre" : c === "start" ? "left" : "right"}` } });
				dot.createDiv({ cls: "dc-align-dot-mark" });
				dot.addEventListener("click", () =>
					set((l) => {
						const horizontal = l.direction === "horizontal";
						const main = horizontal ? c : r;
						l.align = horizontal ? r : c;
						if (l.justify !== "space-between") l.justify = main;
					}, "al-align"),
				);
				dots.push({ el: dot, col: c, row: r });
			}
		}
		this.add({
			el: pad,
			update: () => {
				const dir = get((l) => l.direction);
				const justify = get((l) => l.justify);
				const align = get((l) => l.align);
				for (const d of dots) {
					const main = dir === "horizontal" ? d.col : d.row;
					const cross = dir === "horizontal" ? d.row : d.col;
					d.el.toggleClass("is-active", cross === align && (justify === main || justify === "space-between"));
				}
			},
		}).update();
		const pads = lower.createDiv({ cls: "dc-grid2 dc-grow" });
		const side = (key: keyof AutoLayout["padding"], label: string, tip: string) =>
			this.add(numberField(pads, ed, { label, tooltip: tip, min: 0, get: () => get((l) => l.padding[key]), set: (v) => set((l) => (l.padding[key] = v), `al-pad-${key}`) }));
		side("top", "T", "Top padding");
		side("right", "R", "Right padding");
		side("bottom", "B", "Bottom padding");
		side("left", "L", "Left padding");
	}

	/**
	 * A button that binds a property to a variable. Bound, it shows the
	 * variable's name; the menu picks another, makes one or unbinds.
	 */
	private bindButton(row: HTMLElement, path: string, type: VariableType): void {
		const ed = this.editor;
		const b = row.createEl("button", { cls: "dc-bind clickable-icon" });
		const icon = b.createSpan({ cls: "dc-bind-icon" });
		setIcon(icon, "variable");
		const label = b.createSpan({ cls: "dc-bind-name" });
		const bound = () => {
			const id = ed.boundVariable(this.ids(), path);
			return id ? findVariable(ed.doc, id)?.variable ?? null : null;
		};
		b.addEventListener("click", (e) => {
			const menu = new Menu();
			const c = collections(ed.doc)[0];
			const vars = (c?.variables ?? []).filter((v) => v.type === type);
			const cur = bound();
			for (const v of vars) menu.addItem((i) => i.setTitle(v.name).setChecked(cur?.id === v.id).onClick(() => ed.bindVariable(this.ids(), path, v.id)));
			if (vars.length) menu.addSeparator();
			menu.addItem((i) =>
				i
					.setTitle(type === "color" ? "New colour variable" : "New number variable")
					.setIcon("plus")
					.onClick(() => {
						const first = this.nodes()[0];
						const value = first ? getPath(first, path) : undefined;
						const id = ed.addVariable(type);
						const col = collections(ed.doc)[0];
						if (value !== undefined) for (const m of col.modes) ed.setVariableValue(id, m.id, value as string | number);
						ed.bindVariable(this.ids(), path, id);
					}),
			);
			if (cur) menu.addItem((i) => i.setTitle("Detach variable").setIcon("unlink").onClick(() => ed.bindVariable(this.ids(), path, null)));
			menu.addItem((i) => i.setTitle("Edit variables").setIcon("settings-2").onClick(() => this.host.openVariables()));
			menu.showAtMouseEvent(e);
		});
		const f: Field = {
			el: b,
			update: () => {
				const v = bound();
				b.toggleClass("is-bound", !!v);
				row.toggleClass("is-bound", !!v);
				label.setText(v ? v.name : "");
				b.setAttr("aria-label", v ? `Bound to ${v.name}` : "Bind to a variable");
			},
		};
		f.update();
		this.add(f);
	}

	/** Picks which mode of the variables applies inside these frames or the page. */
	private modeRow(body: HTMLElement, ids: () => string[]): void {
		const ed = this.editor;
		const c = collections(ed.doc)[0];
		if (!c || c.modes.length < 2) return;
		const row = body.createDiv({ cls: "dc-sizing-field dc-mode-row" });
		row.createSpan({ cls: "dc-variant-key", text: "Mode" });
		const sel = row.createEl("select", { cls: "dropdown" });
		sel.createEl("option", { value: "", text: "Auto" });
		for (const m of c.modes) sel.createEl("option", { value: m.id, text: m.name });
		sel.addEventListener("change", () => ed.setMode(ids(), sel.value || null));
		const f: Field = { el: row, update: () => (sel.value = common(ids().map((id) => ed.doc.must(id)), (n) => n.modes?.[c.id] ?? "") ?? "") };
		f.update();
		this.add(f);
	}

	/** Component, component set and instance controls. */
	private renderComponent(nodes: DNode[]): void {
		const ed = this.editor;
		const doc = ed.doc;
		const one = nodes.length === 1 ? nodes[0] : null;
		const button = (row: HTMLElement, text: string, onClick: () => void, cls = "") => {
			const b = row.createEl("button", { text, cls: `dc-btn ${cls}`.trim() });
			b.addEventListener("click", onClick);
			return b;
		};
		if (nodes.length > 1 && nodes.every((n) => n.isComponent)) {
			const body = this.section("Components");
			button(body.createDiv({ cls: "dc-row" }), "Combine as variants", () => ed.combineAsVariants());
			return;
		}
		if (!one) return;
		if (one.isComponentSet) {
			const body = this.section("Component set", (a) => iconButton(a, "plus", "Add variant", () => ed.addVariant(one.id)));
			const props = variantProperties(doc, one.id);
			if (!props.size) body.createDiv({ cls: "dc-hint", text: "Name variants like Size=Small, State=Hover to give them properties." });
			for (const [k, vals] of props) {
				const row = body.createDiv({ cls: "dc-row dc-variant-row" });
				row.createSpan({ cls: "dc-variant-key", text: k });
				row.createSpan({ cls: "dc-variant-values", text: vals.join(", ") });
			}
			return;
		}
		if (one.isComponent) {
			const inSet = doc.get(one.parent)?.isComponentSet;
			const body = this.section(inSet ? "Variant" : "Main component");
			const row = body.createDiv({ cls: "dc-row" });
			button(row, "Create instance", () => ed.createInstanceOf(one.id));
			const count = [...doc.nodes.values()].filter((n) => n.instanceOf === one.id).length;
			body.createDiv({ cls: "dc-hint", text: count === 1 ? "1 instance" : `${count} instances` });
			return;
		}
		const root = one.instanceOf ? one : one.sourceId ? instanceRootOf(doc, one.id) : null;
		if (!root) {
			if (one.type === "frame") {
				const body = this.section("Component");
				button(body.createDiv({ cls: "dc-row" }), "Create component", () => ed.createComponent());
			}
			return;
		}
		const main = doc.get(root.instanceOf);
		const body = this.section(one === root ? "Instance" : "In instance");
		const head = body.createDiv({ cls: "dc-row dc-instance-head" });
		const link = head.createEl("button", { cls: "dc-btn dc-grow dc-instance-main", text: main ? main.name : "Main component missing" });
		setIcon(link.createSpan({ cls: "dc-instance-icon" }), "component");
		link.prepend(link.lastChild as Node);
		link.title = "Go to main component";
		if (main) link.addEventListener("click", () => ed.goToMain());
		else link.addClass("is-disabled");
		const set = main ? doc.get(main.parent) : null;
		if (one === root && main && set?.isComponentSet) {
			const current = parseVariant(main.name);
			for (const [k, vals] of variantProperties(doc, set.id)) {
				const row = body.createDiv({ cls: "dc-sizing-field dc-variant-pick" });
				row.createSpan({ cls: "dc-variant-key", text: k });
				const sel = row.createEl("select", { cls: "dropdown" });
				for (const v of vals) sel.createEl("option", { value: v, text: v });
				sel.value = current[k] ?? "";
				sel.addEventListener("change", () => ed.setVariant(root.id, k, sel.value));
			}
		}
		const hasOverrides = (id: string): boolean => !!doc.get(id)?.overrides?.length || (doc.get(id)?.children ?? []).some(hasOverrides);
		const actions = body.createDiv({ cls: "dc-grid2" });
		const reset = button(actions, "Reset", () => ed.resetSelection());
		reset.title = "Drop overrides so the instance matches its main component";
		if (!hasOverrides(root.id)) reset.addClass("is-disabled");
		if (one === root) button(actions, "Detach", () => ed.detachSelection()).title = "Turn the instance into plain layers";
	}

	/** How children of a normal frame follow when it is resized. */
	private renderConstraints(): void {
		const body = this.section("Constraints");
		const grid = body.createDiv({ cls: "dc-grid2 dc-sizing" });
		const pick = <T extends string>(label: string, tip: string, options: [T, string][], get: (n: DNode) => T, set: (n: DNode, v: T) => void) => {
			const wrap = grid.createDiv({ cls: "dc-sizing-field" });
			wrap.createSpan({ cls: "dc-sizing-label", text: label });
			const sel = wrap.createEl("select", { cls: "dropdown", attr: { title: tip } });
			for (const [v, text] of options) sel.createEl("option", { value: v, text });
			const mixed = sel.createEl("option", { value: "", text: "Mixed" });
			mixed.disabled = true;
			sel.addEventListener("change", () => {
				if (sel.value) this.edit((n) => set(n, sel.value as T), `cons-${label}`);
			});
			const f: Field = { el: wrap, update: () => (sel.value = common(this.nodes(), get) ?? "") };
			f.update();
			this.add(f);
		};
		const cons = (n: DNode) => n.constraints ?? { h: "left" as HConstraint, v: "top" as VConstraint };
		pick<HConstraint>("↔", "Horizontal constraint", [["left", "Left"], ["right", "Right"], ["left-right", "Left & right"], ["center", "Centre"], ["scale", "Scale"]], (n) => cons(n).h, (n, v) => (n.constraints = { ...cons(n), h: v }));
		pick<VConstraint>("↕", "Vertical constraint", [["top", "Top"], ["bottom", "Bottom"], ["top-bottom", "Top & bottom"], ["center", "Centre"], ["scale", "Scale"]], (n) => cons(n).v, (n, v) => (n.constraints = { ...cons(n), v: v }));
	}

	private renderLayer(nodes: DNode[]): void {
		const ed = this.editor;
		const body = this.section("Layer");
		const grid = body.createDiv({ cls: "dc-grid2" });
		this.add(numberField(grid, ed, { label: "icon:blend", tooltip: "Opacity", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => n.opacity), set: (v) => this.edit((n) => (n.opacity = v), "opacity") }));
		void nodes;
	}

	/** Corner count for polygons and stars, and how deep a star's points go. */
	private renderPolygon(): void {
		const ed = this.editor;
		const body = this.section("Shape");
		const grid = body.createDiv({ cls: "dc-grid2" });
		this.add(numberField(grid, ed, { label: "icon:pentagon", tooltip: "Points", min: 3, max: 60, precision: 0, get: () => common(this.nodes(), (n) => n.pointCount ?? 3), set: (v) => this.edit((n) => (n.pointCount = Math.round(v)), "pointCount") }));
		this.add(numberField(grid, ed, { label: "icon:star", tooltip: "Star inner radius (0 makes a polygon)", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => n.innerRadius ?? 0), set: (v) => this.edit((n) => (n.innerRadius = v), "innerRadius") }));
	}

	/** Arrowheads at either end of a line. */
	/** Open or closed, and a way into point editing besides double-click. */
	private renderPath(n: DNode): void {
		const body = this.section("Path");
		const row = body.createDiv({ cls: "dc-row" });
		const cb = row.createEl("input", { type: "checkbox", attr: { id: "dc-path-closed" } });
		cb.checked = !!n.closed;
		row.createEl("label", { text: "Closed", attr: { for: "dc-path-closed" } });
		cb.addEventListener("change", () => this.edit((m) => (m.closed = cb.checked), "closed"));
		const btn = body.createEl("button", { text: "Edit points", cls: "dc-wide-button" });
		btn.addEventListener("click", () => this.host.editPath(n.id));
	}

	private renderLineEnds(): void {
		const ed = this.editor;
		const body = this.section("Ends");
		const grid = body.createDiv({ cls: "dc-grid2" });
		for (const end of ["lineStart", "lineEnd"] as const) {
			const wrap = grid.createDiv({ cls: "dc-sizing-field" });
			wrap.createSpan({ cls: "dc-sizing-label", text: end === "lineStart" ? "Start" : "End" });
			const sel = wrap.createEl("select", { cls: "dropdown" });
			sel.createEl("option", { value: "none", text: "None" });
			sel.createEl("option", { value: "arrow", text: "Arrow" });
			sel.createEl("option", { value: "", text: "Mixed" }).disabled = true;
			sel.addEventListener("change", () => {
				if (sel.value) this.edit((n) => (n[end] = sel.value === "arrow" ? "arrow" : undefined), end);
			});
			const f: Field = { el: wrap, update: () => (sel.value = common(this.nodes(), (n) => n[end] ?? "none") ?? "") };
			f.update();
			this.add(f);
		}
		void ed;
	}

	private renderLink(): void {
		const ed = this.editor;
		const body = this.section("Link");
		const row = body.createDiv({ cls: "dc-link-row" });
		const input = row.createEl("input", { type: "text", cls: "dc-link-input", placeholder: "Link to a note" });
		input.spellcheck = false;
		const open = iconButton(row, "arrow-up-right", "Open link in a new tab (⌘-click to open beside)", (e) => {
			const link = common(this.nodes(), (n) => n.link ?? "");
			if (link) this.host.openLink(link, e.metaKey || e.ctrlKey);
		});
		const clear = iconButton(row, "x", "Remove link", () => ed.setLink(null));
		const commit = (value: string) => {
			const v = value.trim().replace(/^\[\[|\]\]$/g, "");
			const current = common(this.nodes(), (n) => n.link ?? "");
			if (v !== (current ?? "")) ed.setLink(v || null);
		};
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				input.blur();
			} else if (e.key === "Escape") {
				input.value = common(this.nodes(), (n) => n.link ?? "") ?? "";
				input.blur();
			}
			e.stopPropagation();
		});
		input.addEventListener("blur", () => commit(input.value));
		this.host.attachLinkSuggest(input, (link) => {
			input.value = link;
			commit(link);
		});
		this.add({
			el: row,
			update: () => {
				const link = common(this.nodes(), (n) => n.link ?? "");
				if (activeDocument.activeElement !== input) {
					input.value = link ?? "";
					input.placeholder = link === null ? "Mixed" : "Link to a note";
				}
				const has = !!link;
				open.toggleClass("is-hidden", !has);
				clear.toggleClass("is-hidden", !has && link !== null);
				input.toggleClass("is-unresolved", has && !this.host.linkResolves(link));
			},
		}).update();
	}

	private renderText(nodes: DNode[]): void {
		const ed = this.editor;
		const body = this.section("Text");
		const style = <K extends keyof TextStyle>(k: K) => common(this.nodes(), (n) => (n.textStyle as TextStyle)[k]);
		const setStyle = <K extends keyof TextStyle>(k: K, v: TextStyle[K], key: string) =>
			this.edit((n) => {
				if (n.textStyle) n.textStyle = { ...n.textStyle, [k]: v };
			}, key);

		// Font family with suggestions.
		const famRow = body.createDiv({ cls: "dc-row" });
		const fam = famRow.createEl("input", { type: "text", cls: "dc-text-input dc-grow" });
		const listId = `dc-fonts-${Math.random().toString(36).slice(2)}`;
		fam.setAttr("list", listId);
		const dl = famRow.createEl("datalist");
		dl.id = listId;
		for (const f of FONT_SUGGESTIONS) dl.createEl("option", { value: f });
		const famField: Field = {
			el: famRow,
			update: () => {
				if (document.activeElement === fam) return;
				const v = style("fontFamily");
				fam.value = v ?? "";
				fam.placeholder = v === null ? "Mixed" : "Font";
			},
		};
		fam.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") fam.blur();
		});
		fam.addEventListener("change", () => fam.value.trim() && setStyle("fontFamily", fam.value.trim(), "font"));
		famField.update();
		this.add(famField);

		const row2 = body.createDiv({ cls: "dc-grid2" });
		const weight = row2.createEl("select", { cls: "dropdown" });
		for (const [w, label] of WEIGHTS) weight.createEl("option", { value: String(w), text: label });
		const weightField: Field = {
			el: weight,
			update: () => {
				const v = style("fontWeight");
				weight.value = v === null ? "" : String(v);
			},
		};
		weight.addEventListener("change", () => setStyle("fontWeight", Number(weight.value), "weight"));
		weightField.update();
		this.add(weightField);
		this.add(numberField(row2, ed, { label: "icon:a-large-small", tooltip: "Font size", min: 1, get: () => style("fontSize"), set: (v) => setStyle("fontSize", v, "size") }));

		const grid = body.createDiv({ cls: "dc-grid2" });
		const lh = numberField(grid, ed, {
			label: "icon:baseline",
			tooltip: "Line height (empty for auto)",
			min: 0,
			get: () => {
				const v = style("lineHeight");
				return v === null ? null : v;
			},
			set: (v) => setStyle("lineHeight", v, "lh"),
		});
		const lhInput = lh.el.querySelector("input");
		const baseUpdate = lh.update.bind(lh);
		lh.update = () => {
			baseUpdate();
			if (lhInput && document.activeElement !== lhInput && common(this.nodes(), (n) => n.textStyle?.lineHeight ?? null) === null) {
				lhInput.placeholder = "Auto";
			}
		};
		lhInput?.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && lhInput.value.trim() === "") setStyle("lineHeight", null, "lh");
		});
		lh.update();
		this.add(lh);
		this.add(numberField(grid, ed, { label: "icon:space", tooltip: "Letter spacing", get: () => style("letterSpacing"), set: (v) => setStyle("letterSpacing", v, "ls"), step: 0.1 }));

		const row3 = body.createDiv({ cls: "dc-row dc-row-split" });
		this.add(
			segmented(
				row3,
				[
					{ value: "left", icon: "align-left", tooltip: "Align left" },
					{ value: "center", icon: "align-center", tooltip: "Align centre" },
					{ value: "right", icon: "align-right", tooltip: "Align right" },
				],
				() => style("align"),
				(v) => setStyle("align", v, "talign"),
			),
		);
		this.add(
			segmented<TextResize>(
				row3,
				[
					{ value: "width", icon: "move-horizontal", tooltip: "Auto width" },
					{ value: "height", icon: "move-vertical", tooltip: "Auto height" },
					{ value: "fixed", icon: "maximize", tooltip: "Fixed size" },
				],
				() => common(this.nodes(), (n) => n.textResize ?? "width"),
				(v) => this.edit((n) => (n.textResize = v), "resize-mode"),
			),
		);
		void nodes;
	}

	/** Shows paints shared by every node; edits apply at the same index on each. */
	private renderFills(nodes: DNode[]): void {
		const ed = this.editor;
		const kinds = common(nodes, (n) => n.fills.map((f) => f.type));
		const body = this.section("Fill", (actions) => {
			if (nodes.every((n) => n.type !== "text")) {
				iconButton(actions, "image", "Add image fill", () => {
					void this.host.chooseImage().then((path) => {
						if (path) this.edit((n) => n.fills.push({ type: "image", path, mode: "fill", opacity: 1, visible: true }), "add-fill");
					});
				});
			}
			iconButton(actions, "plus", "Add fill", () =>
				this.edit((n) => n.fills.push({ type: "solid", color: n.type === "text" ? "#000000" : n.fills.length ? "#000000" : "#d9d9d9", opacity: n.fills.length ? 0.2 : 1, visible: true }), "add-fill"),
			);
		});
		if (kinds === null) {
			body.createDiv({ cls: "dc-hint", text: "Layers have different fills." });
			return;
		}
		const solid = (n: DNode, i: number) => {
			const f = n.fills[i];
			return f && f.type === "solid" ? f : null;
		};
		const image = (n: DNode, i: number) => {
			const f = n.fills[i];
			return f && f.type === "image" ? f : null;
		};
		// Top paint first, as it is drawn last.
		for (let i = kinds.length - 1; i >= 0; i--) {
			const row = body.createDiv({ cls: "dc-paint-row" });
			if (kinds[i] === "image") {
				this.renderImageFill(row, body, i, image);
			} else {
				this.add(
					colorField(row, {
						get: () => common(this.nodes(), (n) => solid(n, i)?.color ?? null),
						set: (hex) =>
							this.edit((n) => {
								const f = solid(n, i);
								if (f) f.color = hex;
							}, `fill-color-${i}`),
					}),
				);
				this.bindButton(row, `fills.${i}.color`, "color");
			}
			this.add(numberField(row, ed, { label: "", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => n.fills[i]?.opacity ?? null), set: (v) => this.edit((n) => n.fills[i] && (n.fills[i].opacity = v), `fill-op-${i}`) }));
			this.visibilityToggle(row, () => common(this.nodes(), (n) => n.fills[i]?.visible ?? true), (v) => this.edit((n) => n.fills[i] && (n.fills[i].visible = v), `fill-vis-${i}`));
			iconButton(row, "minus", "Remove fill", () => this.edit((n) => n.fills.splice(i, 1), "remove-fill"));
		}
	}

	private renderImageFill(row: HTMLElement, body: HTMLElement, i: number, image: (n: DNode, i: number) => ImagePaint | null): void {
		const path = () => common(this.nodes(), (n) => image(n, i)?.path ?? null);
		const info = row.createDiv({ cls: "dc-image-fill" });
		const thumb = info.createDiv({ cls: "dc-image-thumb" });
		const label = info.createSpan({ cls: "dc-image-name" });
		const replace = () =>
			void this.host.chooseImage().then((p) => {
				if (p)
					this.edit((n) => {
						const f = image(n, i);
						if (f) f.path = p;
					}, `fill-image-${i}`);
			});
		info.addEventListener("click", replace);
		info.setAttr("aria-label", "Replace image");
		const f: Field = {
			el: info,
			update: () => {
				const p = path();
				const url = p ? this.host.imageUrl(p) : null;
				thumb.setCssProps({ "--dc-thumb": url ? `url("${url}")` : "none" });
				label.setText(p ? p.split("/").pop() ?? p : "Mixed");
				info.title = p ?? "";
			},
		};
		f.update();
		this.add(f);
		const modeRow = body.createDiv({ cls: "dc-row dc-image-mode" });
		this.add(
			segmented<ImageScaleMode>(
				modeRow,
				[
					{ value: "fill", icon: "crop", tooltip: "Fill: cover the shape" },
					{ value: "fit", icon: "shrink", tooltip: "Fit: show the whole image" },
				],
				() => common(this.nodes(), (n) => image(n, i)?.mode ?? null),
				(v) =>
					this.edit((n) => {
						const img = image(n, i);
						if (img) img.mode = v;
					}, `fill-mode-${i}`),
			),
		);
	}

	private renderStrokes(nodes: DNode[]): void {
		const ed = this.editor;
		const count = common(nodes, (n) => n.strokes.length);
		const body = this.section("Stroke", (actions) => {
			iconButton(actions, "plus", "Add stroke", () => this.edit((n) => n.strokes.push({ color: "#000000", opacity: 1, width: 1, visible: true }), "add-stroke"));
		});
		if (count === null) {
			body.createDiv({ cls: "dc-hint", text: "Layers have different strokes." });
			return;
		}
		for (let i = count - 1; i >= 0; i--) {
			const row = body.createDiv({ cls: "dc-paint-row" });
			this.add(colorField(row, { get: () => common(this.nodes(), (n) => n.strokes[i]?.color ?? null), set: (hex) => this.edit((n) => n.strokes[i] && (n.strokes[i].color = hex), `stroke-color-${i}`) }));
			this.bindButton(row, `strokes.${i}.color`, "color");
			this.add(numberField(row, ed, { label: "", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => n.strokes[i]?.opacity ?? null), set: (v) => this.edit((n) => n.strokes[i] && (n.strokes[i].opacity = v), `stroke-op-${i}`) }));
			this.visibilityToggle(row, () => common(this.nodes(), (n) => n.strokes[i]?.visible ?? true), (v) => this.edit((n) => n.strokes[i] && (n.strokes[i].visible = v), `stroke-vis-${i}`));
			iconButton(row, "minus", "Remove stroke", () => this.edit((n) => n.strokes.splice(i, 1), "remove-stroke"));
			const row2 = body.createDiv({ cls: "dc-grid2" });
			this.add(numberField(row2, ed, { label: "icon:minus", tooltip: "Stroke width", min: 0, get: () => common(this.nodes(), (n) => n.strokes[i]?.width ?? null), set: (v) => this.edit((n) => n.strokes[i] && (n.strokes[i].width = v), `stroke-w-${i}`) }));
		}
	}

	private renderEffects(nodes: DNode[]): void {
		const ed = this.editor;
		const sig = common(nodes, (n) => n.effects.map((e) => e.type));
		const body = this.section("Effects", (actions) => {
			iconButton(actions, "plus", "Add effect", (e) => {
				const menu = new Menu();
				menu.addItem((i) =>
					i.setTitle("Drop shadow").setIcon("copy").onClick(() =>
						this.edit((n) => n.effects.push({ type: "drop-shadow", color: "#000000", opacity: 0.25, x: 0, y: 4, blur: 8, visible: true }), "add-effect"),
					),
				);
				menu.addItem((i) =>
					i.setTitle("Layer blur").setIcon("droplet").onClick(() => this.edit((n) => n.effects.push({ type: "layer-blur", radius: 4, visible: true }), "add-effect")),
				);
				menu.showAtMouseEvent(e);
			});
		});
		if (sig === null) {
			body.createDiv({ cls: "dc-hint", text: "Layers have different effects." });
			return;
		}
		const eff = <T extends Effect>(i: number) => (n: DNode) => n.effects[i] as T | undefined;
		sig.forEach((type, i) => {
			const head = body.createDiv({ cls: "dc-paint-row" });
			const label = head.createSpan({ cls: "dc-effect-label dc-grow" });
			setIcon(label.createSpan(), type === "drop-shadow" ? "copy" : "droplet");
			label.createSpan({ text: type === "drop-shadow" ? "Drop shadow" : "Layer blur" });
			this.visibilityToggle(head, () => common(this.nodes(), (n) => n.effects[i]?.visible ?? true), (v) => this.edit((n) => n.effects[i] && (n.effects[i].visible = v), `fx-vis-${i}`));
			iconButton(head, "minus", "Remove effect", () => this.edit((n) => n.effects.splice(i, 1), "remove-effect"));
			const grid = body.createDiv({ cls: "dc-grid2" });
			if (type === "drop-shadow") {
				const get = (k: keyof DropShadow) => () => common(this.nodes(), (n) => (eff<DropShadow>(i)(n)?.[k] as number | undefined) ?? null);
				const set = (k: "x" | "y" | "blur" | "opacity") => (v: number) =>
					this.edit((n) => {
						const e = eff<DropShadow>(i)(n);
						if (e) e[k] = v;
					}, `fx-${k}-${i}`);
				this.add(numberField(grid, ed, { label: "X", get: get("x"), set: set("x") }));
				this.add(numberField(grid, ed, { label: "Y", get: get("y"), set: set("y") }));
				this.add(numberField(grid, ed, { label: "icon:droplet", tooltip: "Blur", min: 0, get: get("blur"), set: set("blur") }));
				this.add(numberField(grid, ed, { label: "icon:blend", tooltip: "Opacity", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: get("opacity"), set: set("opacity") }));
				const crow = body.createDiv({ cls: "dc-paint-row" });
				this.add(
					colorField(crow, {
						get: () => common(this.nodes(), (n) => eff<DropShadow>(i)(n)?.color ?? null),
						set: (hex) =>
							this.edit((n) => {
								const e = eff<DropShadow>(i)(n);
								if (e) e.color = hex;
							}, `fx-color-${i}`),
					}),
				);
			} else {
				this.add(
					numberField(grid, ed, {
						label: "icon:droplet",
						tooltip: "Blur radius",
						min: 0,
						get: () => common(this.nodes(), (n) => eff<LayerBlur>(i)(n)?.radius ?? null),
						set: (v) =>
							this.edit((n) => {
								const e = eff<LayerBlur>(i)(n);
								if (e) e.radius = v;
							}, `fx-r-${i}`),
					}),
				);
			}
		});
	}

	private visibilityToggle(parent: HTMLElement, get: () => boolean | null, set: (v: boolean) => void): void {
		const b = iconButton(parent, "eye", "Show or hide", () => set(!(get() ?? true)));
		const f: Field = {
			el: b,
			update: () => {
				const v = get() ?? true;
				setIcon(b, v ? "eye" : "eye-off");
				b.toggleClass("is-off", !v);
			},
		};
		f.update();
		this.add(f);
	}
}
