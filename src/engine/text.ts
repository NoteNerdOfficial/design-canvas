import { newCanvas } from "./canvas-el";
import { drawWithFont, fontMeasureContext, needsFontCanvas } from "./font-canvas";
import { casedText, axesCss, featureCss } from "./text-options";
import { DNode, TextStyle } from "./types";

export interface TextMeasurer {
	measure(text: string, style: TextStyle): number;
	/** How far below the middle of a line its alphabetic baseline sits, for placing text drawn from a baseline. */
	baseline?(style: TextStyle): number;
	/** How tall the capitals are. */
	capHeight?(style: TextStyle): number;
}

export interface TextLine {
	text: string;
	width: number;
	/** The line's top, from the top of the text. */
	y: number;
	/** Where it starts in from the left: a list's or a first line's indent. */
	x: number;
	/** Extra space for each gap between words, when justified. */
	space?: number;
	/** The bullet or number before a list item. */
	marker?: string;
}

export interface TextLayout {
	lines: TextLine[];
	lineHeight: number;
	width: number;
	height: number;
}

/**
 * Fonts to use when a family isn't installed, of the same kind: a missing
 * monospace or serif font falls back to another monospace or serif one.
 */
export function fallbackFonts(family: string): string {
	if (/mono|code|courier|consol|menlo|monaco/i.test(family)) return "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
	if (/serif|garamond|georgia|times|baskerville|caslon|bodoni|merriweather|playfair|lora/i.test(family) && !/sans/i.test(family)) return "ui-serif, Georgia, serif";
	return "system-ui, sans-serif";
}

export function fontString(style: TextStyle, scale = 1): string {
	const family = style.fontFamily.includes(",") ? style.fontFamily : `"${style.fontFamily}", ${fallbackFonts(style.fontFamily)}`;
	return `${style.italic ? "italic " : ""}${style.fontWeight} ${style.fontSize * scale}px ${family}`;
}

export function lineHeightOf(style: TextStyle): number {
	return style.lineHeight ?? Math.round(style.fontSize * 1.2 * 100) / 100;
}

/** Everything about a style that changes the shapes and widths of its letters. */
function glyphKey(style: TextStyle): string {
	const extra = style.features || style.axes || style.case === "small-caps" ? `|${featureCss(style)}|${axesCss(style)}|${style.case === "small-caps" ? 1 : 0}` : "";
	return `${fontString(style)}|${style.letterSpacing}${extra}`;
}

export class CanvasTextMeasurer implements TextMeasurer {
	private ctx: CanvasRenderingContext2D | null = null;
	private cache = new Map<string, number>();
	private font = "";
	private spacing = "";
	private caps = "";

	/** A context set to a style, ready to measure. */
	private set(style: TextStyle): CanvasRenderingContext2D | null {
		if (needsFontCanvas(style)) {
			const c = fontMeasureContext(style);
			if (c) setFont(c, style);
			return c;
		}
		if (!this.ctx) this.ctx = newCanvas().getContext("2d");
		const ctx = this.ctx;
		if (!ctx) return null;
		// Setting the font is slow, so only when it changes.
		const font = fontString(style);
		const spacing = `${style.letterSpacing}px`;
		const caps = style.case === "small-caps" ? "small-caps" : "normal";
		if (font !== this.font) ctx.font = this.font = font;
		if (spacing !== this.spacing) ctx.letterSpacing = this.spacing = spacing;
		if (caps !== this.caps) ctx.fontVariantCaps = this.caps = caps;
		return ctx;
	}

	measure(text: string, style: TextStyle): number {
		const key = `${glyphKey(style)}|${text}`;
		const hit = this.cache.get(key);
		if (hit !== undefined) return hit;
		const ctx = this.set(style);
		if (!ctx) return text.length * style.fontSize * 0.5;
		const w = ctx.measureText(text).width;
		if (this.cache.size > 100000) this.cache.clear();
		this.cache.set(key, w);
		return w;
	}

	baseline(style: TextStyle): number {
		const ctx = this.set(style);
		if (!ctx) return style.fontSize * 0.3;
		const was = ctx.textBaseline;
		ctx.textBaseline = "middle";
		// Measured from the middle line, the alphabetic baseline is below it: a negative distance.
		const d = -ctx.measureText("Hg").alphabeticBaseline;
		ctx.textBaseline = was;
		return Number.isFinite(d) && d > 0 ? d : style.fontSize * 0.3;
	}

	capHeight(style: TextStyle): number {
		const ctx = this.set(style);
		if (!ctx) return style.fontSize * 0.72;
		const was = ctx.textBaseline;
		ctx.textBaseline = "alphabetic";
		const h = ctx.measureText("H").actualBoundingBoxAscent;
		ctx.textBaseline = was;
		return Number.isFinite(h) && h > 0 ? h : style.fontSize * 0.72;
	}

