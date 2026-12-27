/*
 * What drawn shapes stand for in an SVG import: a filled outline that is
 * really a stroke with its outline expanded, and a run of shapes that is
 * really text turned into outlines.
 */
import { flattenPath, pathBox } from "./shapes";
import type { DNode, PathPoint, StrokeCap, StrokeJoin } from "./types";

type Pt = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const plus = (a: Pt, b: Pt | undefined): Pt => (b ? { x: a.x + b.x, y: a.y + b.y } : { x: a.x, y: a.y });
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;

/** One piece of an outline: from a to b, with its curve controls when it bends. */
interface Seg {
	a: Pt;
	b: Pt;
	c1?: Pt;
	c2?: Pt;
}

/** The line a filled outline was expanded from. */
export interface FoundLine {
	points: PathPoint[];
	width: number;
	cap: StrokeCap;
	join: StrokeJoin;
}

/** A straight bar must be this many times longer than it is thick, and no thicker than MAX_BAR, to count as a line. */
const BAR_RATIO = 6;
const MAX_BAR = 8;
/** A bent one keeps its thickness round the bend, which is telling enough at this length. */
const BENT_RATIO = 5;
/** Outlines with more pieces than this are drawings, not lines. */
const MAX_SEGS = 60;

function segsOf(points: PathPoint[]): Seg[] {
	const out: Seg[] = [];
	points.forEach((a, i) => {
		const b = points[(i + 1) % points.length];
		if (dist(a, b) < 1e-3 && !a.out && !b.in) return;
		out.push(a.out || b.in ? { a, b, c1: plus(a, a.out), c2: plus(b, b.in) } : { a, b });
	});
	// Straight pieces that carry on in the same direction are one.
	for (let i = 0; i < out.length && out.length > 3; ) {
		const s = out[i];
		const k = (i + 1) % out.length;
		const t = out[k];
		const u = sub(s.b, s.a);
		const v = sub(t.b, t.a);
		if (!s.c1 && !t.c1 && Math.abs(cross(u, v)) <= 1e-3 * Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y) && u.x * v.x + u.y * v.y > 0) {
			s.b = t.b;
			out.splice(k, 1);
			if (k < i) i--;
		} else i++;
	}
	return out;
}

const asPoints = (segs: Seg[]): PathPoint[] => {
	const pts: PathPoint[] = segs.length ? [{ x: segs[0].a.x, y: segs[0].a.y }] : [];
	for (const s of segs) {
		const end: PathPoint = { x: s.b.x, y: s.b.y };
		if (s.c1 && s.c2) {
			const from = pts[pts.length - 1];
			const out = sub(s.c1, s.a);
			const into = sub(s.c2, s.b);
			if (Math.hypot(out.x, out.y) > 1e-6) from.out = out;
			if (Math.hypot(into.x, into.y) > 1e-6) end.in = into;
		}
		pts.push(end);
	}
	return pts;
};

const lengthOf = (pts: Pt[]) => pts.slice(1).reduce((s, p, i) => s + dist(p, pts[i]), 0);
const areaOf = (pts: Pt[]) => pts.reduce((s, p, i) => s + cross(p, pts[(i + 1) % pts.length]), 0) / 2;
const flip = (segs: Seg[]): Seg[] => [...segs].reverse().map((s) => ({ a: s.b, b: s.a, ...(s.c1 ? { c1: s.c2, c2: s.c1 } : {}) }));

function distanceTo(p: Pt, pts: Pt[]): number {
	let best = Infinity;
	for (let i = 0; i + 1 < pts.length; i++) {
		const d = sub(pts[i + 1], pts[i]);
		const len = d.x * d.x + d.y * d.y;
		const t = len ? Math.max(0, Math.min(1, ((p.x - pts[i].x) * d.x + (p.y - pts[i].y) * d.y) / len)) : 0;
		best = Math.min(best, dist(p, { x: pts[i].x + d.x * t, y: pts[i].y + d.y * t }));
	}
	return best;
}

interface Cap {
	start: number;
	count: number;
	width: number;
	round: boolean;
}

/** Every piece, or run of curves, that could be the end of a stroke: a straight cut, or half a circle. */
function capsOf(segs: Seg[]): Cap[] {
	const caps: Cap[] = [];
	const n = segs.length;
	for (let i = 0; i < n; i++) {
		if (!segs[i].c1) {
			caps.push({ start: i, count: 1, width: dist(segs[i].a, segs[i].b), round: false });
			continue;
		}
		for (let count = 1; count <= 4 && count < n; count++) {
			const run = Array.from({ length: count }, (_, k) => segs[(i + k) % n]);
			if (run.some((s) => !s.c1)) break;
			const from = run[0].a;
			const to = run[count - 1].b;
			const r = dist(from, to) / 2;
			if (r < 1e-3) continue;
			const c = mid(from, to);
			const pts = flattenPath(asPoints(run), false, 8);
			if (pts.every((p) => Math.abs(dist(p, c) - r) <= r * 0.06) && Math.abs(lengthOf(pts) - Math.PI * r) <= r * 0.2) caps.push({ start: i, count, width: r * 2, round: true });
		}
	}
	return caps;
}

