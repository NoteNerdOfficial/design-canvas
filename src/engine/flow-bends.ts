import type { Point, Rect } from "./geometry";
import { NORMAL, STUB, crosses, elbow, lengthOf, sidePoint, tidy } from "./flow-route";
import type { Join, JoinBends, JoinSide, PathPoint } from "./types";

/**
 * Elbows bent by hand. Their runs are level and upright in turn, so one number
 * each says where they are: a chain. Its first and last are the ends' own.
 */

const near = (a: number, b: number, by = 0.01) => Math.abs(a - b) < by;
const isLevel = (side: JoinSide) => NORMAL[side].x !== 0;

/** Whether a run of a chain is level. */
export const levelRun = (from: JoinSide, i: number): boolean => isLevel(from) === (i % 2 === 0);

/** What an end asks of the runs: where it is along its own run and across it, which way is out, and its layer's edges beside that run. */
interface End {
	along: number;
	across: number;
	sign: number;
	least: number;
	most: number;
}

export function endOf(r: Rect, side: JoinSide): End {
	const p = sidePoint(r, side);
	const n = NORMAL[side];
	return isLevel(side) ? { along: p.x, across: p.y, sign: n.x, least: r.y, most: r.y + r.height } : { along: p.y, across: p.x, sign: n.y, least: r.x, most: r.x + r.width };
}

function cornersOf(chain: number[], from: JoinSide, s: Point, e: Point): Point[] {
	const out = [s];
	for (let i = 1; i < chain.length; i++) out.push(levelRun(from, i - 1) ? { x: chain[i], y: chain[i - 1] } : { x: chain[i - 1], y: chain[i] });
	return tidy([...out, e]);
}

/** The corners of a path drawn with rounded ones. */
export function sharpCorners(points: PathPoint[]): Point[] {
	const out: Point[] = [];
	for (let i = 0; i < points.length; i++) {
		const p = points[i];
		const q = points[i + 1];
		if (p.out && q) {
			out.push(Math.abs(p.out.x) > Math.abs(p.out.y) ? { x: q.x, y: p.y } : { x: p.x, y: q.y });
			i++;
		} else out.push({ x: p.x, y: p.y });
	}
	return out;
}

/** A line's corners as a chain, with the sides it leaves and arrives at. None when it isn't made of level and upright runs. */
export function chainOf(corners: Point[]): { chain: number[]; from: JoinSide; to: JoinSide } | null {
	const chain: number[] = [];
	const sides: JoinSide[] = [];
	for (let i = 1; i < corners.length; i++) {
		const [p, q] = [corners[i - 1], corners[i]];
		const level = near(p.y, q.y, 0.05);
		if (!level && !near(p.x, q.x, 0.05)) return null;
		const side: JoinSide = level ? (q.x >= p.x ? "right" : "left") : q.y >= p.y ? "bottom" : "top";
		// Doubling back on itself: a run of no length turns it round.
		if (sides.length && isLevel(sides[sides.length - 1]) === level) chain.push(level ? p.x : p.y);
		chain.push(level ? p.y : p.x);
		sides.push(side);
	}
	if (!chain.length) return null;
	const [p, e] = [corners[0], corners[corners.length - 1]];
	// A straight one is two runs in line, with one of no length between them.
	if (chain.length === 1) chain.push(isLevel(sides[0]) ? (p.x + e.x) / 2 : (p.y + e.y) / 2, chain[0]);
	const back: Record<JoinSide, JoinSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };
	return { chain, from: sides[0], to: back[sides[sides.length - 1]] };
}

/** How short the straight part at an end can get before the line is led round again. */
const LEAST = 6;

/**
 * The line through hand-made bends, between where its layers are now. The
 * bends stay where they were put; only when a layer has moved so that the
 * line would leave or arrive backwards do the runs beside it give way.
 */
export function bentRoute(a: Rect, b: Rect, bends: JoinBends): Point[] {
	const { from, to } = bends;
	const [s, e] = [sidePoint(a, from), sidePoint(b, to)];
	const [S, T] = [endOf(a, from), endOf(b, to)];
	const chain = (runs: number[]) => [S.across, ...runs, T.across];
	const leaves = (runs: number[]) => (chain(runs)[1] - S.along) * S.sign >= LEAST;
	const arrives = (runs: number[]) => (chain(runs)[runs.length] - T.along) * T.sign >= LEAST;
	const corners = (runs: number[]) => cornersOf(chain(runs), from, s, e);
	if (leaves(bends.runs) && arrives(bends.runs)) return corners(bends.runs);
	type Way = { runs: number[]; cost: number };
	// Seen from its end: run on a little first, go round the layer, or leave the nearest bend out.
	const give = ({ runs, cost }: Way, end: End): Way[] => {
		const stub = end.along + end.sign * STUB;
		return [
			...(runs.length ? [{ runs: [stub, ...runs.slice(1)], cost }] : []),
			{ runs: [stub, end.least - STUB, ...runs], cost },
			{ runs: [stub, end.most + STUB, ...runs], cost },
			...(runs.length > 1 ? [{ runs: runs.slice(2), cost: cost + 400 }] : []),
		];
	};
	const flip = (w: Way): Way => ({ ...w, runs: [...w.runs].reverse() });
	const starts = leaves(bends.runs) ? [{ runs: bends.runs, cost: 0 }] : give({ runs: bends.runs, cost: 0 }, S);
	const ways = starts.flatMap((w) => (arrives(w.runs) ? [w] : give(flip(w), T).map(flip))).filter((w) => leaves(w.runs) && arrives(w.runs));
	const costOf = (pts: Point[]) => {
		let cost = lengthOf(pts) + pts.length * 30;
		for (let i = 1; i < pts.length; i++) for (const r of [a, b]) if (crosses(pts[i - 1], pts[i], r)) cost += 4000;
		return cost;
	};
	// Its own way without any bends comes last.
	let best = elbow(a, from, b, to);
	let least = costOf(best) + 3000;
	for (const w of ways) {
		const pts = corners(w.runs);
		const cost = costOf(pts) + w.cost;
		if (cost < least) [best, least] = [pts, cost];
	}
	return best;
}

