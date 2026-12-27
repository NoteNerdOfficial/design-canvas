import type { Point } from "./geometry";
import { fittedPoints, flattenPath, tracePath } from "./shapes";
import { isOpenOutline, strokeCap, strokeDash, strokeJoin } from "./stroke";
import type { DNode, LineCap, PathPoint, Stroke, StrokeCap, StrokeJoin } from "./types";

/** Every way a line or open path can end: how the stroke itself stops, then the heads. */
export const LINE_CAPS: LineCap[] = ["none", "round", "square", "arrow", "triangle", "triangle-reversed", "circle", "diamond"];

export type LineSide = "lineStart" | "lineEnd";

/** Whether an end has a head drawn on it, rather than only a way of stopping. */
export const isHead = (c: LineCap): boolean => c !== "none" && c !== "round" && c !== "square";

const plainCap = (c: LineCap): StrokeCap => (c === "round" || c === "square" ? c : "butt");

/** How one end is drawn: as chosen, or as the stroke's own cap has it. */
export function lineEndOf(n: DNode, s: Stroke | undefined, side: LineSide): LineCap {
	const chosen = n[side];
	if (chosen) return chosen;
	const cap = s?.cap ?? (n.lineStart === "arrow" || n.lineEnd === "arrow" ? "round" : "butt");
	return cap === "butt" ? "none" : cap;
}

/** Chooses one end. The other keeps how it looks now, which until then may have come from the stroke's cap. */
export function setLineEnd(n: DNode, side: LineSide, value: LineCap): void {
	const other: LineSide = side === "lineStart" ? "lineEnd" : "lineStart";
	const kept = lineEndOf(n, n.strokes[0], other);
	n[side] = value;
	n[other] = kept;
	// A dashed stroke's cap also shapes its dashes, so a head leaves it alone.
	for (const s of n.strokes) if (!isHead(value) || !strokeDash(s)) delete s.cap;
	if (value === "none" && kept === "none") {
		delete n.lineStart;
		delete n.lineEnd;
	}
}

/** One thing to draw for an open stroke, as path data. */
export type StrokePart = { d: string; paint: "fill" } | { d: string; paint: "stroke"; cap: StrokeCap; join: StrokeJoin; dash: number[] | null };

const f = (v: number) => `${Math.round(v * 1000) / 1000}`;
const at = (p: Point) => `${f(p.x)} ${f(p.y)}`;
const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function pathText(points: PathPoint[]): string {
	let d = "";
	tracePath(
		{
			moveTo: (x, y) => (d += `M${f(x)} ${f(y)}`),
			lineTo: (x, y) => (d += ` L${f(x)} ${f(y)}`),
			bezierCurveTo: (a, b, c, e, x, y) => (d += ` C${f(a)} ${f(b)} ${f(c)} ${f(e)} ${f(x)} ${f(y)}`),
			closePath: () => undefined,
		},
		points,
		false,
	);
	return d;
}

/** The points of a line or path, in the layer's own space. */
const outlineOf = (n: DNode): PathPoint[] => (n.type === "line" ? [{ x: 0, y: 0 }, { x: n.width, y: 0 }] : fittedPoints(n));

const reversed = (points: PathPoint[]): PathPoint[] =>
	[...points].reverse().map((p) => ({ x: p.x, y: p.y, ...(p.out ? { in: p.out } : {}), ...(p.in ? { out: p.in } : {}) }));

/** Cuts a path short so that it stops this far, as the crow flies, from where it ended. */
export function cutShort(points: PathPoint[], distance: number): PathPoint[] {
	const end = points[points.length - 1];
	if (distance <= 0 || points.length < 2) return points;
	for (let i = points.length - 2; i >= 0; i--) {
		const a = points[i];
		const b = points[i + 1];
		const c1 = a.out ? { x: a.x + a.out.x, y: a.y + a.out.y } : a;
		const c2 = b.in ? { x: b.x + b.in.x, y: b.y + b.in.y } : b;
		const curved = !!a.out || !!b.in;
		const split = (t: number) => {
			const [p, q, r] = [mix(a, c1, t), mix(c1, c2, t), mix(c2, b, t)];
			const [u, v] = [mix(p, q, t), mix(q, r, t)];
			return { p, u, m: mix(u, v, t) };
		};
		const point = (t: number) => (curved ? split(t).m : mix(a, b, t));
		// Back from the end of this piece to the first place far enough away, then closer in on it.
		let far = -1;
		for (let k = 23; k >= 0 && far < 0; k--) if (apart(point(k / 24), end) >= distance) far = k / 24;
		if (far < 0) continue;
		let near = far + 1 / 24;
		for (let k = 0; k < 20; k++) {
			const t = (far + near) / 2;
			if (apart(point(t), end) >= distance) far = t;
			else near = t;
		}
		const m = point(far);
		if (!curved) return [...points.slice(0, i + 1), m];
		const s = split(far);
		return [...points.slice(0, i), { ...a, out: { x: s.p.x - a.x, y: s.p.y - a.y } }, { x: m.x, y: m.y, in: { x: s.u.x - m.x, y: s.u.y - m.y } }];
	}
	return [points[0], points[0]];
}

/** How long a head is, from the weight of the line it is on. Two of them always fit. */
const headLength = (weight: number, length: number) => Math.min(Math.max(8, weight * 4), Math.max(4, length / 2));
/** Half a head's width, for its length. */
const SPREAD = 0.6;

const headWeight = (n: DNode) => n.strokes.find((s) => s.visible)?.width ?? 1;

