import { Rect } from "./geometry";

export type Edge = "min" | "mid" | "max";

/** A guide line in world space: vertical when axis is "x". */
export interface Guide {
	axis: "x" | "y";
	pos: number;
	from: number;
	to: number;
}

export interface SnapResult {
	dx: number;
	dy: number;
	guides: Guide[];
}

export interface SnapOptions {
	/** Which edges of the moving box may snap on each axis; empty means no snapping. */
	x: Edge[];
	y: Edge[];
}

const ALL: Edge[] = ["min", "mid", "max"];
export const MOVE_SNAP: SnapOptions = { x: ALL, y: ALL };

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

/**
 * Finds the smallest shift that lines up an edge or centre of the moving box
 * with an edge or centre of a target, on each axis independently.
 */
export function snapRect(moving: Rect, targets: Rect[], threshold: number, opts: SnapOptions = MOVE_SNAP): SnapResult {
	const dx = opts.x.length ? bestDelta(moving, targets, "x", opts.x, threshold) ?? 0 : 0;
	const dy = opts.y.length ? bestDelta(moving, targets, "y", opts.y, threshold) ?? 0 : 0;
	const snapped = { ...moving, x: moving.x + dx, y: moving.y + dy };
	const guides = [
		...(opts.x.length ? guidesFor(snapped, targets, "x", opts.x) : []),
		...(opts.y.length ? guidesFor(snapped, targets, "y", opts.y) : []),
	];
	return { dx, dy, guides };
}

/** Guides for a box already in its final place, with no shift. */
export function matchingGuides(r: Rect, targets: Rect[], opts: SnapOptions = MOVE_SNAP): Guide[] {
	return [...guidesFor(r, targets, "x", opts.x), ...guidesFor(r, targets, "y", opts.y)];
}
