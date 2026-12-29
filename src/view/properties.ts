import { emptyState } from "./empty-state";
import { IconPicker } from "./icon-picker";
import { layerIcon } from "./layers";
import { IconSetsModal, importIcons, iconNames, iconSets, reloadIcons, renderIcon } from "./icon-library";
import { App, Notice, setIcon, setTooltip } from "obsidian";
import { type CodeFormat, slug } from "../engine/code";
import { Editor, type EditorMode, ViewOptions } from "../engine/editor";
import { type ComponentProperty, type PropertyKind, canSet, componentOf, componentProperties, instanceRootOf, isTopInstance, parseVariant, sameInVariants, variantProperties, variantsClash } from "../engine/components";
import type { Doc } from "../engine/document";
import { canKeepAspect } from "../engine/aspect";
import { linkOf } from "../engine/libraries";
import { type SelectionColor, selectionColors } from "../engine/selection-colors";
import type { VariableCollection } from "../engine/types";
import { collections, distinctValues, findVariable, getPath, modeFor, modeValues, variableLeaf } from "../engine/variables";
import { openVariablePicker } from "./variable-picker";
import { hasLayout, sizingOf } from "../engine/layout";
import { apply } from "../engine/geometry";
import { describeFrom } from "./copy-link";
import { AutoLayout, LineCap, BLEND_MODES, BlendMode, BooleanOp, VariableType, DNode, BackgroundBlur, DropShadow, Effect, InnerShadow, GradientPaint, HConstraint, VConstraint, ImagePaint, ImageScaleMode, LayerBlur, LayoutAlign, LayoutDirection, Paint, ShaderEffect, ShaderPaint, ShaderPlay, SizingMode, Stroke, StrokeAlign, StrokeCap, StrokeJoin, StrokeStyle, TextFrom, TextStyle, Interaction, OverlayPosition, Easing, TransitionType, Direction, Trigger } from "../engine/types";
import { ACTIONS, EASINGS, TRANSITION_TYPES, TRIGGERS, easingFn, flowFrames, prototypeIssues, flowsOf, interactionsOf, setInteractions, topFrameOf, transitionOf, overlayOf } from "../engine/prototype";
import { applyStyle, createStyle, deleteStyle, detachStyle, findStyle, matchesStyle, nextStyleName, renameStyle, resetToStyle, sharedStyles, styleIdOf, updateStyleFrom, type StyleKind } from "../engine/styles";
import { promptName } from "./prompt";
import { addInteraction } from "../engine/proto-edit";
import { inspect, ownCss, spacing } from "../engine/inspect";
import { colorAt, gradientCss, gradientPoints, placeGradient, shaderFallbackCss, sortedStops, turnGradient } from "../engine/paint";
import { BUILTIN_EFFECTS, BUILTIN_SHADERS, builtinEffect, builtinShader, defaultEffect, defaultShader, isShaderFile, shaderBody, shaderParams, shaderRunner } from "../engine/shader";
import { Field, colorField, colorFieldDefaults, formatNumber, iconButton, infoButton, numberField, segmented } from "./fields";
import { type ComponentHost, PROPERTY_ICON, type PanelWindow, type RowKind, componentName, configKey, nameInput, openChooser, openConfiguration, openProperty, openVariantProperty, plainWords, rowKey, swapButton, variantValue, wordsInput } from "./component-windows";
import { Floater } from "./floater";
import { openFontPicker } from "./font-picker";
import { familyFaces } from "./fonts";
import { TypePanel } from "./type-panel";
import { withText } from "../engine/text-options";
import { colorPicker } from "./color-picker";
import { topColors } from "../engine/color";
import { defaultDash, hasSides, isOpenOutline, parseDash, setSideWeights, sideWeights, SIDES, strokeAlign, strokeCap, strokeJoin, type Weights } from "../engine/stroke";
import { registerPanelIcons } from "./stroke-icons";
import { linksOf } from "../engine/node-links";
import { isWebLink, linkTitle } from "../engine/references";
import { steadyIcon, steadyText } from "./steady";
import { LINE_CAPS, lineEndOf, setLineEnd } from "../engine/line-ends";
import { PopMenu, dropdown } from "./popover";
import { modeSwatches, showValue } from "./token-swatch";

import { glide } from "./glide";
import { isArea } from "../engine/areas";
import { type FlowPanel, flowSignature, handoffSignature, renderDevStatus, renderFlowSummary, renderHandoff, renderPiece } from "./flow-props";
import type { FlowNotes } from "./flow-notes";

export type ExportFormat = "png" | "jpg" | "webp" | "svg" | "pdf";

export interface PropertiesHost extends ComponentHost {
	/** Shows Markdown as formatted text. */
	renderMarkdown(el: HTMLElement, text: string): void;
	exportSelection(format: "png" | "svg" | "code"): void;
	/** Lets the user choose a vault image; resolves to its path. */
	chooseImage(): Promise<string | null>;
	/** A URL the panel can show as a thumbnail. */
	imageUrl(path: string): string | null;
	openVariables(): void;
	/** Goes to the selected instance's main component, in its library when it comes from one. */
	goToMain(): void;
	pushToMain(): void;
	selectInstances(): void;
	/** Starts editing a path layer's points on the canvas. */
	editPath(id: string): void;
	/** True when link text points at a file that exists. */
	linkResolves(link: string): boolean;
	/** The words a note gives a text layer now, or null when the note or its part isn't there. */
	textFromNote(from: TextFrom): Promise<string | null>;
	/** Lets the user choose a note and the part of it a text layer takes its words from. */
	chooseCopy(current: TextFrom | undefined, done: (from: TextFrom) => void): void;
	/** Shows the Notes tab in the left panel. */
	showNotes(): void;
	/** Whether a foldable section was folded, if the user ever chose. */
	folded(key: string): boolean | undefined;
	/** The mode in use, which decides what the panel shows. */
	panelMode(): PanelMode;
	setFolded(key: string, folded: boolean): void;
	/** The installed version of the plugin. */
	readonly version: string;
	/** A later version that is out, or null. */
	newVersion(): string | null;
	openReleaseNotes(version: string): void;
	/** Opens Design Canvas in Community plugins, to update it. */
	openPluginPage(): void;
	/** Starts cropping a layer's image on the canvas. */
	startCrop(id: string): void;
	/** Whether a press on the canvas is on the handles of the gradient being edited, or moves the view. */
	gradientPress(e: PointerEvent): boolean;
	/** Puts back a gradient being dragged; false when none is. */
	cancelGradient(): boolean;
	/** Saves sheets and annotations as notes, and finds the ones saved. */
	flowNotes: FlowNotes;
	/** Plays the prototype, from this frame or the first one. */
	play(from?: string): void;
	togglePanels(): void;
	/** Hides the properties panel on its own. */
	hideRight(): void;
	openDesignSystems(): void;
	/** Goes to Design with the frame tool ready. */
	drawFrame(): void;
	viewOptions(): ViewOptions;
	setViewOptions(patch: Partial<ViewOptions>): void;
	copyCode(format: CodeFormat): void;
	saveCode(format: CodeFormat): void;
	/** Opens Build in code for the selected frame; null where agents can't run (mobile). */
	buildInCode: (() => void) | null;
	/** Website capture is available (desktop only). */
	/** Saves each selected layer as its own image. */
	exportLayers(scale: number, format: ExportFormat): void;
	/** Vault paths of shader files (.glsl). */
	shaderFiles(): string[];
	/** Makes a new shader file from a starter program; resolves to its path. */
	newShaderFile(): Promise<string | null>;
	/** Plays these layers' play-once shaders from the start. */
	replayShaders(ids: string[]): void;
	openFile(path: string): void;
	/** Draws Review: comments and requests for agents, in one list. */
	renderReview(el: HTMLElement): void;
}

const PAINT_KINDS: { value: string; label: string; icon: string }[] = [
	{ value: "solid", label: "Solid", icon: "square" },
	{ value: "linear", label: "Linear gradient", icon: "arrow-up-right" },
	{ value: "radial", label: "Radial gradient", icon: "circle-dot" },
	{ value: "angular", label: "Angular gradient", icon: "loader" },
	{ value: "image", label: "Image", icon: "image" },
	{ value: "shader", label: "Shader", icon: "sparkles" },
];

/** A paint's kind for the type menu: gradients by their kind. */
function paintKind(p: Paint): string {
	return p.type === "gradient" ? p.kind : p.type;
}

/** The paint turned into another kind, keeping its colours where it can. */
function convertPaint(p: Paint, kind: string): Paint | null {
	const colors = p.type === "solid" ? [p.color] : p.type === "gradient" ? sortedStops(p.stops).map((s) => s.color) : p.type === "shader" ? p.colors : [];
	const base = { opacity: p.opacity, visible: p.visible };
	if (kind === "solid") return { type: "solid", color: colors[0] ?? "#d9d9d9", ...base };
	if (kind === "shader") {
		const s = defaultShader("mesh");
		if (colors.length >= 2) s.colors = colors.slice(0, 4);
		return { ...s, ...base };
	}
	if (kind === "linear" || kind === "radial" || kind === "angular") {
		if (p.type === "gradient") {
			// Each kind reads its points in its own way, so another kind starts in its usual place.
			const { handles: _, ...rest } = p;
			return { ...rest, kind };
		}
		const stops =
			colors.length >= 2
				? colors.map((c, i) => ({ offset: i / (colors.length - 1), color: c, opacity: 1 }))
				: [
						{ offset: 0, color: colors[0] ?? "#7c5cff", opacity: 1 },
						{ offset: 1, color: colors[0] ?? "#7c5cff", opacity: 0 },
					];
		return { type: "gradient", kind, stops, angle: kind === "linear" ? 180 : 0, ...base };
	}
	return null;
}

/** A paint as a CSS background, for swatches. */
function paintPreview(p: Paint): string {
	if (p.type === "gradient") return gradientCss({ ...p, opacity: 1 });
	if (p.type === "shader") return shaderFallbackCss({ ...p, opacity: 1 });
	if (p.type === "solid") return p.color;
	return "transparent";
}

/** Effects that aren't shader programs, in menu order. */
const PLAIN_EFFECTS: { type: Effect["type"]; name: string; icon: string; make: () => Effect }[] = [
	{ type: "drop-shadow", name: "Drop shadow", icon: "copy", make: () => ({ type: "drop-shadow", color: "#000000", opacity: 0.25, x: 0, y: 4, blur: 8, visible: true }) },
	{ type: "inner-shadow", name: "Inner shadow", icon: "square-dashed-bottom", make: () => ({ type: "inner-shadow", color: "#000000", opacity: 0.25, x: 0, y: 2, blur: 4, visible: true }) },
	{ type: "layer-blur", name: "Layer blur", icon: "droplet", make: () => ({ type: "layer-blur", radius: 4, visible: true }) },
	{ type: "background-blur", name: "Background blur", icon: "droplets", make: () => ({ type: "background-blur", radius: 16, visible: true }) },
];

/** Menu icons for the built-in shader effects. */
const EFFECT_ICONS: Record<string, string> = {
	glass: "panel-top",
	frosted: "snowflake",
	metal: "gem",
	holographic: "rainbow",
	glow: "sun",
	chromatic: "aperture",
	pixelate: "grid",
	dither: "grip",
	"film-grain": "film",
	ripple: "waves",
	bloom: "sparkle",
	"soft-focus": "cloud",
	crt: "monitor",
	"heat-haze": "flame",
	duotone: "contrast",
	shimmer: "wand-sparkles",
	"outline-glow": "circle-dashed",
	"progressive-blur": "align-vertical-justify-end",
	"progressive-background-blur": "blinds",
	noise: "sparkles",
	texture: "brush",
};

const BLEND_LABELS: Record<BlendMode, string> = {
	normal: "Normal",
	multiply: "Multiply",
	screen: "Screen",
	overlay: "Overlay",
	darken: "Darken",
	lighten: "Lighten",
	"color-dodge": "Colour dodge",
	"color-burn": "Colour burn",
	"hard-light": "Hard light",
	"soft-light": "Soft light",
	difference: "Difference",
	exclusion: "Exclusion",
	hue: "Hue",
	saturation: "Saturation",
	color: "Colour",
	luminosity: "Luminosity",
};


function kindLabel(n: DNode): string {
	if (n.isComponentSet) return "Component set";
	if (n.isComponent) return "Component";
	if (n.instanceOf) return "Instance";
	if (n.type === "polygon" && n.innerRadius) return "Star";
	return TYPE_LABELS[n.type] ?? "Layer";
}

/** Segmented buttons that share the full width. */
export type PanelMode = EditorMode;


const OVERLAY_POSITIONS: { value: OverlayPosition; label: string }[] = [
	{ value: "center", label: "Center" },
	{ value: "top", label: "Top center" },
	{ value: "bottom", label: "Bottom center" },
	{ value: "left", label: "Left" },
	{ value: "right", label: "Right" },
	{ value: "top-left", label: "Top left" },
	{ value: "top-right", label: "Top right" },
	{ value: "bottom-left", label: "Bottom left" },
	{ value: "bottom-right", label: "Bottom right" },
];

const OVERLAY_BACKGROUNDS: { value: string; label: string }[] = [
	{ value: "none", label: "None" },
	{ value: "#00000040", label: "Dim" },
	{ value: "#00000099", label: "Dark" },
	{ value: "#ffffff99", label: "Light" },
];