/** A chain without runs of no length, which join the two beside them into one. */
export function pruned(chain: number[]): number[] {
	const c = [...chain];
	for (let i = 0; i + 2 < c.length && c.length > 3; i++) {
		if (!near(c[i], c[i + 2], 0.5)) continue;
		// An end's own run keeps its place, so the one beside it goes.
		c.splice(i + 2 === c.length - 1 ? i : i + 1, 2);
		i = -1;
	}
	return c;
}

/** A chain ready for one of its runs to be pulled: an end's own can't leave its layer, so it gets a bend beside it. */
export function holdRun(corners: Point[], chain: number[], i: number, S: End, T: End): { chain: number[]; run: number } {
	const c = [...chain];
	const last = c.length - 1;
	const stub = (k: number) => {
		const [p, q] = [corners[k], corners[k + 1]];
		return p && q ? Math.min(STUB, Math.hypot(q.x - p.x, q.y - p.y) / 2) : STUB;
	};
	if (corners.length === 2) return { chain: [c[0], S.along + S.sign * stub(0), c[0], T.along + T.sign * stub(0), c[last]], run: 2 };
	if (i === 0) {
		c.splice(1, 0, S.along + S.sign * stub(0), c[0]);
		return { chain: c, run: 2 };
	}
	if (i === last) c.splice(i, 0, c[i], T.along + T.sign * stub(corners.length - 2));
	return { chain: c, run: i };
}

/** A run cut in two at a place along it, so that one half can be pulled. */
export function splitRun(chain: number[], i: number, at: number): number[] {
	return [...chain.slice(0, i), chain[i], at, chain[i], ...chain.slice(i + 1)];
}

/** A chain with a run taken out; none when that would leave nothing between the ends. */
export function withoutRun(chain: number[], i: number): number[] | null {
	const last = chain.length - 1;
	if (chain.length < 4 || i <= 0 || i >= last) return null;
	const c = [...chain];
	c.splice(i + 1 < last ? i : i - 1, 2);
	return pruned(c);
}

/** A connector without anything set by hand about where it runs. */
export const unbent = (j: Join): Join => ({ ...j, bend: undefined, bends: undefined, via: undefined, ends: undefined });

/** A connector that runs the other way along the same line. */
export function reversed(j: Join): Join {
	return {
		...j,
		from: j.to,
		to: j.from,
		fromSide: j.toSide,
		toSide: j.fromSide,
		...(j.bends ? { bends: { from: j.bends.to, to: j.bends.from, runs: [...j.bends.runs].reverse() } } : {}),
		...(j.via ? { via: [...j.via].reverse() } : {}),
		...(j.ends ? { ends: [j.ends[1], j.ends[0]] } : {}),
	};
}

/** A connector's bends brought along when both its layers moved alike, such as together or as copies. With one of them moved, they stay. */
export function withEnds(j: Join, a: Rect, b: Rect): Join {
	if (!j.bends && !j.via?.length) return j;
	const ends: Join["ends"] = [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
	if (!j.ends) return { ...j, ends };
	const [p, q] = j.ends;
	const by = { x: a.x - p.x, y: a.y - p.y };
	const still = (d: Point) => near(d.x, 0) && near(d.y, 0);
	const other = { x: b.x - q.x, y: b.y - q.y };
	if (still(by) && still(other)) return j;
	if (!near(by.x, other.x) || !near(by.y, other.y)) return { ...j, ends };
	const { bends, via } = j;
	return {
		...j,
		ends,
		// The runs between start with the one after the first, which goes the other way.
		...(bends ? { bends: { ...bends, runs: bends.runs.map((v, i) => v + (levelRun(bends.from, i + 1) ? by.y : by.x)) } } : {}),
		...(via ? { via: via.map((v) => ({ ...v, x: v.x + by.x, y: v.y + by.y })) } : {}),
	};
}

/** The middles of the gaps between boxes that a run can lie in, given how far it reaches, and just outside the outermost. */
export function gapsBetween(boxes: Rect[], axis: "x" | "y", reach: [number, number]): number[] {
	const spans = boxes
		.map((r) => (axis === "x" ? { from: r.x, to: r.x + r.width, a: r.y, b: r.y + r.height } : { from: r.y, to: r.y + r.height, a: r.x, b: r.x + r.width }))
		.filter((r) => r.a < reach[1] && r.b > reach[0])
		.sort((p, q) => p.from - q.from);
	if (!spans.length) return [];
	const out = [spans[0].from - STUB];
	let edge = spans[0].to;
	for (const r of spans) {
		if (r.from - edge > 8) out.push((edge + r.from) / 2);
		edge = Math.max(edge, r.to);
	}
	return [...out, edge + STUB];
}
