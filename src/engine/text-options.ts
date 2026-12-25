import type { TextCase, TextStyle } from "./types";

/**
 * The optional parts of a text style: case, lines under or through it,
 * lists, paragraphs, and the font's own features. A style that uses none of
 * them holds none of them, so older designs read and compare the same.
 */
const OPTIONAL = ["italic", "valign", "case", "decoration", "list", "paragraphSpacing", "paragraphIndent", "maxLines", "balance", "trim", "features", "axes"] as const;
export type TextOption = (typeof OPTIONAL)[number];

/** Whether a value means "as the font comes", and so isn't kept. */
function isDefault(k: TextOption, v: unknown): boolean {
	if (v === undefined || v === null || v === false) return true;
	if (k === "maxLines") return false;
	return v === 0 || v === "" || (typeof v === "object" && !Object.keys(v).length);
}

/** A copy of a style with changes, holding only the options in use, always in the same order. */
export function withText(style: TextStyle, patch: Partial<Record<keyof TextStyle, unknown>>): TextStyle {
	const s = { ...style, ...patch } as TextStyle;
	const out: Record<string, unknown> = { fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight ?? null, letterSpacing: s.letterSpacing ?? 0, align: s.align ?? "left" };
	for (const k of OPTIONAL) {
		let v: unknown = s[k];
		if (k === "features" || k === "axes") v = v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([t, x]) => isTag(t) && typeof x === "number" && isFinite(x)).sort(([a], [b]) => (a < b ? -1 : 1))) : undefined;
		if (!isDefault(k, v)) out[k] = v;
	}
	return out as unknown as TextStyle;
}

export function sameText(a: TextStyle | undefined, b: TextStyle | undefined): boolean {
	if (!a || !b) return a === b;
	return JSON.stringify(withText(a, {})) === JSON.stringify(withText(b, {}));
}

/** Tags of font features and axes are four letters or digits; anything else could break out of the CSS they go in. */
function isTag(t: string): boolean {
	return /^[A-Za-z0-9]{4}$/.test(t);
}

/** font-feature-settings and font-variation-settings values; "" when the style sets none. */
export function featureCss(style: TextStyle): string {
	return Object.entries(style.features ?? {}).filter(([t]) => isTag(t)).map(([t, v]) => `"${t}" ${Math.max(0, Math.round(v))}`).join(", ");
}

export function axesCss(style: TextStyle): string {
	return Object.entries(style.axes ?? {}).filter(([t, v]) => isTag(t) && isFinite(v)).map(([t, v]) => `"${t}" ${Math.round(v * 100) / 100}`).join(", ");
}

/** The text as shown, in the style's case. Small capitals are the font's doing, not other letters. */
export function casedText(text: string, c: TextCase | undefined): string {
	if (c === "upper") return text.toLocaleUpperCase();
	if (c === "lower") return text.toLocaleLowerCase();
	if (c === "title") return text.replace(/(^|[\s([{"“‘/-])(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase());
	return text;
}

/** The options as CSS declarations, for code and the text editor. `lineHeight` is in px. */
export function textOptionsCss(s: TextStyle, lineHeight: number, height: number): string[] {
	const px = (v: number) => `${Math.round(v * 100) / 100}px`;
	const css: string[] = [];
	if (s.italic) css.push("font-style: italic;");
	if (s.case === "small-caps") css.push("font-variant-caps: small-caps;");
	else if (s.case) css.push(`text-transform: ${{ upper: "uppercase", lower: "lowercase", title: "capitalize" }[s.case]};`);
	if (s.decoration) css.push(`text-decoration: ${s.decoration === "underline" ? "underline" : "line-through"};`);
	if (s.balance) css.push("text-wrap: balance;");
	if (s.trim) css.push("text-box: trim-both cap alphabetic;");
	const f = featureCss(s);
	if (f) css.push(`font-feature-settings: ${f};`);
	const a = axesCss(s);
	if (a) css.push(`font-variation-settings: ${a};`);
	if (s.maxLines !== undefined) css.push("display: -webkit-box;", "-webkit-box-orient: vertical;", `-webkit-line-clamp: ${s.maxLines > 0 ? s.maxLines : Math.max(1, Math.floor(height / lineHeight + 0.01))};`, "overflow: hidden;");
	else if (s.valign) css.push(`align-content: ${s.valign === "middle" ? "center" : "end"};`);
	if (s.paragraphIndent && !s.list) css.push(`text-indent: ${px(s.paragraphIndent)};`);
	return css;
}
