import type { Point, Rect } from "./geometry";
import { NORMAL, OPPOSITE, SIDES, STUB, crosses, sidePoint, tidy } from "./flow-route";
import type { Join, JoinSide } from "./types";

/**
 * Connectors that find their own way: the cheapest one along the lanes in the
 * middle of the gaps between boxes, where running through a box costs far more
 * than any way round it.
 */

const DIRS: JoinSide[] = ["right", "bottom", "left", "top"];
const TURN = 45;
const THROUGH = 3000;
/** Nearer to a box than this, or over a name, a line reads badly. */
const CLOSE = 8;
/** Beside a box with nothing near it, the lane is this far out. */
const BESIDE = 32;
/** The widest gap whose lane is its middle. */
const GAP = 130;
/** How far around the ends boxes get lanes of their own. */
const REACH = 600;

const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 });
const meets = (a: Rect, b: Rect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** The lanes on both sides of each box, along one axis. */
function lanes(boxes: Rect[], axis: "x" | "y"): number[] {
	const spans = boxes.map((r) => (axis === "x" ? [r.x, r.x + r.width, r.y, r.y + r.height] : [r.y, r.y + r.height, r.x, r.x + r.width]));
	const out: number[] = [];
	for (const r of spans) {
		let [before, after] = [Infinity, Infinity];
		for (const q of spans) {
			if (q === r || q[2] >= r[3] + 30 || q[3] <= r[2] - 30) continue;
			if (q[0] > r[1]) after = Math.min(after, q[0] - r[1]);
			if (q[1] < r[0]) before = Math.min(before, r[0] - q[1]);
		}
		out.push(r[0] - (before < GAP ? before / 2 : BESIDE), r[1] + (after < GAP ? after / 2 : BESIDE));
	}
	return out;
}

/** Places the line has to reach, exactly, and the lanes that aren't as good as one of those or of each other. */
function grid(stops: number[], more: number[]): number[] {
	const exact = [...new Set(stops)];
	const rest = more.sort((a, b) => a - b).filter((x, i, all) => (!i || x - all[i - 1] > 0.5) && exact.every((s) => Math.abs(s - x) > 0.5));
	return [...exact, ...rest].sort((a, b) => a - b);
}

/** What it costs to go from each crossing of lanes to the next one along. */
function costs(xs: number[], ys: number[], boxes: Rect[], names: Rect[]): { right: Float64Array; down: Float64Array } {
	const w = xs.length;
	const right = new Float64Array(w * ys.length);
	const down = new Float64Array(w * ys.length);
	for (let j = 0; j < ys.length; j++)
		for (let i = 0; i < w; i++) {
			right[j * w + i] = i + 1 < w ? xs[i + 1] - xs[i] : Infinity;
			down[j * w + i] = j + 1 < ys.length ? ys[j + 1] - ys[j] : Infinity;
		}
	const add = (r: Rect, more: (length: number) => number) => {
		const [x0, x1, y0, y1] = [r.x, r.x + r.width, r.y, r.y + r.height];
		for (let j = 0; j < ys.length && ys[j] < y1; j++) {
			const inRow = ys[j] > y0;
			if (!inRow && !(ys[j + 1] > y0)) continue;
			for (let i = 0; i < w && xs[i] < x1; i++) {
				if (inRow && xs[i + 1] > x0) right[j * w + i] += more(xs[i + 1] - xs[i]);
				if (xs[i] > x0 && j + 1 < ys.length) down[j * w + i] += more(ys[j + 1] - ys[j]);
			}
		}
	};
	for (const r of boxes) {
		add(grown(r, 2), () => THROUGH);
		add(grown(r, CLOSE), (length) => length + 40);
	}
	for (const r of names) add(r, (length) => length + 60);
	return { right, down };
}

/** Takes the cheapest out first. */
class Queue {
	private readonly items: number[] = [];
	private readonly keys: number[] = [];

	get size(): number {
		return this.items.length;
	}

	push(item: number, key: number): void {
		const { items, keys } = this;
		let i = items.length;
		while (i > 0) {
			const up = (i - 1) >> 1;
			if (keys[up] <= key) break;
			items[i] = items[up];
			keys[i] = keys[up];
			i = up;
		}
		items[i] = item;
		keys[i] = key;
	}

	pop(): [item: number, key: number] {
		const { items, keys } = this;
		const top: [number, number] = [items[0], keys[0]];
		const item = items.pop() as number;
		const key = keys.pop() as number;
		const n = items.length;
		if (n) {
			let i = 0;
			for (;;) {
				let k = 2 * i + 1;
				if (k >= n) break;
				if (k + 1 < n && keys[k + 1] < keys[k]) k++;
				if (keys[k] >= key) break;
				items[i] = items[k];
				keys[i] = keys[k];
				i = k;
			}
			items[i] = item;
			keys[i] = key;
		}
		return top;
	}
}

/** Whether something lies over a place a line was led through: it is passed over until that is out of the way. */
const isCovered = (v: Point, boxes: Rect[]) => boxes.some((r) => crosses(v, v, r));

/** The corners of the way from one box to another round the others, past the places it was led through. */
export function steer(a: Rect, b: Rect, join: Pick<Join, "fromSide" | "toSide" | "via">, obstacles: Rect[], names: Rect[] = []): Point[] {
	const all = [a, b, ...obstacles];
	const via = (join.via ?? []).filter((v) => !isCovered(v, all));
	const least = (k: "x" | "y") => Math.min(a[k], b[k], ...via.map((v) => v[k]));
	const [x, y] = [least("x"), least("y")];
	const region = grown({ x, y, width: Math.max(a.x + a.width, b.x + b.width, ...via.map((v) => v.x)) - x, height: Math.max(a.y + a.height, b.y + b.height, ...via.map((v) => v.y)) - y }, REACH);
	const local = all.filter((r) => meets(r, region));
	// Names count as part of what they are over when gaps are halved.
	const tall = local.map((r) => {
		const name = names.find((n) => n.x === r.x && Math.abs(n.y + n.height - r.y) < 0.01);
		return name ? { ...r, y: name.y, height: r.height + name.height } : r;
	});

	/** A little way out of a side, less where something is close by. */
	const out = (r: Rect, side: JoinSide) => {
		const p = sidePoint(r, side);
		const n = NORMAL[side];
		let far = STUB;
		for (const o of all) {
			if (o === r) continue;
			const beside = n.x ? p.y > o.y && p.y < o.y + o.height : p.x > o.x && p.x < o.x + o.width;
			const gap = n.x ? (n.x > 0 ? o.x - p.x : p.x - o.x - o.width) : n.y > 0 ? o.y - p.y : p.y - o.y - o.height;
			if (beside && gap >= 0) far = Math.min(far, gap / 2);
		}
		far = Math.max(far, 4);
		return { side, p, q: { x: p.x + n.x * far, y: p.y + n.y * far } };
	};
	const starts = (join.fromSide ? [join.fromSide] : SIDES).map((side) => out(a, side));
	const goals = (join.toSide ? [join.toSide] : SIDES).map((side) => out(b, side));

	const stops = [...starts, ...goals].map((o) => o.q).concat(via);
	const xs = grid(stops.map((p) => p.x), lanes(tall, "x"));
	const ys = grid(stops.map((p) => p.y), lanes(tall, "y"));
	const w = xs.length;
	const { right, down } = costs(xs, ys, all.filter((r) => meets(r, grown(region, BESIDE * 2))), names.filter((r) => meets(r, region)));
	const node = (p: Point, d: number) => (ys.indexOf(p.y) * w + xs.indexOf(p.x)) * 4 + d;
	const at = (k: number): Point => ({ x: xs[(k >> 2) % w], y: ys[Math.floor((k >> 2) / w)] });

	/** The cheapest way from any of some states to any of others, as the states along it. */
	const walk = (from: Map<number, number>, to: Map<number, number>): number[] | null => {
		const cost = new Float64Array(w * ys.length * 4).fill(Infinity);
		const prev = new Int32Array(cost.length).fill(-1);
		const queue = new Queue();
		for (const [k, c] of from) {
			cost[k] = c;
			queue.push(k, c);
		}
		let best = -1;
		let total = Infinity;
		while (queue.size) {
			const [k, c] = queue.pop();
			if (c > cost[k]) continue;
			if (c >= total) break;
			const more = to.get(k);
			if (more !== undefined && c + more < total) {
				total = c + more;
				best = k;
			}
			const cell = k >> 2;
			const d = k & 3;
			const i = cell % w;
			for (let e = 0; e < 4; e++) {
				// It never doubles back.
				if (((e + 2) & 3) === d) continue;
				const next = e === 0 ? (i + 1 < w ? cell + 1 : -1) : e === 1 ? (cell + w < right.length ? cell + w : -1) : e === 2 ? (i ? cell - 1 : -1) : cell - w;
				if (next < 0) continue;
				const step = e === 0 ? right[cell] : e === 1 ? down[cell] : e === 2 ? right[next] : down[next];
				const reach = c + step + (e === d ? 0 : TURN);
				const to = next * 4 + e;
				if (reach < cost[to]) {
					cost[to] = reach;
					prev[to] = k;
					queue.push(to, reach);
				}
			}
		}
		if (best < 0) return null;
		const path = [];
		for (let k = best; k >= 0; k = prev[k]) path.push(k);
		return path.reverse();
	};

	// Sides that face each other are the plainest to read, so others have to be worth it.
	const dx = b.x + b.width / 2 - (a.x + a.width / 2);
	const dy = b.y + b.height / 2 - (a.y + a.height / 2);
	const beside = Math.max(b.x - a.x - a.width, a.x - b.x - b.width) >= Math.max(b.y - a.y - a.height, a.y - b.y - b.height);
	const first: JoinSide = beside ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
	let from = new Map(starts.map((o) => [node(o.q, DIRS.indexOf(o.side)), o.side === first ? 0 : 60]));
	const path: number[] = [];
	for (const v of [...via, null]) {
		const to = v
			? new Map([0, 1, 2, 3].filter((d) => (d % 2 === 0) === (v.axis === "y")).map((d) => [node(v, d), 0]))
			: new Map(goals.map((o) => [node(o.q, DIRS.indexOf(OPPOSITE[o.side])), o.side === OPPOSITE[first] ? 0 : 60]));
		const leg = walk(from, to);
		// Only a line that would have to turn on the spot has no way: that place is passed over.
		if (!leg) continue;
		path.push(...leg);
		from = new Map([[leg[leg.length - 1], 0]]);
	}
	const start = starts.find((o) => path[0] === node(o.q, DIRS.indexOf(o.side))) ?? starts[0];
	const goal = goals.find((o) => path[path.length - 1] === node(o.q, DIRS.indexOf(OPPOSITE[o.side]))) ?? goals[0];
	return tidy([start.p, ...path.map(at), goal.p]);
}