/** How far a layer's heads reach to the side of its line. */
export function headReach(n: DNode): number {
	if (!isOpenOutline(n) || ![n.lineStart, n.lineEnd].some((c) => c && isHead(c))) return 0;
	const w = headWeight(n);
	return Math.max(8, w * 4) * SPREAD + w;
}

const disc = (c: Point, r: number) => `M${at({ x: c.x - r, y: c.y })} A${f(r)} ${f(r)} 0 1 1 ${at({ x: c.x + r, y: c.y })} A${f(r)} ${f(r)} 0 1 1 ${at({ x: c.x - r, y: c.y })} Z`;

/**
 * What to draw for a stroke along a line or open path: the line itself, cut
 * short where a head takes over, and its heads. Null for anything else, and
 * for a line whose ends one stroke can draw as it is.
 */
export function openStroke(n: DNode, s: Stroke): StrokePart[] | null {
	if (!isOpenOutline(n)) return null;
	const ends = { lineStart: lineEndOf(n, s, "lineStart"), lineEnd: lineEndOf(n, s, "lineEnd") };
	const heads = isHead(ends.lineStart) || isHead(ends.lineEnd);
	if (!heads && ends.lineStart === ends.lineEnd) return null;
	let points = outlineOf(n);
	if (points.length < 2) return null;

	const flat = n.type === "line" ? points : flattenPath(points, false);
	const length = flat.reduce((sum, p, i) => (i ? sum + apart(p, flat[i - 1]) : 0), 0);
	const len = headLength(headWeight(n), length);
	const w = s.width;
	const dash = strokeDash(s);
	const join = strokeJoin(n, s);
	// Where an end has a head, the head covers how the line under it stops.
	const plain = [ends.lineStart, ends.lineEnd].filter((c) => !isHead(c)).map(plainCap);
	const wings = s.cap ?? (plain.length ? (plain[0] === "butt" ? "round" : plain[0]) : "round");
	const cap: StrokeCap = dash ? strokeCap(n, s) : plain.length === 2 && plain[0] !== plain[1] ? "butt" : (plain[0] ?? wings);
	// One stroke draws an arrow and its line when both stop the same way.
	const together = !dash && cap === wings;

	const fills: string[] = [];
	const lines: string[] = [];
	const finish = (side: LineSide) => {
		const c = ends[side];
		const tip = points[points.length - 1];
		if (!isHead(c)) {
			if (dash || plainCap(c) === cap) return;
			const from = cutShort(points, Math.max(0.01, w / 2)).pop() as Point;
			const d = apart(from, tip) || 1;
			if (c === "round") fills.push(disc(tip, w / 2));
			else points = [...points, { x: tip.x + ((tip.x - from.x) / d) * (w / 2), y: tip.y + ((tip.y - from.y) / d) * (w / 2) }];
			return;
		}
		const base = cutShort(points, len).pop() as Point;
		const size = apart(base, tip);
		// Too short to have a direction.
		if (size < 0.001) return;
		const u = { x: (tip.x - base.x) / size, y: (tip.y - base.y) / size };
		const spot = (back: number, out: number): Point => ({ x: tip.x - u.x * back - u.y * out, y: tip.y - u.y * back + u.x * out });
		const shape = (...p: Point[]) => fills.push(`M${p.map(at).join(" L")} Z`);
		const half = len * SPREAD;
		let trim = 0;
		switch (c) {
			case "arrow":
				lines.push(`M${at(spot(len, -half))} L${at(tip)} L${at(spot(len, half))}`);
				trim = together ? 0 : w / 2;
				break;
			case "triangle":
				shape(spot(len, -half), tip, spot(len, half));
				trim = len * 0.9;
				break;
			case "triangle-reversed":
				shape(spot(0, -half), spot(len, 0), spot(0, half));
				// The line goes on into the point until the head is as wide as it is.
				trim = Math.max(len / 2, len - w / (2 * SPREAD));
				break;
			case "circle":
				fills.push(disc(spot(len / 2, 0), len / 2));
				trim = len / 2;
				break;
			case "diamond":
				shape(tip, spot(len / 2, -len / 2), spot(len, 0), spot(len / 2, len / 2));
				trim = len / 2;
				break;
		}
		points = cutShort(points, trim);
	};
	finish("lineEnd");
	points = reversed(points);
	finish("lineStart");
	points = reversed(points);

	const body = pathText(points);
	const parts: StrokePart[] = [];
	if (together) parts.push({ d: [body, ...lines].join(" "), paint: "stroke", cap, join, dash });
	else {
		parts.push({ d: body, paint: "stroke", cap, join, dash });
		// Heads stay whole on a dashed line.
		if (lines.length) parts.push({ d: lines.join(" "), paint: "stroke", cap: wings, join, dash: null });
	}
	if (fills.length) parts.push({ d: fills.join(" "), paint: "fill" });
	return parts;
}

/** An open stroke's parts as SVG elements. paint gives the attribute that colours a fill or a stroke. */
export function strokePartsSvg(parts: StrokePart[], width: number, paint: (kind: "fill" | "stroke") => string, end = "/>"): string[] {
	return parts.map((p) =>
		p.paint === "fill"
			? `<path d="${p.d}" ${paint("fill")}${end}`
			: `<path d="${p.d}" fill="none" ${paint("stroke")} stroke-width="${f(width)}"${p.join !== "miter" ? ` stroke-linejoin="${p.join}"` : ""}${p.cap !== "butt" ? ` stroke-linecap="${p.cap}"` : ""}${p.dash ? ` stroke-dasharray="${p.dash.map(f).join(" ")}"` : ""}${end}`,
	);
}
