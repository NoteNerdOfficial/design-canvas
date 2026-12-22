import { Rect } from "./geometry";

export type Edge = "min" | "mid" | "max";

/** A guide line in world space: vertical when axis is "x". */
export interface Guide {
	axis: "x" | "y";
	pos: number;
	from: number;
	to: number;
}

/**
 * A distance drawn on the canvas with its length: a horizontal span from x
 * `from` to `to` at height `at` when axis is "x", vertical when "y".
 */
export interface Measure {
	axis: "x" | "y";
	from: number;
	to: number;
	at: number;
	/** A dashed line across the axis at `pos`, reaching a box the span does not touch. */
	reach?: { pos: number; from: number; to: number };
}

export interface SnapResult {
	dx: number;
	dy: number;
	guides: Guide[];
	/** Equal gaps the box snapped to, when spacing snapping won. */
	measures: Measure[];
}

export interface SnapOptions {
	/** Which edges of the moving box may snap on each axis; empty means no snapping. */
	x: Edge[];
	y: Edge[];
	/** Also snap to equal gaps between neighbours (moving only). */
	spacing?: boolean;
}

const ALL: Edge[] = ["min", "mid", "max"];
export const MOVE_SNAP: SnapOptions = { x: ALL, y: ALL, spacing: true };

function edgeValue(r: Rect, axis: "x" | "y", e: Edge): number {
	const start = axis === "x" ? r.x : r.y;
	const size = axis === "x" ? r.width : r.height;
	return e === "min" ? start : e === "mid" ? start + size / 2 : start + size;
}

function bestDelta(moving: Rect, targets: Rect[], axis: "x" | "y", edges: Edge[], threshold: number): number | null {
	let best: number | null = null;
	for (const e of edges) {
		const v = edgeValue(moving, axis, e);
		for (const t of targets) {
			for (const te of ALL) {
				const d = edgeValue(t, axis, te) - v;
				if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
			}
		}
	}
	return best;
}

function guidesFor(moving: Rect, targets: Rect[], axis: "x" | "y", edges: Edge[]): Guide[] {
	const out = new Map<number, Guide>();
	const perp = axis === "x" ? "y" : "x";
	for (const e of edges) {
		const v = edgeValue(moving, axis, e);
		for (const t of targets) {
			for (const te of ALL) {
				if (Math.abs(edgeValue(t, axis, te) - v) > 0.01) continue;
				const from = Math.min(edgeValue(moving, perp, "min"), edgeValue(t, perp, "min"));
				const to = Math.max(edgeValue(moving, perp, "max"), edgeValue(t, perp, "max"));
				const key = Math.round(v * 100);
				const g = out.get(key);
				if (g) {
					g.from = Math.min(g.from, from);
					g.to = Math.max(g.to, to);
				} else {
					out.set(key, { axis, pos: v, from, to });
				}
			}
		}
	}
	return [...out.values()];
}

// ------------------------------------------------------------ spacing

type Span = [number, number];

function along(r: Rect, axis: "x" | "y"): Span {
	return axis === "x" ? [r.x, r.x + r.width] : [r.y, r.y + r.height];
}

function across(r: Rect, axis: "x" | "y"): Span {
	return along(r, axis === "x" ? "y" : "x");
}

function overlap(a: Span, b: Span): Span | null {
	const lo = Math.max(a[0], b[0]);
	const hi = Math.min(a[1], b[1]);
	return hi > lo ? [lo, hi] : null;
}