/** A side with the rounded outsides of its bends drawn out to a corner, as the stroke's own centre line has. */
function squareBends(side: Seg[], width: number): Seg[] {
	const out: Seg[] = side.map((s) => ({ ...s }));
	for (let i = 1; i + 1 < out.length; i++) {
		const [p, s, q] = [out[i - 1], out[i], out[i + 1]];
		if (!s.c1 || p.c1 || q.c1 || dist(s.a, s.b) > width * 2.05) continue;
		const u = sub(p.b, p.a);
		const v = sub(q.b, q.a);
		const k = cross(u, v);
		if (Math.abs(k) < 1e-6) continue;
		const t = cross(sub(q.a, p.a), v) / k;
		const at = { x: p.a.x + u.x * t, y: p.a.y + u.y * t };
		p.b = at;
		q.a = at;
		out.splice(i, 1);
		i--;
	}
	return out;
}

/** The centre line of a filled closed outline that has the same thickness all along, or null when it is a shape of its own. */
export function lineFromOutline(points: PathPoint[]): FoundLine | null {
	const segs = segsOf(points);
	const n = segs.length;
	if (n < 4 || n > MAX_SEGS) return null;
	const outline = flattenPath(asPoints(segs), false, 12);
	const area = Math.abs(areaOf(outline));
	if (area < 1e-6) return null;
	const caps = capsOf(segs);
	let best: (FoundLine & { length: number }) | null = null;
	for (let i = 0; i < caps.length; i++) {
		for (let j = i + 1; j < caps.length; j++) {
			const a = caps[i];
			const b = caps[j];
			const width = (a.width + b.width) / 2;
			if (a.round !== b.round || Math.abs(a.width - b.width) > width * 0.06) continue;
			// The two sides between the ends, both running from the first end to the second.
			const between = (from: Cap, to: Cap): Seg[] => {
				const start = from.start + from.count;
				const count = (((to.start - start) % n) + n) % n;
				return Array.from({ length: count }, (_, k) => segs[(start + k) % n]);
			};
			const left = between(a, b);
			const right = flip(between(b, a));
			if (!left.length || !right.length || left.length + right.length + a.count + b.count !== n) continue;
			for (const rounded of [false, true]) {
				const l = rounded ? squareBends(left, width) : left;
				const r = rounded ? squareBends(right, width) : right;
				if (l.length !== r.length || l.some((s, k) => !s.c1 !== !r[k].c1)) continue;
				const centre = l.map((s, k): Seg => ({ a: mid(s.a, r[k].a), b: mid(s.b, r[k].b), ...(s.c1 && r[k].c1 ? { c1: mid(s.c1, r[k].c1), c2: mid(s.c2 as Pt, r[k].c2 as Pt) } : {}) }));
				const path = asPoints(centre);
				const line = flattenPath(path, false, 12);
				const length = lengthOf(line);
				const bent = centre.length > 1 || !!centre[0].c1;
				if (length < width * (bent ? BENT_RATIO : BAR_RATIO) || (!bent && width > MAX_BAR)) continue;
				// A stroke this long and thick covers this much; bends take a little off or add a little.
				const covers = length * width + (a.round ? (Math.PI * width * width) / 4 : 0);
				if (Math.abs(covers - area) > area * 0.08) continue;
				// All along, both sides are half the thickness away.
				const sides = [flattenPath(asPoints(left), false, 12), flattenPath(asPoints(right), false, 12)];
				const spots = line.slice(1).map((p, k) => mid(p, line[k]));
				const nearBend = (p: Pt) => centre.slice(1).some((s) => dist(p, s.a) < width);
				if (!spots.every((p) => sides.every((s) => Math.abs(distanceTo(p, s) - width / 2) <= width * (nearBend(p) ? 0.25 : 0.1)))) continue;
				if (!best || length > best.length) best = { points: path, width, cap: a.round ? "round" : "butt", join: rounded ? "round" : "miter", length };
				break;
			}
		}
	}
	if (!best) return null;
	return { points: best.points, width: best.width, cap: best.cap, join: best.join };
}

// ------------------------------------------------------------ outlined text

interface Glyph {
	box: Box;
	/** Points in its outlines, and whether any of them bend. */
	points: number;
	curved: boolean;
}

/** A run needs this many letters: fewer are as likely to be a small drawing. */
const MIN_LETTERS = 3;