	/** Forget measurements, for example after a web font finishes loading. */
	reset(): void {
		this.cache.clear();
		layoutCache.delete(this);
		this.font = "";
	}
}

function setFont(ctx: CanvasRenderingContext2D, style: TextStyle): void {
	ctx.font = fontString(style);
	ctx.letterSpacing = `${style.letterSpacing}px`;
	ctx.fontVariantCaps = style.case === "small-caps" ? "small-caps" : "normal";
}

/** Breaks one paragraph into lines, the first with its own width. */
function wrapParagraph(para: string, style: TextStyle, measurer: TextMeasurer, firstWidth: number, width: number): string[] {
	const out: string[] = [];
	const room = () => (out.length ? width : firstWidth);
	let current = "";
	for (const word of para.split(/(\s+)/)) {
		if (word === "") continue;
		const candidate = current + word;
		if (current !== "" && measurer.measure(candidate.trimEnd(), style) > room() && !/^\s+$/.test(word)) {
			out.push(current.trimEnd());
			current = word;
			// Break a single word that is wider than the box.
			while (measurer.measure(current, style) > room() && current.length > 1) {
				let cut = current.length - 1;
				while (cut > 1 && measurer.measure(current.slice(0, cut), style) > room()) cut--;
				out.push(current.slice(0, cut));
				current = current.slice(cut);
			}
		} else {
			current = candidate;
		}
	}
	out.push(current.trimEnd());
	return out;
}

/** The narrowest width that keeps a paragraph's number of lines, which evens them out. */
function balancedWidth(para: string, style: TextStyle, measurer: TextMeasurer, indent: number, width: number): number {
	const lines = wrapParagraph(para, style, measurer, width - indent, width).length;
	if (lines < 2 || lines > 8) return width;
	let low = width / 2;
	let high = width;
	while (high - low > 1) {
		const mid = (low + high) / 2;
		if (wrapParagraph(para, style, measurer, mid - indent, mid).length > lines) low = mid;
		else high = mid;
	}
	return high;
}

/** Breaks text into lines; wraps at maxWidth when given. maxHeight is the box to fit when the style cuts text off there. */
export function layoutText(text: string, style: TextStyle, measurer: TextMeasurer, maxWidth: number | null, maxHeight: number | null = null): TextLayout {
	const lh = lineHeightOf(style);
	const lines: TextLine[] = [];
	const inset = style.list ? style.fontSize * 1.5 : 0;
	const between = style.paragraphSpacing ?? 0;
	const inner = maxWidth === null ? null : Math.max(1, maxWidth - inset);
	let y = 0;
	casedText(text, style.case).split("\n").forEach((para, i) => {
		if (i) y += between;
		const indent = style.list ? 0 : (style.paragraphIndent ?? 0);
		const width = inner !== null && style.balance ? balancedWidth(para, style, measurer, indent, inner) : inner;
		const parts = width === null ? [para] : wrapParagraph(para, style, measurer, Math.max(1, width - indent), width);
		parts.forEach((t, k) => {
			const x = inset + (k ? 0 : indent);
			const line: TextLine = { text: t, width: measurer.measure(t, style), y, x };
			if (style.list && !k) line.marker = style.list === "number" ? `${i + 1}.` : "•";
			// A paragraph's last line keeps its natural spacing.
			if (style.align === "justify" && inner !== null && k < parts.length - 1) {
				const gaps = t.match(/\s+/g)?.length ?? 0;
				if (gaps) line.space = Math.max(0, inner - (k ? 0 : indent) - line.width) / gaps;
			}
			lines.push(line);
			y += lh;
		});
	});
	const max = style.maxLines;
	const keep = max === undefined ? lines.length : max > 0 ? max : maxHeight === null ? lines.length : Math.max(1, lines.filter((l) => l.y + lh <= maxHeight + 0.5).length);
	if (keep < lines.length) {
		lines.length = keep;
		const last = lines[keep - 1];
		const room = inner === null ? Infinity : inner - (last.x - inset);
		let t = last.text;
		while (t && measurer.measure(`${t}…`, style) > room) t = t.slice(0, -1).trimEnd();
		last.text = `${t}…`;
		last.width = measurer.measure(last.text, style);
		delete last.space;
	}
	let height = lines.length ? lines[lines.length - 1].y + lh : 0;
	if (style.trim) {
		const base = lh / 2 + (measurer.baseline?.(style) ?? style.fontSize * 0.36);
		const top = Math.max(0, base - (measurer.capHeight?.(style) ?? style.fontSize * 0.72));
		for (const l of lines) l.y -= top;
		height = Math.max(1, height - top - Math.max(0, lh - base));
	}
	const width = Math.max(0, ...lines.map((l) => l.x + l.width));
	return { lines, lineHeight: lh, width, height };
}

