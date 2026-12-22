import { Doc } from "./document";
import { hasLayout, sizingOf } from "./layout";
import { DNode, Paint, VariableCollection } from "./types";
import { collections, findVariable } from "./variables";
import { isArc, mixedRadii, pathData, radiiOf } from "./shapes";
import { fallbackFonts } from "./text";
import { iconSvgBody } from "./icons";
import { areaPathData, cachedBooleanArea } from "./boolean";
import { gradientCss, representativeColor, shaderFallbackCss } from "./paint";

export type CodeFormat = "html" | "jsx";

export interface CodeOptions {
	format?: CodeFormat;
	/** The URL to use for an image in the vault; the vault path by default. */
	assetUrl?(path: string): string;
}

export interface CodeResult {
	/** Markup for the layers: an HTML fragment, or a JSX component. */
	markup: string;
	css: string;
	/** A standalone page with the CSS inlined (HTML format only). */
	page: string;
	/** Vault paths of the images the code uses. */
	assets: string[];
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

class Writer {
	private classes = new Map<string, number>();
	private rules: string[] = [];
	private vars = new Map<string, { name: string; collection: VariableCollection }>();
	readonly assets = new Set<string>();

	constructor(private readonly doc: Doc, private readonly opts: CodeOptions) {}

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
		const name = slug(found.variable.name, "var");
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
				return { image: `url("${encodeURI(url)}")`, size: f.mode === "fit" ? "contain" : "cover" };
			}
			// A shader runs only in the design; its colours stand in as a gradient.
			if (f.type === "gradient") return { image: gradientCss(f), size: "100% 100%" };
			if (f.type === "shader") return { image: shaderFallbackCss(f), size: "100% 100%" };
			const c = this.bound(n, `fills.${i}.color`, color(f.color, f.opacity));
			return { image: null, size: "auto", color: c };
		});
		if (layers.length === 1 && !layers[0].image) return [`background: ${(layers[0] as { color: string }).color};`];
		const images = layers.map((l) => l.image ?? `linear-gradient(${(l as { color: string }).color}, ${(l as { color: string }).color})`);
		const positions = layers.map((l) => (l as { position?: string }).position ?? "center");
		return [`background-image: ${images.join(", ")};`, `background-size: ${layers.map((l) => l.size).join(", ")};`, `background-position: ${positions.every((p) => p === "center") ? "center" : positions.join(", ")};`, "background-repeat: no-repeat;"];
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

	/** Polygons, stars and lines with arrowheads are drawn as inline SVG. */
	private isSvg(n: DNode): boolean {
		return (n.type === "group" && !!n.booleanOp) || n.type === "icon" || n.type === "polygon" || n.type === "path" || isArc(n) || (n.type === "line" && (n.lineStart === "arrow" || n.lineEnd === "arrow"));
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
		// Lines have no height, so the box grows by the arrowhead's reach.
		const reach = n.type === "line" ? Math.max(8, sw * 4) : sw / 2;
		const attrs = [
			boolean ? `d="${areaPathData(cachedBooleanArea(this.doc, n))}" fill-rule="evenodd"` : `d="${pathData(n)}"`,
			`fill="${fillColor}"`,
			...(stroke ? [`stroke="${this.bound(n, `strokes.${n.strokes.indexOf(stroke)}.color`, color(stroke.color, stroke.opacity))}"`, `stroke-width="${num(sw)}"`, `stroke-linejoin="round"`, `stroke-linecap="round"`] : []),
		];
		const vb = `${num(-reach)} ${num(-reach)} ${num(n.width + reach * 2)} ${num(n.height + reach * 2)}`;
		return `${pad}<svg ${attr} viewBox="${vb}" aria-hidden="true"><path ${attrs.join(" ")} /></svg>`;
	}

	private ownCss(n: DNode): string[] {
		const css: string[] = [];
		if (this.isSvg(n)) {
			const sw = n.strokes.find((s) => s.visible)?.width ?? 0;
			const reach = n.type === "line" ? Math.max(8, sw * 4) : sw / 2;
			// The drawing reaches past the layer's box by the stroke and arrowheads.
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
			}
			const grad = n.fills.find((f) => f.visible && (f.type === "gradient" || f.type === "shader"));
			if (fill && fill.type === "solid") css.push(`color: ${this.bound(n, `fills.${n.fills.indexOf(fill)}.color`, color(fill.color, fill.opacity))};`);
			else if (grad && grad.type === "gradient") css.push(`background: ${gradientCss(grad)};`, "background-clip: text;", "-webkit-background-clip: text;", "color: transparent;");
			else if (grad && grad.type === "shader") css.push(`background: ${shaderFallbackCss(grad)};`, "background-clip: text;", "-webkit-background-clip: text;", "color: transparent;");
			css.push("margin: 0;");
			if (n.textResize === "width") css.push("white-space: pre;");
			else css.push("white-space: pre-wrap;", "overflow-wrap: break-word;");
			css.push(...this.shadowCss(n, []));
		} else if (n.type === "line") {
			const s = strokes[0];
			if (s) css.push(`border-top: ${px(s.width)} solid ${this.bound(n, "strokes.0.color", color(s.color, s.opacity))};`, "height: 0;");
		} else {
			css.push(...this.paintCss(n, n.fills));
			if (n.type === "ellipse") css.push("border-radius: 50%;");
			else if (mixedRadii(n)) css.push(`border-radius: ${radiiOf(n).map(px).join(" ")};`);
			else if (n.cornerRadius > 0) css.push(`border-radius: ${n.bindings?.cornerRadius ? this.bound(n, "cornerRadius", px(n.cornerRadius)) : px(n.cornerRadius)};`);
			// Strokes sit inside the shape and do not change the layout.
			const inner = strokes.map((s, i) => `inset 0 0 0 ${px(s.width)} ${this.bound(n, `strokes.${i}.color`, color(s.color, s.opacity))}`);
			css.push(...this.shadowCss(n, inner));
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

	node(id: string, parent: DNode | null, depth: number, jsx: boolean): string {
		const n = this.doc.get(id);
		// Masks shape what the design shows; the code leaves them out and shows the layers whole.
		if (!n || !n.visible || n.isMask) return "";
		const cls = this.className(n);
		const css = [...this.boxCss(n, parent), ...this.ownCss(n)];
		this.rules.push(`.${cls} {\n${css.map((l) => `\t${l}`).join("\n")}\n}`);
		const mode = this.modeClass(n);
		const classes = mode ? `${cls} ${mode}` : cls;
		const attr = jsx ? `className="${classes}"` : `class="${classes}"`;
		const pad = "\t".repeat(depth);
		const label = n.instanceOf ? ` data-component="${escapeHtml(this.doc.get(n.instanceOf)?.name ?? "")}"` : n.isComponent ? ` data-component="${escapeHtml(n.name)}"` : "";
		const linked = n.link && /^[a-z][a-z0-9+.-]*:\/\//i.test(n.link) ? n.link : null;
		const tag = linked ? "a" : n.type === "text" ? "p" : "div";
		const href = linked ? ` href="${escapeHtml(linked)}"` : "";
		if (this.isSvg(n)) return this.svgMarkup(n, attr, pad);
		if (n.type === "text") {
			const text = n.text ?? "";
			const body = jsx ? text.split("\n").map(escapeJsx).join("<br />") : escapeHtml(text).replace(/\n/g, "<br>");
			return `${pad}<${tag} ${attr}${label}${href}>${body}</${tag}>`;
		}
		const kids = n.children.map((c) => this.node(c, n, depth + 1, jsx)).filter(Boolean);
		if (!kids.length) return `${pad}<${tag} ${attr}${label}${href}${jsx ? " />" : `></${tag}>`}`;
		return `${pad}<${tag} ${attr}${label}${href}>\n${kids.join("\n")}\n${pad}</${tag}>`;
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
	const body = w.node(id, null, jsx ? 2 : 0, jsx);
	const css = w.css();
	const markup = jsx ? `export function ${componentName(n.name)}() {\n\treturn (\n${body}\n\t);\n}\n` : body + "\n";
	const title = escapeHtml(n.name);
	const page = `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width">\n<title>${title}</title>\n<style>\nbody { margin: 0; }\n\n${css}</style>\n</head>\n<body>\n${jsx ? "" : body}\n</body>\n</html>\n`;
	return { markup, css, page, assets: [...w.assets] };
}
