import { radiiOf } from "./shapes";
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

/** The stroke's own end style, which its dashes have too: as chosen, else from how the ends of an open outline are drawn. */
export function strokeCap(n: DNode, s: Stroke): StrokeCap {
	const both = isOpenOutline(n) && !strokeDash(s) && n.lineStart === n.lineEnd ? n.lineStart : undefined;
	if (both === "none") return "butt";
	if (both === "round" || both === "square") return both;
	if (s.cap) return s.cap;
	if (!isOpenOutline(n)) return "butt";
	const ends = [n.lineStart, n.lineEnd];
	const plain = ends.find((c) => c === "round" || c === "square");
	if (plain) return plain;
	// An arrow's line is round where nothing else was chosen.
	return ends.includes("arrow") && ends.includes(undefined) ? "round" : "butt";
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
	const width = Math.max(...(sideWeights(n, s) ?? [s.width]));
	return (a === "inside" ? 0 : a === "outside" ? width : width / 2) + Math.max(0, s.wobble ?? 0) * 2;
}

// ------------------------------------------------------------------ sides

export type Weights = [number, number, number, number];
export const SIDES = ["top", "right", "bottom", "left"] as const;

/** Layers with four straight sides, which can each have a stroke of their own. */
export const hasSides = (n: Pick<DNode, "type">): boolean => n.type === "frame" || n.type === "rect";

/** The weight of each side, or null when the stroke goes all the way round at one weight. */
export function sideWeights(n: Pick<DNode, "type">, s: Stroke): Weights | null {
	if (!s.widths || !hasSides(n) || s.widths.every((w) => w === s.width)) return null;
	return s.widths.map((w) => Math.max(0, w || 0)) as Weights;
}

/** Gives a stroke its sides' weights. Width stays the heaviest, so a side switched off can come back at it. */
export function setSideWeights(s: Stroke, w: Weights): void {
	const most = Math.max(...w);
	if (most > 0) s.width = most;
	if (w.every((v) => v === s.width)) delete s.widths;
	else s.widths = w;
}

/** The stroke's weight in words: "1px", "1px bottom", or each side's in CSS order when they differ. */
export function weightText(n: Pick<DNode, "type">, s: Stroke, unit = "px"): string {
	const f = (v: number) => `${Math.round(v * 100) / 100}${unit}`;
	const w = sideWeights(n, s);
	if (!w) return f(s.width);
	const on = SIDES.filter((_, i) => w[i] > 0);
	if (!on.length) return `${f(0)} no sides`;
	return new Set(w.filter((v) => v > 0)).size === 1 ? `${f(Math.max(...w))} ${on.join(", ")}` : w.map((v) => (v ? f(v) : "0")).join(" ");
}

const r2 = (v: number) => `${Math.round(v * 100) / 100}`;

/** A rectangle whose corners each have a radius across and a radius down, as path data. */
function ellipticRect(x0: number, y0: number, x1: number, y1: number, radii: [number, number][]): string {
	const [tl, tr, br, bl] = radii.map(([x, y]) => (x > 0 && y > 0 ? [x, y] : [0, 0]));
	const arc = ([rx, ry]: number[], x: number, y: number) => (rx ? ` A${r2(rx)} ${r2(ry)} 0 0 1 ${r2(x)} ${r2(y)}` : "");
	return `M${r2(x0 + tl[0])} ${r2(y0)} L${r2(x1 - tr[0])} ${r2(y0)}${arc(tr, x1, y0 + tr[1])} L${r2(x1)} ${r2(y1 - br[1])}${arc(br, x1 - br[0], y1)} L${r2(x0 + bl[0])} ${r2(y1)}${arc(bl, x0, y1 - bl[1])} L${r2(x0)} ${r2(y0 + tl[1])}${arc(tl, x0 + tl[0], y0)} Z`;
}

/**
 * The area a stroke with its own sides covers, as path data to fill with the
 * even-odd rule: the band between two rounded rectangles, so a side runs out
 * smoothly round a rounded corner into one without a stroke.
 */
export function sideRing(n: DNode, s: Stroke, w: Weights): string {
	const align = strokeAlign(n, s);
	const share = align === "outside" ? 1 : align === "center" ? 0.5 : 0;
	const out = w.map((v) => v * share);
	const inn = w.map((v) => v * (1 - share));
	const radii = radiiOf(n);
	// The two sides that meet at each corner: the one running down it, then the one running across.
	const at: [number, number][] = [[3, 0], [1, 0], [1, 2], [3, 2]];
	const outer = ellipticRect(-out[3], -out[0], n.width + out[1], n.height + out[2], radii.map((r, i): [number, number] => (r ? [r + out[at[i][0]], r + out[at[i][1]]] : [0, 0])));
	const [x0, y0, x1, y1] = [inn[3], inn[0], n.width - inn[1], n.height - inn[2]];
	if (x1 <= x0 || y1 <= y0) return outer;
	return `${outer} ${ellipticRect(x0, y0, x1, y1, radii.map((r, i): [number, number] => [r - inn[at[i][0]], r - inn[at[i][1]]]))}`;
}

/** The lines to draw dashes along, one for each weight: neighbouring sides of the same weight run on into each other. */
export function sideLines(n: DNode, w: Weights): { width: number; d: string }[] {
	const [W, H] = [n.width, n.height];
	const r = radiiOf(n);
	const corners = [[0, 0], [W, 0], [W, H], [0, H]];
	const along = [[1, 0], [0, 1], [-1, 0], [0, -1]];
	// Side i starts at corner i, just past its rounding, and ends just before the next corner's.
	const from = (i: number) => [corners[i][0] + along[i][0] * r[i], corners[i][1] + along[i][1] * r[i]];
	const to = (i: number) => {
		const c = (i + 1) % 4;
		return [corners[c][0] - along[i][0] * r[c], corners[c][1] - along[i][1] * r[c]];
	};
	const p = ([x, y]: number[]) => `${r2(x)} ${r2(y)}`;
	const round = (c: number) => (r[c] ? ` A${r2(r[c])} ${r2(r[c])} 0 0 1 ${p(from(c))}` : "");
	return [...new Set(w.filter((v) => v > 0))].map((width) => {
		const on = w.map((v) => v === width);
		const all = on.every(Boolean);
		const starts = all ? [0] : [0, 1, 2, 3].filter((i) => on[i] && !on[(i + 3) % 4]);
		const d = starts.map((first) => {
			let path = `M${p(to((first + 3) % 4))}${round(first)}`;
			for (let k = 0; k < 4 && on[(first + k) % 4]; k++) {
				const i = (first + k) % 4;
				path += ` L${p(to(i))}`;
				if (!all || k < 3) path += round((i + 1) % 4);
			}
			return all ? `${path} Z` : path;
		});
		return { width, d: d.join(" ") };
	});
}
