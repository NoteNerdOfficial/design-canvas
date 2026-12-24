import type { DNode, Stroke, StrokeAlign, StrokeCap, StrokeJoin } from "./types";

/** Layers whose outline is open or drawn as a line, so a stroke can only be centred on it. */
export function isOpenOutline(n: DNode): boolean {
	return n.type === "line" || (n.type === "path" && !n.closed);
}

/** Where the stroke sits: always centred on open outlines. */
export function strokeAlign(n: DNode, s: Stroke): StrokeAlign {
	return isOpenOutline(n) ? "center" : s.align ?? "center";
}

/** The stroke's corner style, with the defaults each kind of layer had before joins could be chosen. */
export function strokeJoin(n: DNode, s: Stroke): StrokeJoin {
	if (s.join) return s.join;
	return n.type === "line" || n.type === "polygon" || n.type === "path" || n.type === "group" ? "round" : "miter";
}

/** The stroke's end style: round on lines with an arrowhead unless chosen. */
export function strokeCap(n: DNode, s: Stroke): StrokeCap {
	if (s.cap) return s.cap;
	return n.type === "line" && (n.lineStart === "arrow" || n.lineEnd === "arrow") ? "round" : "butt";
}

/** The dash pattern to draw, or null for a solid stroke. Odd lists repeat once so dashes and gaps alternate. */
export function strokeDash(s: Stroke): number[] | null {
	if (!s.style || s.style === "solid") return null;
	const list = (s.dash ?? []).filter((v) => Number.isFinite(v) && v >= 0);
	if (!list.length || list.every((v) => v === 0)) return null;
	if (s.style === "dashed") return [list[0], list[1] ?? list[0]];
	return list.length % 2 ? [...list, ...list] : list;
}

/** The default dash and gap for a stroke of this width. */
export function defaultDash(width: number): number[] {
	const d = Math.max(2, Math.round(width * 4));
	return [d, d];
}

/** Reads a typed dash list such as "4 2" or "4, 2, 1, 2". Null when it holds no usable number. */
export function parseDash(input: string): number[] | null {
	const list = input
		.split(/[\s,]+/)
		.filter(Boolean)
		.map(Number);
	if (!list.length || list.some((v) => !Number.isFinite(v) || v < 0) || list.every((v) => v === 0)) return null;
	return list.slice(0, 16);
}

/** How far a stroke reaches outside the layer's outline. */
export function strokeReach(n: DNode, s: Stroke): number {
	const a = strokeAlign(n, s);
	return a === "inside" ? 0 : a === "outside" ? s.width : s.width / 2;
}
