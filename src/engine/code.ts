import { linksOf } from "./node-links";
import { Doc } from "./document";
import { hasLayout, sizingOf } from "./layout";
import { DNode, Paint, VariableCollection } from "./types";
import { collections, findVariable } from "./variables";
import { headReach, openStroke, strokePartsSvg } from "./line-ends";
import { isArc, mixedRadii, pathData, radiiOf } from "./shapes";
import { fallbackFonts, lineHeightOf } from "./text";
import { textOptionsCss } from "./text-options";
import { parseVariant } from "./components";
import { iconSvgBody } from "./icons";
import { areaPathData, cachedBooleanArea } from "./boolean";
import { gradientCss, representativeColor, shaderFallbackCss } from "./paint";
import { SIDES, sideWeights, strokeAlign, strokeCap, strokeDash, strokeJoin } from "./stroke";
import { tileScale } from "./images";

export type CodeFormat = "html" | "jsx";

export interface CodeOptions {
	format?: CodeFormat;
	/** The URL to use for an image in the vault; the vault path by default. */
	assetUrl?(path: string): string;
	/** An image's own size, for tiled fills whose tiles are scaled; tiles are drawn at the image's size without it. */
	imageSize?(path: string): { width: number; height: number } | null;
}

export interface CodeResult {
	/** Markup for the layers: an HTML fragment, or a JSX component. */
	markup: string;
	css: string;
	/** A standalone page with the CSS inlined (HTML format only). */
	page: string;
	/** Vault paths of the images the code uses. */
	assets: string[];
	/** JSX: the components written, with their props. */
	components: { name: string; props: string[]; variants: Record<string, string[]> }[];
}

const px = (v: number) => `${Math.round(v * 100) / 100}px`;
const num = (v: number) => `${Math.round(v * 1000) / 1000}`;

