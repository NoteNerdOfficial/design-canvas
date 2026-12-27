import type { Point } from "./geometry";
import { GradientHandles, GradientKind, GradientPaint, GradientStop, Paint, ShaderPaint } from "./types";

export function sortedStops(stops: GradientStop[]): GradientStop[] {
	return [...stops].sort((a, b) => a.offset - b.offset);
}

export function defaultGradient(kind: GradientKind = "linear", from = "#7c5cff", to = "#22d3ee"): GradientPaint {
	return {
		type: "gradient",
		kind,
		stops: [
			{ offset: 0, color: from, opacity: 1 },
			{ offset: 1, color: to, opacity: 1 },
		],
		angle: kind === "linear" ? 135 : 0,
		opacity: 1,
		visible: true,
	};
}

/**
 * Where a linear gradient starts and ends in a w × h box: it runs through the
 * centre at the angle (0 up, 90 right) and reaches the far corners, so 0 and 1
 * land exactly on the box's corners or edges.
 */
export function linearEnds(angle: number, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } {
	const a = (angle * Math.PI) / 180;
	const dx = Math.sin(a);
	const dy = -Math.cos(a);
	const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
	const cx = w / 2;
	const cy = h / 2;
	return { x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half };
}

/** A gradient's points in a layer's own units. */
export interface GradientPoints {
	start: Point;
	end: Point;
	side: Point;
}

/** The point at a right angle to start → end, clockwise, k times as far. */
function beside(start: Point, end: Point, k = 1): Point {
	return { x: start.x - (end.y - start.y) * k, y: start.y + (end.x - start.x) * k };
}

/** Where a gradient's points are in a w × h box: its own, or the ones that fit the box. */
export function gradientPoints(g: GradientPaint, w: number, h: number): GradientPoints {
	if (!g.handles) {
		if (g.kind === "radial") return { start: { x: w / 2, y: h / 2 }, end: { x: w, y: h / 2 }, side: { x: w / 2, y: h } };
		if (g.kind === "angular") {
			const a = (g.angle * Math.PI) / 180;
			const r = Math.max(0.01, Math.min(w, h) / 2);
			const start = { x: w / 2, y: h / 2 };
			const end = { x: start.x + Math.sin(a) * r, y: start.y - Math.cos(a) * r };
			return { start, end, side: beside(start, end) };
		}
		const e = linearEnds(g.angle, w, h);
		const start = { x: e.x0, y: e.y0 };
		const end = { x: e.x1, y: e.y1 };
		return { start, end, side: beside(start, end) };
	}
	const at = (p: Point): Point => ({ x: p.x * w, y: p.y * h });
	const start = at(g.handles.start);
	let end = at(g.handles.end);
	if (Math.hypot(end.x - start.x, end.y - start.y) < 0.01) end = { x: start.x + 0.01, y: start.y };
	let side = g.handles.side ? at(g.handles.side) : beside(start, end);
	// A flat ellipse can't be drawn: it keeps a sliver of width.
	const len = Math.hypot(end.x - start.x, end.y - start.y);
	const across = ((end.x - start.x) * (side.y - start.y) - (end.y - start.y) * (side.x - start.x)) / len;
	if (Math.abs(across) < 0.01) side = beside(start, end, 0.01 / len);
	return { start, end, side };
}

/** The direction from one point to another in a gradient's degrees: 0 up, 90 right. */
export function directionOf(from: Point, to: Point): number {
	const deg = (Math.atan2(to.x - from.x, -(to.y - from.y)) * 180) / Math.PI;
	return Math.round((((deg % 360) + 360) % 360) * 10) / 10;
}

/** Puts a gradient's points where they are given, in the layer's units. The angle follows, for what reads only that. */
export function placeGradient(g: GradientPaint, p: GradientPoints, w: number, h: number): void {
	const r = (v: number) => Math.round(v * 10000) / 10000 + 0; // + 0 turns -0 into 0
	const frac = (q: Point): Point => ({ x: r(q.x / Math.max(w, 0.01)), y: r(q.y / Math.max(h, 0.01)) });
	g.handles = { start: frac(p.start), end: frac(p.end), ...(g.kind === "linear" ? {} : { side: frac(p.side) }) };
	if (g.kind !== "radial") g.angle = directionOf(p.start, p.end);
}