function contains(outer: Rect, inner: Rect): boolean {
	return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/** One side of a gap: a target box, or the moving box (filled in once it has snapped). */
type Side = Rect | "self";
interface SpacingCandidate {
	d: number;
	gaps: [Side, Side][];
}

/** Targets in line with the moving box on an axis, ordered along it. */
function rowOf(moving: Rect, targets: Rect[], axis: "x" | "y"): Rect[] {
	const m = across(moving, axis);
	return targets.filter((t) => overlap(across(t, axis), m) && !contains(t, moving)).sort((a, b) => along(a, axis)[0] - along(b, axis)[0]);
}

function spacingCandidates(moving: Rect, targets: Rect[], axis: "x" | "y"): SpacingCandidate[] {
	const row = rowOf(moving, targets, axis);
	const [m0, m1] = along(moving, axis);
	const size = m1 - m0;
	const centre = (m0 + m1) / 2;
	// Gaps that already exist between neighbours in the row.
	const gaps: { a: Rect; b: Rect; g: number }[] = [];
	for (let i = 0; i + 1 < row.length; i++) {
		const g = along(row[i + 1], axis)[0] - along(row[i], axis)[1];
		if (g >= 0) gaps.push({ a: row[i], b: row[i + 1], g });
	}
	let left: Rect | null = null;
	let right: Rect | null = null;
	for (const t of row) {
		const [t0, t1] = along(t, axis);
		if (t1 <= centre && (!left || t1 > along(left, axis)[1])) left = t;
		if (t0 >= centre && (!right || t0 < along(right, axis)[0])) right = t;
	}
	const out: SpacingCandidate[] = [];
	if (left && right) {
		const pos = (along(left, axis)[1] + along(right, axis)[0] - size) / 2;
		if (pos >= along(left, axis)[1]) out.push({ d: pos - m0, gaps: [[left, "self"], ["self", right]] });
	}
	for (const gap of gaps) {
		// The gap the box sits inside is the one being split, not a gap to copy.
		if (gap.a === left && gap.b === right) continue;
		if (left) out.push({ d: along(left, axis)[1] + gap.g - m0, gaps: [[left, "self"], [gap.a, gap.b]] });
		if (right) out.push({ d: along(right, axis)[0] - gap.g - size - m0, gaps: [["self", right], [gap.a, gap.b]] });
	}
	return out;
}

/** The span between two boxes on an axis, drawn through the middle of where they line up. */
function gapMeasure(a: Rect, b: Rect, axis: "x" | "y"): Measure {
	const o = overlap(across(a, axis), across(b, axis));
	const at = o ? (o[0] + o[1]) / 2 : (across(a, axis)[0] + across(a, axis)[1]) / 2;
	return { axis, from: along(a, axis)[1], to: along(b, axis)[0], at };
}

function bestSpacing(moving: Rect, targets: Rect[], axis: "x" | "y", threshold: number): SpacingCandidate | null {
	let best: SpacingCandidate | null = null;
	for (const c of spacingCandidates(moving, targets, axis)) {
		if (Math.abs(c.d) <= threshold && (!best || Math.abs(c.d) < Math.abs(best.d))) best = c;
	}
	return best;
}

/**
 * Finds the smallest shift that lines up an edge or centre of the moving box
 * with an edge or centre of a target, or makes a gap equal to its neighbours'
 * gaps, on each axis independently.
 */
export function snapRect(moving: Rect, targets: Rect[], threshold: number, opts: SnapOptions = MOVE_SNAP): SnapResult {
	const pick = (axis: "x" | "y", edges: Edge[]) => {
		if (!edges.length) return { d: 0, spacing: null };
		const edge = bestDelta(moving, targets, axis, edges, threshold);
		const spacing = opts.spacing ? bestSpacing(moving, targets, axis, threshold) : null;
		if (spacing && (edge === null || Math.abs(spacing.d) <= Math.abs(edge) + 0.01)) return { d: spacing.d, spacing };
		return { d: edge ?? 0, spacing: null };
	};
	const px = pick("x", opts.x);
	const py = pick("y", opts.y);
	const snapped = { ...moving, x: moving.x + px.d, y: moving.y + py.d };
	const guides = [
		...(opts.x.length ? guidesFor(snapped, targets, "x", opts.x) : []),
		...(opts.y.length ? guidesFor(snapped, targets, "y", opts.y) : []),
	];
	const measures: Measure[] = [];
	for (const [axis, p] of [["x", px], ["y", py]] as const) {
		if (!p.spacing) continue;
		for (const [a, b] of p.spacing.gaps) measures.push(gapMeasure(a === "self" ? snapped : a, b === "self" ? snapped : b, axis));
	}
	return { dx: px.d, dy: py.d, guides, measures };
}

/**
 * Distances from one box to another: to each inner edge when the other box
 * contains it, otherwise the gaps between them on each axis.
 */
export function measureBetween(s: Rect, t: Rect): Measure[] {
	const out: Measure[] = [];
	const sx = along(s, "x");
	const sy = along(s, "y");
	const tx = along(t, "x");
	const ty = along(t, "y");
	if (contains(t, s)) {
		const cy = (sy[0] + sy[1]) / 2;
		const cx = (sx[0] + sx[1]) / 2;
		if (sx[0] > tx[0]) out.push({ axis: "x", from: tx[0], to: sx[0], at: cy });
		if (tx[1] > sx[1]) out.push({ axis: "x", from: sx[1], to: tx[1], at: cy });
		if (sy[0] > ty[0]) out.push({ axis: "y", from: ty[0], to: sy[0], at: cx });
		if (ty[1] > sy[1]) out.push({ axis: "y", from: sy[1], to: ty[1], at: cx });
		return out;
	}
	if (contains(s, t)) return measureBetween(t, s);
	for (const axis of ["x", "y"] as const) {
		const [a0, a1] = along(s, axis);
		const [b0, b1] = along(t, axis);
		let from: number, to: number;
		if (a1 <= b0) [from, to] = [a1, b0];
		else if (b1 <= a0) [from, to] = [b1, a0];
		else continue;
		const sa = across(s, axis);
		const ta = across(t, axis);
		const o = overlap(sa, ta);
		const at = o ? (o[0] + o[1]) / 2 : (sa[0] + sa[1]) / 2;
		const m: Measure = { axis, from, to, at };
		if (!o) {
			// The span runs at the selection's middle; a dashed line reaches the other box.
			const pos = from === a1 ? b0 : b1;
			m.reach = { pos, from: at, to: ta[0] > at ? ta[0] : ta[1] };
		}
		out.push(m);
	}
	return out;
}

/** Guides for a box already in its final place, with no shift. */
export function matchingGuides(r: Rect, targets: Rect[], opts: SnapOptions = MOVE_SNAP): Guide[] {
	return [...guidesFor(r, targets, "x", opts.x), ...guidesFor(r, targets, "y", opts.y)];
}