/** #rrggbb with an opacity, as CSS. */
function color(hex: string, opacity = 1): string {
	if (opacity >= 1) return hex;
	const n = parseInt(hex.slice(1), 16);
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${num(opacity)})`;
}

/** A CSS-friendly identifier from a layer or variable name. */
export function slug(name: string, fallback: string): string {
	const s = name
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);
	return /^[a-z]/.test(s) ? s : `${fallback}${s ? `-${s}` : ""}`;
}

function escapeHtml(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeJsx(s: string): string {
	return escapeHtml(s).replace(/[{}]/g, (c) => `{"${c}"}`);
}

const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", "space-between": "space-between", "space-around": "space-around" } as const;
const ALIGN = { start: "flex-start", center: "center", end: "flex-end" } as const;

/** Where a layer sits while writing: inside a button or link (no nested controls), a list, or a component being defined. */
interface Ctx {
	inControl: boolean;
	parentTag: string;
	/** While writing a component's own markup: its text layers that are props, and the root that takes className. */
	component: { root: string; props: Map<string, string> } | null;
}

const ROOT_CTX: Ctx = { inControl: false, parentTag: "", component: null };

/** Names a layer gets by default say nothing about what it is. */
const DEFAULT_NAME = /^(frame|group|rectangle|rect|ellipse|polygon|star|line|path|vector|text|image|icon|instance|component)(\s*\d+)?$/i;

/** HTML elements a layer's name asks for, by the words in it. */
const NAMED_TAGS: [RegExp, string][] = [
	[/\b(button|btn|cta)\b/, "button"],
	[/\b(nav|navigation|navbar|menu bar|menubar|tab bar|tabbar)\b/, "nav"],
	[/\b(header|top bar|topbar|app bar|appbar)\b/, "header"],
	[/\bfooter\b/, "footer"],
	[/\b(sidebar|aside)\b/, "aside"],
	[/\b(section|hero)\b/, "section"],
	[/\b(list)\b/, "ul"],
	[/\bform\b/, "form"],
];

/** Plain-element styles that would get in the way, cleared before the layer's own. */
const RESETS: Record<string, string[]> = {
	button: ["appearance: none;", "border: none;", "margin: 0;", "padding: 0;", "background: none;", "font: inherit;", "color: inherit;", "text-align: inherit;", "cursor: pointer;"],
	ul: ["list-style: none;", "margin: 0;", "padding: 0;"],
	a: ["color: inherit;", "text-decoration: none;"],
	form: ["margin: 0;"],
};

function camel(name: string, fallback: string): string {
	const words = name.replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
	const out = words.map((w, i) => (i === 0 ? w[0].toLowerCase() + w.slice(1) : w[0].toUpperCase() + w.slice(1))).join("");
	return /^[a-z]/.test(out) ? out : fallback;
}

/** A JSX attribute value: a plain string when it can be, else an expression. */
function jsxValue(v: string): string {
	return /^[^"{}<>\n&]*$/.test(v) ? `"${v}"` : `{${JSON.stringify(v)}}`;
}

interface ComponentDef {
	/** The function's name. */
	name: string;
	/** Text props by the main component's (or variant's) layer id. */
	props: Map<string, string>;
	/** Variant props of a component set, with their values. */
	variants: Map<string, string[]>;
	code: string;
}

class Writer {
	private classes = new Map<string, number>();
	private rules: string[] = [];
	private vars = new Map<string, { name: string; collection: VariableCollection }>();
	readonly assets = new Set<string>();
	/** Font sizes that become h1, h2 and h3, largest first. */
	private headings = new Map<number, number>();
	/** JSX: components written so far, by main component or component set id. */
	readonly components = new Map<string, ComponentDef>();
	private readonly names = new Set<string>();

	constructor(private readonly doc: Doc, private readonly opts: CodeOptions) {}

	/** Picks the heading sizes for a tree: up to three of the largest text sizes, 20 px and up. */
	planHeadings(rootId: string): void {
		const sizes = new Set<number>();
		for (const n of [this.doc.must(rootId), ...this.doc.descendants(rootId)]) if (n.type === "text" && n.visible && n.textStyle && n.textStyle.fontSize >= 20) sizes.add(n.textStyle.fontSize);
		[...sizes].sort((a, b) => b - a).slice(0, 3).forEach((size, i) => this.headings.set(size, i + 1));
	}

	/** A name not yet taken by another function in the output. */
	uniqueName(base: string): string {
		let name = base;
		for (let i = 2; this.names.has(name); i++) name = `${base}${i}`;
		this.names.add(name);
		return name;
	}

	/** The words that say what a layer is: its own name, or its component's when it kept the default. */
	private meaning(n: DNode): string {
		const main = n.instanceOf ? this.doc.get(n.instanceOf) : null;
		const own = DEFAULT_NAME.test(n.name.trim()) ? "" : n.name;
		const set = main?.parent ? this.doc.get(main.parent) : null;
		const from = own || (set?.isComponentSet ? set.name : (main?.name ?? ""));
		return from.toLowerCase().replace(/[_-]+/g, " ");
	}

	/** The HTML element for a layer. */
	private tagFor(n: DNode, ctx: Ctx, linked: boolean): string {
		if (linked && !ctx.inControl) return "a";
		if (n.type === "text") {
			if (ctx.inControl) return "span";
			const level = n.textStyle ? this.headings.get(n.textStyle.fontSize) : undefined;
			return level ? `h${level}` : "p";
		}
		// Only a frame or group can hold a button's or a list's content; a lone shape named Button is its background.
		const words = n.type === "frame" || n.type === "group" ? this.meaning(n) : "";
		for (const [re, tag] of NAMED_TAGS) {
			if (!re.test(words)) continue;
			if (tag === "button" && ctx.inControl) break;
			return tag;
		}
		return ctx.parentTag === "ul" ? "li" : "div";
	}

	/** A layer that is just a picture: one image fill (not cropped: CSS places a crop as a background), nothing inside, no outline. */
	private isPicture(n: DNode): boolean {
		const visible = n.fills.filter((f) => f.visible);
		return (n.type === "rect" || n.type === "ellipse") && !n.children.length && visible.length === 1 && visible[0].type === "image" && visible[0].mode !== "crop" && !n.strokes.some((x) => x.visible);
	}

	private className(n: DNode): string {
		const base = slug(n.name, n.type);
		const count = (this.classes.get(base) ?? 0) + 1;
		this.classes.set(base, count);
		return count === 1 ? base : `${base}-${count}`;
	}

	/** A colour, or var(--name) when the property is bound to a variable. */
	private bound(n: DNode, path: string, value: string): string {
		const id = n.bindings?.[path];
		if (!id) return value;
		const found = findVariable(this.doc, id);
		if (!found) return value;
		// Two sets can each have a token of one name, as a design and its library do: the second says which set it is from.
		const taken = (x: string) => [...this.vars].some(([other, v]) => other !== id && v.name === x);
		let name = this.vars.get(id)?.name ?? slug(found.variable.name, "var");
		if (taken(name)) name = `${slug(found.collection.name, "set")}-${name}`;
		for (let k = 2, base = name; taken(name); k++) name = `${base}-${k}`;
		this.vars.set(id, { name, collection: found.collection });
		return `var(--${name})`;
	}

	private paintCss(n: DNode, fills: Paint[]): string[] {
		const visible = fills.map((f, i) => ({ f, i })).filter(({ f }) => f.visible);
		if (!visible.length) return [];
		// The first fill is at the bottom, as in the layers list; CSS lists the top layer first.
		const layers = visible.reverse().map(({ f, i }) => {
			if (f.type === "image") {
				this.assets.add(f.path);
				const url = this.opts.assetUrl?.(f.path) ?? f.path;
				if (f.mode === "crop" && f.crop) {
					// Percent positions measure from the space left over, so turn the crop's offsets into them.
					const pos = (o: number, size: number) => (Math.abs(1 - size) < 1e-6 ? "0%" : `${num((o / (1 - size)) * 100)}%`);
					return { image: `url("${encodeURI(url)}")`, size: `${num(f.crop.width * 100)}% ${num(f.crop.height * 100)}%`, position: `${pos(f.crop.x, f.crop.width)} ${pos(f.crop.y, f.crop.height)}` };
				}
				if (f.mode === "tile") {
					const own = this.opts.imageSize?.(f.path);
					const k = tileScale(f.scale);
					const size = own && k !== 1 ? `${px(own.width * k)} ${px(own.height * k)}` : "auto";
					return { image: `url("${encodeURI(url)}")`, size, position: "0 0", repeat: "repeat" };
				}
				return { image: `url("${encodeURI(url)}")`, size: f.mode === "fit" ? "contain" : "cover" };
			}
			// A shader runs only in the design; its colours stand in as a gradient.
			if (f.type === "gradient") return { image: gradientCss(f, n), size: "100% 100%" };
			if (f.type === "shader") return { image: shaderFallbackCss(f), size: "100% 100%" };
			const c = this.bound(n, `fills.${i}.color`, color(f.color, f.opacity));
			return { image: null, size: "auto", color: c };
		});
		if (layers.length === 1 && !layers[0].image) return [`background: ${(layers[0] as { color: string }).color};`];
		const images = layers.map((l) => l.image ?? `linear-gradient(${(l as { color: string }).color}, ${(l as { color: string }).color})`);
		const positions = layers.map((l) => (l as { position?: string }).position ?? "center");
		const repeats = layers.map((l) => (l as { repeat?: string }).repeat ?? "no-repeat");
		return [`background-image: ${images.join(", ")};`, `background-size: ${layers.map((l) => l.size).join(", ")};`, `background-position: ${positions.every((p) => p === "center") ? "center" : positions.join(", ")};`, `background-repeat: ${repeats.every((r) => r === "no-repeat") ? "no-repeat" : repeats.join(", ")};`];
	}

	private shadowCss(n: DNode, inner: string[]): string[] {
		const out = [...inner];
		const text = n.type === "text";
		for (const e of n.effects) {
			if (!e.visible) continue;
			// Text shadows have no spread and no inset.
			const spread = !text && e.type !== "layer-blur" && e.type !== "background-blur" && e.type !== "shader" && e.spread ? ` ${px(e.spread)}` : "";
			if (e.type === "drop-shadow") out.push(`${px(e.x)} ${px(e.y)} ${px(e.blur)}${spread} ${color(e.color, e.opacity)}`);
			else if (e.type === "inner-shadow" && !text) out.push(`inset ${px(e.x)} ${px(e.y)} ${px(e.blur)}${spread} ${color(e.color, e.opacity)}`);
		}
		if (!out.length) return [];
		return [n.type === "text" ? `text-shadow: ${out.join(", ")};` : `box-shadow: ${out.join(", ")};`];
	}

	/** Width, height and position of a layer in its parent. */
	private boxCss(n: DNode, parent: DNode | null): string[] {
		const css: string[] = [];
		const s = sizingOf(n, parent);
		const inFlow = !!parent && hasLayout(parent) && !n.absolute;
		const textAuto = n.type === "text" && n.textResize === "width";
		if (inFlow && parent?.layout?.direction === "grid") {
			// Grid cells place their layer; fill stretches it across the cell.
			if (s.h === "fill") css.push("justify-self: stretch;", "min-width: 0;");
			else if (!textAuto) css.push(`width: ${px(n.width)};`);
			if (s.v === "fill") css.push("align-self: stretch;");
			else if (n.type !== "text") css.push(`height: ${px(n.height)};`);
			return css;
		}
		if (inFlow && parent?.layout) {
			const horizontal = parent.layout.direction === "horizontal";
			const main = horizontal ? s.h : s.v;
			const cross = horizontal ? s.v : s.h;
			if (main === "fill") css.push("flex: 1 1 0;", horizontal ? "min-width: 0;" : "min-height: 0;");
			else css.push("flex: none;");
			if (cross === "fill") css.push("align-self: stretch;");
			const setW = horizontal ? main === "fixed" : cross === "fixed";
			const setH = horizontal ? cross === "fixed" : main === "fixed";
			if (setW && !textAuto) css.push(`width: ${px(n.width)};`);
			if (setH && n.type !== "text") css.push(`height: ${px(n.height)};`);
			return css;
		}
		if (parent) {
			css.push("position: absolute;");
			const c = n.constraints ?? { h: "left", v: "top" };
			const right = parent.width - n.x - n.width;
			const bottom = parent.height - n.y - n.height;
			const w = textAuto ? null : `width: ${px(n.width)};`;
			const h = n.type === "text" ? null : `height: ${px(n.height)};`;
			switch (c.h) {
				case "right":
					css.push(`right: ${px(right)};`, ...(w ? [w] : []));
					break;
				case "left-right":
					css.push(`left: ${px(n.x)};`, `right: ${px(right)};`);
					break;
				case "center":
					css.push(`left: calc(50% + ${px(n.x + n.width / 2 - parent.width / 2)});`, "translate: -50% 0;", ...(w ? [w] : []));
					break;
				case "scale":
					css.push(`left: ${num((n.x / parent.width) * 100)}%;`, `width: ${num((n.width / parent.width) * 100)}%;`);
					break;
				default:
					css.push(`left: ${px(n.x)};`, ...(w ? [w] : []));
			}
			switch (c.v) {
				case "bottom":
					css.push(`bottom: ${px(bottom)};`, ...(h ? [h] : []));
					break;
				case "top-bottom":
					css.push(`top: ${px(n.y)};`, `bottom: ${px(bottom)};`);
					break;
				case "center":
					css.push(`top: calc(50% + ${px(n.y + n.height / 2 - parent.height / 2)});`, `translate: ${c.h === "center" ? "-50%" : "0"} -50%;`, ...(h ? [h] : []));
					break;
				case "scale":
					css.push(`top: ${num((n.y / parent.height) * 100)}%;`, `height: ${num((n.height / parent.height) * 100)}%;`);
					break;
				default:
					css.push(`top: ${px(n.y)};`, ...(h ? [h] : []));
			}
			return css;
		}
		// The root keeps its width; its height follows the content when it hugs.
		if (!textAuto) css.push(`width: ${px(n.width)};`);
		if (n.type !== "text") css.push(s.v === "hug" && hasLayout(n) ? `min-height: ${px(n.height)};` : `height: ${px(n.height)};`);
		return css;
	}

	/** How far an inline SVG's drawing reaches past its layer's box: by its stroke, and by a line's heads. */
	private reachOf(n: DNode): number {
		const sw = n.strokes.find((s) => s.visible && s.width > 0)?.width ?? 0;
		return n.type === "line" ? Math.max(8, sw * 4, headReach(n)) : Math.max(sw / 2, headReach(n));
	}

	/** Polygons, stars and lines with heads are drawn as inline SVG. */
	private isSvg(n: DNode): boolean {
		return (n.type === "group" && !!n.booleanOp) || n.type === "icon" || n.type === "polygon" || n.type === "path" || isArc(n) || (n.type === "line" && n.strokes.some((s) => s.visible && s.width > 0 && !!openStroke(n, s)));
	}

	private svgMarkup(n: DNode, attr: string, pad: string): string {
		if (n.type === "icon") {
			const f = n.fills.find((x) => x.visible && x.type === "solid");
			const c = f && f.type === "solid" ? this.bound(n, `fills.${n.fills.indexOf(f)}.color`, color(f.color, f.opacity)) : "currentColor";
			return `${pad}<svg ${attr} viewBox="0 0 ${num(n.width)} ${num(n.height)}" aria-hidden="true">${iconSvgBody(n, c)}</svg>`;
		}
		const boolean = n.type === "group" && !!n.booleanOp;
		const fill = n.type === "polygon" || n.type === "path" || isArc(n) || boolean ? n.fills.find((f) => f.visible && f.type !== "image") : undefined;
		const fillColor = fill ? (fill.type === "solid" ? this.bound(n, `fills.${n.fills.indexOf(fill)}.color`, color(fill.color, fill.opacity)) : color(representativeColor(fill) ?? "#000000", fill.opacity)) : "none";
		const stroke = n.strokes.find((s) => s.visible && s.width > 0);
		const sw = stroke?.width ?? 0;
		const reach = this.reachOf(n);
		const attrs = [
			boolean ? `d="${areaPathData(cachedBooleanArea(this.doc, n))}" fill-rule="evenodd"` : `d="${pathData(n)}"${n.type === "path" && n.evenOdd ? ` fill-rule="evenodd"` : ""}`,
			`fill="${fillColor}"`,
			...(stroke
				? [
						`stroke="${this.bound(n, `strokes.${n.strokes.indexOf(stroke)}.color`, color(stroke.color, stroke.opacity))}"`,
						`stroke-width="${num(sw)}"`,
						`stroke-linejoin="${strokeJoin(n, stroke)}"`,
						`stroke-linecap="${strokeCap(n, stroke)}"`,
						...(strokeDash(stroke) ? [`stroke-dasharray="${strokeDash(stroke)!.map(num).join(" ")}"`] : []),
					]
				: []),
		];
		const vb = `${num(-reach)} ${num(-reach)} ${num(n.width + reach * 2)} ${num(n.height + reach * 2)}`;
		const parts = stroke && openStroke(n, stroke);
		if (stroke && parts) {
			// The parts overlap, so a see-through stroke is faded as a whole.
			const whole = stroke.opacity < 1 && parts.length > 1;
			const c = this.bound(n, `strokes.${n.strokes.indexOf(stroke)}.color`, color(stroke.color, whole ? 1 : stroke.opacity));
			const drawn = strokePartsSvg(parts, sw, (kind) => `${kind}="${c}"`, " />").join("");
			return `${pad}<svg ${attr} viewBox="${vb}" aria-hidden="true">${fill ? `<path ${attrs.slice(0, 2).join(" ")} />` : ""}${whole ? `<g opacity="${num(stroke.opacity)}">${drawn}</g>` : drawn}</svg>`;
		}
		return `${pad}<svg ${attr} viewBox="${vb}" aria-hidden="true"><path ${attrs.join(" ")} /></svg>`;
	}

	private ownCss(n: DNode, tag: string): string[] {
		const css: string[] = [];
		if (this.isSvg(n)) {
			const reach = this.reachOf(n);
			css.push(`margin: ${px(-reach)};`, `width: ${px(n.width + reach * 2)};`, `height: ${px(n.height + reach * 2)};`, "overflow: visible;");
			if (n.opacity < 1) css.push(`opacity: ${num(n.opacity)};`);
			if (n.rotation) css.push(`rotate: ${num(n.rotation)}deg;`);
			if (n.blendMode && n.blendMode !== "normal") css.push(`mix-blend-mode: ${n.blendMode};`);
			return css;
		}
		const strokes = n.strokes.filter((s) => s.visible && s.width > 0);
		if (n.type === "text") {
			const ts = n.textStyle;
			const fill = n.fills.find((f) => f.visible && f.type === "solid");
			if (ts) {
				css.push(`font-family: ${/\s/.test(ts.fontFamily) ? `"${ts.fontFamily}"` : ts.fontFamily}, ${fallbackFonts(ts.fontFamily)};`, `font-size: ${px(ts.fontSize)};`, `font-weight: ${ts.fontWeight};`);
				css.push(`line-height: ${ts.lineHeight === null ? "1.2" : px(ts.lineHeight)};`);
				if (ts.letterSpacing) css.push(`letter-spacing: ${px(ts.letterSpacing)};`);
				if (ts.align !== "left") css.push(`text-align: ${ts.align};`);
				css.push(...textOptionsCss(ts, lineHeightOf(ts), n.height));
			}
			const grad = n.fills.find((f) => f.visible && (f.type === "gradient" || f.type === "shader"));
			if (fill && fill.type === "solid") css.push(`color: ${this.bound(n, `fills.${n.fills.indexOf(fill)}.color`, color(fill.color, fill.opacity))};`);
			else if (grad && grad.type === "gradient") css.push(`background: ${gradientCss(grad, n)};`, "background-clip: text;", "-webkit-background-clip: text;", "color: transparent;");
			else if (grad && grad.type === "shader") css.push(`background: ${shaderFallbackCss(grad)};`, "background-clip: text;", "-webkit-background-clip: text;", "color: transparent;");
			css.push("margin: 0;");
			if (n.textResize === "width") css.push("white-space: pre;");
			else css.push("white-space: pre-wrap;", "overflow-wrap: break-word;");
			css.push(...this.shadowCss(n, []));
		} else if (n.type === "line") {
			const s = strokes[0];
			if (s) css.push(`border-top: ${px(s.width)} ${strokeDash(s) ? "dashed" : "solid"} ${this.bound(n, `strokes.${n.strokes.indexOf(s)}.color`, color(s.color, s.opacity))};`, "height: 0;");
		} else {
			css.push(...this.paintCss(n, n.fills));
			if (n.type === "ellipse") css.push("border-radius: 50%;");
			else if (mixedRadii(n)) css.push(`border-radius: ${radiiOf(n).map(px).join(" ")};`);
			else if (n.cornerRadius > 0) css.push(`border-radius: ${n.bindings?.cornerRadius ? this.bound(n, "cornerRadius", px(n.cornerRadius)) : px(n.cornerRadius)};`);
			// Strokes must not change the layout, so inside ones are inset shadows and outside ones are spread shadows.
			// A box has one outline, which can be dashed or sit on the edge: it goes to the first dashed stroke (custom
			// dashes as plain dashes), else to the top centred one. Any other centred stroke is a shadow each side of the edge.
			// Buttons and links keep their outline for keyboard focus, so a centred stroke there goes inside.
			const control = tag === "button" || tag === "a";
			const borders: string[] = [];
			// A stroke on some sides is a shadow moved in or out on each; dashed, it is a border on each.
			const sided = strokes.filter((st) => sideWeights(n, st));
			const whole = strokes.filter((st) => !sided.includes(st));
			const solid = whole.filter((st) => !strokeDash(st));
			const dashed = whole.find((st) => strokeDash(st));
			const centred = dashed || control ? undefined : solid.filter((st) => strokeAlign(n, st) === "center").pop();
			const inner = solid.filter((st) => st !== centred).flatMap((st) => {
				const c = this.bound(n, `strokes.${n.strokes.indexOf(st)}.color`, color(st.color, st.opacity));
				const a = strokeAlign(n, st);
				if (a === "inside" || (a === "center" && control)) return [`inset 0 0 0 ${px(st.width)} ${c}`];
				if (a === "outside") return [`0 0 0 ${px(st.width)} ${c}`];
				return [`inset 0 0 0 ${px(st.width / 2)} ${c}`, `0 0 0 ${px(st.width / 2)} ${c}`];
			});
			for (const st of sided) {
				const c = this.bound(n, `strokes.${n.strokes.indexOf(st)}.color`, color(st.color, st.opacity));
				const a = strokeAlign(n, st);
				sideWeights(n, st)?.forEach((w, i) => {
					if (!w) return;
					if (strokeDash(st)) return void borders.push(`border-${SIDES[i]}: ${px(w)} dashed ${c};`);
					// The way in from each side: down from the top, left from the right, and so on.
					const [x, y] = [[0, 1], [-1, 0], [0, -1], [1, 0]][i];
					const at = (k: number) => `${x ? px(x * k) : 0} ${y ? px(y * k) : 0} 0 0 ${c}`;
					if (a !== "outside") inner.push(`inset ${at(a === "center" ? w / 2 : w)}`);
					if (a !== "inside") inner.push(at(a === "center" ? -w / 2 : -w));
				});
			}
			if (borders.length) css.push("box-sizing: border-box;", ...borders);
			css.push(...this.shadowCss(n, inner));
			const outlined = dashed ?? centred;
			if (outlined) {
				const a = strokeAlign(n, outlined);
				const offset = a === "inside" ? -outlined.width : a === "outside" ? 0 : -outlined.width / 2;
				css.push(`outline: ${px(outlined.width)} ${dashed ? "dashed" : "solid"} ${this.bound(n, `strokes.${n.strokes.indexOf(outlined)}.color`, color(outlined.color, outlined.opacity))};`, `outline-offset: ${px(offset)};`);
			}
			if (n.type === "frame" && n.clipsContent) css.push("overflow: hidden;");
		}
		if (n.opacity < 1) css.push(`opacity: ${num(n.opacity)};`);
		if (n.rotation) css.push(`rotate: ${num(n.rotation)}deg;`);
		if (n.blendMode && n.blendMode !== "normal") css.push(`mix-blend-mode: ${n.blendMode};`);
		const blur = n.effects.find((e) => e.visible && e.type === "layer-blur");
		if (blur && blur.type === "layer-blur") css.push(`filter: blur(${px(blur.radius)});`);
		// Glass and frosted glass are the shader effects CSS can come close to: a blurred backdrop.
		const bg = n.effects.find((e) => e.visible && e.type === "background-blur");
		const glass = n.effects.find((e) => e.visible && e.type === "shader" && (e.shader === "glass" || e.shader === "frosted"));
		if (bg && bg.type === "background-blur") css.push(`backdrop-filter: blur(${px(bg.radius)});`);
		else if (glass && glass.type === "shader") css.push(`backdrop-filter: blur(${px(glass.params.blur ?? 14)}) saturate(1.4);`);
		if (n.children.length || n.type === "frame" || n.type === "group") {
			const l = n.layout;
			if (l && l.direction === "grid") {
				const cols = Math.max(1, Math.round(l.columns ?? 2));
				css.push("display: grid;", `grid-template-columns: repeat(${cols}, minmax(0, 1fr));`);
				const rowGap = l.rowGap ?? l.gap;
				css.push(rowGap === l.gap ? `gap: ${px(l.gap)};` : `gap: ${px(rowGap)} ${px(l.gap)};`);
				css.push(`justify-items: ${l.justify === "center" || l.justify === "end" ? l.justify : "start"};`, `align-items: ${l.align};`);
				const p = l.padding;
				if (p.top || p.right || p.bottom || p.left) css.push(`padding: ${[p.top, p.right, p.bottom, p.left].map(px).join(" ")};`);
				css.push("box-sizing: border-box;");
			} else if (l) {
				css.push("display: flex;", `flex-direction: ${l.direction === "horizontal" ? "row" : "column"};`);
				if (l.justify !== "start") css.push(`justify-content: ${JUSTIFY[l.justify]};`);
				css.push(`align-items: ${ALIGN[l.align]};`);
				if (l.gap && l.justify !== "space-between" && l.justify !== "space-around") css.push(`gap: ${n.bindings?.["layout.gap"] ? this.bound(n, "layout.gap", px(l.gap)) : px(l.gap)};`);
				const p = l.padding;
				if (p.top || p.right || p.bottom || p.left) css.push(`padding: ${[p.top, p.right, p.bottom, p.left].map(px).join(" ")};`);
				css.push("box-sizing: border-box;");
			}
			if (!l || n.children.some((c) => this.doc.get(c)?.absolute)) css.push("position: relative;");
		}
		return css;
	}

	/** Mode overrides: a frame set to another mode gets a class that redefines the variables. */
	private modeClass(n: DNode): string | null {
		const entries = Object.entries(n.modes ?? {});
		if (!entries.length) return null;
		const parts: string[] = [];
		for (const [cid, mid] of entries) {
			const col = collections(this.doc).find((c) => c.id === cid);
			const mode = col?.modes.find((m) => m.id === mid);
			if (col && mode) parts.push(`mode-${slug(mode.name, "mode")}`);
		}
		return parts.length ? parts.join(" ") : null;
	}

	node(id: string, parent: DNode | null, depth: number, jsx: boolean, ctx: Ctx = ROOT_CTX): string {
		const n = this.doc.get(id);
		// Masks shape what the design shows; the code leaves them out and shows the layers whole.
		if (!n || !n.visible || n.isMask) return "";
		const pad = "\t".repeat(depth);
		// JSX: an instance of a component is a use of that component, not a copy of its layers.
		if (jsx && n.instanceOf && !ctx.component) {
			const use = this.useComponent(n, parent, pad, ctx.parentTag === "ul");
			if (use) return use;
		}
		const cls = this.className(n);
		const linked = linksOf(n).find((l) => /^[a-z][a-z0-9+.-]*:\/\//i.test(l)) ?? null;
		const tag = this.tagFor(n, ctx, !!linked);
		const picture = this.isPicture(n);
		const css = [...(RESETS[tag] ?? []), ...this.boxCss(n, parent), ...(picture ? this.pictureCss(n) : this.ownCss(n, tag))];
		this.rules.push(`.${cls} {\n${css.map((l) => `\t${l}`).join("\n")}\n}`);
		const mode = this.modeClass(n);
		const classes = mode ? `${cls} ${mode}` : cls;
		// A component's root also takes the class its user passes, which places it.
		const isRoot = ctx.component?.root === id;
		const attr = jsx ? (isRoot ? `className={\`${classes}\${className ? " " + className : ""}\`}` : `className="${classes}"`) : `class="${classes}"`;
		const label = n.instanceOf ? ` data-component="${escapeHtml(this.doc.get(n.instanceOf)?.name ?? "")}"` : n.isComponent && !jsx ? ` data-component="${escapeHtml(n.name)}"` : "";
		const href = tag === "a" && linked ? ` href="${escapeHtml(linked)}"` : "";
		const type = tag === "button" ? ' type="button"' : "";
		if (this.isSvg(n)) return this.svgMarkup(n, attr, pad);
		if (picture) {
			const f = n.fills.find((x) => x.visible && x.type === "image");
			const path = f && f.type === "image" ? f.path : "";
			this.assets.add(path);
			const src = escapeHtml(encodeURI(this.opts.assetUrl?.(path) ?? path));
			return `${pad}<img ${attr} src="${src}" alt="${escapeHtml(DEFAULT_NAME.test(n.name) ? "" : n.name)}"${jsx ? " />" : ">"}`;
		}
		if (n.type === "text") {
			const prop = ctx.component?.props.get(id);
			const text = n.text ?? "";
			const ts = n.textStyle;
			const paras = text.split("\n");
			// List items, and paragraphs with space between them, are elements of their own; a component's text prop stays one string.
			if (ts && !prop && (ts.list || (ts.paragraphSpacing && paras.length > 1))) {
				const gap = ts.paragraphSpacing ? px(ts.paragraphSpacing) : "";
				const style = (i: number) => {
					const css: [string, string, string][] = [];
					if (ts.list) css.push(["display", "display", "list-item"], ["list-style", "listStyle", `${ts.list === "number" ? "decimal" : "disc"} outside`], ["margin-left", "marginLeft", "1.5em"]);
					else css.push(["display", "display", "block"]);
					if (gap && i) css.push(["margin-top", "marginTop", gap]);
					return jsx ? ` style={{ ${css.map(([, k, v]) => `${k}: "${v}"`).join(", ")} }}` : ` style="${css.map(([k, , v]) => `${k}: ${v}`).join("; ")}"`;
				};
				const items = paras.map((p, i) => `${pad}\t<span${style(i)}>${jsx ? escapeJsx(p) : escapeHtml(p)}</span>`);
				return `${pad}<${tag} ${attr}${label}${href}>\n${items.join("\n")}\n${pad}</${tag}>`;
			}
			const body = prop ? `{${prop}}` : jsx ? text.split("\n").map(escapeJsx).join("<br />") : escapeHtml(text).replace(/\n/g, "<br>");
			return `${pad}<${tag} ${attr}${label}${href}>${body}</${tag}>`;
		}
		const inner: Ctx = { inControl: ctx.inControl || tag === "button" || tag === "a", parentTag: tag, component: ctx.component };
		const kids = n.children.map((c) => this.node(c, n, depth + 1, jsx, inner)).filter(Boolean);
		if (!kids.length) return `${pad}<${tag} ${attr}${label}${href}${type}${jsx ? " />" : `></${tag}>`}`;
		return `${pad}<${tag} ${attr}${label}${href}${type}>\n${kids.join("\n")}\n${pad}</${tag}>`;
	}

	/** A picture as an <img>: its box, corners, and how the image fills it. */
	private pictureCss(n: DNode): string[] {
		const f = n.fills.find((x) => x.visible && x.type === "image");
		const css = ["display: block;", `object-fit: ${f && f.type === "image" && f.mode === "fit" ? "contain" : "cover"};`];
		if (n.type === "ellipse") css.push("border-radius: 50%;");
		else if (mixedRadii(n)) css.push(`border-radius: ${radiiOf(n).map(px).join(" ")};`);
		else if (n.cornerRadius > 0) css.push(`border-radius: ${px(n.cornerRadius)};`);
		if (n.opacity < 1) css.push(`opacity: ${num(n.opacity)};`);
		if (n.rotation) css.push(`rotate: ${num(n.rotation)}deg;`);
		return css;
	}

	/**
	 * Writes an instance as <Component …/>: the component is written once
	 * (its texts become props), the instance passes the texts it changed and
	 * its variant, and a class of its own places it.
	 */
	private useComponent(n: DNode, parent: DNode | null, pad: string, listItem: boolean): string | null {
		const main = this.doc.get(n.instanceOf);
		if (!main?.isComponent) return null;
		// The component can't be told an order, or another component inside, so an instance with its own is written out in full.
		if ([n, ...this.doc.descendants(n.id)].some((d) => d.overrides?.includes("children") || (d !== n && d.overrides?.includes("instanceOf")))) return null;
		const set = main.parent ? this.doc.get(main.parent) : null;
		const def = this.defineComponent(set?.isComponentSet ? set : main);
		// An instance that kept its component's name is named after the component, not the variant.
		const named = n.name === main.name || DEFAULT_NAME.test(n.name.trim()) ? (set?.isComponentSet ? set.name : main.name) : n.name;
		const cls = this.className({ ...n, name: named });
		const box = this.boxCss(n, parent);
		this.rules.push(`.${cls} {\n${(listItem ? ["display: flex;", ...box] : box).map((l) => `\t${l}`).join("\n")}\n}`);
		const attrs = listItem ? [] : [`className="${cls}"`];
		if (set?.isComponentSet) for (const [k, v] of Object.entries(parseVariant(main.name))) attrs.push(`${camel(k, "variant")}=${jsxValue(v)}`);
		for (const d of this.doc.descendants(n.id)) {
			if (d.type !== "text" || !d.sourceId) continue;
			const prop = def.props.get(d.sourceId);
			const source = this.doc.get(d.sourceId);
			if (prop && source && (d.text ?? "") !== (source.text ?? "")) attrs.push(`${prop}=${jsxValue(d.text ?? "")}`);
		}
		const use = `<${def.name}${attrs.length ? ` ${attrs.join(" ")}` : ""} />`;
		// In a list the item takes the place and the component sits inside it.
		return listItem ? `${pad}<li className="${cls}">${use}</li>` : `${pad}${use}`;
	}

	/** Writes a component (or a set of variants) as a function component, once. */
	private defineComponent(c: DNode): ComponentDef {
		const known = this.components.get(c.id);
		if (known) return known;
		const name = this.uniqueName(componentName(c.name));
		const def: ComponentDef = { name, props: new Map(), variants: new Map(), code: "" };
		this.components.set(c.id, def);
		const mains = c.isComponentSet ? c.children.map((id) => this.doc.must(id)).filter((m) => m.isComponent) : [c];
		// Texts become props named after their layers; the same name across variants is one prop.
		const defaults = new Map<string, string>();
		const used = new Set<string>(["className"]);
		for (const m of mains) {
			const taken = new Set<string>();
			for (const d of this.doc.descendants(m.id)) {
				if (d.type !== "text" || !d.visible) continue;
				let prop = camel(d.name, "text");
				for (let i = 2; taken.has(prop); i++) prop = `${camel(d.name, "text")}${i}`;
				taken.add(prop);
				def.props.set(d.id, prop);
				if (!defaults.has(prop)) defaults.set(prop, d.text ?? "");
				used.add(prop);
			}
		}
		if (c.isComponentSet) {
			for (const m of mains) for (const [k, v] of Object.entries(parseVariant(m.name))) {
				const key = camel(k, "variant");
				const vals = def.variants.get(key) ?? [];
				if (!vals.includes(v)) vals.push(v);
				def.variants.set(key, vals);
			}
		}
		const params = [
			...[...def.variants].map(([k, vals]) => `${k} = ${JSON.stringify(vals[0])}`),
			...[...defaults].map(([k, v]) => `${k} = ${JSON.stringify(v)}`),
			"className",
		];
		const body = (m: DNode) => this.node(m.id, null, 2, true, { inControl: false, parentTag: "", component: { root: m.id, props: def.props } });
		let fn = `export function ${name}({ ${params.join(", ")} }) {\n`;
		if (c.isComponentSet && mains.length > 1) {
			// One branch per variant; the first is the fallback.
			for (const m of mains.slice(1)) {
				const cond = Object.entries(parseVariant(m.name)).map(([k, v]) => `${camel(k, "variant")} === ${JSON.stringify(v)}`).join(" && ");
				if (cond) fn += `\tif (${cond}) {\n\t\treturn (\n${this.indent(body(m), 1)}\n\t\t);\n\t}\n`;
			}
		}
		fn += `\treturn (\n${body(mains[0])}\n\t);\n}\n`;
		def.code = fn;
		return def;
	}

	private indent(code: string, by: number): string {
		const pad = "\t".repeat(by);
		return code
			.split("\n")
			.map((l) => (l ? pad + l : l))
			.join("\n");
	}

	css(): string {
		const out: string[] = [];
		if (this.vars.size) {
			const byCol = new Map<string, { collection: VariableCollection; ids: string[] }>();
			for (const [id, v] of this.vars) {
				const e = byCol.get(v.collection.id) ?? { collection: v.collection, ids: [] };
				e.ids.push(id);
				byCol.set(v.collection.id, e);
			}
			for (const { collection, ids } of byCol.values()) {
				collection.modes.forEach((mode, i) => {
					const lines = ids.map((id) => {
						const v = collection.variables.find((x) => x.id === id);
						const value = v?.values[mode.id] ?? v?.values[collection.modes[0].id];
						const name = this.vars.get(id)?.name;
						return `\t--${name}: ${typeof value === "number" ? px(value) : value};`;
					});
					out.push(`${i === 0 ? ":root" : `.mode-${slug(mode.name, "mode")}`} {\n${lines.join("\n")}\n}`);
				});
			}
		}
		return [...out, ...this.rules].join("\n\n") + "\n";
	}
}