/** Whether shapes in a row read as letters: side by side, close together, most standing on one line, and not all alike. */
export function looksLikeLetters(glyphs: Glyph[]): boolean {
	if (glyphs.length < MIN_LETTERS) return false;
	const row = [...glyphs].sort((a, b) => a.box.x - b.box.x);
	const tall = Math.max(...row.map((g) => g.box.height));
	if (tall < 3 || tall > 400) return false;
	const bottoms = row.map((g) => g.box.y + g.box.height).sort((a, b) => a - b);
	const base = bottoms[Math.floor(bottoms.length / 2)];
	if (bottoms.filter((b) => Math.abs(b - base) <= tall * 0.08).length < row.length * 0.6) return false;
	for (let i = 1; i < row.length; i++) {
		const gap = row[i].box.x - (row[i - 1].box.x + row[i - 1].box.width);
		if (gap > tall * 0.7 || gap < -tall * 0.25) return false;
	}
	// Letters differ in width; bars, dots and rows of one icon don't.
	const widths = row.map((g) => g.box.width);
	if (Math.max(...widths) - Math.min(...widths) < tall * 0.06) return false;
	return row.filter((g) => g.curved || g.points > 4).length >= row.length * 0.6;
}

const glyphOf = (outlines: PathPoint[][]): Glyph => ({
	box: outlines.length ? pathBox(outlines[0], true, outlines.slice(1)) : { x: 0, y: 0, width: 0, height: 0 },
	points: outlines.reduce((s, o) => s + o.length, 0),
	curved: outlines.some((o) => o.some((p) => p.in || p.out)),
});

/** The separate shapes in one path: outlines that overlap from left to right belong together, as a dot does with its i. */
function lettersIn(outlines: PathPoint[][]): Glyph[] {
	const parts = outlines.map((o) => ({ list: [o], box: pathBox(o, true) })).sort((a, b) => a.box.x - b.box.x);
	const out: typeof parts = [];
	for (const p of parts) {
		const last = out[out.length - 1];
		const shared = last ? last.box.x + last.box.width - p.box.x : 0;
		if (last && shared > Math.min(last.box.width, p.box.width) * 0.5) {
			last.list.push(...p.list);
			last.box.width = Math.max(last.box.width, p.box.x + p.box.width - last.box.x);
		} else out.push(p);
	}
	return out.map((p) => glyphOf(p.list));
}

/**
 * The layers that look like text turned into outlines: a path that holds a
 * whole word, or neighbours that are a letter each. Points are taken in the
 * drawing's own space, where at gives a layer's place.
 */
export function outlinedText(parent: DNode, get: (id: string) => DNode | undefined, at: (id: string) => Pt): Set<string> {
	const found = new Set<string>();
	const outlinesOf = (n: DNode): PathPoint[][] | null => {
		if (n.type === "group") {
			const all = n.children.map((id) => get(id)).map((c) => (c ? outlinesOf(c) : null));
			return all.length && all.every((o) => o) ? all.flatMap((o) => o ?? []) : null;
		}
		if (n.type !== "path" || !n.closed || !n.fills.length || n.strokes.length) return null;
		const p = at(n.id);
		return [n.points ?? [], ...(n.contours ?? [])].map((o) => o.map((q) => ({ ...q, x: q.x + p.x, y: q.y + p.y })));
	};
	const take = (n: DNode) => {
		if (n.type !== "group") found.add(n.id);
		for (const id of n.children) {
			const c = get(id);
			if (c) take(c);
		}
	};
	const visit = (n: DNode) => {
		let run: { n: DNode; g: Glyph; fill: string }[] = [];
		const end = () => {
			if (looksLikeLetters(run.map((r) => r.g))) run.forEach((r) => take(r.n));
			run = [];
		};
		for (const id of n.children) {
			const c = get(id);
			if (!c || found.has(id)) continue;
			const outlines = outlinesOf(c);
			if (!outlines) {
				end();
				if (c.children.length) visit(c);
				continue;
			}
			if (looksLikeLetters(lettersIn(outlines))) {
				end();
				take(c);
				continue;
			}
			const g = glyphOf(outlines);
			const fill = JSON.stringify(c.fills);
			const last = run[run.length - 1];
			const gap = last ? g.box.x - (last.g.box.x + last.g.box.width) : 0;
			const tall = last ? Math.max(g.box.height, last.g.box.height) : 0;
			const beside = last && fill === last.fill && gap > -tall * 0.25 && gap <= tall * 0.7 && g.box.y < last.g.box.y + last.g.box.height + tall && g.box.y + g.box.height > last.g.box.y - tall;
			if (last && !beside) end();
			run.push({ n: c, g, fill });
		}
		end();
		// Groups that aren't letters themselves may hold some.
		for (const id of n.children) {
			const c = get(id);
			if (c?.type === "group" && !c.children.some((k) => found.has(k))) visit(c);
		}
	};
	visit(parent);
	return found;
}