/** How far down its box a text layer's text starts. */
export function textTop(n: DNode, layout: TextLayout): number {
	const v = n.textStyle?.valign;
	if (!v) return 0;
	const free = Math.max(0, n.height - layout.height);
	return v === "middle" ? free / 2 : free;
}

/** The left end of a line in a box this wide. */
export function lineLeft(line: TextLine, style: TextStyle, boxWidth: number): number {
	const free = boxWidth - line.x - line.width;
	return style.align === "center" ? line.x + free / 2 : style.align === "right" ? line.x + free : line.x;
}

/** Space between a list item and its bullet or number. */
export const markerGap = (style: TextStyle) => style.fontSize * 0.5;

/** Where the line under or through text goes, from the middle of its line, and how thick it is. */
export function decorationLine(style: TextStyle, measurer: TextMeasurer): { y: number; width: number } {
	const base = measurer.baseline?.(style) ?? style.fontSize * 0.36;
	return { y: base + style.fontSize * (style.decoration === "underline" ? 0.13 : -0.27), width: Math.max(0.5, style.fontSize * 0.065) };
}

/** Draws laid-out text with its top left at the origin. */
export function paintText(ctx: CanvasRenderingContext2D, layout: TextLayout, style: TextStyle, measurer: TextMeasurer, boxWidth: number, color: string | CanvasGradient): void {
	const paint = (c: CanvasRenderingContext2D) => {
		setFont(c, style);
		c.textBaseline = "middle";
		c.fillStyle = color;
		const align = style.align === "justify" ? "left" : style.align;
		const deco = style.decoration ? decorationLine(style, measurer) : null;
		for (const l of layout.lines) {
			const mid = l.y + layout.lineHeight / 2;
			c.textAlign = align;
			c.wordSpacing = l.space ? `${l.space}px` : "0px";
			c.fillText(l.text, align === "left" ? l.x : align === "center" ? (l.x + boxWidth) / 2 : boxWidth, mid);
			if (l.space) c.wordSpacing = "0px";
			const left = l.marker || deco ? lineLeft(l, style, boxWidth) : 0;
			if (l.marker) {
				c.textAlign = "right";
				c.fillText(l.marker, left - markerGap(style), mid);
			}
			if (deco && l.text) c.fillRect(left, mid + deco.y - deco.width / 2, l.space ? boxWidth - l.x : l.width, deco.width);
		}
		// Contexts are shared with other drawing, which doesn't expect small capitals.
		c.fontVariantCaps = "normal";
	};
	if (!needsFontCanvas(style)) return paint(ctx);
	const m = style.fontSize;
	drawWithFont(ctx, style, { x: -m, y: -m, width: Math.max(boxWidth, layout.width) + m * 2, height: layout.height + m * 2 }, paint);
}

/** Laid-out text by measurer, so each draw does not measure every word again. */
const layoutCache = new WeakMap<TextMeasurer, Map<string, TextLayout>>();
const LAYOUT_CACHE_LIMIT = 20000;

export function layoutNodeText(node: DNode, measurer: TextMeasurer): TextLayout | null {
	if (node.type !== "text" || !node.textStyle) return null;
	const wrap = node.textResize === "width" ? null : node.width;
	const style = node.textStyle;
	// Text that is cut off at its box depends on the box's height too.
	const fit = style.maxLines === 0 && (node.textResize ?? "width") === "fixed" ? node.height : null;
	const key = `${glyphKey(style)}|${style.lineHeight}|${wrap}|${fit}|${style.align === "justify"}|${style.case}|${style.list}|${style.paragraphSpacing}|${style.paragraphIndent}|${style.maxLines}|${style.balance}|${style.trim}|${node.text ?? ""}`;
	let cache = layoutCache.get(measurer);
	if (!cache) layoutCache.set(measurer, (cache = new Map<string, TextLayout>()));
	const hit = cache.get(key);
	if (hit) return hit;
	const layout = layoutText(node.text ?? "", style, measurer, wrap, fit);
	// Oldest entries go first once the cache is full.
	if (cache.size >= LAYOUT_CACHE_LIMIT) for (const k of [...cache.keys()].slice(0, LAYOUT_CACHE_LIMIT / 4)) cache.delete(k);
	cache.set(key, layout);
	return layout;
}

/** The size a text node should have for its resize mode, or null if fixed. */
export function fittedTextSize(node: DNode, measurer: TextMeasurer): { width: number; height: number } | null {
	const layout = layoutNodeText(node, measurer);
	if (!layout) return null;
	const round = (v: number) => Math.ceil(v * 100) / 100;
	if (node.textResize === "width") return { width: round(Math.max(1, layout.width)), height: round(layout.height) };
	if (node.textResize === "height") return { width: node.width, height: round(layout.height) };
	return null;
}
