import { DNode, TextStyle } from "./types";

export interface TextMeasurer {
	measure(text: string, style: TextStyle): number;
	/** How far below the middle of a line its alphabetic baseline sits, for placing text drawn from a baseline. */
	baseline?(style: TextStyle): number;
}

export interface TextLine {
	text: string;
	width: number;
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
	return `${style.fontWeight} ${style.fontSize * scale}px ${family}`;
}

export function lineHeightOf(style: TextStyle): number {
	return style.lineHeight ?? Math.round(style.fontSize * 1.2 * 100) / 100;
}

export class CanvasTextMeasurer implements TextMeasurer {
	private ctx: CanvasRenderingContext2D | null = null;
	private cache = new Map<string, number>();
	private font = "";
	private spacing = "";

	measure(text: string, style: TextStyle): number {
		const key = `${fontString(style)}|${style.letterSpacing}|${text}`;
		const hit = this.cache.get(key);
		if (hit !== undefined) return hit;
		if (!this.ctx) this.ctx = document.createElement("canvas").getContext("2d");
		const ctx = this.ctx;
		if (!ctx) return text.length * style.fontSize * 0.5;
		// Setting the font is slow, so only when it changes.
		const font = fontString(style);
		const spacing = `${style.letterSpacing}px`;
		if (font !== this.font) ctx.font = this.font = font;
		if (spacing !== this.spacing) ctx.letterSpacing = this.spacing = spacing;
		const w = ctx.measureText(text).width;
		if (this.cache.size > 100000) this.cache.clear();
		this.cache.set(key, w);
		return w;
	}

	baseline(style: TextStyle): number {
		if (!this.ctx) this.ctx = document.createElement("canvas").getContext("2d");
		const ctx = this.ctx;
		if (!ctx) return style.fontSize * 0.3;
		const font = fontString(style);
		if (font !== this.font) ctx.font = this.font = font;
		const was = ctx.textBaseline;
		ctx.textBaseline = "middle";
		// Measured from the middle line, the alphabetic baseline is below it: a negative distance.
		const d = -ctx.measureText("Hg").alphabeticBaseline;
		ctx.textBaseline = was;
		return Number.isFinite(d) && d > 0 ? d : style.fontSize * 0.3;
	}

	/** Forget measurements, for example after a web font finishes loading. */
	reset(): void {
		this.cache.clear();
	}
}

/** Breaks text into lines; wraps at maxWidth when given. */
export function layoutText(text: string, style: TextStyle, measurer: TextMeasurer, maxWidth: number | null): TextLayout {
	const lh = lineHeightOf(style);
	const lines: TextLine[] = [];
	for (const para of text.split("\n")) {
		if (maxWidth === null) {
			lines.push({ text: para, width: measurer.measure(para, style) });
			continue;
		}
		const words = para.split(/(\s+)/);
		let current = "";
		for (const word of words) {
			if (word === "") continue;
			const candidate = current + word;
			if (current !== "" && measurer.measure(candidate.trimEnd(), style) > maxWidth && !/^\s+$/.test(word)) {
				lines.push({ text: current.trimEnd(), width: measurer.measure(current.trimEnd(), style) });
				current = word;
				// Break a single word that is wider than the box.
				while (measurer.measure(current, style) > maxWidth && current.length > 1) {
					let cut = current.length - 1;
					while (cut > 1 && measurer.measure(current.slice(0, cut), style) > maxWidth) cut--;
					lines.push({ text: current.slice(0, cut), width: measurer.measure(current.slice(0, cut), style) });
					current = current.slice(cut);
				}
			} else {
				current = candidate;
			}
		}
		lines.push({ text: current.trimEnd(), width: measurer.measure(current.trimEnd(), style) });
	}
	const width = Math.max(0, ...lines.map((l) => l.width));
	return { lines, lineHeight: lh, width, height: lines.length * lh };
}

/** Laid-out text by measurer, so each draw does not measure every word again. */
const layoutCache = new WeakMap<TextMeasurer, Map<string, TextLayout>>();
const LAYOUT_CACHE_LIMIT = 20000;

export function layoutNodeText(node: DNode, measurer: TextMeasurer): TextLayout | null {
	if (node.type !== "text" || !node.textStyle) return null;
	const wrap = node.textResize === "width" ? null : node.width;
	const style = node.textStyle;
	const key = `${fontString(style)}|${style.letterSpacing}|${style.lineHeight}|${wrap}|${node.text ?? ""}`;
	let cache = layoutCache.get(measurer);
	if (!cache) layoutCache.set(measurer, (cache = new Map<string, TextLayout>()));
	const hit = cache.get(key);
	if (hit) return hit;
	const layout = layoutText(node.text ?? "", style, measurer, wrap);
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