/** A key as people read it: arrows as arrows, a space as Space. */
function keyLabel(key: string): string {
	const named: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", " ": "Space", Enter: "↩ Enter", Escape: "Esc", Backspace: "⌫", Tab: "⇥ Tab" };
	return named[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** A small picture of an easing curve, so its feel shows before playing. */
function drawEasing(canvas: HTMLCanvasElement, easing: Easing): void {
	const w = 28;
	const h = 20;
	const dpr = window.devicePixelRatio || 1;
	canvas.width = w * dpr;
	canvas.height = h * dpr;
	canvas.setCssStyles({ width: `${w}px`, height: `${h}px` });
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.scale(dpr, dpr);
	const fn = easingFn(easing);
	ctx.strokeStyle = getComputedStyle(canvas).color || "#888";
	ctx.lineWidth = 1.5;
	ctx.beginPath();
	for (let k = 0; k <= 40; k++) {
		const t = k / 40;
		const x = 3 + t * (w - 6);
		const y = h - 4 - fn(t) * (h - 8);
		if (k === 0) ctx.moveTo(x, y);
		else ctx.lineTo(x, y);
	}
	ctx.stroke();
}

function segmentedWide<T extends string>(parent: HTMLElement, options: { value: T; icon: string; tooltip: string }[], get: () => T | null, set: (v: T) => void): Field {
	const f = segmented(parent, options, get, set);
	f.el.addClass("dc-segmented-wide");
	return f;
}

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

const LINE_CAP_LABELS: Record<LineCap, string> = {
	none: "None",
	round: "Round",
	square: "Square",
	arrow: "Line arrow",
	triangle: "Triangle arrow",
	"triangle-reversed": "Reversed triangle",
	circle: "Circle arrow",
	diamond: "Diamond arrow",
};

const TYPE_LABELS: Record<string, string> = {
	frame: "Frame",
	group: "Group",
	rect: "Rectangle",
	ellipse: "Ellipse",
	polygon: "Polygon",
	path: "Path",
	line: "Line",
	text: "Text",
	icon: "Icon",
};

/** Whether instances could set something about a layer: it is inside a main component, and not a copy from another. */
function canExpose(doc: Doc, n: DNode): boolean {
	if (n.isComponent || n.isComponentSet || (n.sourceId && !n.instanceOf)) return false;
	return !!componentOf(doc, n.id) && !(n.parent && instanceRootOf(doc, n.parent));
}

type Dir = "none" | LayoutDirection;
/** Which way auto layout runs. */
const FLOWS: { value: Dir; icon: string; tooltip: string }[] = [
	{ value: "none", icon: "square-dashed", tooltip: "No auto layout: place layers freely" },
	{ value: "vertical", icon: "arrow-down", tooltip: "Vertical auto layout" },
	{ value: "horizontal", icon: "arrow-right", tooltip: "Horizontal auto layout" },
	{ value: "grid", icon: "layout-grid", tooltip: "Grid: rows of equal columns" },
];

/** What a new property is called, after the layer it sets. */
const propertyName = (n: DNode, kind: PropertyKind) => (kind === "visible" ? `Show ${n.name}` : n.name);

/** A variant property that is a yes or no: its two values, the "on" one first. */
function switchValues(values: string[]): [string, string] | null {
	if (values.length !== 2) return null;
	const on = values.find((v) => /^(true|on|yes)$/i.test(v));
	const off = values.find((v) => /^(false|off|no)$/i.test(v));
	return on && off ? [on, off] : null;
}

/** The right-hand panel: properties of the selection. */
/** Keyboard shortcuts by group: what it does, its key combinations (keys separated by spaces), and an optional longer note. */
const SHORTCUTS: Record<string, [string, string[], string?][]> = {
	Tools: [
		["Move", ["V"]],
		["Scale", ["K"], "Drag a handle to scale a layer with everything in it: strokes, corners, text and spacing."],
		["Hand", ["H"]],
		["Frame", ["F"]],
		["Rectangle", ["R"]],
		["Ellipse", ["O"]],
		["Line", ["L"]],
		["Arrow", ["⇧ L"]],
		["Icon", ["I"]],
		["Text", ["T"]],
		["Pen", ["P"], "Click for corners, drag for curves, Enter to finish. Double-click a path to edit its points."],
		["Sticky note", ["N"]],
		["Place image", ["⇧ ⌘ K"]],
		["Comment", ["C"], "Click a layer to pin a comment to it. Each comment is a note beside the design."],
	],
	Edit: [
		["Duplicate", ["⌘ D"], "Or hold ⌥ while dragging."],
		["Group", ["⌘ G"]],
		["Ungroup", ["⇧ ⌘ G"]],
		["Frame selection", ["⌥ ⌘ G"]],
		["Use as mask", ["⌃ ⌘ M"]],
		["Auto layout", ["⇧ A"]],
		["Create component", ["⌥ ⌘ K"]],
		["Detach instance", ["⌥ ⌘ B"]],
		["Flip", ["⇧ H", "⇧ V"]],
		["Pick a colour", ["⌃ I"], "Click anywhere on the screen to give the selected layers that colour."],
		["Swap positions", ["⌥ X"], "Two selected layers trade places. Or drag the dot in the middle of one onto the other."],
		["Paste to replace", ["⇧ ⌘ R"]],
		["Copy properties", ["⌥ ⌘ C"], "Fills, strokes, corners, effects, opacity and text style, with their tokens and shared styles."],
		["Paste properties", ["⌥ ⌘ V"], "To every selected layer. Each takes what fits its kind."],
		["Crop image", ["double-click"], "Drag the image inside its shape, scale it by the corners, Enter to finish."],
	],
	Select: [
		["Inside groups", ["⌘ click"]],
		["Children", ["Enter"]],
		["Parent", ["Esc"]],
		["Measure distances", ["⌥ hover"], "Also shows a frame's padding and gaps, and the space between two layers."],
		["Find layers and text", ["⌘ F"]],
	],
	View: [
		["Go back", ["⌥ ⌘ ←"], "After a jump, such as to a main component: the page, view and selection you left."],
		["Pan", ["Space drag"]],
		["Zoom", ["⌘ scroll"], "Or pinch on a trackpad."],
		["Zoom to fit", ["⇧ 1"]],
		["Zoom to selection", ["⇧ 2"]],
		["Page map", ["⇧ M"]],
		["Design mode", ["⌥ 1"], "Draw and edit."],
		["Review mode", ["⌥ 2"], "Comments, and requests for agents."],
		["Flow mode", ["⌥ 3"], "User flows, wireframes and handoff notes."],
		["Prototype mode", ["⌥ 4", "⇧ E"], "Link screens and play them."],
		["Dev mode", ["⌥ 5"], "Measurements, tokens, code and export."],
		["Show all prototype links", ["⇧ P"]],
		["Show or hide pins", ["⇧ C"], "Comments and requests. Outside Review they are hidden until you show them."],
		["Hide or show all panels", ["⌘ \\"]],
		["Hide agent character", ["⇧ ⌘ \\"]],
		["Show grid", ["⌘ '"]],
		["Snap to grid", ["⇧ ⌘ '"]],
	],
};

export class PropertiesPanel {
	private iconPickButton: HTMLButtonElement | null = null;
	/** The shortcut group last shown. */
	static shortcutGroup = "Tools";
	/** Choices kept while Obsidian runs, shared by every design. */
	static codeFormat: CodeFormat = "html";
	static exportScale = 2;
	static exportFormat: ExportFormat = "png";
	/** Whether stroke style, joins and ends are shown. */
	/** The gradient stop being edited in the fill editor. */
	static gradientStop = 0;
	private fields: Field[] = [];
	/** Padding shown per side even when opposite sides match. */
	private padSides = false;
	private signature = "";
	/** The mode last drawn. */
	private drawnMode: PanelMode | null = null;
	private frame = 0;

	constructor(private readonly el: HTMLElement, private readonly editor: Editor, private readonly host: PropertiesHost) {
		registerPanelIcons();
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
		this.propWindow?.update();
	}

	private ids(): string[] {
		return [...this.editor.selection];
	}

	private edit(fn: (n: DNode) => void, key: string): void {
		this.editor.updateNodes(this.ids(), fn, key);
	}

	/** Changes that need the panel rebuilt rather than just refreshed. */
	private signatureOf(nodes: DNode[]): string {
		const mode = this.host.panelMode();
		// Review draws itself, whatever is selected.
		if (mode === "agent") return "agent";
		if (mode === "prototype") {
			const ed = this.editor;
			// The prototype tab is rebuilt on every change to what it shows: it is short, and its rows depend on each choice.
			return JSON.stringify(["proto", ed.pageId, ed.protoLink, ed.page.flows, ed.page.protoBackground, flowFrames(ed.doc, ed.pageId).map((id) => ed.doc.must(id).name), nodes.length ? [] : prototypeIssues(ed.doc, ed.pageId), nodes.map((n) => [n.id, n.name, n.parent, interactionsOf(n), n.protoScroll, n.scrollFixed, ed.doc.get(n.parent)?.protoScroll])]);
		}
		if (mode === "inspect" && !nodes.length) {
			const ed = this.editor;
			return JSON.stringify(["inspect-page", ed.pageId, ed.page.name, collections(ed.doc), ed.page.modes, flowFrames(ed.doc, ed.pageId).map((id) => [id, ed.doc.must(id).name, ed.doc.must(id).width, ed.doc.must(id).height])]);
		}
		if (mode === "flow" && (this.handoff || !nodes.length)) return JSON.stringify(["flow-page", this.handoff, this.editor.pageId, this.editor.page.name, handoffSignature({ ed: this.editor, notes: this.host.flowNotes })]);
		// With nothing selected the panel shows the page and its tokens.
		if (!nodes.length) {
			const ed = this.editor;
			return JSON.stringify(["page", ed.pageId, ed.page.name, collections(ed.doc).map((c) => [c.name, c.variables.length, c.modes.map((m) => m.name), c.variables.filter((v) => v.type === "color").slice(0, 4).map((v) => v.values[c.modes[0]?.id ?? ""])])]);
		}
		return JSON.stringify([
			// The mode picker, and whether two layers can swap.
			collections(this.editor.doc).map((c) => [c.id, c.name, c.modes, !!c.variables.length]),
			this.editor.swapBlocked(),
			nodes.length > 1 ? Object.keys(this.editor.selectionGaps()) : null,
			this.colorsSignature(nodes),
			flowSignature(this.editor, nodes),
			nodes.map((n) => [n.id, n.type, n.fills.map((f) => (f.type === "gradient" ? [f.kind, f.stops.length] : f.type === "shader" ? [f.shader, f.colors.length, this.editor.shaders?.get(f.shader)?.length ?? -1] : f.type === "image" ? [f.type, f.mode] : f.type)), n.layout?.direction, !!n.cornerRadii, n.booleanOp ?? null, !!n.isMask, n.strokes.map((st) => [st.style ?? "solid", this.unevenSides(st)]), n.effects.map((e) => e.type), n.parent, !!n.layout, hasLayout(this.editor.doc.get(n.parent)), !!n.isComponent, !!n.isComponentSet, n.instanceOf, n.sourceId, this.componentSignature(n)]),
		]);
	}

	/** What the component section shows from other layers: the main component's name and the variants to choose from. */
	private componentSignature(n: DNode): unknown {
		const doc = this.editor.doc;
		const variants = (id: string) => [...variantProperties(doc, id)];
		if (n.isComponentSet || n.isComponent) {
			const parent = doc.get(n.parent);
			const set = n.isComponentSet ? n : parent?.isComponentSet ? parent : null;
			return [set?.description ?? n.description, set?.docs ?? n.docs, set && variants(set.id), n.isComponent && set ? n.name : null, !!set && variantsClash(doc, set.id), componentProperties(doc, n.id).map((p) => [p, p.ids.map((id) => doc.get(id)?.name)])];
		}
		if (canExpose(doc, n)) return ["layer", n.exposes ?? null];
		const main = doc.get((n.instanceOf ? n : n.sourceId ? instanceRootOf(doc, n.id) : null)?.instanceOf);
		if (!main) return null;
		const set = doc.get(main.parent);
		return [main.name, (set?.isComponentSet ? set : main).description, (set?.isComponentSet ? set : main).docs, linkOf(doc, main.id)?.name, set?.isComponentSet ? [set.name, variants(set.id)] : null, n.instanceOf ? componentProperties(doc, n.id) : null];
	}

	/** While a selected layer's sections are made: each can fold away. */
	private foldAll = false;

	private section(title: string, actions?: (header: HTMLElement) => void, fold?: { key: string; open: boolean }): HTMLElement {
		// Folding is there for whoever wants it, so these keep their chevron out of sight until it is needed.
		const quiet = !fold && this.foldAll;
		if (quiet) fold = { key: `section-${title}`, open: true };
		const sec = this.el.createDiv({ cls: "dc-section" });
		const header = sec.createDiv({ cls: "dc-section-header" });
		if (!fold) header.createSpan({ cls: "dc-section-title", text: title });
		if (actions) actions(header.createDiv({ cls: "dc-section-actions" }));
		const body = sec.createDiv({ cls: "dc-section-body" });
		if (fold) {
			// A section that folds away, remembered with the plugin's settings.
			let open = this.host.folded(fold.key) === undefined ? fold.open : !this.host.folded(fold.key);
			const toggle = createEl("button", { cls: "dc-section-toggle" });
			header.prepend(toggle);
			const chevron = toggle.createSpan({ cls: "dc-section-chevron" });
			setIcon(chevron, "chevron-right");
			toggle.createSpan({ cls: "dc-section-title", text: title });
			const apply = () => {
				sec.toggleClass("is-folded", !open);
				toggle.setAttr("aria-expanded", String(open));
			};
			toggle.toggleClass("is-quiet", quiet);
			const { key } = fold;
			const turn = () => {
				open = !open;
				this.host.setFolded(key, !open);
				apply();
			};
			toggle.addEventListener("click", turn);
			// Adding something to a folded section opens it, to show what was added.
			header.addEventListener("click", (e) => !open && (e.target as HTMLElement).closest('.dc-icon-btn[aria-label^="Add "]') && turn(), true);
			apply();
		}
		return body;
	}

	private add(f: Field): Field {
		this.fields.push(f);
		return f;
	}

	render(): void {
		// A fill editor that was open comes back after the rebuild, for the same layers.
		const reopen = this.paintPop?.floater.isOpen ? this.paintPop : null;
		if (this.paintPop) {
			this.rebuilding = true;
			this.paintPop.floater.close();
			this.rebuilding = false;
			this.paintPop = null;
		}
		// Emptying the panel can drop its scroll to the top; an edit or another layer keeps the place, another mode starts at the top.
		const mode = this.host.panelMode();
		const top = mode === this.drawnMode ? this.el.scrollTop : 0;
		this.drawnMode = mode;
		this.renderPanel();
		this.el.scrollTop = top;
		this.keepWindow();
		if (!reopen || reopen.ids !== this.ids().join()) return;
		const row = this.el.querySelector<HTMLElement>(`.dc-paint-row[data-fill="${reopen.index}"]`);
		const anchor = row?.querySelector<HTMLElement>(".dc-swatch, .dc-paint-chip");
		if (anchor) this.openPaintEditor(reopen.index, anchor, true);
	}

	/** The window open for a component's property or its configuration. */
	private propWindow: PanelWindow | null = null;

	/** Finds the row a window belongs to, by its key. */
	private rowOf(key: string): HTMLElement | null {
		return Array.from(this.el.querySelectorAll<HTMLElement>("[data-window]")).find((e) => e.dataset.window === key) ?? null;
	}

	/** After a rebuild: an open window goes on from the new row, or closes when there is none. */
	private keepWindow(): void {
		const w = this.propWindow;
		if (!w?.floater.isOpen) return;
		const row = this.rowOf(w.key);
		if (!row) return w.floater.close();
		w.floater.reanchor(row);
		row.addClass("is-open");
	}

	/** Opens a window from its row, or closes it when it is open already. */
	private toggleWindow(row: HTMLElement, open: () => PanelWindow): void {
		const key = row.dataset.window;
		if (this.propWindow?.floater.isOpen && this.propWindow.key === key) return this.propWindow.floater.close();
		if (!this.editor.allowEdit()) return;
		const w = open();
		this.propWindow = w;
		row.addClass("is-open");
		w.floater.onClosed(() => {
			this.rowOf(w.key)?.removeClass("is-open");
			if (this.propWindow === w) this.propWindow = null;
		});
	}

	/** Shows a property that was just made: its row, and its window with the name ready to type over. */
	private showNew(key: string): void {
		this.render();
		this.rowOf(key)?.click();
		const input = this.propWindow?.floater.el.querySelector("input");
		input?.focus();
		input?.select();
	}

	/** The colours this design uses most, offered as swatches in colour pickers. */
	private documentColors(): string[] {
		const out: string[] = [];
		for (const n of this.editor.doc.nodes.values()) {
			for (const f of n.fills) {
				if (f.type === "solid") out.push(f.color);
				else if (f.type === "gradient") for (const st of f.stops) out.push(st.color);
			}
			for (const st of n.strokes) out.push(st.color);
		}
		return topColors(out, 16);
	}

	private renderPanel(): void {
		colorFieldDefaults.swatches = () => this.documentColors();
		const nodes = this.nodes();
		this.signature = this.signatureOf(nodes);
		this.fields = [];
		this.el.empty();
		const mode = this.host.panelMode();
		this.editor.inspectMode = mode === "inspect";
		this.editor.panelMode = mode;
		if (mode === "agent") {
			this.el.removeClass("has-tabs");
			this.host.renderReview(this.el.createDiv());
			return;
		}
		this.el.toggleClass("has-tabs", mode === "flow");
		if (mode === "flow") {
			this.renderFlowTabs();
			if (this.handoff) return renderHandoff(this.flowPanel());
		}
		if (!nodes.length) {
			if (mode === "prototype") return this.renderProtoPage();
			if (mode === "inspect") return this.renderInspectPage();
			if (mode === "flow") return this.renderFlowPage();
			return this.renderEmpty();
		}

		this.renderHeader(nodes);
		if (mode === "inspect") {
			renderDevStatus(this.flowPanel(), nodes);
			this.renderInspect();
			this.renderCode(nodes);
			this.renderCss();
			this.renderExport(nodes);
			return;
		}
		if (mode === "prototype") return this.renderProto(nodes);
		this.renderContext(nodes);
		renderPiece(this.flowPanel(), nodes);
		this.foldAll = true;
		try {
			this.renderLayer(nodes);
		} finally {
			this.foldAll = false;
		}
		// A section with nothing in it has nothing to fold.
		for (const sec of Array.from(this.el.querySelectorAll(".dc-section"))) {
			const items = Array.from(sec.querySelector(".dc-section-body")?.children ?? []);
			sec.toggleClass("is-empty", items.every((e) => e.hasClass("is-hidden") || (e as HTMLElement).style.display === "none"));
		}
	}

	/** The sections of what is selected: where it is, how big, what kind of layer it is, then how it looks. */
	private renderLayer(nodes: DNode[]): void {
		// A connector is placed and shaped by what it joins: only how it looks is its own.
		if (nodes.every((n) => n.join)) {
			this.renderAppearance(nodes);
			this.renderStrokes(nodes);
			return;
		}
		this.renderComponent(nodes);
		const position = this.renderAlignment();
		this.renderPosition(position);
		if (nodes.every((n) => { const p = this.editor.doc.get(n.parent); return p?.type === "frame" && !p.layout; })) this.renderConstraints(position);
		this.renderLayoutSection(nodes);
		if (nodes.every((n) => n.type === "polygon")) this.renderPolygon();
		if (nodes.length === 1 && nodes[0].type === "path") this.renderPath(nodes[0]);
		if (nodes.every((n) => n.type === "text")) this.renderText(nodes);
		if (nodes.every((n) => n.type === "icon")) this.renderIcon(nodes);
		if (nodes.every((n) => n.type === "group" && n.booleanOp)) this.renderBoolean();
		this.renderAppearance(nodes);
		if (nodes.every((n) => (n.type !== "group" || n.booleanOp) && n.type !== "line")) this.renderFills(nodes);
		if (nodes.every((n) => (n.type !== "group" || n.booleanOp) && n.type !== "icon")) this.renderStrokes(nodes);
		this.renderEffects(nodes);
		this.renderSelectionColors(nodes);
		this.renderExport(nodes);
	}

	/** The layer's kind and name, a button to hide the panels, and Create component. */
	private renderHeader(nodes: DNode[]): void {
		const ed = this.editor;
		const head = this.el.createDiv({ cls: "dc-props-head" });
		const one = nodes.length === 1 ? nodes[0] : null;
		// A variant's own name only lists its properties, which have fields of their own: its set's name says more.
		const held = one?.isComponent ? ed.doc.get(one.parent) : null;
		const titled = held?.isComponentSet ? held : one;
		const icon = head.createSpan({ cls: "dc-props-head-icon" });
		setIcon(icon, one ? layerIcon(one) : "copy");
		if (one && titled && !ed.canEdit) {
			// Names change in Design only.
			const name = head.createSpan({ cls: "dc-props-name", text: titled.name });
			this.add({ el: name, update: () => steadyText(name, ed.doc.get(titled.id)?.name ?? "") });
		} else if (one && titled) {
			const name = head.createEl("input", { type: "text", cls: "dc-props-name", value: titled.name });
			name.spellcheck = false;
			setTooltip(name, `${kindLabel(one)}: click to rename`);
			const commit = () => {
				const v = name.value.trim();
				if (v && v !== ed.doc.get(titled.id)?.name) ed.rename(titled.id, v);
				else name.value = ed.doc.get(titled.id)?.name ?? "";
			};
			name.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.key === "Enter") name.blur();
				if (e.key === "Escape") {
					name.value = titled.name;
					name.blur();
				}
			});
			name.addEventListener("blur", commit);
			this.add({ el: name, update: () => activeDocument.activeElement !== name && (name.value = ed.doc.get(titled.id)?.name ?? "") });
		} else {
			head.createSpan({ cls: "dc-props-name", text: `${nodes.length} selected` });
		}
		const canMake = nodes.every((n) => !n.kit && !n.join && !n.isComponent && !n.isComponentSet && !n.instanceOf && !(n.sourceId && instanceRootOf(ed.doc, n.id)));
		if (canMake && this.host.panelMode() === "design") {
			iconButton(head, "component", "Create component (⌥⌘K)", () => ed.createComponent());
		}
		iconButton(head, "panel-right-close", "Hide this panel", () => this.host.hideRight(), "dc-props-head-toggle");
	}

	private renderAlignment(): HTMLElement {
		const ed = this.editor;
		const body = this.section("Position");
		const row = body.createDiv({ cls: "dc-align-row" });
		const canAlign = ed.topSelection().length > 1 || this.nodes().some((n) => ed.doc.get(n.parent)?.type !== "page");
		const group = (items: [Parameters<Editor["align"]>[0], string, string][]) => {
			const g = row.createDiv({ cls: "dc-button-group" });
			for (const [kind, icon, tip] of items) {
				const b = iconButton(g, icon, tip, () => ed.align(kind));
				if (!canAlign) b.addClass("is-disabled");
			}
		};
		group([
			["left", "align-start-vertical", "Align left (⌥A)"],
			["hcenter", "align-center-vertical", "Align horizontal centres (⌥H)"],
			["right", "align-end-vertical", "Align right (⌥D)"],
		]);
		group([
			["top", "align-start-horizontal", "Align top (⌥W)"],
			["vcenter", "align-center-horizontal", "Align vertical centres (⌥V)"],
			["bottom", "align-end-horizontal", "Align bottom (⌥S)"],
		]);
		if (ed.swapPair()) {
			const b = body.createEl("button", { cls: "dc-btn dc-wide dc-swap" });
			setIcon(b.createSpan({ cls: "dc-btn-icon" }), "arrow-left-right");
			b.createSpan({ text: "Swap positions" });
			setTooltip(b, "The two layers trade places (⌥X)");
			b.addEventListener("click", () => ed.swapPositions());
		} else {
			const why = ed.swapBlocked();
			if (why) body.createDiv({ cls: "dc-hint", text: why });
		}
		if (ed.topSelection().length >= 3) {
			const g = body.createDiv({ cls: "dc-align-row" }).createDiv({ cls: "dc-button-group" });
			iconButton(g, "align-horizontal-distribute-center", "Distribute horizontally", () => ed.distribute("x"));
			iconButton(g, "align-vertical-distribute-center", "Distribute vertically", () => ed.distribute("y"));
		}
		return body;
	}

	/** Place, angle, quarter turns and flips. */
	private renderPosition(body: HTMLElement): void {
		const ed = this.editor;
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
		// An area holds what lies in it by where it is, so it doesn't turn or flip.
		if (this.nodes().some(isArea)) return;
		const grid2 = body.createDiv({ cls: "dc-grid2" });
		this.add(numberField(grid2, ed, { label: "icon:rotate-cw", tooltip: "Rotation", suffix: "°", precision: 1, get: () => common(this.nodes(), (n) => n.rotation), set: (v) => ed.setRotation(ids(), v, "rot") }));
		const turns = grid2.createDiv({ cls: "dc-button-group" });
		iconButton(turns, "rotate-cw-square", "Rotate 90° clockwise", () => ed.rotateSelectionBy(90));
		iconButton(turns, "flip-horizontal-2", "Flip horizontal (⇧H)", () => ed.flipSelection("x"));
		iconButton(turns, "flip-vertical-2", "Flip vertical (⇧V)", () => ed.flipSelection("y"));
	}

	/**
	 * Auto layout (direction, alignment, gap or spacing, padding) for frames,
	 * then width and height with fill and hug.
	 */
	private renderLayoutSection(nodes: DNode[]): void {
		const ed = this.editor;
		// An area holds what lies in it where it is: it has a size, and no layout to set.
		if (nodes.some(isArea)) return this.renderDimensions(this.section("Layout"), nodes);
		const frames = nodes.every((n) => n.type === "frame");
		const on = frames && nodes.every((n) => hasLayout(n));
		// Several layers aren't laid out together, whatever is set inside each: the button puts them in a new frame that does it.
		if (nodes.length > 1) {
			const body = this.section("Layout", (actions) => iconButton(actions, "layout-panel-left", `Add auto layout: puts the ${nodes.length} selected layers in one frame (⇧A)`, () => ed.addAutoLayout()));
			// Shown for what it will offer, but there is no frame to set it on yet.
			this.flowPreview(body);
			this.renderDimensions(body, nodes);
			this.renderSpacing(body);
			if (frames) this.modeRow(body, () => this.ids());
			if (!on) return;
			const inside = this.section("Inside each frame", undefined, { key: "layout-inside", open: false });
			this.directionRow(inside);
			this.renderAutoLayoutBody(inside);
			return;
		}
		const body = this.section("Layout");
		// Size first for every kind of layer, so it is always in the same place.
		this.renderDimensions(body, nodes);
		if (frames) {
			this.directionRow(body);
			if (on) this.renderAutoLayoutBody(body);
		}
		if (frames) this.modeRow(body, () => this.ids());
	}

	/** The space between selected layers that are placed freely: changing it moves them. */
	private renderSpacing(body: HTMLElement): void {
		const ed = this.editor;
		const gaps = ed.selectionGaps();
		if (!Object.keys(gaps).length) return;
		body.createDiv({ cls: "dc-sub-label", text: "Spacing" });
		const grid = body.createDiv({ cls: "dc-grid2" });
		for (const [axis, icon, tooltip] of [["x", "align-horizontal-space-around", "Horizontal space between the selected layers"], ["y", "align-vertical-space-around", "Vertical space between the selected layers"]] as const) {
			if (gaps[axis] === undefined) continue;
			this.add(numberField(grid, ed, { label: `icon:${icon}`, tooltip, get: () => ed.selectionGaps()[axis] ?? null, set: (v) => ed.setSelectionGap(axis, v, `gap-${axis}`) }));
		}
	}

	/** The choice of flow, greyed out. */
	private flowPreview(body: HTMLElement): void {
		body.createDiv({ cls: "dc-sub-label", text: "Flow" });
		const box = body.createDiv({ cls: "dc-flow-off", attr: { "aria-disabled": "true" } });
		segmentedWide<Dir>(box, FLOWS, () => "none", () => undefined);
		box.inert = true;
	}

	/** Which way auto layout runs in the selected frames, or none. */
	private directionRow(body: HTMLElement): void {
		body.createDiv({ cls: "dc-sub-label", text: "Flow" });
		const ed = this.editor;
		const dir = body.createDiv({ cls: "dc-row" });
		this.add(
			segmentedWide<Dir>(
				dir,
				FLOWS,
				() => common<Dir>(this.nodes(), (n) => n.layout?.direction ?? "none"),
				(v) => {
					if (v === "none") return ed.removeAutoLayout();
					if (!this.nodes().every((n) => hasLayout(n))) ed.addAutoLayout();
					this.edit((n) => {
						if (!n.layout) return;
						n.layout.direction = v;
						if (v === "grid") {
							n.layout.columns ??= Math.max(1, Math.min(4, Math.round(Math.sqrt(n.children.length)) || 2));
							if (n.layout.justify === "space-between" || n.layout.justify === "space-around") n.layout.justify = "start";
						}
					}, "al-dir");
				},
			),
		);
	}

	private renderAutoLayoutBody(body: HTMLElement): void {
		const ed = this.editor;
		const layout = (n: DNode) => n.layout as AutoLayout;
		const get = <T>(fn: (l: AutoLayout) => T) => common(this.nodes(), (n) => fn(layout(n)));
		const set = (fn: (l: AutoLayout) => void, key: string) => this.edit((n) => n.layout && fn(n.layout), key);
		const spaced = (j: string | null) => j === "space-between" || j === "space-around";

		const cols = body.createDiv({ cls: "dc-al-cols" });
		const left = cols.createDiv({ cls: "dc-al-col" });
		left.createDiv({ cls: "dc-sub-label", text: "Alignment" });
		// A 3 by 3 pad: one dot per placement, laid out like the frame itself.
		const pad = left.createDiv({ cls: "dc-align-pad" });
		const spots: LayoutAlign[] = ["start", "center", "end"];
		const dots: { el: HTMLElement; col: LayoutAlign; row: LayoutAlign }[] = [];
		for (const r of spots) {
			for (const c of spots) {
				const dot = pad.createDiv({ cls: "dc-align-dot", attr: { "aria-label": `Align ${r === "center" ? "middle" : r === "start" ? "top" : "bottom"} ${c === "center" ? "centre" : c === "start" ? "left" : "right"}` } });
				dot.createDiv({ cls: "dc-align-dot-mark" });
				dot.addEventListener("click", () =>
					set((l) => {
						// In a grid, columns place like a row: justify across, align down.
						const horizontal = l.direction !== "vertical";
						l.align = horizontal ? r : c;
						if (!spaced(l.justify)) l.justify = horizontal ? c : r;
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
				const across = dir === "horizontal" || dir === "grid";
				for (const d of dots) {
					const main = across ? d.col : d.row;
					const cross = across ? d.row : d.col;
					d.el.toggleClass("is-active", cross === align && (justify === main || spaced(justify)));
				}
			},
		}).update();

		const right = cols.createDiv({ cls: "dc-al-col" });
		if (get((l) => l.direction) === "grid") {
			right.createDiv({ cls: "dc-sub-label", text: "Grid" });
			const g = right.createDiv({ cls: "dc-al-grid" });
			this.add(numberField(g, ed, { label: "icon:columns-3", tooltip: "Columns", min: 1, max: 24, precision: 0, get: () => get((l) => l.columns ?? 2), set: (v) => set((l) => (l.columns = Math.max(1, Math.round(v))), "al-cols") }));
			const gw = g.createDiv({ cls: "dc-bindable" });
			this.add(numberField(gw, ed, { label: "icon:dc-gap-h", tooltip: "Gap between columns", min: 0, get: () => get((l) => l.gap), set: (v) => set((l) => (l.gap = v), "al-gap") }));
			this.bindButton(gw, "layout.gap", "number");
			this.add(numberField(g, ed, { label: "icon:dc-gap-v", tooltip: "Gap between rows", min: 0, get: () => get((l) => l.rowGap ?? l.gap), set: (v) => set((l) => (l.rowGap = v), "al-rowgap") }));
			this.renderPadding(body);
			return;
		}
		right.createDiv({ cls: "dc-sub-label", text: "Gap" });
		const radio = (label: string, value: "gap" | "space-between" | "space-around", extra?: (row: HTMLElement) => void) => {
			const row = right.createDiv({ cls: "dc-radio-row" });
			const dot = row.createEl("button", { cls: "dc-radio", attr: { "aria-label": label } });
			if (extra) extra(row);
			else row.createSpan({ cls: "dc-radio-label", text: label });
			dot.addEventListener("click", () =>
				set((l) => {
					if (value === "gap") {
						if (spaced(l.justify)) l.justify = "start";
					} else l.justify = value;
				}, "al-justify"),
			);
			row.querySelector(".dc-radio-label")?.addEventListener("click", () => dot.click());
			this.add({ el: row, update: () => dot.toggleClass("is-on", value === "gap" ? !spaced(get((l) => l.justify)) : get((l) => l.justify) === value) }).update();
		};
		radio("Gap", "gap", (row) => {
			const wrap = row.createDiv({ cls: "dc-bindable dc-grow" });
			this.add(numberField(wrap, ed, { label: get((l) => l.direction) === "vertical" ? "icon:dc-gap-v" : "icon:dc-gap-h", tooltip: "Gap between items", min: 0, get: () => get((l) => l.gap), set: (v) => set((l) => (l.gap = v), "al-gap") }));
			this.bindButton(wrap, "layout.gap", "number");
		});
		radio("Space between", "space-between");
		radio("Space around", "space-around");
		this.renderPadding(body);
	}

	/** Padding: horizontal and vertical, or each side on its own. */
	private renderPadding(body: HTMLElement): void {
		const ed = this.editor;
		const layout = (n: DNode) => n.layout as AutoLayout;
		const get = <T>(fn: (l: AutoLayout) => T) => common(this.nodes(), (n) => fn(layout(n)));
		const set = (fn: (l: AutoLayout) => void, key: string) => this.edit((n) => n.layout && fn(n.layout), key);
		const head = body.createDiv({ cls: "dc-sub-head" });
		head.createSpan({ cls: "dc-sub-label", text: "Padding" });
		const p = (n: DNode) => layout(n).padding;
		const uneven = this.nodes().some((n) => p(n).left !== p(n).right || p(n).top !== p(n).bottom);
		const sides = this.padSides || uneven;
		const toggle = iconButton(head, "dc-each-side", sides ? "Same padding on opposite sides" : "Padding for each side", () => {
			this.padSides = !sides;
			if (!this.padSides && uneven) {
				set((l) => {
					l.padding.right = l.padding.left;
					l.padding.bottom = l.padding.top;
				}, "al-pad");
			}
			this.render();
		});
		toggle.toggleClass("is-active", sides);
		const pads = body.createDiv({ cls: "dc-grid2" });
		const field = (label: string, tip: string, keys: (keyof AutoLayout["padding"])[]) =>
			this.add(numberField(pads, ed, { label, tooltip: tip, min: 0, get: () => get((l) => l.padding[keys[0]]), set: (v) => set((l) => keys.forEach((k) => (l.padding[k] = v)), `al-pad-${keys.join("")}`) }));
		if (sides) {
			field("icon:dc-side-left", "Left padding", ["left"]);
			field("icon:dc-side-right", "Right padding", ["right"]);
			field("icon:dc-side-top", "Top padding", ["top"]);
			field("icon:dc-side-bottom", "Bottom padding", ["bottom"]);
		} else {
			field("icon:dc-sides-h", "Left and right padding", ["left", "right"]);
			field("icon:dc-sides-v", "Top and bottom padding", ["top", "bottom"]);
		}
	}

	/** Width and height, with fill (in auto layout) and hug (for auto layout frames and text). */
	private renderDimensions(body: HTMLElement, nodes: DNode[]): void {
		const ed = this.editor;
		const ids = () => this.ids();
		const lockable = nodes.every(canKeepAspect);
		const grid = body.createDiv({ cls: `dc-grid2${lockable ? " dc-dims" : ""}` });
		this.add(numberField(grid, ed, { label: "W", min: 0, get: () => common(this.nodes(), (n) => n.width), set: (v) => ed.resizeTo(ids(), v, null, "w") }));
		if (!nodes.every((n) => n.type === "line")) {
			this.add(numberField(grid, ed, { label: "H", min: 1, get: () => common(this.nodes(), (n) => n.height), set: (v) => ed.resizeTo(ids(), null, v, "h") }));
		}
		if (lockable) {
			const locked = () => this.nodes().every((n) => !!n.lockAspect);
			const b = iconButton(grid, "unlink-2", "Lock aspect ratio", () => ed.setAspectLock(ids(), !locked()), "dc-aspect");
			this.add({
				el: b,
				update: () => {
					const on = locked();
					const tip = on ? "Unlock aspect ratio" : "Lock aspect ratio";
					steadyIcon(b, on ? "link-2" : "unlink-2");
					b.toggleClass("is-active", on);
					b.setAttrs({ "aria-label": tip, "aria-pressed": String(on) });
					setTooltip(b, tip);
				},
			}).update();
		}
		const parentLayout = nodes.every((n) => hasLayout(ed.doc.get(n.parent)) && !n.absolute);
		const canHug = nodes.every((n) => hasLayout(n) || n.type === "text");
		if (parentLayout || canHug) {
			const checks = body.createDiv({ cls: "dc-grid2 dc-checks" });
			const check = (axis: "h" | "v", mode: SizingMode, label: string) => {
				const row = checks.createDiv({ cls: "dc-row dc-check-row" });
				const cb = row.createEl("input", { type: "checkbox" });
				const id = `dc-size-${axis}-${mode}`;
				cb.id = id;
				row.createEl("label", { text: label, attr: { for: id } });
				cb.addEventListener("change", () => ed.setSizing(axis, cb.checked ? mode : "fixed"));
				this.add({
					el: row,
					update: () => {
						const v = common(this.nodes(), (n) => sizingOf(n, ed.doc.get(n.parent))[axis]);
						cb.checked = v === mode;
						cb.indeterminate = v === null;
					},
				}).update();
			};
			// Width options on the left, height on the right.
			if (parentLayout) {
				check("h", "fill", "Fill width");
				check("v", "fill", "Fill height");
			}
			if (canHug) {
				check("h", "hug", "Hug width");
				check("v", "hug", "Hug height");
			}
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

	/** Opacity, corner radius (one or per corner), visibility and clipping. */
	private renderAppearance(nodes: DNode[]): void {
		const ed = this.editor;
		const body = this.section("Appearance", (actions) => {
			const eye = iconButton(actions, "eye", "Show or hide", () => {
				const all = this.nodes().every((n) => n.visible);
				ed.setVisible(this.ids(), !all);
			});
			this.add({
				el: eye,
				update: () => {
					const all = this.nodes().every((n) => n.visible);
					steadyIcon(eye, all ? "eye" : "eye-off");
				},
			}).update();
		});
		const rounded = nodes.every((n) => n.type === "rect" || n.type === "frame");
		const perCorner = rounded && nodes.some((n) => !!n.cornerRadii);
		const grid = body.createDiv({ cls: "dc-grid2 dc-appearance" });
		this.add(numberField(this.captioned(grid, "Opacity"), ed, { label: "icon:dc-opacity", tooltip: "Opacity", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => n.opacity), set: (v) => this.edit((n) => (n.opacity = v), "opacity") }));
		if (rounded) {
			const radius = this.captioned(grid, "Corner radius").createDiv({ cls: "dc-bindable dc-radius" });
			// With a radius for each corner, this one still sets all four.
			const one = (n: DNode) => (n.cornerRadii ? (n.cornerRadii.every((r) => r === n.cornerRadii?.[0]) ? n.cornerRadii[0] : null) : n.cornerRadius);
			this.add(
				numberField(radius, ed, {
					label: "icon:dc-radius",
					tooltip: "Corner radius",
					min: 0,
					get: () => common(this.nodes(), one),
					set: (v) => this.edit((n) => (n.cornerRadii ? (n.cornerRadii = [v, v, v, v]) : (n.cornerRadius = v)), "radius"),
				}),
			);
			if (!perCorner) this.bindButton(radius, "cornerRadius", "number");
			const corners = iconButton(radius, "dc-each-corner", perCorner ? "One radius for all corners" : "Radius for each corner", () => {
				if (perCorner) this.edit((n) => {
					n.cornerRadius = n.cornerRadii?.[0] ?? n.cornerRadius;
					delete n.cornerRadii;
				}, "radii");
				else this.edit((n) => (n.cornerRadii = [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius]), "radii");
			});
			corners.toggleClass("is-active", perCorner);
			if (perCorner) {
				const four = body.createDiv({ cls: "dc-grid2" });
				// Laid out as the corners are; the numbers are their places in the list, which goes round.
				const corners = [["Top left", "tl", 0], ["Top right", "tr", 1], ["Bottom left", "bl", 3], ["Bottom right", "br", 2]] as const;
				corners.forEach(([name, icon, i]) =>
					this.add(numberField(four, ed, {
						label: `icon:dc-corner-${icon}`,
						tooltip: `${name} radius`,
						min: 0,
						get: () => common(this.nodes(), (n) => (n.cornerRadii ?? [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius])[i]),
						set: (v) =>
							this.edit((n) => {
								const r = n.cornerRadii ?? [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius];
								r[i] = v;
								n.cornerRadii = [...r] as [number, number, number, number];
							}, `radius-${i}`),
					})),
				);
			}
		}
		// An ellipse has no corners: the radius shows, greyed, so the grid keeps its shape; its arc follows.
		if (nodes.every((n) => n.type === "ellipse")) {
			const radius = numberField(this.captioned(grid, "Corner radius"), ed, { label: "icon:dc-radius", tooltip: "Ellipses have no corner radius", get: () => 0, set: () => undefined });
			radius.el.addClass("is-disabled");
			radius.el.querySelector("input")?.setAttr("disabled", "true");
			this.renderArc(body);
		}
		const blendRow = body.createDiv({ cls: "dc-prop-row" });
		blendRow.createSpan({ cls: "dc-prop-label", text: "Blend mode" });
		const blend = dropdown<BlendMode>(
			blendRow.createDiv({ cls: "dc-prop-control" }),
			BLEND_MODES.map((m) => ({ value: m, label: BLEND_LABELS[m] })),
			(v) => this.edit((n) => (v === "normal" ? delete n.blendMode : (n.blendMode = v)), "blend"),
			{ title: "Blend mode", cls: "dc-blend" },
		);
		this.add({ el: blend.el, update: () => blend.set(common(this.nodes(), (n) => n.blendMode ?? "normal")) }).update();
		const inContainer = nodes.every((n) => this.editor.doc.get(n.parent)?.type !== "page");
		if (inContainer && nodes.every((n) => n.type !== "page")) {
			const row = body.createDiv({ cls: "dc-row dc-check-row" });
			const cb = row.createEl("input", { type: "checkbox" });
			cb.id = "dc-mask";
			const lbl = row.createEl("label", { text: "Use as mask", attr: { for: "dc-mask" } });
			setTooltip(lbl, "The layers above this one in its group show only where it is opaque (⌃⌘M)");
			const f: Field = { el: row, update: () => (cb.checked = common(this.nodes(), (n) => !!n.isMask) ?? false) };
			cb.addEventListener("change", () => this.edit((n) => (cb.checked ? (n.isMask = true) : delete n.isMask), "mask"));
			f.update();
			this.add(f);
		}
	}

	/** A boolean group: how its shapes combine. */
	private renderBoolean(): void {
		const body = this.section("Combine shapes", (actions) =>
			iconButton(actions, "ungroup", "Stop combining: keep the shapes as a plain group", () => this.edit((n) => delete n.booleanOp, "boolean-off")),
		);
		const row = body.createDiv({ cls: "dc-row" });
		this.add(
			segmentedWide<BooleanOp>(
				row,
				[
					{ value: "union", icon: "squares-unite", tooltip: "Union: all the shapes together" },
					{ value: "subtract", icon: "squares-subtract", tooltip: "Subtract: the bottom shape minus the others" },
					{ value: "intersect", icon: "squares-intersect", tooltip: "Intersect: only where every shape overlaps" },
					{ value: "exclude", icon: "squares-exclude", tooltip: "Exclude: where an odd number of shapes overlap" },
				],
				() => common(this.nodes(), (n) => n.booleanOp ?? null),
				(v) => this.edit((n) => (n.booleanOp = v), "boolean-op"),
			),
		);
		body.createDiv({ cls: "dc-props-note", text: "The shapes inside stay editable; the group's own fill and stroke paint the result." });
	}

	/** Ellipses as arcs, rings and pie slices. */
	/** An ellipse's arc: where it starts, how far it sweeps, and the hole in the middle. */
	private renderArc(body: HTMLElement): void {
		const ed = this.editor;
		body.createDiv({ cls: "dc-subhead", text: "Ellipse" });
		const grid = body.createDiv({ cls: "dc-grid2" });
		this.add(numberField(grid, ed, { label: "icon:dc-arc-start", tooltip: "Start angle", suffix: "°", precision: 1, get: () => common(this.nodes(), (n) => n.arcStart ?? 0), set: (v) => this.edit((n) => (n.arcStart = v), "arc-start") }));
		this.add(numberField(grid, ed, { label: "icon:dc-arc-sweep", tooltip: "Sweep (360° is a whole ellipse)", suffix: "°", min: 0, max: 360, precision: 1, get: () => common(this.nodes(), (n) => n.arcSweep ?? 360), set: (v) => this.edit((n) => (n.arcSweep = v), "arc-sweep") }));
		this.add(numberField(grid, ed, { label: "icon:dc-arc-ratio", tooltip: "Ratio: the hole's size (0% for a solid shape)", suffix: "%", scale: 100, min: 0, max: 0.99, precision: 0, get: () => common(this.nodes(), (n) => n.arcInner ?? 0), set: (v) => this.edit((n) => (n.arcInner = v), "arc-inner") }));
	}

	/** Code for the selection: format, copy, save, and a way in from a website. */
	private renderCode(nodes: DNode[]): void {
		const body = this.section("Code", (actions) => iconButton(actions, "code-xml", "Show the code", () => this.host.exportSelection("code")));
		const fmt = dropdown<CodeFormat>(
			body,
			[
				{ value: "html", label: "HTML + CSS" },
				{ value: "jsx", label: "JSX + CSS" },
			],
			(v) => (PropertiesPanel.codeFormat = v),
			{ title: "Code format", cls: "dc-wide" },
		);
		fmt.set(PropertiesPanel.codeFormat);
		const row = body.createDiv({ cls: "dc-grid2" });
		const copy = row.createEl("button", { cls: "dc-btn", text: "Copy code" });
		copy.addEventListener("click", () => this.host.copyCode(PropertiesPanel.codeFormat));
		const save = row.createEl("button", { cls: "dc-btn", text: "Save to vault" });
		save.addEventListener("click", () => this.host.saveCode(PropertiesPanel.codeFormat));
		const buildInCode = this.host.buildInCode;
		let build: HTMLElement | null = null;
		if (buildInCode) {
			build = body.createEl("button", { cls: "dc-btn dc-wide" });
			setIcon(build.createSpan({ cls: "dc-btn-icon" }), "bot");
			build.createSpan({ text: "Build in your codebase…" });
			setTooltip(build, "An agent builds this frame in your app's own framework and style");
			build.addEventListener("click", () => buildInCode());
		}
		if (nodes.length > 1) {
			copy.addClass("is-disabled");
			save.addClass("is-disabled");
			build?.addClass("is-disabled");
			setTooltip(row, "Select one layer or frame for code");
		}
	}

	/** Exports each selected layer as its own file. */
	private renderExport(nodes: DNode[]): void {
		const body = this.section("Export");
		const row = body.createDiv({ cls: "dc-grid2" });
		const scale = dropdown<string>(
			row,
			["0.5", "1", "2", "3", "4"].map((v) => ({ value: v, label: `${v}x` })),
			(v) => (PropertiesPanel.exportScale = Number(v)),
			{ title: "Scale" },
		);
		scale.set(String(PropertiesPanel.exportScale));
		let relabel = () => {};
		const format = dropdown<ExportFormat>(
			row,
			[
				{ value: "png", label: "PNG" },
				{ value: "jpg", label: "JPG" },
				{ value: "webp", label: "WebP" },
				{ value: "svg", label: "SVG" },
				{ value: "pdf", label: "PDF" },
			],
			(v) => {
				PropertiesPanel.exportFormat = v;
				scale.el.toggleClass("is-disabled", v === "svg");
				relabel();
			},
			{ title: "Format" },
		);
		format.set(PropertiesPanel.exportFormat);
		scale.el.toggleClass("is-disabled", PropertiesPanel.exportFormat === "svg");
		const count = this.editor.topSelection().length || nodes.length;
		// Several layers make one PDF, a page each; other formats save a file each.
		// One layer's name is at the top of the panel and can be any length: the button says what comes out instead.
		const b = body.createEl("button", { cls: "dc-btn dc-wide" });
		relabel = () => {
			const as = PropertiesPanel.exportFormat;
			const kind = as === "webp" ? "WebP" : as.toUpperCase();
			b.setText(count > 1 ? (as === "pdf" ? `Export ${count} pages as one PDF` : `Export ${count} layers as ${kind}`) : `Export as ${kind}`);
			if (count === 1) setTooltip(b, `Export as ${kind}: ${nodes[0]?.name ?? "layer"}`);
		};
		relabel();
		b.addEventListener("click", () => this.host.exportLayers(PropertiesPanel.exportScale, PropertiesPanel.exportFormat));
	}

	private renderEmpty(): void {
		const ed = this.editor;
		this.renderPageHead();

		// Page: its background, mode and snapping.
		const page = this.section("Page");
		const bg = page.createDiv({ cls: "dc-prop-row" });
		bg.createSpan({ cls: "dc-prop-label", text: "Background" });
		const pageFill = () => {
			const f = ed.page.fills.find((p) => p.visible);
			return f && f.type === "solid" ? f.color : null;
		};
		const fieldWrap = bg.createDiv({ cls: "dc-prop-control" });
		this.add(
			colorField(fieldWrap, {
				get: () => pageFill() ?? toHex(ed.themeCanvas),
				set: (hex) => ed.updateNodes([ed.pageId], (n) => (n.fills = [{ type: "solid", color: hex, opacity: 1, visible: true }]), "canvas-color", "Canvas colour"),
			}),
		);
		const reset = iconButton(fieldWrap, "rotate-ccw", "Follow the theme", () => ed.updateNodes([ed.pageId], (n) => (n.fills = []), undefined, "Canvas colour"));
		const resetField: Field = { el: reset, update: () => reset.toggleClass("is-disabled", pageFill() === null) };
		resetField.update();
		this.add(resetField);
		this.modeRow(page, () => [ed.pageId]);

		// Grid and snapping: the user's preferences, the same in every design.
		const snapping = this.section("Grid and snapping", undefined, { key: "grid", open: true });
		const opts = () => this.host.viewOptions();
		const set = (patch: Partial<ViewOptions>) => this.host.setViewOptions(patch);
		this.switchRow(snapping, "Show grid", "A grid over the canvas (⌘').", () => opts().grid.show, (v) => set({ grid: { ...opts().grid, show: v } }));
		const sizeRow = snapping.createDiv({ cls: "dc-prop-row" });
		sizeRow.createSpan({ cls: "dc-prop-label", text: "Grid size" });
		const sizeWrap = sizeRow.createDiv({ cls: "dc-prop-control dc-grid-size" });
		this.add(numberField(sizeWrap, ed, { label: "icon:grid-3x3", tooltip: "Grid size in pixels", suffix: "px", min: 1, max: 512, precision: 0, get: () => opts().grid.size, set: (v) => set({ grid: { ...opts().grid, size: Math.round(v) } }) }));
		this.switchRow(snapping, "Snap to grid", "Moves and sizes land on the grid (⇧⌘').", () => opts().grid.snap, (v) => set({ grid: { ...opts().grid, snap: v } }));
		this.switchRow(snapping, "Snap to layers", "Line up with other layers' edges and centres while moving. Hold Ctrl to skip it once.", () => opts().snapToObjects, (v) => set({ snapToObjects: v }));
		this.switchRow(snapping, "Snap to pixels", "Keep positions and sizes on whole pixels while drawing and moving.", () => opts().snapToPixels, (v) => set({ snapToPixels: v }));
		this.switchRow(snapping, "Pixel grid", "Show each pixel's edges when zoomed in far.", () => opts().showPixelGrid, (v) => set({ showPixelGrid: v }));
		this.switchRow(snapping, "Play shaders", "Moving shader fills play on the canvas. Turn off to save battery; they show their first frame.", () => opts().animateShaders, (v) => set({ animateShaders: v }));

		// Tokens: each collection at a glance; click to edit.
		const cols = collections(ed.doc).filter((c) => c.variables.length);
		const tokens = this.section("Tokens", (a) => {
			iconButton(a, "palette", "Add a design system", () => this.host.openDesignSystems());
			iconButton(a, "square-pen", "Edit tokens", () => this.host.openVariables());
		});
		if (!cols.length) {
			emptyState(tokens, { text: "Named colours and sizes for light and dark.", action: { icon: "palette", label: "Add a design system", run: () => this.host.openDesignSystems() } });
		}
		for (const c of cols) {
			const row = tokens.createEl("button", { cls: "dc-token-set" });
			const stack = row.createSpan({ cls: "dc-token-stack" });
			const mode = c.modes[0]?.id ?? "";
			for (const v of c.variables.filter((x) => x.type === "color").slice(0, 4)) stack.createSpan().setCssProps({ "--dc-swatch": String(v.values[mode] ?? "transparent") });
			const text = row.createSpan({ cls: "dc-token-set-text" });
			text.createSpan({ cls: "dc-token-set-name", text: c.name });
			text.createSpan({ cls: "dc-token-set-meta", text: [`${c.variables.length} tokens`, c.modes.length > 1 ? c.modes.map((m) => m.name).join(" / ") : ""].filter(Boolean).join(" · ") });
			setIcon(row.createSpan({ cls: "dc-token-set-go" }), "chevron-right");
			row.addEventListener("click", () => this.host.openVariables());
		}

		// Shortcuts, a group at a time.
		const keys = this.section("Shortcuts", undefined, { key: "shortcuts", open: false });
		const tabs = keys.createDiv({ cls: "dc-key-tabs", attr: { role: "tablist" } });
		const list = keys.createDiv({ cls: "dc-key-list" });
		const show = (group: string) => {
			PropertiesPanel.shortcutGroup = group;
			for (const t of Array.from(tabs.children) as HTMLElement[]) {
				const on = t.dataset.group === group;
				t.toggleClass("is-active", on);
				t.setAttr("aria-selected", String(on));
			}
			list.empty();
			for (const [label, combos, tip] of SHORTCUTS[group] ?? []) {
				const r = list.createDiv({ cls: "dc-key-row" });
				r.createSpan({ cls: "dc-key-label", text: label });
				const ks = r.createSpan({ cls: "dc-key-combos" });
				combos.forEach((combo, i) => {
					if (i) ks.createSpan({ cls: "dc-key-or", text: "or" });
					for (const k of combo.split(" ")) ks.createEl("kbd", { cls: "dc-kbd", text: k });
				});
				if (tip) setTooltip(r, tip);
			}
		};
		for (const group of Object.keys(SHORTCUTS)) {
			const t = tabs.createEl("button", { cls: "dc-key-tab", text: group, attr: { role: "tab" } });
			t.dataset.group = group;
			t.addEventListener("click", () => show(group));
		}
		show(SHORTCUTS[PropertiesPanel.shortcutGroup] ? PropertiesPanel.shortcutGroup : "Tools");

		// Which version this is, and the way to updates: Community plugins, which installs them.
		const about = this.el.createDiv({ cls: "dc-about" });
		const newer = this.host.newVersion();
		if (newer) {
			about.addClass("has-update");
			about.createSpan({ cls: "dc-about-name", text: `${newer} is out`, title: `Version ${newer} is available` });
			const notes = about.createEl("button", { cls: "dc-about-check", text: "What's new" });
			notes.addEventListener("click", () => this.host.openReleaseNotes(newer));
			const update = about.createEl("button", { cls: "mod-cta dc-about-update", text: "Update" });
			setTooltip(update, `You have ${this.host.version}. Opens Design Canvas in Community plugins.`);
			update.addEventListener("click", () => this.host.openPluginPage());
			return;
		}
		about.createSpan({ cls: "dc-about-name", text: `Design Canvas ${this.host.version}` });
		const check = about.createEl("button", { cls: "dc-about-check", text: "Check for updates" });
		setTooltip(check, "Opens Design Canvas in Community plugins");
		check.addEventListener("click", () => this.host.openPluginPage());
	}

	/**
	 * A button that binds a property to a variable. Bound, it shows the
	 * variable's name; the menu picks another, makes one or unbinds.
	 */
	/**
	 * The variable control inside a field: a diamond at its end, shown on hover
	 * and in the accent colour once a variable is bound, when the field shows
	 * the variable's name instead of its value. It opens a searchable picker.
	 */
	private bindButton(row: HTMLElement, path: string, type: VariableType): void {
		const ed = this.editor;
		this.variableControl(row, type, {
			bound: () => ed.boundVariable(this.ids(), path),
			bind: (id) => ed.bindVariable(this.ids(), path, id),
			layer: () => this.nodes()[0],
			value: () => {
				const first = this.nodes()[0];
				return first ? getPath(first, path) : undefined;
			},
		});
	}

	/** The variable control for anything that can follow one. */
	private variableControl(row: HTMLElement, type: VariableType, on: { bound: () => string | null; bind: (id: string | null) => void; layer: () => DNode | undefined; value: () => unknown }): void {
		const ed = this.editor;
		const fields = row.querySelectorAll<HTMLElement>(type === "color" ? ".dc-color" : ".dc-num");
		const host = fields[fields.length - 1] ?? row;
		host.addClass("dc-bindable-field");
		const name = createSpan({ cls: "dc-bind-name" });
		// The name sits where the value is typed.
		const input = host.querySelector(type === "color" ? ".dc-hex" : ".dc-num-input");
		if (input) input.after(name);
		else host.appendChild(name);
		const b = host.createEl("button", { cls: "dc-bind" });
		const bound = () => {
			const id = on.bound();
			return id ? findVariable(ed.doc, id)?.variable ?? null : null;
		};
		const open = () => {
			const cur = bound();
			const first = on.layer();
			openVariablePicker(host, {
				collections: collections(ed.doc),
				type,
				current: cur?.id ?? null,
				modeOf: (c) => (first ? modeFor(ed.doc, first.id, c) : c.modes[0]?.id ?? ""),
				pick: (id) => on.bind(id),
				detach: () => on.bind(null),
				create: () => {
					const value = on.value();
					const id = ed.addVariable(type);
					const col = collections(ed.doc)[0];
					if (value !== undefined) for (const m of col.modes) ed.setVariableValue(id, m.id, value as string | number);
					on.bind(id);
				},
				edit: () => this.host.openVariables(),
			});
		};
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			open();
		});
		name.addEventListener("click", open);
		const f: Field = {
			el: b,
			update: () => {
				const v = bound();
				host.toggleClass("is-bound", !!v);
				row.toggleClass("is-bound", !!v);
				steadyIcon(b, v ? "dc-variable-bound" : "dc-variable");
				steadyText(name, v ? variableLeaf(v.name) : "");
				name.title = v ? v.name : "";
				const label = v ? `Bound to ${v.name}. Change or detach the variable` : "Use a variable";
				b.setAttr("aria-label", label);
				setTooltip(b, label);
			},
		};
		f.update();
		this.add(f);
	}

	/** Picks which mode of the variables applies inside these frames or the page. */
	private modeRow(body: HTMLElement, ids: () => string[]): void {
		const ed = this.editor;
		const all = collections(ed.doc);
		// One row for each set that has modes, named after the set when there is more than one.
		const sets = all.filter((c) => c.modes.length > 1 && (c.variables.length || all.length === 1));
		for (const c of sets) this.modeField(body, ids, c, sets.length > 1 ? c.name : "Mode");
	}

	private modeField(body: HTMLElement, ids: () => string[], c: VariableCollection, name: string): void {
		const ed = this.editor;
		const row = body.createDiv({ cls: "dc-sizing-field dc-mode-row" });
		row.createSpan({ cls: "dc-variant-key", text: name, title: name });
		const AUTO = "__auto";
		const dd = dropdown<string>(row, [{ value: AUTO, label: "Auto" }, ...c.modes.map((m) => ({ value: m.id, label: m.name }))], (v) => ed.setMode(ids(), v === AUTO ? null : v, c.id), { title: "Variable mode", cls: "dc-grow" });
		const f: Field = { el: row, update: () => dd.set(common(ids().map((id) => ed.doc.must(id)), (n) => n.modes?.[c.id] ?? AUTO)) };
		f.update();
		this.add(f);
	}

	/** Component, variant, component set and instance controls. */
	private renderComponent(nodes: DNode[]): void {
		const ed = this.editor;
		const doc = ed.doc;
		const one = nodes.length === 1 ? nodes[0] : null;
		if (nodes.length > 1 && nodes.every((n) => n.isComponent)) {
			if (nodes.every((n) => doc.get(n.parent)?.isComponentSet)) return;
			return this.wideButton(this.section("Components"), "boxes", "Combine as variants", "Put these components in one set, to choose between on each instance", () => ed.combineAsVariants());
		}
		if (!one) return;
		if (one.isComponent || one.isComponentSet) return this.renderMain(one);
		if (canExpose(doc, one)) this.renderExposed(one);
		const root = one.instanceOf ? one : one.sourceId ? instanceRootOf(doc, one.id) : null;
		// Plain layers get the header's Create component button instead.
		if (root) this.renderInstance(one, root);
	}

	private wideButton(body: HTMLElement, icon: string, label: string, tip: string, run: () => void): void {
		const b = body.createEl("button", { cls: "dc-btn dc-wide" });
		setIcon(b.createSpan({ cls: "dc-btn-icon" }), icon);
		b.createSpan({ text: label });
		setTooltip(b, tip);
		b.addEventListener("click", run);
	}

	/** A main component or component set with its properties, or a variant with what it is in its set. */
	private renderMain(one: DNode): void {
		const ed = this.editor;
		const doc = ed.doc;
		const parent = doc.get(one.parent);
		const set = one.isComponentSet ? one : parent?.isComponentSet ? parent : null;
		const owner = set ?? one;
		const variant = !!set && set !== one;
		const body = this.section(variant ? "Variant" : set ? "Component set" : "Component", (a) => {
			iconButton(a, "mouse-pointer-2", "Select all instances", () => this.host.selectInstances());
			if (variant) iconButton(a, "boxes", "Go to the component set", () => ed.select([owner.id]));
			iconButton(a, "diamond-plus", set ? "Add variant" : "Add variant, such as Small or Hover", () => ed.addVariant(one.id));
			const config = iconButton(a, "dc-sliders", "Component configuration", () => this.toggleWindow(config, () => openConfiguration(config, ed, this.host, owner.id)));
			config.dataset.window = configKey(owner.id);
		});
		this.describeRow(body, owner.id, () => this.rowOf(configKey(owner.id))?.click());
		if (variant) {
			body.createDiv({ cls: "dc-sub-label", text: "Current variant" });
			for (const [name, values] of variantProperties(doc, owner.id)) {
				const row = body.createDiv({ cls: "dc-sizing-field dc-variant-pick" });
				row.createSpan({ cls: "dc-variant-key", text: name, title: name });
				const other = "\u0000new";
				const dd = dropdown<string>(row, [...values.map((v) => ({ value: v, label: v })), { value: other, label: "New value…", icon: "plus", sep: true }], (v) => {
					if (v !== other) return void ed.setVariantValue(one.id, name, v);
					void promptName(this.host.app, `New value for ${name}`, "", "Add").then((x) => (x ? ed.setVariantValue(one.id, name, x) : this.render()));
				}, { title: name, cls: "dc-grow" });
				dd.set(parseVariant(one.name)[name] ?? null);
			}
		} else {
			const head = body.createDiv({ cls: "dc-sub-head" });
			head.createSpan({ cls: "dc-sub-label", text: "Properties" });
			iconButton(head, "plus", "Create property", (e) => this.propertyMenu(one, set, e));
			const list = body.createDiv({ cls: "dc-prop-list" });
			if (set) {
				const props = variantProperties(doc, set.id);
				for (const [name, values] of props) {
					this.propertyLine(list, set.id, "variant", name, () => values.join(", "), (row) => openVariantProperty(row, ed, set.id, name), props.size > 1 ? () => ed.removeVariantProperty(set.id, name) : null);
				}
			}
			for (const p of componentProperties(doc, one.id)) {
				const layer = () => ed.doc.get(p.ids[0]);
				const value = () => (p.kind === "text" ? (layer()?.text ?? "") : p.kind === "visible" ? (layer()?.visible ? "True" : "False") : componentName(ed.doc, layer()?.instanceOf));
				this.propertyLine(list, one.id, p.kind, p.name, value, (row) => openProperty(row, ed, this.host, one.id, p), () => ed.expose(p.ids, p.kind, null));
			}
			if (!list.childElementCount) list.createDiv({ cls: "dc-hint", text: "What can change on each instance: its variant, a text, whether a layer shows, or an instance inside it. Press + to add one." });
		}
		if (set && variantsClash(doc, set.id)) body.createDiv({ cls: "dc-hint", text: "Some variants have the same values. Give each its own." });
	}

	/** The start of a component's description, and the way to its documentation. */
	private describeRow(body: HTMLElement, id: string, open: (row: HTMLElement) => void): void {
		const { description, docs } = this.editor.doc.get(id) ?? {};
		if (description) {
			const b = body.createEl("button", { cls: "dc-describe-words" });
			b.setText(plainWords(description));
			b.addEventListener("click", () => open(b));
		}
		if (docs) {
			const b = body.createEl("button", { cls: "dc-describe-link" });
			setIcon(b.createSpan({ cls: "dc-btn-icon" }), "book-open");
			b.createSpan({ text: "Documentation" });
			setTooltip(b, docs);
			b.addEventListener("click", (e) => this.host.openLink(docs, e.metaKey || e.ctrlKey));
		}
	}

	/** What + offers: a variant property, or one that sets a layer in the component. */
	private propertyMenu(one: DNode, set: DNode | null, e: MouseEvent): void {
		const ed = this.editor;
		if (!ed.allowEdit()) return;
		const menu = new PopMenu();
		menu.addHeading("Create property");
		menu.addItem((i) =>
			i.setTitle("Variant").setIcon(PROPERTY_ICON.variant).onClick(() => {
				if (!set) return ed.addVariant(one.id);
				const had = new Set(variantProperties(ed.doc, set.id).keys());
				ed.addVariantProperty(set.id);
				const made = [...variantProperties(ed.doc, set.id).keys()].find((k) => !had.has(k));
				if (made) this.showNew(rowKey(set.id, "variant", made));
			}),
		);
		const at = { x: e.clientX, y: e.clientY };
		// In a set, the layers with one name in its variants are one choice, and one property.
		const layers = new Map<string, DNode[]>();
		for (const n of ed.doc.descendants(one.id)) {
			if (!canExpose(ed.doc, n)) continue;
			const key = set ? `${n.type}|${!!n.instanceOf}|${n.name}` : n.id;
			layers.set(key, [...(layers.get(key) ?? []), n]);
		}
		const names: [PropertyKind, string, string, string][] = [
			["text", "Text", "Words of which layer?", "There is no text layer left to use"],
			["visible", "Boolean", "Show or hide which layer?", "There is no layer left to use"],
			["swap", "Instance swap", "Swap which instance?", "There is no instance inside it left to use"],
		];
		for (const [kind, title, ask, none] of names) {
			const free = [...layers.values()].filter((l) => canSet(l[0], kind) && !l[0].exposes?.[kind]);
			menu.addItem((i) => {
				i.setTitle(title).setIcon(PROPERTY_ICON[kind]).setDisabled(!free.length).onClick(() => {
					const list = new PopMenu();
					list.addHeading(ask);
					for (const l of free.slice(0, 30)) {
						list.addItem((x) =>
							x.setTitle(l[0].name).setIcon(layerIcon(l[0])).onClick(() => {
								const name = propertyName(l[0], kind);
								ed.expose(l.map((n) => n.id), kind, name);
								this.showNew(rowKey(one.id, kind, name));
							}),
						);
					}
					// After this menu has closed.
					window.setTimeout(() => list.showAtPosition(at, this.el.doc));
				});
				if (!free.length) i.setDescription(none);
			});
		}
		menu.showAtMouseEvent(e);
	}

	/** A property of a component: its kind, name and value, with its window and a way to delete it on hover. */
	private propertyLine(list: HTMLElement, rootId: string, kind: RowKind, name: string, value: () => string, open: (row: HTMLElement) => PanelWindow, remove: (() => void) | null): void {
		const line = list.createDiv({ cls: "dc-prop-line" });
		const row = line.createEl("button", { cls: "dc-prop-line-main" });
		row.dataset.window = rowKey(rootId, kind, name);
		setIcon(row.createSpan({ cls: "dc-prop-line-icon" }), PROPERTY_ICON[kind]);
		row.createSpan({ cls: "dc-prop-line-name", text: name });
		const words = row.createSpan({ cls: "dc-prop-line-value" });
		this.add({ el: row, update: () => steadyText(words, value()) }).update();
		row.addEventListener("click", () => this.toggleWindow(row, () => open(row)));
		iconButton(line, "dc-sliders", "Edit property", () => row.click(), "dc-prop-line-edit");
		if (remove) iconButton(line, "minus", "Delete property", () => this.editor.allowEdit() && remove(), "dc-prop-line-delete");
	}

	/** An instance, or a layer inside one: which component it is, its properties, and the rest in a menu. */
	private renderInstance(one: DNode, root: DNode): void {
		const ed = this.editor;
		const doc = ed.doc;
		const main = doc.get(root.instanceOf);
		const library = linkOf(doc, main?.id);
		const goLabel = library ? `Open it in ${library.name}` : "Go to main component";
		const top = one === root && isTopInstance(doc, one);
		const changed = () => [root, ...doc.descendants(root.id)].some((n) => !!n.overrides?.length);
		const body = this.section(one === root ? "Instance" : "Inside an instance", (a) => {
			if (main) iconButton(a, "component", goLabel, () => this.host.goToMain());
			iconButton(a, "ellipsis", "More for this instance", (e) => {
				const menu = new PopMenu();
				if (top && !library) menu.addItem((i) => i.setTitle("Push changes to main component").setDescription("Every other instance gets them too").setIcon("arrow-up-from-line").setDisabled(!ed.canPush()).onClick(() => this.host.pushToMain()));
				menu.addItem((i) => i.setTitle("Reset all changes").setIcon("rotate-ccw").setDisabled(!changed()).onClick(() => ed.resetSelection()));
				if (one === root) {
					menu.addSeparator();
					menu.addItem((i) => i.setTitle("Select all instances").setIcon("mouse-pointer-2").onClick(() => this.host.selectInstances()));
					menu.addItem((i) => i.setTitle("Detach instance").setHint("⌥⌘B").setDescription("Turn it into plain layers").setIcon("unlink").onClick(() => ed.detachSelection()));
				}
				menu.showAtMouseEvent(e);
			});
		});
		const parent = main ? doc.get(main.parent) : null;
		const set = parent?.isComponentSet ? parent : null;
		const pick = body.createEl("button", { cls: "dc-dropdown dc-instance-main" });
		setIcon(pick.createSpan({ cls: "dc-instance-icon" }), "diamond");
		pick.createSpan({ cls: "dc-dropdown-label", text: main ? (set ?? main).name : "Main component missing" });
		if (library) pick.createSpan({ cls: "dc-lib-from", text: library.name });
		if (one === root) setIcon(pick.createSpan({ cls: "dc-dropdown-chevron" }), "chevron-down");
		setTooltip(pick, one === root ? "Swap it for another component" : goLabel);
		if (one === root) pick.addEventListener("click", () => openChooser(pick, ed, this.host, [root.id]));
		else if (main) pick.addEventListener("click", () => this.host.goToMain());
		else pick.addClass("is-disabled");
		if (one !== root) return;
		const owner = set ?? main;
		if (owner) {
			this.describeRow(body, owner.id, (row) => {
				const full = body.createDiv({ cls: "dc-describe-full" });
				row.replaceWith(full);
				this.host.renderMarkdown(full, owner.description ?? "");
			});
		}
		if (main && set) {
			for (const [k, vals] of variantProperties(doc, set.id)) {
				const on = switchValues(vals);
				if (on) {
					this.switchRow(body, k, k, () => variantValue(ed.doc, root.id, k) === on[0], (v) => ed.setVariant(root.id, k, v ? on[0] : on[1]));
					continue;
				}
				const row = body.createDiv({ cls: "dc-sizing-field dc-variant-pick" });
				row.createSpan({ cls: "dc-variant-key", text: k, title: k });
				const dd = dropdown<string>(row, vals.map((v) => ({ value: v, label: v })), (v) => ed.setVariant(root.id, k, v), { title: k, cls: "dc-grow" });
				dd.set(parseVariant(main.name)[k] ?? null);
			}
		}
		for (const p of componentProperties(doc, root.id)) this.propertyRow(body, root.id, p);
	}

	/** One thing an instance can set: its words, whether a layer shows, or an instance inside it. */
	private propertyRow(body: HTMLElement, rootId: string, first: ComponentProperty): void {
		const ed = this.editor;
		// Swapping an instance or variant gives its layers new ids.
		const now = () => componentProperties(ed.doc, rootId).find((p) => p.name === first.name && p.kind === first.kind) ?? first;
		const layer = () => ed.doc.get(now().ids[0]);
		if (first.kind === "visible") return this.switchRow(body, first.name, "Show or hide it in this instance", () => !!layer()?.visible, (v) => ed.setProperty(now(), v));
		const row = body.createDiv({ cls: "dc-sizing-field dc-variant-pick" });
		row.createSpan({ cls: "dc-variant-key", text: first.name, title: first.name });
		const { update } =
			first.kind === "swap"
				? swapButton(row, ed, this.host, () => now().ids)
				: wordsInput(row, first.name, () => layer()?.text ?? "", (v, visit) => ed.setProperty(now(), v, `property-${rootId}-${first.name}-${visit}`));
		this.add({ el: row, update });
	}

	/** For a layer in a main component: what its instances can set about it from this panel. */
	private renderExposed(one: DNode): void {
		const ed = this.editor;
		const body = this.section("Component properties");
		const kinds: [PropertyKind, string, string][] = [
			["text", "Text", "Each instance gets a field for this layer's words"],
			["visible", "Boolean", "Each instance gets a switch to show or hide this layer"],
			["swap", "Instance swap", "Each instance can have another component here"],
		];
		for (const [kind, label, tip] of kinds) {
			if (!canSet(one, kind)) continue;
			const name = () => ed.doc.get(one.id)?.exposes?.[kind];
			// The same layer in each variant goes along.
			const ids = () => sameInVariants(ed.doc, one.id);
			this.switchRow(body, label, tip, () => !!name(), (v) => ed.expose(ids(), kind, v ? propertyName(one, kind) : null));
			if (!name()) continue;
			const row = body.createDiv({ cls: "dc-sizing-field dc-variant-pick" });
			row.createSpan({ cls: "dc-variant-key", text: "Name" });
			nameInput(row, name() ?? "", `Name of the property: ${label}`, (v) => ed.expose(ids(), kind, v));
		}
	}

	/** How children of a normal frame follow when it is resized. */
	private renderConstraints(body: HTMLElement): void {
		body.createDiv({ cls: "dc-sub-label", text: "Constraints" });
		const grid = body.createDiv({ cls: "dc-grid2 dc-sizing" });
		const pick = <T extends string>(label: string, tip: string, options: [T, string][], get: (n: DNode) => T, set: (n: DNode, v: T) => void) => {
			const wrap = grid.createDiv({ cls: "dc-sizing-field" });
			wrap.createSpan({ cls: "dc-sizing-label", text: label });
			const dd = dropdown<T>(wrap, options.map(([value, text]) => ({ value, label: text })), (v) => this.edit((n) => set(n, v), `cons-${label}`), { title: tip, cls: "dc-grow" });
			const f: Field = { el: wrap, update: () => dd.set(common(this.nodes(), get)) };
			f.update();
			this.add(f);
		};
		const cons = (n: DNode) => n.constraints ?? { h: "left" as HConstraint, v: "top" as VConstraint };
		pick<HConstraint>("↔", "Horizontal constraint", [["left", "Left"], ["right", "Right"], ["left-right", "Left & right"], ["center", "Centre"], ["scale", "Scale"]], (n) => cons(n).h, (n, v) => (n.constraints = { ...cons(n), h: v }));
		pick<VConstraint>("↕", "Vertical constraint", [["top", "Top"], ["bottom", "Bottom"], ["top-bottom", "Top & bottom"], ["center", "Centre"], ["scale", "Scale"]], (n) => cons(n).v, (n, v) => (n.constraints = { ...cons(n), v: v }));
	}

	/** Corner count for polygons and stars, and how deep a star's points go. */
	private renderPolygon(): void {
		const ed = this.editor;
		const body = this.section("Shape");
		const grid = body.createDiv({ cls: "dc-grid2" });
		this.add(numberField(grid, ed, { label: "icon:pentagon", tooltip: "Points", min: 3, max: 60, precision: 0, get: () => common(this.nodes(), (n) => n.pointCount ?? 3), set: (v) => this.edit((n) => (n.pointCount = Math.round(v)), "pointCount") }));
		this.add(numberField(grid, ed, { label: "icon:star", tooltip: "Star inner radius (0 makes a polygon)", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => n.innerRadius ?? 0), set: (v) => this.edit((n) => (n.innerRadius = v), "innerRadius") }));
	}

	/** Icons: which icon (a searchable picker), its set, and its stroke weight. */
	private renderIcon(nodes: DNode[]): void {
		const ed = this.editor;
		const body = this.section("Icon");
		const set = () => common(this.nodes(), (n) => n.iconSet ?? "lucide");
		const name = () => common(this.nodes(), (n) => n.icon ?? "heart");

		const pick = body.createEl("button", { cls: "dc-dropdown dc-icon-field", attr: { "aria-label": "Icon", "aria-haspopup": "listbox" } });
		const glyph = pick.createSpan({ cls: "dc-icon-field-glyph" });
		const label = pick.createSpan({ cls: "dc-dropdown-label" });
		setIcon(pick.createSpan({ cls: "dc-dropdown-chevron" }), "chevron-down");
		const show = () => {
			const s = set();
			const n = name();
			const key = `${s}/${n}`;
			if (glyph.dataset.icon !== key || !glyph.childElementCount) {
				glyph.dataset.icon = key;
				glyph.empty();
				if (n && s) renderIcon(glyph, s, n);
			}
			steadyText(label, n ?? "Mixed");
			label.toggleClass("is-mixed", !n);
		};
		// Imports SVG files, then shows their set's first icon on the selection.
		const runImport = async () => {
			const into = await importIcons(this.host.app, set() ?? undefined);
			if (!into) return;
			await reloadIcons();
			const first = iconNames(into)[0];
			if (first)
				this.edit((n) => {
					n.iconSet = into;
					n.icon = first;
				}, "iconSet");
			this.render();
		};
		pick.addEventListener("click", (e) => {
			e.preventDefault();
			if (IconPicker.open) return IconPicker.open.hide();
			pick.addClass("is-open");
			const picker = new IconPicker(
				pick,
				set() ?? "lucide",
				name(),
				(v) => {
					this.edit((n) => {
						n.icon = v;
						n.iconSet = set() ?? "lucide";
					}, "icon");
					show();
				},
				() => void runImport(),
			);
			const hide = picker.hide.bind(picker);
			picker.hide = () => {
				hide();
				pick.removeClass("is-open");
			};
		});
		this.iconPickButton = pick;
		show();
		this.add({ el: pick, update: show });

		const sets = iconSets();
		const IMPORT = "__import__";
		const MORE = "__more__";
		const useSet = (v: string) => {
			const names = iconNames(v);
			this.edit((n) => {
				n.iconSet = v;
				if (!names.includes(n.icon ?? "")) n.icon = names[0] ?? n.icon;
			}, "iconSet");
		};
		const lib = dropdown<string>(
			body,
			[
				...sets.map((s) => ({ value: s.id, label: s.label })),
				{ value: MORE, label: "Get more sets…", icon: "download" },
				{ value: IMPORT, label: "Import icons…", icon: "upload" },
			],
			(v) => {
				if (v === IMPORT) {
					lib.set(set() ?? "lucide");
					void runImport();
					return;
				}
				if (v === MORE) {
					lib.set(set() ?? "lucide");
					// A set just downloaded goes straight onto the selection.
					new IconSetsModal(this.host.app, (id) => {
						if (id) useSet(id);
						this.render();
					}).open();
					return;
				}
				// Switching sets keeps the name when the new set has it, else takes its first icon.
				useSet(v);
				show();
			},
			{ title: "Icon set", cls: "dc-icon-set" },
		);
		this.add({ el: lib.el, update: () => lib.set(set() ?? "lucide") });
		lib.set(set() ?? "lucide");

		const grid = body.createDiv({ cls: "dc-grid2" });
		this.add(
			numberField(grid, ed, {
				label: "icon:pen-line",
				tooltip: "Stroke weight, in the icon's own units (24 across): 2 is the set's usual weight",
				min: 0.25,
				max: 6,
				step: 0.25,
				precision: 2,
				get: () => common(this.nodes(), (n) => n.iconStroke ?? 2),
				set: (v) => this.edit((n) => (n.iconStroke = v), "iconStroke"),
			}),
		);
		void nodes;
	}

	/** A label and an on/off switch, kept in step with get. */
	private switchRow(parent: HTMLElement, label: string, tooltip: string, get: () => boolean, set: (v: boolean) => void): void {
		const row = parent.createDiv({ cls: "dc-prop-row" });
		row.createSpan({ cls: "dc-prop-label", text: label });
		setTooltip(row, tooltip);
		const toggle = row.createDiv({ cls: "checkbox-container dc-toggle" });
		toggle.setAttr("role", "switch");
		toggle.setAttr("aria-label", label);
		toggle.tabIndex = 0;
		const sync = () => {
			toggle.toggleClass("is-enabled", get());
			toggle.setAttr("aria-checked", String(get()));
		};
		sync();
		const flip = () => {
			set(!get());
			sync();
		};
		toggle.addEventListener("click", flip);
		toggle.addEventListener("keydown", (e) => {
			if (e.key === " " || e.key === "Enter") {
				e.preventDefault();
				flip();
			}
		});
		this.add({ el: row, update: sync });
	}

	/** Opens the icon picker, as after placing a new icon. */
	openIconPicker(): void {
		const b = this.iconPickButton;
		if (!b?.isConnected) return;
		b.scrollIntoView({ block: "nearest" });
		b.click();
	}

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

	/** What the sections about flow pieces borrow from this panel. */
	private flowPanel(): FlowPanel {
		return { ed: this.editor, notes: this.host.flowNotes, section: (title, actions) => this.section(title, actions), add: (f) => this.add(f), showField: (label) => this.showField(label), switchRow: (...a) => this.switchRow(...a) };
	}

	/** Whether Flow shows the handoff list, whatever is selected. */
	private handoff = false;

	/** Flow's two views: what is selected, and how far every screen is. */
	private renderFlowTabs(): void {
		const bar = this.el.createDiv({ cls: "dc-flow-tabs dc-co-panel" }).createDiv({ cls: "dc-co-filter", attr: { role: "tablist", "aria-label": "What this panel shows" } });
		for (const [on, label] of [[false, "Selection"], [true, "Handoff"]] as const) {
			const b = bar.createEl("button", { cls: `dc-co-filter-opt${on === this.handoff ? " is-active" : ""}`, text: label, attr: { role: "tab", "aria-selected": String(on === this.handoff) } });
			b.addEventListener("click", () => this.showHandoff(on));
		}
		glide(bar, "flow-tabs")();
	}

	private showHandoff(on: boolean): void {
		if (this.handoff === on) return;
		this.handoff = on;
		this.render();
		this.el.scrollTop = 0;
	}

	private showField(label: string): void {
		this.showHandoff(false);
		const input = this.el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
		input?.scrollIntoView({ block: "center" });
		input?.focus();
	}

	/** Flow with nothing selected: how far each screen has got. */
	private renderFlowPage(): void {
		this.renderPageHead();
		this.el.createDiv({ cls: "dc-props-lede", text: "Click a plus on a piece to add what comes next, or drag it to what it leads to." });
		renderFlowSummary(this.flowPanel(), () => this.showHandoff(true));
	}

	/** The page's name, renamed in place, with the tab switch: the head of the panel with nothing selected. */
	private renderPageHead(): void {
		const ed = this.editor;
		const head = this.el.createDiv({ cls: "dc-props-head" });
		setIcon(head.createSpan({ cls: "dc-props-head-icon" }), "file");
		if (!ed.canEdit) {
			head.createSpan({ cls: "dc-props-name", text: ed.page.name });
			iconButton(head, "panel-right-close", "Hide this panel", () => this.host.hideRight(), "dc-props-head-toggle");
			return;
		}
		const name = head.createEl("input", { type: "text", cls: "dc-props-name", value: ed.page.name });
		name.spellcheck = false;
		setTooltip(name, "Page: click to rename");
		name.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") name.blur();
			if (e.key === "Escape") {
				name.value = ed.page.name;
				name.blur();
			}
		});
		name.addEventListener("blur", () => {
			const v = name.value.trim();
			if (v && v !== ed.page.name) ed.renamePage(ed.pageId, v);
			else name.value = ed.page.name;
		});
		iconButton(head, "panel-right-close", "Hide this panel", () => this.host.hideRight(), "dc-props-head-toggle");
	}

	/** Read-only facts for developers: sizes, type, colours with their tokens, and the layer's CSS. Click a value to copy it. */
	private renderInspect(): void {
		const ed = this.editor;
		const wrap = this.el.createDiv({ cls: "dc-inspect" });
		const copy = (text: string, what: string) => {
			void navigator.clipboard.writeText(text);
			new Notice(`Copied ${what}`);
		};
		const f: Field = {
			el: wrap,
			update: () => {
				wrap.empty();
				const now = this.nodes();
				if (!now.length) return;
				const single = now.length === 1 ? now[0].id : null;
				const groups = single ? inspect(ed.doc, single) : now.length === 2 ? [{ title: "Space between", rows: spacing(ed.doc, now[0].id, now[1].id) }].filter((g) => g.rows.length) : [];
				wrap.createDiv({ cls: "dc-hint dc-inspect-tip", text: single ? "Hover another layer to see the distance to it. Click a value to copy it." : now.length > 2 ? "Select one layer to inspect it, or two to see the space between them." : groups.length ? "Click a value to copy it." : "These layers overlap, so there is no space between them." });
				for (const g of groups) {
					const sec = wrap.createDiv({ cls: "dc-section" });
					sec.createDiv({ cls: "dc-section-header" }).createSpan({ cls: "dc-section-title", text: g.title });
					const body = sec.createDiv({ cls: "dc-section-body dc-inspect-rows" });
					for (const r of g.rows) {
						const row = body.createEl("button", { cls: "dc-inspect-row", attr: { "aria-label": `Copy ${r.label}` } });
						row.createSpan({ cls: "dc-inspect-label", text: r.label });
						const val = row.createSpan({ cls: "dc-inspect-value" });
						if (r.swatch) val.createSpan({ cls: "dc-swatch" }).style.setProperty("--dc-swatch", r.swatch);
						val.createSpan({ cls: "dc-inspect-text", text: r.value });
						if (r.source) row.createSpan({ cls: "dc-inspect-source", text: r.source });
						row.addEventListener("click", () => copy(r.value, r.label.toLowerCase()));
					}
				}
			},
		};
		f.update();
		this.add(f);
	}

	/**
	 * The shared style the selection uses: pick one, make one from this layer,
	 * or, once the layer differs from its style, update the style or reset.
	 */
	private styleRow(body: HTMLElement, kind: StyleKind, opener?: HTMLElement): void {
		const ed = this.editor;
		const row = body.createDiv({ cls: "dc-style-row" });
		const btn = row.createEl("button", { cls: "dc-dropdown dc-grow dc-style-pick", attr: { "aria-label": kind === "text" ? "Text style" : "Effect style" } });
		setIcon(btn.createSpan({ cls: "dc-style-icon" }), kind === "text" ? "type" : "sparkles");
		const label = btn.createSpan({ cls: "dc-dropdown-label" });
		const changed = btn.createSpan({ cls: "dc-style-changed", text: "Changed" });
		setIcon(btn.createSpan({ cls: "dc-dropdown-chevron" }), "chevron-down");
		const state = () => {
			const nodes = this.nodes();
			const id = common(nodes, (n) => styleIdOf(n, kind) ?? "");
			const style = id ? findStyle(ed.doc, id) : undefined;
			return { nodes, id, style, differs: !!style && nodes.some((n) => !matchesStyle(n, style)) };
		};
		const open = (at: HTMLElement) => {
			const { nodes, id, style, differs } = state();
			const ids = nodes.map((n) => n.id);
			const menu = new PopMenu();
			const styles = sharedStyles(ed.doc, kind);
			if (styles.length) menu.addHeading(kind === "text" ? "Text styles" : "Effect styles");
			for (const s of styles) {
				menu.addItem((i) => {
					i.setTitle(s.name).setChecked(s.id === id).onClick(() => applyStyle(ed, ids, s.id));
					if (s.text) {
						// The name set in the style itself, capped so a display size still fits the menu.
						const t = s.text;
						i.setTitleStyle({ fontFamily: `"${t.fontFamily}", var(--font-interface)`, fontWeight: String(t.fontWeight), fontSize: `${Math.max(11, Math.min(20, t.fontSize))}px`, lineHeight: "1.25", letterSpacing: t.letterSpacing ? `${Math.max(-1, Math.min(2, t.letterSpacing))}px` : "" });
						i.setHint(`${formatNumber(t.fontSize)}${t.lineHeight !== null ? `/${formatNumber(t.lineHeight)}` : ""} · ${t.fontWeight}`);
					}
					else if (s.effects) i.setHint(`${s.effects.length} effect${s.effects.length === 1 ? "" : "s"}`);
				});
			}
			menu.addSeparator();
			const single = nodes.length === 1 ? nodes[0] : null;
			if (style && !style.library && differs && single) menu.addItem((i) => i.setTitle(`Update ${style.name} to match`).setIcon("refresh-cw").onClick(() => updateStyleFrom(ed, single.id, kind)));
			if (style && differs) menu.addItem((i) => i.setTitle("Reset to style").setIcon("rotate-ccw").onClick(() => resetToStyle(ed, ids, kind)));
			if (single && (kind === "text" || single.effects.length)) {
				menu.addItem((i) =>
					i.setTitle("Create style from this layer…").setIcon("plus").onClick(() => {
						void promptName(this.host.app, kind === "text" ? "New text style" : "New effect style", nextStyleName(ed.doc, kind), "Create").then((name) => {
							if (name && ed.doc.get(single.id)) createStyle(ed, kind, single.id, name);
						});
					}),
				);
			}
			if (style?.library) menu.addItem((i) => i.setTitle("Detach from style").setIcon("unlink").onClick(() => detachStyle(ed, ids, kind)));
			else if (style) {
				menu.addItem((i) =>
					i.setTitle("Rename style…").setIcon("pencil").onClick(() => {
						void promptName(this.host.app, "Rename style", style.name, "Rename").then((name) => {
							if (name) renameStyle(ed, style.id, name);
						});
					}),
				);
				menu.addItem((i) => i.setTitle("Detach from style").setIcon("unlink").onClick(() => detachStyle(ed, ids, kind)));
				menu.addItem((i) => i.setTitle(`Delete ${style.name}`).setIcon("trash-2").onClick(() => deleteStyle(ed, style.id)));
			}
			at.addClass("is-open");
			menu.onClose(() => at.removeClass("is-open"));
			menu.showAt(at, "below", at === btn);
		};
		for (const el of opener ? [btn, opener] : [btn])
			el.addEventListener("click", (e) => {
				e.preventDefault();
				open(el);
			});
		const f: Field = {
			el: row,
			update: () => {
				const { nodes, id, style, differs } = state();
				steadyText(label, id === null ? "Mixed styles" : style ? style.name : kind === "text" ? "No text style" : "No effect style");
				label.toggleClass("is-mixed", !style);
				changed.toggle(differs);
				// With a button in the header, the row is only there to say which style is used.
				if (opener) return void row.toggle(!!style || id === null);
				row.toggle(!!style || id === null || sharedStyles(ed.doc, kind).length > 0 || (kind === "text" ? nodes.length === 1 : nodes.length === 1 && nodes[0].effects.length > 0));
			},
		};
		f.update();
		this.add(f);
	}

	/** The selected layer's own CSS, for one layer. */
	private renderCss(): void {
		const wrap = this.el.createDiv();
		const f: Field = {
			el: wrap,
			update: () => {
				wrap.empty();
				const now = this.nodes();
				const css = now.length === 1 ? ownCss(this.editor.doc, now[0].id) : "";
				if (!css) return;
				const sec = wrap.createDiv({ cls: "dc-section" });
				const head = sec.createDiv({ cls: "dc-section-header" });
				head.createSpan({ cls: "dc-section-title", text: "CSS" });
				iconButton(head.createDiv({ cls: "dc-section-actions" }), "copy", "Copy CSS", () => {
					void navigator.clipboard.writeText(css);
					new Notice("Copied CSS");
				});
				sec.createEl("pre", { cls: "dc-inspect-css" }).createEl("code", { text: css });
			},
		};
		f.update();
		this.add(f);
	}

	/** Dev with nothing selected: the page's frames, and the design's tokens as custom properties. */
	private renderInspectPage(): void {
		const ed = this.editor;
		this.renderPageHead();
		this.el.createDiv({ cls: "dc-props-lede", text: "Click a layer to inspect it." });
		const row = (parent: HTMLElement, label: string, value: string, tip: string, run: () => void, swatch?: (string | number)[]) => {
			const r = parent.createEl("button", { cls: "dc-inspect-row" });
			r.createSpan({ cls: "dc-inspect-label", text: label });
			const val = r.createSpan({ cls: "dc-inspect-value" });
			if (swatch) modeSwatches(r, val, swatch);
			val.createSpan({ cls: "dc-inspect-text", text: value });
			setTooltip(r, tip, { placement: "left" });
			r.addEventListener("click", run);
		};
		const frames = flowFrames(ed.doc, ed.pageId);
		if (frames.length) {
			const body = this.section("Frames", undefined, { key: "dev-frames", open: true });
			body.addClasses(["dc-inspect-rows", "dc-inspect-frames"]);
			for (const id of frames) {
				const f = ed.doc.must(id);
				row(body, f.name, `${formatNumber(f.width)} × ${formatNumber(f.height)}`, "Select it and zoom to it", () => {
					ed.select([id]);
					ed.zoomToSelection();
				});
			}
		}
		const cols = collections(ed.doc).filter((c) => c.variables.length);
		for (const c of cols) {
			const body = this.section(cols.length > 1 ? c.name : "Tokens", undefined, { key: `dev-tokens-${c.id}`, open: true });
			body.addClass("dc-inspect-rows");
			for (const v of c.variables) {
				// In the mode the page shows, with the others on hover.
				const values = distinctValues(v, c, modeFor(ed.doc, ed.pageId, c));
				const use = `var(--${slug(v.name, "var")})`;
				const modes = values.length > 1 ? `\n${modeValues(v, c).map((m) => `${m.name}: ${showValue(m.value)}`).join("\n")}` : "";
				row(body, v.name, String(values[0] ?? ""), `Copy ${use}${modes}`, () => {
					void navigator.clipboard.writeText(use);
					new Notice(`Copied ${use}`);
				}, v.type === "color" ? values : undefined);
			}
		}
		if (!cols.length) this.section("Tokens").createDiv({ cls: "dc-hint", text: "This design has no tokens." });
	}

	/** The prototype tab with nothing selected: the page's flows, and what shows around the prototype. */
	private renderProtoPage(): void {
		const ed = this.editor;
		const doc = ed.doc;
		this.renderPageHead();
		const frames = flowFrames(doc, ed.pageId);
		if (!frames.length) {
			emptyState(this.el, { art: "frame", title: "No screens yet", text: "Each frame on the page is a screen.", action: { icon: "frame", label: "Draw a frame", run: () => this.host.drawFrame() } });
			return;
		}
		const linked = frames.some((id) => [doc.must(id), ...doc.descendants(id)].some((n) => interactionsOf(n).length));
		if (!linked) {
			const first = doc.must(frames[0]);
			emptyState(this.el, {
				art: "link",
				title: "Link your screens",
				text: "Drag the + on a layer's edge to the screen it opens.",
				action: {
					icon: "mouse-pointer-2",
					label: "Select the first screen",
					run: () => {
						ed.select([first.id]);
						ed.zoomToSelection();
					},
				},
			});
		}
		const flows = flowsOf(doc, ed.pageId);
		const setFlows = (list: { frame: string; name: string }[]) => ed.updateNodes([ed.pageId], (p) => (list.length ? (p.flows = list) : delete p.flows), "flows", "Change starting points");
		const body = this.section("Starting points", (h) => {
			iconButton(h, "plus", "Add a starting point", () => {
				const free = frames.find((id) => !flows.some((f) => f.frame === id)) ?? frames[0];
				setFlows([...flows, { frame: free, name: `Start ${flows.length + 1}` }]);
			});
		});
		if (!flows.length) body.createDiv({ cls: "dc-hint", text: `Starts at ${doc.must(frames[0]).name}` });
		flows.forEach((f, i) => {
			const row = body.createDiv({ cls: "dc-proto-flow" });
			setIcon(row.createSpan({ cls: "dc-proto-flow-icon" }), "play");
			const name = row.createEl("input", { type: "text", cls: "dc-proto-flow-name", value: f.name, attr: { "aria-label": "Starting point name", spellcheck: "false" } });
			name.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.key === "Enter") name.blur();
			});
			name.addEventListener("change", () => setFlows(flows.map((x, k) => (k === i ? { ...x, name: name.value.trim() || x.name } : x))));
			dropdown<string>(row, frames.map((id) => ({ value: id, label: doc.must(id).name, icon: "frame" })), (id) => setFlows(flows.map((x, k) => (k === i ? { ...x, frame: id } : x))), { cls: "dc-grow", title: "Starts at" }).set(f.frame);
			iconButton(row, "play", `Play ${f.name}`, () => this.host.play(f.frame));
			iconButton(row, "x", "Remove starting point", () => setFlows(flows.filter((_, k) => k !== i)));
		});
		const issues = prototypeIssues(doc, ed.pageId);
		// Before anything is linked there is nothing to check.
		const check = linked || issues.length ? this.section("Check") : this.el;
		if (linked && !issues.length) {
			const ok = check.createDiv({ cls: "dc-proto-ok" });
			setIcon(ok.createSpan({ cls: "dc-proto-ok-icon" }), "check");
			ok.createSpan({ text: "Every link and screen works" });
		}
		const WHAT = { missing: ["unlink", "A link here goes nowhere"], unreachable: ["circle-off", "No starting point leads to this screen"], "dead-end": ["octagon-x", "No way onward or back"] } as const;
		for (const i of issues) {
			const row = check.createEl("button", { cls: `dc-proto-issue is-${i.kind}` });
			setIcon(row.createSpan({ cls: "dc-proto-issue-icon" }), WHAT[i.kind][0]);
			const text = row.createSpan({ cls: "dc-proto-issue-text" });
			text.createSpan({ cls: "dc-proto-issue-name", text: i.name });
			text.createSpan({ cls: "dc-proto-issue-what", text: WHAT[i.kind][1] });
			row.addEventListener("click", () => {
				ed.select([i.id]);
				ed.zoomToSelection();
			});
		}
		const look = this.section("Presentation");
		const bg = look.createDiv({ cls: "dc-prop-row" });
		bg.createSpan({ cls: "dc-prop-label", text: "Background" });
		this.add(colorField(bg, { get: () => ed.page.protoBackground ?? "#1e1e1e", set: (hex, live) => ed.updateNodes([ed.pageId], (p) => (p.protoBackground = hex), "proto-bg", live ? undefined : "Prototype background") }));
		setTooltip(bg, "Shown around the screens while the prototype plays");
		const tips = this.section("Tips", undefined, { key: "proto-tips", open: false });
		for (const t of ["Click a starting point's label on the canvas to play from it.", "⇧P shows every link on the page while designing.", "Click an arrow to pick it; drag its end to another screen, or off any screen to remove it.", "Layers with the same name glide between screens with Smart animate."]) tips.createDiv({ cls: "dc-hint", text: t });
	}

	/** The prototype tab for a selection: a frame's own settings, then what each layer does. */
	private renderProto(nodes: DNode[]): void {
		const ed = this.editor;
		const doc = ed.doc;
		if (nodes.length !== 1) {
			emptyState(this.el, { art: "link", text: "Select one layer to link it." });
			return;
		}
		const n = nodes[0];
		const page = ed.page;
		const isScreen = n.type === "frame" && n.parent === ed.pageId;
		if (isScreen) {
			const body = this.section("Screen", (h) => iconButton(h, "play", "Play from this screen", () => this.host.play(n.id)));
			const flows = flowsOf(doc, ed.pageId);
			const own = flows.find((f) => f.frame === n.id);
			const startRow = body.createDiv({ cls: "dc-sizing-field dc-proto-row" });
			startRow.createSpan({ cls: "dc-sizing-label", text: "Starting point" });
			const start = startRow.createEl("button", { cls: `dc-proto-chip${own ? " is-on" : ""}`, text: own ? own.name : "Start here" });
			start.addEventListener("click", () =>
				ed.updateNodes([ed.pageId], (p) => {
					const list = (p.flows ?? []).filter((f) => f.frame !== n.id);
					if (!own) list.push({ frame: n.id, name: `Start ${list.length + 1}` });
					if (list.length) p.flows = list;
					else delete p.flows;
				}, "flows", own ? "Remove starting point" : "Add starting point"),
			);
			const scrollRow = body.createDiv({ cls: "dc-sizing-field dc-proto-row" });
			scrollRow.createSpan({ cls: "dc-sizing-label", text: "Overflow" });
			dropdown<NonNullable<DNode["protoScroll"]>>(
				scrollRow,
				[
					{ value: "none", label: "No scrolling", icon: "square" },
					{ value: "vertical", label: "Scroll vertically", icon: "move-vertical" },
					{ value: "horizontal", label: "Scroll horizontally", icon: "move-horizontal" },
					{ value: "both", label: "Scroll both ways", icon: "move" },
				],
				(v) => this.edit((x) => (v === "none" ? delete x.protoScroll : (x.protoScroll = v)), "proto-scroll"),
				{ cls: "dc-grow" },
			).set(n.protoScroll ?? "none");
			if (n.protoScroll && n.protoScroll !== "none") body.createDiv({ cls: "dc-hint", text: "Layers past the frame's edge scroll into view. Pin a header or tab bar by selecting it and choosing Fixed." });
		}
		const parent = doc.get(n.parent);
		if (parent && parent.protoScroll && parent.protoScroll !== "none") {
			const body = this.section("When scrolling");
			this.add(segmentedWide<"scroll" | "fixed">(body, [
				{ value: "scroll", icon: "move-vertical", tooltip: "Scrolls with the screen" },
				{ value: "fixed", icon: "pin", tooltip: "Stays put: headers, tab bars, buttons" },
			], () => (n.scrollFixed ? "fixed" : "scroll"), (v) => this.edit((x) => (v === "fixed" ? (x.scrollFixed = true) : delete x.scrollFixed), "scroll-fixed")));
		}
		const list = interactionsOf(n);
		const body = this.section("Interactions", (h) => {
			iconButton(h, "plus", "Add an interaction", () => {
				addInteraction(ed, n.id);
				this.render();
			});
		});
		if (!list.length)
			emptyState(body, {
				art: "link",
				text: isScreen ? "React to a delay or a key press." : "Drag the + on its edge to a screen.",
				action: {
					icon: "plus",
					label: "Add an interaction",
					run: () => {
						addInteraction(ed, n.id);
						this.render();
					},
				},
			});
		list.forEach((i, index) => this.interactionCard(body, n, i, index));
		void page;
	}

	/** One interaction, edited in place: when, what, where to, and how it moves. */
	private interactionCard(parent: HTMLElement, n: DNode, i: Interaction, index: number): void {
		const ed = this.editor;
		const doc = ed.doc;
		const picked = ed.protoLink?.from === n.id && ed.protoLink.index === index;
		const card = parent.createDiv({ cls: `dc-proto-card${picked ? " is-picked" : ""}` });
		card.addEventListener("pointerdown", () => {
			if (picked) return;
			ed.protoLink = { from: n.id, index };
			ed.emit("overlay");
			card.parentElement?.querySelectorAll(".dc-proto-card").forEach((c) => c.removeClass("is-picked"));
			card.addClass("is-picked");
		});
		const change = (fn: (x: Interaction) => Interaction, label = "Change interaction") => ed.updateNodes([n.id], (x) => setInteractions(x, interactionsOf(x).map((y, k) => (k === index ? fn({ ...y }) : y))), `interaction-${index}`, label);
		const row = (label: string) => {
			const wrap = card.createDiv({ cls: "dc-sizing-field dc-proto-row" });
			wrap.createSpan({ cls: "dc-sizing-label", text: label });
			return wrap;
		};
		const trigger = i.trigger ?? "click";
		const head = card.createDiv({ cls: "dc-proto-card-head" });
		dropdown<Trigger>(head, TRIGGERS.map((t) => ({ value: t.trigger, label: t.label })), (v) => change((x) => {
			if (v === "click") delete x.trigger;
			else x.trigger = v;
			if (v === "delay") x.delay = x.delay ?? 800;
			else delete x.delay;
			if (v === "key") x.key = x.key ?? "ArrowRight";
			else delete x.key;
			return x;
		}), { cls: "dc-grow", title: "Trigger" }).set(trigger);
		iconButton(head, "trash-2", "Remove interaction", () => {
			ed.updateNodes([n.id], (x) => setInteractions(x, interactionsOf(x).filter((_, k) => k !== index)), "interactions", "Remove interaction");
			ed.protoLink = null;
		});
		if (trigger === "delay") {
			const r = row("After");
			this.add(numberField(r, ed, { label: "icon:timer", suffix: "ms", min: 0, max: 60000, step: 100, get: () => interactionsOf(doc.must(n.id))[index]?.delay ?? 800, set: (v) => change((x) => ({ ...x, delay: Math.round(v) })) }));
		}
		if (trigger === "key") {
			const r = row("Key");
			const key = r.createEl("button", { cls: "dc-proto-key", text: i.key ? keyLabel(i.key) : "Press a key…" });
			setTooltip(key, "Click, then press the key that sets this off");
			key.addEventListener("click", () => {
				key.setText("Press a key…");
				key.addClass("is-listening");
				const grab = (e: KeyboardEvent) => {
					e.preventDefault();
					e.stopPropagation();
					activeDocument.removeEventListener("keydown", grab, true);
					key.removeClass("is-listening");
					if (e.key !== "Escape") change((x) => ({ ...x, key: e.key }));
					else key.setText(i.key ? keyLabel(i.key) : "Press a key…");
				};
				activeDocument.addEventListener("keydown", grab, true);
			});
		}
		const action = row("Action");
		dropdown<Interaction["action"]>(action, ACTIONS.map((a) => ({ value: a.action, label: a.label })), (v) => change((x) => {
			x.action = v;
			const frames = flowFrames(doc, ed.pageId);
			if (v === "navigate" || v === "overlay" || v === "swap") x.target = x.target && doc.get(x.target)?.type === "frame" ? x.target : frames.find((f) => f !== topFrameOf(doc, n.id));
			else if (v === "scroll") x.target = undefined;
			else if (v === "open") x.target = "";
			else delete x.target;
			if (v !== "overlay" && v !== "swap") delete x.overlay;
			if (v !== "navigate") delete x.keepScroll;
			return x;
		}), { cls: "dc-grow" }).set(i.action);

		if (i.action === "navigate" || i.action === "overlay" || i.action === "swap") {
			const r = row(i.action === "navigate" ? "To" : "Overlay");
			const own = topFrameOf(doc, n.id);
			const frames = (i.action === "navigate" ? flowFrames(doc, ed.pageId) : ed.page.children.filter((id: string) => doc.must(id).type === "frame" && !doc.must(id).kit)).filter((id) => id !== own);
			dropdown<string>(r, frames.map((id) => ({ value: id, label: doc.must(id).name, icon: "frame" })), (id) => change((x) => ({ ...x, target: id })), { cls: "dc-grow", title: "Destination" }).set(i.target && doc.get(i.target) ? i.target : null);
		}
		if (i.action === "scroll") {
			const r = row("To");
			const screen = topFrameOf(doc, n.id);
			const layers = screen ? doc.descendants(screen).filter((x) => x.parent === screen || doc.get(x.parent)?.parent === screen) : [];
			dropdown<string>(r, layers.map((x) => ({ value: x.id, label: x.name, icon: layerIcon(x) })), (id) => change((x) => ({ ...x, target: id })), { cls: "dc-grow", title: "Layer to scroll to" }).set(i.target && doc.get(i.target) ? i.target : null);
		}
		if (i.action === "open") {
			const r = row("Open");
			const open = r.createEl("input", { cls: "dc-grow dc-proto-open", type: "text", value: i.target ?? "", attr: { placeholder: "Note name or https://…", spellcheck: "false" } });
			open.addEventListener("keydown", (e) => e.stopPropagation());
			open.addEventListener("change", () => change((x) => ({ ...x, target: open.value.trim().replace(/^\[\[|\]\]$/g, "") })));
		}
		if (i.action === "overlay" || i.action === "swap") {
			const o = overlayOf(i);
			const pos = row("Position");
			dropdown<OverlayPosition>(pos, OVERLAY_POSITIONS, (v) => change((x) => ({ ...x, overlay: { ...x.overlay, position: v } })), { cls: "dc-grow" }).set(o.position);
			const bg = row("Behind");
			const known = OVERLAY_BACKGROUNDS.some((b) => b.value === (o.background || "none"));
			dropdown<string>(bg, known ? OVERLAY_BACKGROUNDS : [...OVERLAY_BACKGROUNDS, { value: o.background, label: o.background }], (v) => change((x) => ({ ...x, overlay: { ...x.overlay, background: v === "none" ? "" : v } })), { cls: "dc-grow" }).set(o.background || "none");
			const close = card.createEl("label", { cls: "dc-proto-check" });
			const box = close.createEl("input", { type: "checkbox" });
			box.checked = o.closeOnOutside;
			close.appendText("Close when clicking outside");
			box.addEventListener("change", () => change((x) => ({ ...x, overlay: { ...x.overlay, closeOnOutside: box.checked } })));
		}
		if (i.action === "navigate") {
			const keep = card.createEl("label", { cls: "dc-proto-check" });
			const box = keep.createEl("input", { type: "checkbox" });
			box.checked = !!i.keepScroll;
			keep.appendText("Keep scroll position");
			box.addEventListener("change", () => change((x) => (box.checked ? { ...x, keepScroll: true } : (delete x.keepScroll, x))));
		}
		const moves = i.action === "navigate" || i.action === "overlay" || i.action === "swap" || i.action === "back" || i.action === "scroll";
		if (!moves) return;
		const t = transitionOf(i);
		const anim = card.createDiv({ cls: "dc-proto-anim" });
		const typeRow = anim.createDiv({ cls: "dc-sizing-field dc-proto-row" });
		typeRow.createSpan({ cls: "dc-sizing-label", text: "Animation" });
		const types = i.action === "scroll" ? TRANSITION_TYPES.filter((x) => x.type === "instant" || x.type === "dissolve") : TRANSITION_TYPES;
		dropdown<TransitionType>(typeRow, types.map((x) => ({ value: x.type, label: x.type === "dissolve" && i.action === "scroll" ? "Smooth" : x.label })), (v) => change((x) => ({ ...x, transition: { ...transitionOf(x), type: v } })), { cls: "dc-grow" }).set(t.type);
		if (i.action === "back") anim.createDiv({ cls: "dc-hint", text: "Back plays the way in, reversed, unless you pick another here." });
		if (t.type === "instant") return;
		if (TRANSITION_TYPES.find((x) => x.type === t.type)?.directional) {
			const dirRow = anim.createDiv({ cls: "dc-sizing-field dc-proto-row" });
			dirRow.createSpan({ cls: "dc-sizing-label", text: "Direction" });
			this.add(segmented<Direction>(dirRow, [
				{ value: "left", icon: "arrow-left", tooltip: "From the right, moving left" },
				{ value: "right", icon: "arrow-right", tooltip: "From the left, moving right" },
				{ value: "up", icon: "arrow-up", tooltip: "From below, moving up" },
				{ value: "down", icon: "arrow-down", tooltip: "From above, moving down" },
			], () => transitionOf(interactionsOf(doc.must(n.id))[index]).direction, (v) => change((x) => ({ ...x, transition: { ...transitionOf(x), direction: v } }))));
		}
		if (i.action === "scroll") return;
		const easeRow = anim.createDiv({ cls: "dc-sizing-field dc-proto-row" });
		easeRow.createSpan({ cls: "dc-sizing-label", text: "Easing" });
		dropdown<Easing>(easeRow, EASINGS.map((e) => ({ value: e.easing, label: e.label, icon: e.spring ? "activity" : "spline" })), (v) => change((x) => ({ ...x, transition: { ...transitionOf(x), easing: v } })), { cls: "dc-grow" }).set(t.easing);
		const curve = easeRow.createEl("canvas", { cls: "dc-proto-curve" });
		drawEasing(curve, t.easing);
		const durRow = anim.createDiv({ cls: "dc-sizing-field dc-proto-row" });
		durRow.createSpan({ cls: "dc-sizing-label", text: "Duration" });
		this.add(numberField(durRow, ed, { label: "icon:timer", suffix: "ms", min: 0, max: 10000, step: 50, get: () => transitionOf(interactionsOf(doc.must(n.id))[index]).duration, set: (v) => change((x) => ({ ...x, transition: { ...transitionOf(x), duration: Math.round(v) } })) }));
	}

	/**
	 * First thing under the name: the note this layer is about, and for text,
	 * the note its words come from. This is what ties a design to the vault,
	 * so it says what linking does rather than waiting to be found.
	 */
	private renderContext(nodes: DNode[]): void {
		// One line each and no title: here for whoever needs it, without pushing the design settings down.
		const body = this.el.createDiv({ cls: "dc-section" }).createDiv({ cls: "dc-context" });
		this.renderLink(body);
		if (nodes.length === 1 && nodes[0].type === "text") this.renderTextFrom(body);
	}

	/** A field's name with an info icon that says what the field is for. Returns a way to set the words. */
	private explained(line: HTMLElement, name: string): (tip: string) => void {
		const el = line.createDiv({ cls: "dc-explained" });
		el.createSpan({ cls: "dc-prop-label", text: name });
		return infoButton(el, name);
	}

	/** The notes the selected layers link to: one a row, with a field to add another. */
	private renderLink(body: HTMLElement): void {
		const ed = this.editor;
		const line = body.createDiv({ cls: "dc-context-line" });
		const explain = this.explained(line, "Linked notes");
		const col = line.createDiv({ cls: "dc-links" });
		const list = col.createDiv({ cls: "dc-links-list" });
		const input = col.createEl("input", { type: "text", cls: "dc-link-input" });
		input.spellcheck = false;
		const commit = (value: string) => {
			input.value = "";
			const v = value.trim().replace(/^\[\[|\]\]$/g, "");
			if (v && ed.allowEdit()) ed.addLink(v);
		};
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				commit(input.value);
			} else if (e.key === "Escape") {
				input.value = "";
				input.blur();
			}
			e.stopPropagation();
		});
		input.addEventListener("blur", () => commit(input.value));
		this.host.attachLinkSuggest(input, commit);
		let drawn = "";
		this.add({
			el: line,
			update: () => {
				const each = this.nodes().map(linksOf);
				const all = [...new Set(each.flat())];
				const shared = all.filter((l) => each.every((links) => links.includes(l)));
				const some = all.length - shared.length;
				// With notes to show, the names get the panel's whole width, under the label.
				line.toggleClass("has-links", all.length > 0);
				input.placeholder = all.length ? "Add another…" : "Search your notes…";
				explain(all.length ? "Agents read these notes before they design. They are also in the Notes tab." : "Link a brief, a spec or research, as many as you need. Agents read them before they design.");
				const key = JSON.stringify([shared.map((l) => [l, this.host.linkResolves(l)]), some]);
				if (key === drawn) return;
				drawn = key;
				list.empty();
				for (const link of shared) {
					const row = list.createDiv({ cls: "dc-link-item" });
					const open = row.createEl("button", { cls: "dc-link-open" });
					setIcon(open.createSpan({ cls: "dc-link-open-icon" }), isWebLink(link) ? "globe" : "file-text");
					open.createSpan({ cls: "dc-link-open-name", text: linkTitle(link) });
					const found = this.host.linkResolves(link);
					open.toggleClass("is-unresolved", !found);
					setTooltip(open, found ? `Open ${link} (⌘-click to open beside)` : `${link} isn't in the vault`);
					open.addEventListener("click", (e) => this.host.openLink(link, e.metaKey || e.ctrlKey));
					iconButton(row, "x", `Remove ${linkTitle(link)}`, () => ed.allowEdit() && ed.removeLink(link));
				}
				if (some) list.createDiv({ cls: "dc-links-some", text: `${some} more on some of these layers` });
			},
		}).update();
	}

	/** Where a text layer's words come from: a note's section or block, or one of its properties, chosen from a list. */
	private renderTextFrom(body: HTMLElement): void {
		const ed = this.editor;
		const line = body.createDiv({ cls: "dc-context-line" });
		this.explained(line, "Text from")("Use words from a note. Edit them here or in the note, and both update.");
		const row = line.createDiv({ cls: "dc-link-row" });
		const pick = row.createEl("button", { cls: "dc-btn dc-grow dc-text-from-pick" });
		const pickIcon = pick.createSpan({ cls: "dc-text-from-icon" });
		setIcon(pickIcon, "file-text");
		const pickLabel = pick.createSpan({ cls: "dc-text-from-label" });
		const current = () => this.nodes()[0]?.textFrom;
		pick.addEventListener("click", () =>
			this.host.chooseCopy(current(), (from) => ed.updateNodes(this.ids(), (n) => (n.textFrom = from), "text-from")),
		);
		const open = iconButton(row, "arrow-up-right", "Open the note (⌘-click to open beside)", (e) => {
			const from = current();
			if (from) this.host.openLink(from.link, e.metaKey || e.ctrlKey);
		});
		const clear = iconButton(row, "x", "Unlink: keep the words as they are", () => ed.updateNodes(this.ids(), (n) => delete n.textFrom, "text-from"));
		const status = body.createDiv({ cls: "dc-text-from-status" });
		let asked = "";
		this.add({
			el: row,
			update: () => {
				const from = current();
				steadyText(pickLabel, from ? describeFrom(from) : "Pick a note…");
				pick.toggleClass("is-empty", !from);
				open.toggleClass("is-hidden", !from);
				clear.toggleClass("is-hidden", !from);
				const key = JSON.stringify(from ?? null);
				if (key === asked) return;
				asked = key;
				status.empty();
				status.removeClass("is-unresolved");
				if (!from) return;
				void this.host.textFromNote(from).then((t) => {
					if (asked !== key) return;
					status.toggleClass("is-unresolved", t === null);
					status.setText(t === null ? (from.property ? `No “${from.property}” property in that note.` : "That note, heading or block isn't in the vault.") : "Edit here or in the note, and both update.");
				});
			},
		}).update();
	}

	private renderText(nodes: DNode[]): void {
		const ed = this.editor;
		let styles: HTMLElement | undefined;
		const body = this.section("Typography", (h) => {
			styles = iconButton(h, "dc-styles", "Text styles", () => undefined);
		});
		this.styleRow(body, "text", styles);
		const style = <K extends keyof TextStyle>(k: K) => common(this.nodes(), (n) => (n.textStyle as TextStyle)[k]);
		const patchStyle = (patch: Partial<Record<keyof TextStyle, unknown>>, key: string) =>
			this.edit((n) => {
				if (n.textStyle) n.textStyle = withText(n.textStyle, patch);
			}, key);
		const setStyle = <K extends keyof TextStyle>(k: K, v: TextStyle[K], key: string) => patchStyle({ [k]: v }, key);

		// The font, chosen from a searchable list.
		const fam = body.createEl("button", { cls: "dc-dropdown dc-font-button", attr: { "aria-label": "Font", "aria-haspopup": "dialog" } });
		const famName = fam.createSpan({ cls: "dc-dropdown-label" });
		setIcon(fam.createSpan({ cls: "dc-dropdown-chevron" }), "chevron-down");
		let picker: Floater | null = null;
		fam.addEventListener("click", () => {
			if (picker?.isOpen) return picker.close();
			fam.addClass("is-open");
			// Features and axes belong to one font; another has its own.
			picker = openFontPicker(fam, style("fontFamily"), (f) => patchStyle(f === style("fontFamily") ? {} : { fontFamily: f, features: undefined, axes: undefined }, "font"));
			picker.onClosed(() => fam.removeClass("is-open"));
		});

		const row2 = body.createDiv({ cls: "dc-grid2" });
		const weightValue = (w: number, italic: boolean) => `${w}${italic ? "i" : ""}`;
		const weight = dropdown<string>(row2, [], (v) => patchStyle({ fontWeight: parseInt(v, 10), italic: v.endsWith("i") || undefined }, "weight"), { title: "Font weight" });
		let listed = "";
		const listWeights = (faces: { weight: number; italic: boolean }[] | null) => {
			// Weights set along a variable axis sit between the named ones; the current one is always listed.
			const now = this.nodes().map((n) => n.textStyle).filter((t): t is TextStyle => !!t);
			const all = [...(faces ?? WEIGHTS.flatMap(([w]) => [{ weight: w, italic: false }, { weight: w, italic: true }])), ...now.map((t) => ({ weight: t.fontWeight, italic: !!t.italic }))];
			const seen = new Set<string>();
			const options = all
				.filter((f) => !seen.has(weightValue(f.weight, f.italic)) && seen.add(weightValue(f.weight, f.italic)))
				.sort((a, b) => Number(a.italic) - Number(b.italic) || a.weight - b.weight)
				.map((f) => {
					const name = WEIGHTS.find(([w]) => w === f.weight)?.[1] ?? String(f.weight);
					return { value: weightValue(f.weight, f.italic), label: f.italic ? (f.weight === 400 ? "Italic" : `${name} italic`) : name, hint: String(f.weight) };
				});
			const firstItalic = options.findIndex((o) => o.value.endsWith("i"));
			weight.setOptions(options.map((o, i) => ({ ...o, sep: i > 0 && i === firstItalic })));
		};
		let faces: { weight: number; italic: boolean }[] | null = null;
		this.add({
			el: fam,
			update: () => {
				const v = style("fontFamily");
				steadyText(famName, v === null ? "Mixed" : v === "system-ui" ? "System font" : v);
				famName.toggleClass("is-mixed", v === null);
				if (v !== listed) {
					listed = v ?? "";
					faces = null;
					if (v)
						void familyFaces(v).then((f) => {
							if (listed !== v) return;
							faces = f;
							setWeight();
						});
				}
			},
		}).update();
		const setWeight = () => {
			listWeights(faces);
			const w = style("fontWeight");
			const i = common(this.nodes(), (n) => !!n.textStyle?.italic);
			weight.set(w === null || i === null ? null : weightValue(w, i));
		};
		this.add({ el: weight.el, update: setWeight }).update();
		this.add(numberField(row2, ed, { label: "icon:a-large-small", tooltip: "Font size", min: 1, get: () => style("fontSize"), set: (v) => setStyle("fontSize", v, "size") }));

		const grid = body.createDiv({ cls: "dc-grid2" });
		const labelled = (parent: HTMLElement, text: string) => {
			const cell = parent.createDiv({ cls: "dc-labelled" });
			cell.createDiv({ cls: "dc-field-label", text });
			return cell;
		};
		const lh = numberField(labelled(grid, "Line height"), ed, {
			label: "icon:dc-line-height",
			tooltip: "Line height (empty for auto)",
			min: 0,
			get: () => style("lineHeight"),
			set: (v) => setStyle("lineHeight", v, "lh"),
			empty: () => (this.nodes().every((n) => (n.textStyle?.lineHeight ?? null) === null) ? "Auto" : "Mixed"),
		});
		const lhInput = lh.el.querySelector("input");
		lhInput?.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && lhInput.value.trim() === "") setStyle("lineHeight", null, "lh");
		});
		lh.update();
		this.add(lh);
		this.add(numberField(labelled(grid, "Letter spacing"), ed, { label: "icon:dc-letter-spacing", tooltip: "Letter spacing", get: () => style("letterSpacing"), set: (v) => setStyle("letterSpacing", v, "ls"), step: 0.1 }));

		const align = labelled(body, "Alignment").createDiv({ cls: "dc-type-align" });
		this.add(
			segmented(
				align,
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
			segmented<"top" | "middle" | "bottom">(
				align,
				[
					{ value: "top", icon: "arrow-up-to-line", tooltip: "Align top" },
					{ value: "middle", icon: "fold-vertical", tooltip: "Align middle" },
					{ value: "bottom", icon: "arrow-down-to-line", tooltip: "Align bottom" },
				],
				() => common(this.nodes(), (n) => n.textStyle?.valign ?? "top"),
				(v) => patchStyle({ valign: v === "top" ? undefined : v }, "valign"),
			),
		);
		let type: TypePanel | null = null;
		const more = iconButton(align, "dc-sliders", "Type settings", () => {
			if (type?.floater.isOpen) return type.floater.close();
			more.addClass("is-open");
			type = new TypePanel(more, {
				editor: ed,
				sample: () => {
					const n = this.nodes()[0];
					return n?.textStyle ? { style: n.textStyle, text: n.text ?? "" } : null;
				},
				get: style,
				set: (patch) => patchStyle(patch, `type-${Object.keys(patch).join()}`),
				setCutOff: (on) =>
					this.edit((n) => {
						if (!n.textStyle) return;
						// A fixed box shows what fits; one that grows with its text shows a number of lines.
						if (on && (n.textResize ?? "width") === "width") n.textResize = "height";
						n.textStyle = withText(n.textStyle, { maxLines: on ? (n.textResize === "fixed" ? 0 : 1) : undefined });
					}, "type-cut"),
			});
			type.floater.onClosed(() => more.removeClass("is-open"));
		}, "dc-type-open");
		this.add({ el: more, update: () => type?.update() });
		void nodes;
	}

	/** Shows paints shared by every node; edits apply at the same index on each. */
	private renderFills(nodes: DNode[]): void {
		const ed = this.editor;
		const kinds = common(nodes, (n) => n.fills.map(paintKind));
		const body = this.section("Fill", (actions) => {
			iconButton(actions, "plus", "Add fill", (e) => {
				const menu = new PopMenu();
				const add = (title: string, icon: string, make: (n: DNode) => Paint) =>
					menu.addItem((i) => i.setTitle(title).setIcon(icon).onClick(() => this.edit((n) => n.fills.push(make(n)), "add-fill")));
				add("Solid", "square", (n) => ({ type: "solid", color: n.type === "text" ? "#000000" : n.fills.length ? "#000000" : "#d9d9d9", opacity: n.fills.length ? 0.2 : 1, visible: true }));
				add("Gradient", "arrow-up-right", (n) => convertPaint(n.fills[n.fills.length - 1] ?? { type: "solid", color: "#7c5cff", opacity: 1, visible: true }, "linear") as Paint);
				if (nodes.every((n) => n.type !== "text")) {
					menu.addItem((i) =>
						i.setTitle("Image").setIcon("image").onClick(() => {
							void this.host.chooseImage().then((path) => {
								if (path) this.edit((n) => n.fills.push({ type: "image", path, mode: "fill", opacity: 1, visible: true }), "add-fill");
							});
						}),
					);
					add("Shader", "sparkles", () => defaultShader("mesh"));
				}
				menu.showAtMouseEvent(e);
			});
		});
		if (kinds === null) {
			body.createDiv({ cls: "dc-hint", text: "Layers have different fills." });
			return;
		}
		const at = <T extends Paint["type"]>(type: T) => (n: DNode, i: number) => {
			const f = n.fills[i];
			return f && f.type === type ? (f as Extract<Paint, { type: T }>) : null;
		};
		const solid = at("solid");
		const image = at("image");
		// Top paint first, as it is drawn last. Each row opens its paint in a floating editor.
		for (let i = kinds.length - 1; i >= 0; i--) {
			const kind = kinds[i];
			const row = body.createDiv({ cls: "dc-paint-row", attr: { "data-fill": String(i) } });
			// The paint and its opacity share one field.
			const paint = row.createDiv({ cls: "dc-paint-field dc-grow" });
			if (kind === "solid") {
				this.add(
					colorField(paint, {
						get: () => common(this.nodes(), (n) => solid(n, i)?.color ?? null),
						set: (hex) =>
							this.edit((n) => {
								const f = solid(n, i);
								if (f) f.color = hex;
							}, `fill-color-${i}`),
						open: (sw) => this.openPaintEditor(i, sw),
						label: "Edit fill",
					}),
				);
				this.bindButton(paint, `fills.${i}.color`, "color");
			} else {
				const chip = paint.createEl("button", { cls: "dc-paint-chip", attr: { "aria-haspopup": "dialog" } });
				const swatch = chip.createSpan({ cls: "dc-paint-chip-swatch" });
				const label = chip.createSpan({ cls: "dc-paint-chip-label" });
				chip.addEventListener("click", (e) => {
					e.stopPropagation();
					this.openPaintEditor(i, chip);
				});
				this.add({
					el: chip,
					update: () => {
						const f = this.nodes()[0]?.fills[i];
						if (!f) return;
						if (f.type === "image") {
							const p = common(this.nodes(), (n) => image(n, i)?.path ?? null);
							const url = p ? this.host.imageUrl(p) : null;
							swatch.setCssProps({ "--dc-paint": url ? `center / cover no-repeat url("${url}")` : "transparent" });
							steadyText(label, p ? (p.split("/").pop() ?? p) : "Mixed images");
							chip.title = p ?? "";
						} else {
							swatch.setCssProps({ "--dc-paint": paintPreview(f) });
							steadyText(label, f.type === "shader" ? "Shader" : (PAINT_KINDS.find((k) => k.value === kind)?.label ?? "Gradient"));
						}
						chip.setAttr("aria-label", `Edit fill: ${label.getText()}`);
					},
				}).update();
			}
			this.add(numberField(paint, ed, { label: "", tooltip: "Fill opacity", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => n.fills[i]?.opacity ?? null), set: (v) => this.edit((n) => n.fills[i] && (n.fills[i].opacity = v), `fill-op-${i}`) })).el.addClass("dc-paint-opacity");
			this.visibilityToggle(row, () => common(this.nodes(), (n) => n.fills[i]?.visible ?? true), (v) => this.edit((n) => n.fills[i] && (n.fills[i].visible = v), `fill-vis-${i}`));
			iconButton(row, "minus", "Remove fill", () => this.edit((n) => n.fills.splice(i, 1), "remove-fill"));
		}
	}

	/** Every colour of the selection was asked for, rather than the first few. */
	private allColors = false;
	/** What the panel was drawn for when a selection colour's picker opened: it stays as it is until that closes. */
	private colorsHeld: string | null = null;
	private colorVisit = 0;

	/** The colours worth listing: more than the Fill and Stroke sections already show for a layer on its own. */
	private colorsShown(nodes: DNode[]): SelectionColor[] {
		if (nodes.length < 2 && !nodes[0]?.children.length) return [];
		const own = new Set(nodes.map((n) => n.id));
		const all = selectionColors(this.editor.doc, [...own]);
		return all.length > 1 || all.some((c) => c.uses.some((u) => !own.has(u.id))) ? all : [];
	}

	private colorsSignature(nodes: DNode[]): string {
		return this.colorsHeld ?? this.colorsShown(nodes).map((c) => `${c.key} ${c.uses.length}`).join();
	}

	/** Every colour in the selection, to change wherever it is used. */
	private renderSelectionColors(nodes: DNode[]): void {
		const ed = this.editor;
		const all = this.colorsShown(nodes);
		if (!all.length) return;
		const body = this.section("Selection colours");
		const few = 8;
		for (const c of this.allColors ? all : all.slice(0, few)) {
			const row = body.createDiv({ cls: "dc-paint-row dc-selection-color" });
			const paint = row.createDiv({ cls: "dc-paint-field dc-grow" });
			// The places it is in now: they stay together while the colour is dragged over one another row has.
			const first = c.uses[0];
			const now = () => {
				const n = ed.doc.get(first.id);
				const v = n && getPath(n, first.path);
				return typeof v === "string" ? v : null;
			};
			let visit = "";
			this.add(
				colorField(paint, {
					get: now,
					set: (color) => ed.recolor(c.uses, { color }, visit || undefined),
					label: "Change this colour everywhere in the selection",
					opened: (picker) => {
						visit = `selection-color-${++this.colorVisit}`;
						this.colorsHeld = this.colorsSignature(this.nodes());
						picker.onClosed(() => {
							visit = "";
							this.colorsHeld = null;
							this.schedule();
						});
					},
				}),
			);
			this.variableControl(paint, "color", {
				bound: () => ed.doc.get(first.id)?.bindings?.[first.path] ?? null,
				bind: (variable) => ed.recolor(c.uses, { variable }),
				layer: () => ed.doc.get(first.id),
				value: now,
			});
			const layers = [...new Set(c.uses.map((u) => u.id))];
			iconButton(row, "locate", `Select the ${layers.length === 1 ? "layer" : `${layers.length} layers`} with this colour`, () => ed.select(layers));
		}
		if (all.length > few) {
			const more = body.createEl("button", { cls: "dc-btn dc-wide", text: this.allColors ? "Show fewer" : `Show all ${all.length} colours` });
			more.addEventListener("click", () => {
				this.allColors = !this.allColors;
				this.render();
			});
		}
	}

	/** The fill editor open now, so it can be put back after the panel is rebuilt. */
	private paintPop: { floater: Floater; index: number; ids: string } | null = null;
	private rebuilding = false;

	/**
	 * Edits one fill in a floating panel: its kind along the top, then the
	 * colour picker, gradient, image or shader settings for that kind.
	 */
	private openPaintEditor(i: number, anchor: HTMLElement, quiet = false): void {
		if (this.paintPop?.floater.isOpen && this.paintPop.index === i) {
			this.paintPop.floater.close();
			return;
		}
		const nodes = this.nodes();
		const kind = common(nodes, (n) => (n.fills[i] ? paintKind(n.fills[i]) : null));
		if (!kind) return;
		const row = anchor.closest(".dc-paint-row");
		row?.addClass("is-editing");
		const floater = new Floater(
			anchor,
			(el) => {
				const head = el.createDiv({ cls: "dc-paint-head" });
				const tabs = head.createDiv({ cls: "dc-paint-kinds", attr: { role: "tablist", "aria-label": "Kind of fill" } });
				const text = nodes.some((n) => n.type === "text");
				for (const k of PAINT_KINDS) {
					if (text && (k.value === "image" || k.value === "shader")) continue;
					const b = tabs.createEl("button", { cls: "dc-paint-kind-tab", attr: { role: "tab", "aria-selected": String(k.value === kind), "aria-label": k.label } });
					if (k.value === kind) b.addClass("is-active");
					setIcon(b, k.icon);
					setTooltip(b, k.label);
					b.addEventListener("click", () => this.setPaintKind(i, kind, k.value));
				}
				head.createDiv({ cls: "dc-paint-title", text: PAINT_KINDS.find((k) => k.value === kind)?.label ?? "Fill" });
				const body = el.createDiv({ cls: "dc-paint-body" });
				if (kind === "solid") {
					const solid = (n: DNode) => {
						const f = n.fills[i];
						return f && f.type === "solid" ? f : null;
					};
					this.add(
						colorPicker(body, {
							get: () => common(this.nodes(), (n) => solid(n)?.color ?? null),
							set: (hex) =>
								this.edit((n) => {
									const f = solid(n);
									if (f) f.color = hex;
								}, `fill-color-${i}`),
							alpha: { get: () => common(this.nodes(), (n) => n.fills[i]?.opacity ?? null), set: (v) => this.edit((n) => n.fills[i] && (n.fills[i].opacity = v), `fill-op-${i}`) },
							swatches: colorFieldDefaults.swatches,
						}),
					);
				} else if (kind === "image") {
					this.renderImageFill(body, i, (n, k) => {
						const f = n.fills[k];
						return f && f.type === "image" ? f : null;
					});
				} else if (kind === "shader") this.renderShader(body, i);
				else this.renderGradient(body, i);
			},
			{
				label: "Fill",
				cls: "dc-props dc-paint-pop",
				quiet,
				keep: (e) => this.host.gradientPress(e),
				escape: () => this.host.cancelGradient(),
				onClose: () => {
					row?.removeClass("is-editing");
					if (this.editor.gradientEdit) {
						this.editor.gradientEdit = null;
						this.editor.emit("overlay");
					}
					if (!this.rebuilding) this.paintPop = null;
				},
			},
		);
		this.paintPop = { floater, index: i, ids: this.ids().join() };
	}

	/** Changes a fill's kind, keeping its colours where it can. */
	private setPaintKind(i: number, from: string, to: string): void {
		if (from === to) return;
		if (to === "image") {
			void this.host.chooseImage().then((path) => {
				if (path) this.edit((n) => n.fills[i] && (n.fills[i] = { type: "image", path, mode: "fill", opacity: n.fills[i].opacity, visible: n.fills[i].visible }), `fill-kind-${i}`);
			});
			return;
		}
		this.edit((n) => {
			const next = n.fills[i] && convertPaint(n.fills[i], to);
			if (next) n.fills[i] = next;
		}, `fill-kind-${i}`);
	}

	/** A gradient's direction and its colour stops. */
	private renderGradient(body: HTMLElement, i: number): void {
		const ed = this.editor;
		const grad = (n: DNode) => {
			const f = n.fills[i];
			return f && f.type === "gradient" ? f : null;
		};
		const first = () => grad(this.nodes()[0]);
		const wrap = body.createDiv({ cls: "dc-gradient" });
		// The stop being edited, kept across rebuilds of the editor.
		const count = first()?.stops.length ?? 0;
		let sel = Math.min(PropertiesPanel.gradientStop, Math.max(0, count - 1));
		const select = (k: number) => {
			sel = PropertiesPanel.gradientStop = Math.max(0, k);
			if (ed.gradientEdit && ed.gradientEdit.stop !== sel) {
				ed.gradientEdit.stop = sel;
				ed.emit("overlay");
			}
			Array.from(markers.children).forEach((m, j) => m.toggleClass("is-selected", j === sel));
			picker.update();
			list.querySelectorAll(".dc-paint-row").forEach((r, j) => r.toggleClass("is-selected", j === sel));
		};
		const bar = wrap.createDiv({ cls: "dc-gradient-bar" });
		const markers = bar.createDiv({ cls: "dc-gradient-markers" });
		const edit = (fn: (g: GradientPaint) => void, key: string) =>
			this.edit((n) => {
				const g = grad(n);
				if (g) fn(g);
			}, key);
		const paintBar = () => {
			const g = first();
			if (!g) return;
			bar.setCssProps({ "--dc-paint": gradientCss({ ...g, kind: "linear", angle: 90, handles: undefined, opacity: 1 }) });
			// Moved in place while the count stays, so a stop being dragged keeps its pointer.
			if (markers.children.length === g.stops.length) {
				g.stops.forEach((st, idx) => {
					const m = markers.children[idx] as HTMLElement;
					m.setCssProps({ "--dc-at": `${st.offset * 100}%`, "--dc-stop": st.color });
					m.setAttr("aria-label", `Stop at ${Math.round(st.offset * 100)}%`);
					m.toggleClass("is-selected", idx === sel);
				});
				return;
			}
			markers.empty();
			g.stops.forEach((st, idx) => {
				const m = markers.createDiv({ cls: "dc-gradient-stop", attr: { "aria-label": `Stop at ${Math.round(st.offset * 100)}%` } });
				if (idx === sel) m.addClass("is-selected");
				m.setCssProps({ "--dc-at": `${st.offset * 100}%`, "--dc-stop": st.color });
				// Drag a stop along the bar to move it.
				m.addEventListener("pointerdown", (e) => {
					e.preventDefault();
					e.stopPropagation();
					const rect = bar.getBoundingClientRect();
					if (idx !== sel) select(idx);
					let at = first()?.stops[idx]?.offset ?? st.offset;
					m.setPointerCapture(e.pointerId);
					const move = (ev: PointerEvent) => {
						const t = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
						at = Math.round(t * 1000) / 1000;
						edit((gg) => gg.stops[idx] && (gg.stops[idx].offset = at), `grad-stop-pos-${i}-${idx}`);
					};
					const up = () => {
						m.removeEventListener("pointermove", move);
						m.removeEventListener("pointerup", up);
						// Sorting moves the stop in the list; the selection follows it.
						const moved = first()?.stops[idx];
						edit((gg) => (gg.stops = sortedStops(gg.stops)), `grad-sort-${i}`);
						const now = first()?.stops.findIndex((x) => x.offset === at && x.color === moved?.color) ?? -1;
						if (now >= 0) select(now);
					};
					m.addEventListener("pointermove", move);
					m.addEventListener("pointerup", up);
				});
			});
		};
		// Click the bar to add a stop there, in the colour the gradient has at that spot.
		bar.addEventListener("pointerdown", (e) => {
			const rect = bar.getBoundingClientRect();
			const t = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))) * 1000) / 1000;
			edit((g) => {
				const stops = sortedStops(g.stops);
				g.stops = sortedStops([...stops, { offset: t, ...colorAt(stops, t) }]);
			}, "grad-add");
			// The new stop is selected once the editor is rebuilt for it.
			PropertiesPanel.gradientStop = first()?.stops.findIndex((x) => x.offset === t) ?? 0;
		});
		this.add({ el: bar, update: paintBar }).update();

		const kind = first()?.kind;
		const tools = wrap.createDiv({ cls: "dc-grid2" });
		const at = (n: DNode) => {
			const g = grad(n);
			return g && gradientPoints(g, n.width, n.height).start;
		};
		const centre = (axis: "x" | "y", size: "width" | "height") =>
			this.add(
				numberField(tools, ed, {
					label: axis.toUpperCase(),
					tooltip: axis === "x" ? "Centre, across the layer" : "Centre, down the layer",
					suffix: "%",
					scale: 100,
					precision: 0,
					get: () => common(this.nodes(), (n) => (at(n) && n[size] ? at(n)![axis] / n[size] : null)),
					set: (v) =>
						this.edit((n) => {
							const g = grad(n);
							if (!g) return;
							const p = gradientPoints(g, n.width, n.height);
							const by = v * n[size] - p.start[axis];
							const move = (q: { x: number; y: number }) => ({ ...q, [axis]: q[axis] + by });
							placeGradient(g, { start: move(p.start), end: move(p.end), side: move(p.side) }, n.width, n.height);
						}, `grad-${axis}-${i}`),
				}),
			);
		if (kind !== "linear") {
			centre("x", "width");
			centre("y", "height");
		}
		if (kind !== "radial") this.add(numberField(tools, ed, { label: "icon:rotate-cw", tooltip: kind === "angular" ? "Start angle" : "Angle (0 up, 90 right)", suffix: "°", precision: 0, get: () => common(this.nodes(), (n) => grad(n)?.angle ?? null), set: (v) => this.edit((n) => { const g = grad(n); if (g) turnGradient(g, v, n.width, n.height); }, `grad-angle-${i}`) }));
		const actions = tools.createDiv({ cls: "dc-row dc-gradient-actions" });
		iconButton(actions, "arrow-left-right", "Reverse the colours", () => edit((g) => (g.stops = sortedStops(g.stops.map((s) => ({ ...s, offset: 1 - s.offset })))), "grad-flip"));
		if (kind === "linear") iconButton(actions, "rotate-cw", "Turn 90°", () => this.edit((n) => { const g = grad(n); if (g) turnGradient(g, g.angle + 90, n.width, n.height); }, "grad-turn"));
		const reset = iconButton(actions, "maximize", "Fit to the layer again", () => edit((g) => delete g.handles, "grad-fit"));
		this.add({ el: reset, update: () => reset.toggleClass("is-disabled", !this.nodes().some((n) => grad(n)?.handles)) }).update();

		// The stops come first, right under the bar they are on; the picker below is for the one picked.
		const stops = count;
		wrap.createDiv({ cls: "dc-gradient-stops-label", text: "Stops" });
		const list = wrap.createDiv({ cls: "dc-gradient-stops" });
		for (let k = 0; k < stops; k++) {
			const r = list.createDiv({ cls: "dc-paint-row" });
			if (k === sel) r.addClass("is-selected");
			r.addEventListener("pointerdown", () => k !== sel && select(k));
			const stop = (n: DNode) => grad(n)?.stops[k] ?? null;
			this.add(numberField(r, ed, { label: "", tooltip: "Position", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => stop(n)?.offset ?? null), set: (v) => edit((g) => g.stops[k] && (g.stops[k].offset = v), `grad-pos-${i}-${k}`) })).el.addClass("dc-stop-pos");
			this.add(colorField(r, { get: () => common(this.nodes(), (n) => stop(n)?.color ?? null), set: (hex) => edit((g) => g.stops[k] && (g.stops[k].color = hex), `grad-color-${i}-${k}`), open: () => select(k), label: "Edit this stop's colour" }));
			this.add(numberField(r, ed, { label: "", tooltip: "Stop opacity", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => common(this.nodes(), (n) => stop(n)?.opacity ?? null), set: (v) => edit((g) => g.stops[k] && (g.stops[k].opacity = v), `grad-op-${i}-${k}`) }));
			const rm = iconButton(r, "minus", "Remove stop", () => edit((g) => g.stops.length > 2 && g.stops.splice(k, 1), "grad-remove"));
			if (stops <= 2) rm.addClass("is-disabled");
		}

		const stopOf = (n: DNode) => grad(n)?.stops[sel] ?? null;
		const picker = colorPicker(wrap, {
			get: () => common(this.nodes(), (n) => stopOf(n)?.color ?? null),
			set: (hex) => edit((g) => g.stops[sel] && (g.stops[sel].color = hex), `grad-color-${i}-${sel}`),
			alpha: { get: () => common(this.nodes(), (n) => stopOf(n)?.opacity ?? null), set: (v) => edit((g) => g.stops[sel] && (g.stops[sel].opacity = v), `grad-op-${i}-${sel}`) },
			swatches: colorFieldDefaults.swatches,
		});
		this.add(picker);

		// While this is open and one layer is selected, its handles show on the canvas.
		const only = this.nodes();
		ed.gradientEdit = only.length === 1 ? { id: only[0].id, index: i, stop: sel, onStop: select } : null;
		ed.emit("overlay");
	}

	/** A shader fill: which program, its colours and its inputs. */
	private renderShader(body: HTMLElement, i: number): void {
		this.renderShaderSettings(body, `f${i}`, (n) => {
			const f = n.fills[i];
			return f && f.type === "shader" ? f : null;
		}, "fill");
	}

	/** Settings for a shader fill or effect: the program, its colours, playback and inputs. */
	private renderShaderSettings(body: HTMLElement, key: string, shader: (n: DNode) => ShaderPaint | ShaderEffect | null, kind: "fill" | "effect"): void {
		const ed = this.editor;
		const i = key;
		const first = shader(this.nodes()[0]);
		if (!first) return;
		const edit = (fn: (s: ShaderPaint | ShaderEffect) => void, k: string) =>
			this.edit((n) => {
				const s = shader(n);
				if (s) fn(s);
			}, k);
		const builtins: { id: string; name: string; hint?: string }[] = kind === "fill" ? BUILTIN_SHADERS : BUILTIN_EFFECTS;
		const wrap = body.createDiv({ cls: "dc-shader" });
		const NEW = "\u0000new";
		const files = this.host.shaderFiles();
		const pick = dropdown<string>(
			wrap,
			[
				...builtins.map((b) => ({ value: b.id, label: b.name, icon: "sparkles" })),
				...files.map((f) => ({ value: f, label: f.split("/").pop() ?? f, icon: "file-code" })),
				{ value: NEW, label: "New shader file…", icon: "file-plus" },
			],
			(v) => {
				if (v === NEW) {
					void this.host.newShaderFile().then((path) => {
						if (path) edit((s) => (s.shader = path), `shader-${i}`);
						else this.render();
					});
					return;
				}
				edit((s) => {
					s.shader = v;
					if (kind === "fill") {
						const b = builtinShader(v);
						if (!b) return;
						// A built-in brings its own colours and inputs; speed and seed stay.
						s.colors = [...b.colors];
						const keep = { speed: s.params.speed ?? 0.5, seed: s.params.seed ?? 0 };
						s.params = { ...defaultShader(v).params, ...keep };
					} else if (builtinEffect(v)) {
						// An effect's own defaults suit it best, playback included.
						const d = defaultEffect(v);
						s.colors = d.colors;
						s.params = d.params;
						if (d.play) s.play = d.play;
						else delete s.play;
					}
				}, `shader-${i}`);
			},
			{ title: kind === "fill" ? "Shader" : "Effect", cls: "dc-wide" },
		);
		pick.set(common(this.nodes(), (n) => shader(n)?.shader ?? null));

		const file = isShaderFile(first.shader) ? first.shader : null;
		const src = shaderBody(first, ed.shaders);
		if (file) {
			const row = wrap.createDiv({ cls: "dc-row" });
			const open = row.createEl("button", { cls: "dc-btn dc-grow" });
			setIcon(open.createSpan({ cls: "dc-btn-icon" }), "file-code");
			open.createSpan({ text: "Edit the program" });
			open.addEventListener("click", () => this.host.openFile(file));
			if (src === null) wrap.createDiv({ cls: "dc-hint", text: this.host.shaderFiles().includes(file) ? "Loading the program…" : "This file isn't in the vault." });
		}
		const error = src ? shaderRunner.check(src) : null;
		if (error) {
			const err = wrap.createDiv({ cls: "dc-shader-error" });
			setIcon(err.createSpan({ cls: "dc-shader-error-icon" }), "alert-triangle");
			err.createSpan({ text: error.split("\n").slice(0, 3).join("\n") });
		}

		// Colours: up to four, fed to the program in order.
		const head = wrap.createDiv({ cls: "dc-sub-head" });
		head.createSpan({ cls: "dc-sub-label", text: "Colours" });
		if (first.colors.length === 0) head.createSpan({ cls: "dc-hint", text: "None" });
		if (first.colors.length < 4) iconButton(head, "plus", "Add a colour", () => edit((s) => s.colors.length < 4 && s.colors.push(s.colors[s.colors.length - 1] ?? "#ffffff"), "shader-add-color"));
		const colors = wrap.createDiv({ cls: "dc-grid2" });
		first.colors.forEach((_, k) => {
			const cell = colors.createDiv({ cls: "dc-row dc-shader-color" });
			this.add(colorField(cell, { get: () => common(this.nodes(), (n) => shader(n)?.colors[k] ?? null), set: (hex) => edit((s) => s.colors[k] !== undefined && (s.colors[k] = hex), `shader-color-${i}-${k}`) }));
			if (first.colors.length > 1) iconButton(cell, "x", "Remove colour", () => edit((s) => s.colors.length > 1 && s.colors.splice(k, 1), "shader-remove-color"));
		});

		// Inputs: speed and seed for every shader, then those the program declares.
		wrap.createDiv({ cls: "dc-sub-label", text: "Settings" });
		const param = (name: string, label: string, opts: { min?: number; max?: number; fallback: number; precision?: number; tip?: string }) => {
			const row = wrap.createDiv({ cls: "dc-prop-row dc-shader-param" });
			const l = row.createSpan({ cls: "dc-prop-label", text: label });
			if (opts.tip) setTooltip(l, opts.tip);
			const ctl = row.createDiv({ cls: "dc-prop-control" });
			this.add(
				numberField(ctl, ed, {
					label: "",
					tooltip: opts.min !== undefined && opts.max !== undefined ? `${label}: ${opts.min} to ${opts.max}` : label,
					min: opts.min,
					max: opts.max,
					precision: opts.precision ?? 2,
					get: () => common(this.nodes(), (n) => shader(n)?.params[name] ?? opts.fallback),
					set: (v) => edit((s) => (s.params[name] = v), `shader-p-${i}-${name}`),
				}),
			);
		};
		// Playback only for programs that move; a seed only where the program reads one.
		const moves = src === null || /\bu_(time|cycle)\b/.test(src);
		const seeded = src === null || /\bu_seed\b/.test(src);
		// Playback: loop forever, or play one cycle and rest on the last frame.
		const play = moves ? wrap.createDiv({ cls: "dc-prop-row dc-shader-param" }) : null;
		if (play) {
			setTooltip(play.createSpan({ cls: "dc-prop-label", text: "Play" }), "Loop keeps moving; Once plays a single cycle and stops");
			const playCtl = play.createDiv({ cls: "dc-prop-control dc-row" });
			this.add(
				segmented<ShaderPlay>(
					playCtl,
					[
						{ value: "loop", icon: "repeat", tooltip: "Loop" },
						{ value: "once", icon: "move-right", tooltip: "Once" },
					],
					() => common(this.nodes(), (n) => shader(n)?.play ?? "loop"),
					(v) => edit((s) => (s.play = v), `shader-play-${i}`),
				),
			);
			if (first.play === "once") iconButton(playCtl, "rotate-ccw", "Play again", () => this.host.replayShaders(this.nodes().map((n) => n.id)));
			param("speed", "Speed", { min: 0, max: 10, fallback: 0.5, tip: "How fast it moves; 0 holds still" });
			param("cycle", "Cycle", { min: 0.1, max: 60, fallback: 3, precision: 1, tip: "Length of one cycle, in seconds at speed 1. Programs read their progress through it as u_cycle." });
		}
		if (seeded) param("seed", "Seed", { fallback: 0, precision: 1, tip: "Any number gives a different pattern" });
		for (const p of src ? shaderParams(src) : []) param(p.name, p.label, { min: p.min, max: p.max, fallback: p.value });
	}

	/** An image fill: a preview to replace it from, then how it fills the shape. */
	private renderImageFill(body: HTMLElement, i: number, image: (n: DNode, i: number) => ImagePaint | null): void {
		const path = () => common(this.nodes(), (n) => image(n, i)?.path ?? null);
		const info = body.createEl("button", { cls: "dc-image-preview", attr: { "aria-label": "Replace image" } });
		const thumb = info.createDiv({ cls: "dc-image-preview-img" });
		const label = info.createDiv({ cls: "dc-image-preview-bar" });
		const name = label.createSpan({ cls: "dc-image-name" });
		label.createSpan({ cls: "dc-image-replace", text: "Replace" });
		info.addEventListener("click", () =>
			void this.host.chooseImage().then((p) => {
				if (p)
					this.edit((n) => {
						const f = image(n, i);
						if (f) f.path = p;
					}, `fill-image-${i}`);
			}),
		);
		const f: Field = {
			el: info,
			update: () => {
				const p = path();
				const url = p ? this.host.imageUrl(p) : null;
				const mode = common(this.nodes(), (n) => image(n, i)?.mode ?? null);
				thumb.setCssProps({ "--dc-thumb": url ? `url("${url}")` : "none" });
				thumb.dataset.mode = mode ?? "fill";
				name.setText(p ? (p.split("/").pop() ?? p) : "Mixed images");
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
					{ value: "fill", icon: "expand", tooltip: "Fill: cover the shape" },
					{ value: "fit", icon: "shrink", tooltip: "Fit: show the whole image" },
					{ value: "crop", icon: "crop", tooltip: "Crop: drag the image, scale it by its corners (or double-click the layer)" },
					{ value: "tile", icon: "dc-tile", tooltip: "Tile: repeat the image at its own size" },
				],
				() => common(this.nodes(), (n) => image(n, i)?.mode ?? null),
				(v) => {
					const nodes = this.nodes();
					if (v === "tile") {
						this.edit((n) => {
							const img = image(n, i);
							if (img) img.mode = "tile";
						}, `fill-mode-${i}`);
						return;
					}
					if (v === "crop") {
						if (nodes.length === 1) this.host.startCrop(nodes[0].id);
						return;
					}
					this.edit((n) => {
						const img = image(n, i);
						if (img) img.mode = v;
					}, `fill-mode-${i}`);
				},
			),
		);
		if (common(this.nodes(), (n) => image(n, i)?.mode ?? null) === "tile") {
			this.add(
				numberField(modeRow, this.editor, {
					label: "icon:scaling",
					tooltip: "Tile size, as a share of the image's own size",
					suffix: "%",
					scale: 100,
					min: 0.01,
					max: 100,
					precision: 0,
					get: () => common(this.nodes(), (n) => image(n, i)?.scale ?? 1),
					set: (v) =>
						this.edit((n) => {
							const img = image(n, i);
							if (img) img.scale = v;
						}, `fill-scale-${i}`),
				}),
			).el.addClass("dc-tile-scale");
		}
	}

	private renderStrokes(nodes: DNode[]): void {
		const ed = this.editor;
		const count = common(nodes, (n) => n.strokes.length);
		// Closed shapes start with the stroke inside, so it never changes the layer's size.
		const fresh = (n: DNode): Stroke => ({ color: "#000000", opacity: 1, width: 1, visible: true, ...(isOpenOutline(n) || n.type === "group" || n.type === "polygon" ? {} : { align: "inside" as const }) });
		const body = this.section("Stroke", (actions) => {
			iconButton(actions, "plus", "Add stroke", () => this.edit((n) => n.strokes.push(fresh(n)), "add-stroke"));
		});
		if (count === null) {
			body.createDiv({ cls: "dc-hint", text: "Layers have different strokes." });
			return;
		}
		const open = nodes.every((n) => isOpenOutline(n));
		const anyOpen = nodes.some((n) => isOpenOutline(n));
		for (let i = count - 1; i >= 0; i--) {
			const get = <T,>(fn: (s: Stroke, n: DNode) => T) => common(this.nodes(), (n) => (n.strokes[i] ? fn(n.strokes[i], n) : null));
			const set = (fn: (s: Stroke, n: DNode) => void, key: string) => this.edit((n) => n.strokes[i] && fn(n.strokes[i], n), `${key}-${i}`);
			const stroke = body.createDiv({ cls: "dc-stroke" });
			const row = stroke.createDiv({ cls: "dc-paint-row" });
			const paint = row.createDiv({ cls: "dc-paint-field dc-grow" });
			this.add(colorField(paint, { get: () => get((s) => s.color), set: (hex) => set((s) => (s.color = hex), "stroke-color"), alpha: { get: () => get((s) => s.opacity), set: (v) => set((s) => (s.opacity = v), "stroke-op") }, label: "Stroke colour" }));
			this.bindButton(paint, `strokes.${i}.color`, "color");
			this.add(numberField(paint, ed, { label: "", tooltip: "Stroke opacity", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: () => get((s) => s.opacity), set: (v) => set((s) => (s.opacity = v), "stroke-op") })).el.addClass("dc-paint-opacity");
			this.visibilityToggle(row, () => get((s) => s.visible) ?? true, (v) => set((s) => (s.visible = v), "stroke-vis"));
			iconButton(row, "minus", "Remove stroke", () => this.edit((n) => n.strokes.splice(i, 1), "remove-stroke"));
			// How a line ends belongs to the line, not to one of its strokes: shown once, with the top one.
			this.renderStrokeOptions(stroke, i, get, set, open, anyOpen, open && i === count - 1);
		}
	}

	/** A field with a small caption above it, as the stroke settings lay out. */
	private captioned(grid: HTMLElement, caption: string, wide = false): HTMLElement {
		const cell = grid.createDiv({ cls: `dc-captioned${wide ? " dc-captioned-wide" : ""}` });
		cell.createDiv({ cls: "dc-caption", text: caption });
		return cell;
	}

	/** Whether each side's own weight shows in the stroke settings, though they are the same. */
	private static eachSide = false;

	/** Whether the sides that have a stroke differ in weight. */
	private unevenSides(s: Stroke): boolean {
		return new Set((s.widths ?? []).filter((v) => v > 0)).size > 1;
	}

	/** The button that shows the rest of a stroke's settings, and the grid for them when they are showing. */
	private strokeMore(body: HTMLElement, get: <T>(fn: (s: Stroke, n: DNode) => T) => T | null): HTMLElement | null {
		const open = this.host.folded("stroke-more") === false;
		const b = body.createEl("button", { cls: "dc-section-toggle dc-more", attr: { "aria-expanded": String(open) } });
		setIcon(b.createSpan({ cls: "dc-section-chevron" }), "chevron-right");
		b.createSpan({ text: "More options" });
		const changed = b.createSpan({ cls: "dc-more-changed" });
		const cap = (v: string) => v[0].toUpperCase() + v.slice(1);
		const summary = (s: Stroke, n: DNode) => {
			const sides = sideWeights(n, s);
			const on = sides ? SIDES.filter((_, k) => sides[k] > 0) : [];
			return [
				s.style && s.style !== "solid" ? (s.style === "dashed" ? "dashed" : "custom dashes") : "",
				sides && on.length < 4 ? (on.length ? on.join(", ") : "no sides") : "",
				s.join ? `${s.join} joins` : "",
				s.cap && s.cap !== "butt" && !isOpenOutline(n) ? `${s.cap} caps` : "",
			].filter(Boolean).join(", ");
		};
		this.add({
			el: b,
			update: () => {
				const words = open ? "" : (get(summary) ?? "mixed");
				steadyText(changed, words && cap(words));
				setTooltip(b, open ? "Show fewer options" : "Sides, joins, caps and dashes");
			},
		}).update();
		b.addEventListener("click", () => {
			this.host.setFolded("stroke-more", open);
			this.render();
		});
		return open ? body.createDiv({ cls: "dc-stroke-grid" }) : null;
	}

	/** A stroke's position and weight, how a line ends or a shape's dashes do, its join, then its style and the style's details. */
	private renderStrokeOptions(
		body: HTMLElement,
		i: number,
		get: <T>(fn: (s: Stroke, n: DNode) => T) => T | null,
		set: (fn: (s: Stroke, n: DNode) => void, key: string) => void,
		open: boolean,
		anyOpen: boolean,
		ends: boolean,
	): void {
		const ed = this.editor;
		const grid = body.createDiv({ cls: "dc-stroke-grid" });

		// Position: lines and open paths can only centre their stroke.
		const posCell = this.captioned(grid, "Position");
		const pos = dropdown<StrokeAlign>(
			posCell,
			[
				{ value: "inside", label: "Inside" },
				{ value: "center", label: "Center" },
				{ value: "outside", label: "Outside" },
			],
			(v) => set((s, n) => (isOpenOutline(n) ? undefined : v === "center" ? delete s.align : (s.align = v)), "stroke-align"),
			{ title: "Stroke position" },
		);
		this.add({ el: pos.el, update: () => pos.set(get((s, n) => strokeAlign(n, s))) }).update();
		if (open) pos.el.addClass("is-disabled");
		if (anyOpen) setTooltip(pos.el, "Lines and open paths keep their stroke centred");

		const weights = (s: Stroke, n: DNode): Weights => sideWeights(n, s) ?? [s.width, s.width, s.width, s.width];
		const weight = numberField(this.captioned(grid, "Weight"), ed, {
			label: "icon:dc-weight",
			tooltip: "Stroke weight",
			min: 0,
			// Sides without a stroke don't count; the others show one weight when they share it.
			get: () => get((s, n) => { const on = weights(s, n).filter((v) => v > 0); return on.every((v) => v === on[0]) ? (on[0] ?? s.width) : null; }),
			set: (v) => set((s, n) => {
				const w = sideWeights(n, s);
				if (w?.some((x) => x > 0) && v > 0) setSideWeights(s, w.map((x) => (x > 0 ? v : 0)) as Weights);
				else s.width = v;
			}, "stroke-w"),
		});
		this.add(weight);

		for (const side of ends ? (["lineStart", "lineEnd"] as const) : []) {
			const caption = side === "lineStart" ? "Start point" : "End point";
			const dd = dropdown<LineCap>(
				this.captioned(grid, caption),
				LINE_CAPS.map((c) => ({ value: c, label: LINE_CAP_LABELS[c], icon: `dc-end-${side === "lineStart" ? "start" : "end"}-${c}`, sep: c === "arrow" })),
				(v) => this.edit((n) => setLineEnd(n, side, v), side),
				{ title: caption, iconOnly: true },
			);
			this.add({ el: dd.el, update: () => dd.set(common(this.nodes(), (n) => lineEndOf(n, n.strokes[0], side))) }).update();
		}

		// What most strokes leave as it is folds away, with a word on anything that was changed.
		const more = this.strokeMore(body, get);
		if (!more) return;

		// Frames and rectangles choose which sides have the stroke, and can give each its own weight.
		if (this.nodes().every(hasSides)) {
			const row = this.captioned(more, "Sides", true).createDiv({ cls: "dc-sides" });
			const group = row.createDiv({ cls: "dc-segmented dc-segmented-wide", attr: { role: "group", "aria-label": "Sides with a stroke" } });
			SIDES.forEach((side, k) => {
				const name = `${side[0].toUpperCase()}${side.slice(1)}`;
				const on = () => get((s, n) => weights(s, n)[k] > 0);
				const b = iconButton(group, `dc-side-${side}`, `${name} side`, () => {
					const next = on() !== true;
					set((s, n) => setSideWeights(s, weights(s, n).map((v, j) => (j === k ? (next ? v || s.width : 0) : v)) as Weights), `stroke-side-${side}`);
				});
				this.add({
					el: b,
					update: () => {
						const state = on();
						b.toggleClass("is-active", state === true);
						b.setAttr("aria-pressed", state === null ? "mixed" : String(state));
					},
				}).update();
			});
			const uneven = this.nodes().some((n) => n.strokes[i] && this.unevenSides(n.strokes[i]));
			const each = uneven || PropertiesPanel.eachSide;
			const split = iconButton(row, "dc-each-side", each ? "One weight for all sides" : "Weight for each side", () => {
				PropertiesPanel.eachSide = !each;
				// Going back to one weight: the sides that have a stroke take the heaviest.
				if (uneven) set((s, n) => setSideWeights(s, weights(s, n).map((v) => (v > 0 ? s.width : 0)) as Weights), "stroke-even");
				this.render();
			});
			split.toggleClass("is-active", each);
			if (each) {
				const cells = this.captioned(more, "Weight of each side", true).createDiv({ cls: "dc-grid2" });
				SIDES.forEach((side, k) => {
					const f = numberField(cells, ed, {
						label: `icon:dc-side-${side}`,
						tooltip: `${side[0].toUpperCase()}${side.slice(1)} weight`,
						min: 0,
						get: () => get((s, n) => weights(s, n)[k]),
						set: (v) => set((s, n) => setSideWeights(s, weights(s, n).map((x, j) => (j === k ? v : x)) as Weights), `stroke-side-w-${side}`),
					});
					this.add(f);
				});
			}
		}

		const style = get((s) => s.style ?? "solid");
		const dashes = style !== "solid";

		const join = dropdown<StrokeJoin>(
			this.captioned(more, "Join"),
			[
				{ value: "miter", label: "Miter", icon: "dc-join-miter" },
				{ value: "round", label: "Round", icon: "dc-join-round" },
				{ value: "bevel", label: "Bevel", icon: "dc-join-bevel" },
			],
			(v) => set((s) => (s.join = v), "stroke-join"),
			{ title: "Join", iconOnly: true },
		);
		this.add({ el: join.el, update: () => join.set(get((s, n) => strokeJoin(n, s))) }).update();

		// A line's own ends are chosen above; its cap is then only for the dashes.
		if (!open || dashes) {
			const cap = dropdown<StrokeCap>(
				this.captioned(more, open ? "Dash ends" : "Cap"),
				[
					{ value: "butt", label: "None", icon: "dc-cap-butt" },
					{ value: "round", label: "Round", icon: "dc-cap-round" },
					{ value: "square", label: "Square", icon: "dc-cap-square" },
				],
				(v) => set((s) => (s.cap = v), "stroke-cap"),
				{ title: open ? "Dash ends" : "Cap", iconOnly: true },
			);
			this.add({ el: cap.el, update: () => cap.set(get((s, n) => strokeCap(n, s))) }).update();
		}

		const styleDd = dropdown<StrokeStyle>(
			this.captioned(more, "Style", !open || dashes),
			[
				{ value: "solid", label: "Solid" },
				{ value: "dashed", label: "Dashed" },
				{ value: "custom", label: "Custom" },
			],
			(v) =>
				set((s) => {
					if (v === "solid") {
						delete s.style;
						return;
					}
					// Keep the dashes already chosen; start from ones that suit the weight.
					const dash = s.dash?.length ? s.dash : defaultDash(s.width);
					s.style = v;
					s.dash = v === "dashed" ? [dash[0], dash[1] ?? dash[0]] : dash;
				}, "stroke-style"),
			{ title: "Stroke style" },
		);
		this.add({ el: styleDd.el, update: () => styleDd.set(get((s) => s.style ?? "solid")) }).update();

		const wobble = numberField(this.captioned(more, "Wobble"), ed, {
			label: "icon:pen-line",
			tooltip: "How far the line wanders, as if drawn by hand",
			min: 0,
			max: 10,
			step: 0.5,
			get: () => get((s) => s.wobble ?? 0),
			set: (v) =>
				set((s) => {
					if (v > 0) s.wobble = v;
					else if (s.wobble !== undefined) s.wobble = 0;
				}, "stroke-wobble"),
		});
		this.add(wobble);

		if (style === "dashed") {
			const len = (k: 0 | 1, caption: string, letter: string, tip: string) =>
				this.add(
					numberField(this.captioned(more, caption), ed, {
						label: letter,
						tooltip: tip,
						min: 0,
						get: () => get((s) => (s.dash ?? defaultDash(s.width))[k] ?? (s.dash ?? defaultDash(s.width))[0]),
						set: (v) =>
							set((s) => {
								const d = [...(s.dash ?? defaultDash(s.width))];
								d[k] = v;
								if (d.length < 2) d[1 - k] = d[k];
								s.dash = d.slice(0, 2);
							}, `stroke-dash-${k}`),
					}),
				);
			len(0, "Dash", "D", "Length of each dash");
			len(1, "Gap", "G", "Space between dashes");
		} else if (style === "custom") {
			const cell = this.captioned(more, "Dashes and gaps", true);
			const input = cell.createEl("input", { type: "text", cls: "dc-text-input dc-dash-input", attr: { placeholder: "4, 2, 1, 2", spellcheck: "false", "aria-label": "Dash and gap lengths" } });
			setTooltip(input, "Lengths of dash, gap, dash, gap… repeated along the stroke");
			const show = () => {
				if (document.activeElement === input) return;
				const d = get((s) => (s.dash ?? []).join(", "));
				input.value = d ?? "";
				input.placeholder = d === null ? "Mixed" : "4, 2, 1, 2";
			};
			const commit = () => {
				const d = parseDash(input.value);
				if (d) set((s) => (s.dash = d), "stroke-dash");
				input.toggleClass("is-invalid", !d && input.value.trim() !== "");
			};
			input.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.key === "Enter") {
					commit();
					input.blur();
				}
			});
			input.addEventListener("blur", () => {
				commit();
				show();
			});
			this.add({ el: input, update: show }).update();
		}
	}

	private renderEffects(nodes: DNode[]): void {
		const ed = this.editor;
		const sig = common(nodes, (n) => n.effects.map((e) => e.type));
		const body = this.section("Effects", (actions) => {
			iconButton(actions, "plus", "Add effect", (e) => {
				const menu = new PopMenu();
				const addShader = (id: string) => this.edit((n) => n.effects.push(defaultEffect(id)), "add-effect");
				const add = (fx: Effect) => this.edit((n) => n.effects.push({ ...fx }), "add-effect");
				for (const kind of PLAIN_EFFECTS) menu.addItem((i) => i.setTitle(kind.name).setIcon(kind.icon).onClick(() => add(kind.make())));
				menu.addSeparator();
				for (const b of BUILTIN_EFFECTS) menu.addItem((i) => i.setTitle(b.name).setHint(b.hint).setIcon(EFFECT_ICONS[b.id] ?? "sparkles").onClick(() => addShader(b.id)));
				menu.showAtMouseEvent(e);
			});
		});
		this.styleRow(body, "effect");
		if (sig === null) {
			body.createDiv({ cls: "dc-hint", text: "Layers have different effects." });
			return;
		}
		const eff = <T extends Effect>(i: number) => (n: DNode) => n.effects[i] as T | undefined;
		sig.forEach((type, i) => {
			const head = body.createDiv({ cls: "dc-paint-row" });
			const label = head.createSpan({ cls: "dc-effect-label dc-grow" });
			const fx0 = nodes[0].effects[i];
			const plain = PLAIN_EFFECTS.find((k) => k.type === type);
			const fxName = fx0?.type === "shader" ? (builtinEffect(fx0.shader)?.name ?? fx0.shader.split("/").pop() ?? "Shader") : (plain?.name ?? type);
			setIcon(label.createSpan(), fx0?.type === "shader" ? (EFFECT_ICONS[fx0.shader] ?? "file-code") : (plain?.icon ?? "sparkles"));
			label.createSpan({ text: fxName });
			this.visibilityToggle(head, () => common(this.nodes(), (n) => n.effects[i]?.visible ?? true), (v) => this.edit((n) => n.effects[i] && (n.effects[i].visible = v), `fx-vis-${i}`));
			iconButton(head, "minus", "Remove effect", () => this.edit((n) => n.effects.splice(i, 1), "remove-effect"));
			if (type === "shader") {
				this.renderShaderSettings(body, `e${i}`, (n) => {
					const e = n.effects[i];
					return e && e.type === "shader" ? e : null;
				}, "effect");
				return;
			}
			const grid = body.createDiv({ cls: "dc-grid2" });
			if (type === "drop-shadow" || type === "inner-shadow") {
				type Shadow = DropShadow | InnerShadow;
				const get = (k: "x" | "y" | "blur" | "opacity" | "spread") => () => common(this.nodes(), (n) => (k === "spread" ? (eff<Shadow>(i)(n)?.spread ?? 0) : (eff<Shadow>(i)(n)?.[k] ?? null)));
				const set = (k: "x" | "y" | "blur" | "opacity" | "spread") => (v: number) =>
					this.edit((n) => {
						const e = eff<Shadow>(i)(n);
						if (!e) return;
						if (k === "spread" && v === 0) delete e.spread;
						else e[k] = v;
					}, `fx-${k}-${i}`);
				this.add(numberField(grid, ed, { label: "X", get: get("x"), set: set("x") }));
				this.add(numberField(grid, ed, { label: "Y", get: get("y"), set: set("y") }));
				this.add(numberField(this.captioned(grid, "Blur"), ed, { label: "icon:droplet", tooltip: "Blur", min: 0, get: get("blur"), set: set("blur") }));
				this.add(numberField(this.captioned(grid, "Spread"), ed, { label: "icon:dc-spread", tooltip: "Spread: grows the shadow's shape, or shrinks it below 0", get: get("spread"), set: set("spread") }));
				const crow = body.createDiv({ cls: "dc-paint-row" });
				this.add(
					colorField(crow, {
						get: () => common(this.nodes(), (n) => eff<Shadow>(i)(n)?.color ?? null),
						set: (hex) =>
							this.edit((n) => {
								const e = eff<Shadow>(i)(n);
								if (e) e.color = hex;
							}, `fx-color-${i}`),
					}),
				);
				this.add(numberField(crow, ed, { label: "", tooltip: "Opacity", suffix: "%", scale: 100, min: 0, max: 1, precision: 0, get: get("opacity"), set: set("opacity") }));
				if (type === "drop-shadow") {
					const row = body.createDiv({ cls: "dc-row dc-check-row" });
					const cb = row.createEl("input", { type: "checkbox" });
					cb.id = `dc-fx-behind-${i}`;
					const lbl = row.createEl("label", { text: "Show behind see-through fills", attr: { for: cb.id } });
					setTooltip(lbl, "Off: the shadow is cut away under the layer, so a see-through fill shows what is behind it, not the shadow");
					const f: Field = { el: row, update: () => (cb.checked = common(this.nodes(), (n) => eff<DropShadow>(i)(n)?.showBehind !== false) ?? true) };
					cb.addEventListener("change", () =>
						this.edit((n) => {
							const e = eff<DropShadow>(i)(n);
							if (!e) return;
							if (cb.checked) delete e.showBehind;
							else e.showBehind = false;
						}, `fx-behind-${i}`),
					);
					f.update();
					this.add(f);
				}
			} else {
				type Blur = LayerBlur | BackgroundBlur;
				this.add(
					numberField(grid, ed, {
						label: "icon:droplet",
						tooltip: type === "background-blur" ? "Blur radius of what is behind" : "Blur radius",
						min: 0,
						get: () => common(this.nodes(), (n) => eff<Blur>(i)(n)?.radius ?? null),
						set: (v) =>
							this.edit((n) => {
								const e = eff<Blur>(i)(n);
								if (e) e.radius = v;
							}, `fx-r-${i}`),
					}),
				);
				if (type === "background-blur" && this.nodes().some((n) => n.fills.some((f) => f.visible && f.type === "solid" && f.opacity >= 1))) {
					body.createDiv({ cls: "dc-hint", text: "Lower the fill's opacity to see the blur through it." });
				}
			}
		});
	}

	private visibilityToggle(parent: HTMLElement, get: () => boolean | null, set: (v: boolean) => void): void {
		const b = iconButton(parent, "eye", "Show or hide", () => set(!(get() ?? true)));
		const f: Field = {
			el: b,
			update: () => {
				const v = get() ?? true;
				steadyIcon(b, v ? "eye" : "eye-off");
				b.toggleClass("is-off", !v);
			},
		};
		f.update();
		this.add(f);
	}
}