/** Turns a gradient to an angle: about its middle when linear, about its centre otherwise. */
export function turnGradient(g: GradientPaint, angle: number, w: number, h: number): void {
	const to = ((angle % 360) + 360) % 360;
	if (!g.handles) {
		g.angle = to;
		return;
	}
	const p = gradientPoints(g, w, h);
	const c = g.kind === "linear" ? { x: (p.start.x + p.end.x) / 2, y: (p.start.y + p.end.y) / 2 } : p.start;
	const a = ((to - directionOf(p.start, p.end)) * Math.PI) / 180;
	const turn = (q: Point): Point => ({ x: c.x + (q.x - c.x) * Math.cos(a) - (q.y - c.y) * Math.sin(a), y: c.y + (q.x - c.x) * Math.sin(a) + (q.y - c.y) * Math.cos(a) });
	placeGradient(g, { start: turn(p.start), end: turn(p.end), side: turn(p.side) }, w, h);
	g.angle = to;
}

/** The colour a gradient has at an offset. */
export function colorAt(stops: GradientStop[], t: number): { color: string; opacity: number } {
	const list = sortedStops(stops);
	const next = list.findIndex((s) => s.offset >= t);
	if (next === 0) return { color: list[0].color, opacity: list[0].opacity };
	if (next < 0) return { color: list[list.length - 1].color, opacity: list[list.length - 1].opacity };
	const a = list[next - 1];
	const b = list[next];
	const k = b.offset > a.offset ? (t - a.offset) / (b.offset - a.offset) : 1;
	const [ca, cb] = [hexRgb(a.color), hexRgb(b.color)];
	const color = `#${ca.map((v, i) => Math.round(v + (cb[i] - v) * k).toString(16).padStart(2, "0")).join("")}`;
	return { color, opacity: Math.round((a.opacity + (b.opacity - a.opacity) * k) * 1000) / 1000 };
}