/** A path from one vault folder to a vault file, for links in exported code. */
export function relativePath(fromFolder: string, to: string): string {
	const a = fromFolder ? fromFolder.split("/") : [];
	const b = to.split("/");
	let i = 0;
	while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
	return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}

function componentName(name: string): string {
	const words = name.replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
	const pascal = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
	return /^[A-Z]/.test(pascal) ? pascal : `Design${pascal}`;
}

/** Turns a layer and its children into HTML and CSS (or a JSX component and CSS). */
export function toCode(doc: Doc, id: string, opts: CodeOptions = {}): CodeResult {
	const n = doc.must(id);
	const w = new Writer(doc, opts);
	const jsx = opts.format === "jsx";
	w.planHeadings(id);
	const name = jsx ? w.uniqueName(componentName(n.name)) : "";
	const body = w.node(id, null, jsx ? 2 : 0, jsx);
	const css = w.css();
	// Components the frame uses come first, each once.
	const parts = [...w.components.values()].map((c) => c.code);
	const markup = jsx ? [...parts, `export function ${name}() {\n\treturn (\n${body}\n\t);\n}\n`].join("\n") : body + "\n";
	const title = escapeHtml(n.name);
	const page = `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width">\n<title>${title}</title>\n<style>\nbody { margin: 0; }\n\n${css}</style>\n</head>\n<body>\n${jsx ? "" : body}\n</body>\n</html>\n`;
	const components = [...w.components.values()].map((c) => ({ name: c.name, props: [...new Set(c.props.values())], variants: Object.fromEntries(c.variants) }));
	return { markup, css, page, assets: [...w.assets].filter(Boolean), components };
}