function hexRgb(hex: string): [number, number, number] {
	const h = hex.replace("#", "");
	const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
	const n = parseInt(full, 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function cssColor(hex: string, alpha: number): string {
	if (alpha >= 1) return hex;
	const [r, g, b] = hexRgb(hex);
	return `rgba(${r}, ${g}, ${b}, ${Math.round(Math.max(0, alpha) * 1000) / 1000})`;
}

function pct(v: number): string {
	return `${Math.round(v * 1000) / 10}%`;
}

/** A gradient that was moved or stretched, as CSS for a box of this size. */
function placedCss(g: GradientPaint, w: number, h: number): string {
	const p = gradientPoints(g, w, h);
	const list = (stops: GradientStop[], at: (offset: number) => number = (o) => o) => stops.map((s) => `${cssColor(s.color, s.opacity * g.opacity)} ${pct(at(s.offset))}`).join(", ");
	const stops = sortedStops(g.stops);
	const u = { x: p.end.x - p.start.x, y: p.end.y - p.start.y };
	const v = { x: p.side.x - p.start.x, y: p.side.y - p.start.y };
	const centre = `${pct(p.start.x / w)} ${pct(p.start.y / h)}`;
	if (g.kind === "linear") {
		// CSS runs its line through the centre, corner to corner: find where the two ends fall on that line.
		const angle = directionOf(p.start, p.end);
		const e = linearEnds(angle, w, h);
		const d = { x: e.x1 - e.x0, y: e.y1 - e.y0 };
		const on = (q: Point) => ((q.x - e.x0) * d.x + (q.y - e.y0) * d.y) / (d.x * d.x + d.y * d.y || 1);
		const [a, b] = [on(p.start), on(p.end)];
		return `linear-gradient(${angle}deg, ${list(stops, (o) => a + (b - a) * o)})`;
	}
	if (g.kind === "radial") {
		// CSS ellipses can't be turned, so a turned one becomes the upright one around it.
		return `radial-gradient(${pct(Math.hypot(u.x, v.x) / w)} ${pct(Math.hypot(u.y, v.y) / h)} at ${centre}, ${list(stops)})`;
	}
	// CSS sweeps evenly, so a stretched sweep has its stops moved, with some in between to follow the curve.
	const lu = Math.hypot(u.x, u.y);
	const lv = Math.hypot(v.x, v.y);
	const even = Math.abs(lu - lv) < lu * 0.01 && Math.abs(u.x * v.x + u.y * v.y) < lu * lv * 0.01;
	const from = `from ${directionOf(p.start, p.end)}deg at ${centre}`;
	if (even) return `conic-gradient(${from}, ${list(stops)})`;
	const turn = (o: number) => {
		if (o <= 0 || o >= 1) return o;
		const a = o * Math.PI * 2;
		const x = u.x * Math.cos(a) + v.x * Math.sin(a);
		const y = u.y * Math.cos(a) + v.y * Math.sin(a);
		const t = (Math.atan2(y, x) - Math.atan2(u.y, u.x)) / (Math.PI * 2);
		return ((t % 1) + 1) % 1;
	};
	const steps = Array.from({ length: 15 }, (_, i) => (i + 1) / 16).filter((o) => o > stops[0].offset && o < stops[stops.length - 1].offset && !stops.some((s) => Math.abs(s.offset - o) < 0.01));
	return `conic-gradient(${from}, ${list(sortedStops([...stops, ...steps.map((offset) => ({ offset, ...colorAt(stops, offset) }))]), turn)})`;
}

/** The gradient as a CSS image, such as linear-gradient(135deg, …). One that was moved or stretched needs the size of its box. */
export function gradientCss(g: GradientPaint, box: { width: number; height: number } = { width: 1, height: 1 }): string {
	if (g.handles) return placedCss(g, Math.max(box.width, 0.01), Math.max(box.height, 0.01));
	const stops = sortedStops(g.stops).map((s) => `${cssColor(s.color, s.opacity * g.opacity)} ${pct(s.offset)}`).join(", ");
	if (g.kind === "radial") return `radial-gradient(closest-side, ${stops})`;
	if (g.kind === "angular") return `conic-gradient(from ${Math.round(g.angle)}deg, ${stops})`;
	return `linear-gradient(${Math.round(g.angle)}deg, ${stops})`;
}

/** The colour halfway along a gradient, for places that need one colour (an icon, a text caret). */
export function representativeColor(p: Paint): string | null {
	if (p.type === "solid") return p.color;
	if (p.type === "gradient") return sortedStops(p.stops)[0]?.color ?? null;
	if (p.type === "shader") return p.colors[0] ?? null;
	return null;
}

/** A CSS stand-in for a shader: its colours as a soft gradient. */
export function shaderFallbackCss(s: ShaderPaint): string {
	const colors = s.colors.length ? s.colors : ["#7c5cff", "#22d3ee"];
	if (colors.length === 1) return `linear-gradient(${colors[0]}, ${colors[0]})`;
	return `linear-gradient(135deg, ${colors.map((c, i) => `${cssColor(c, s.opacity)} ${pct(i / (colors.length - 1))}`).join(", ")})`;
}

/** Checks the points a gradient is given. */
function parseHandles(value: unknown, at: string): GradientHandles {
	const v = (typeof value === "object" ? value : {}) as Record<string, unknown>;
	const point = (key: string): Point => {
		const p = v[key] as Partial<Point> | undefined;
		if (!p || typeof p.x !== "number" || typeof p.y !== "number" || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error(`${at}.${key}: expected a point in fractions of the layer's box, such as {"x":0.5,"y":0}`);
		return { x: p.x, y: p.y };
	};
	const start = point("start");
	const end = point("end");
	if (start.x === end.x && start.y === end.y) throw new Error(`${at}: start and end are the same point`);
	return { start, end, ...(v.side === undefined ? {} : { side: point("side") }) };
}

/** Checks and normalises a gradient an agent or a file gives, or explains what is wrong. */
export function parseGradient(value: Record<string, unknown>, hex: (v: unknown, at: string) => string, at: string): GradientPaint {
	const kind = value.kind ?? "linear";
	if (kind !== "linear" && kind !== "radial" && kind !== "angular") throw new Error(`${at}.kind: expected "linear", "radial" or "angular"`);
	const raw = value.stops;
	if (!Array.isArray(raw) || raw.length < 2) throw new Error(`${at}.stops: expected two or more stops like {"offset":0,"color":"#ff0000"}`);
	const stops = raw.map((s: Record<string, unknown>, i): GradientStop => {
		const offset = typeof s.offset === "number" && Number.isFinite(s.offset) ? Math.max(0, Math.min(1, s.offset)) : i / (raw.length - 1);
		return { offset, color: hex(s.color, `${at}.stops.${i}.color`), opacity: typeof s.opacity === "number" ? Math.max(0, Math.min(1, s.opacity)) : 1 };
	});
	const angle = typeof value.angle === "number" && Number.isFinite(value.angle) ? value.angle : kind === "linear" ? 180 : 0;
	const handles = value.handles === undefined || value.handles === null ? null : parseHandles(value.handles, `${at}.handles`);
	const placed = handles ? { handles } : {};
	return { type: "gradient", kind, stops: sortedStops(stops), angle, ...placed, opacity: typeof value.opacity === "number" ? value.opacity : 1, visible: value.visible !== false };
}
