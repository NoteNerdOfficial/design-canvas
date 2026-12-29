import { Doc, Transaction, makeNode } from "./document";
import type { Point, Rect } from "./geometry";
import { isArea } from "./areas";
import { pathBox } from "./shapes";
import type { DNode, Join, JoinBend, JoinRoute, JoinSide, KitKind, PathPoint } from "./types";

/**
 * The flow kit's rules: connectors that follow what they join, labels that
 * stay on their connector, and annotations that move with their layer. The
 * pieces themselves are in flow-kit.ts.
 */

export const SIDES: JoinSide[] = ["top", "right", "bottom", "left"];
const NORMAL: Record<JoinSide, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
export const OPPOSITE: Record<JoinSide, JoinSide> = { top: "bottom", right: "left", bottom: "top", left: "right" };

/** How far a connector runs straight out of a side before it turns. */
const STUB = 24;
const CORNER = 10;

/** The piece of the kit a layer is, or is part of. */
export function pieceOf(doc: Doc, id: string | null | undefined): DNode | null {
	for (let n = doc.get(id); n; n = doc.get(n.parent)) if (n.kit) return n;
	return null;
}

/** Whether a layer is a shape in a flow, which a next step can follow. */
export const isFlowShape = (k: KitKind | undefined): boolean => k === "start" || k === "step" || k === "choice" || k === "dialog" || k === "page";

/** Whether a connector can end at a layer. */
export function canJoin(doc: Doc, id: string | null | undefined): boolean {
	const n = doc.get(id);
	return !!n && n.type !== "page" && !n.join && n.kit?.kind !== "label" && !isArea(n);
}

export function sidePoint(r: Rect, side: JoinSide): Point {
	const n = NORMAL[side];
	return { x: r.x + (r.width * (n.x + 1)) / 2, y: r.y + (r.height * (n.y + 1)) / 2 };
}

/** The side of a box nearest a point outside it. */
export function sideFacing(r: Rect, p: Point): JoinSide {
	const dx = (p.x - (r.x + r.width / 2)) / Math.max(1, r.width);
	const dy = (p.y - (r.y + r.height / 2)) / Math.max(1, r.height);
	return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
}

/** The run of an elbow that can be pulled to another place. */
export interface BendRun {
	a: Point;
	b: Point;
	axis: "x" | "y";
	/** Where it is by itself, and how far it can go. */
	auto: number;
	least: number;
	most: number;
}

/** The corners of an elbow connector, ends included. */
export function elbow(a: Rect, fromSide: JoinSide, b: Rect, toSide: JoinSide, bend?: JoinBend): Point[] {
	return bentElbow(a, fromSide, b, toSide, bend).points;
}

/**
 * An elbow with its middle run where it was pulled to, and the runs that can
 * be pulled: the middle one, and for ends that face each other, a way round
 * them, which is how a straight connector gets a bend.
 */
export function bentElbow(a: Rect, fromSide: JoinSide, b: Rect, toSide: JoinSide, bend?: JoinBend): { points: Point[]; run: BendRun | null; round: BendRun | null } {
	const s = sidePoint(a, fromSide);
	const e = sidePoint(b, toSide);
	const n = NORMAL[fromSide];
	const m = NORMAL[toSide];
	const across = n.x !== 0;
	// Written for ends that leave level: the others are the same, turned.
	if (across === (m.x !== 0)) {
		const flip = (p: Point): Point => (across ? p : { x: p.y, y: p.x });
		const box = (r: Rect): Rect => (across ? r : { x: r.y, y: r.x, width: r.height, height: r.width });
		const turn = (axis: "x" | "y"): "x" | "y" => (across ? axis : axis === "x" ? "y" : "x");
		const r = levelElbow(box(a), flip(s), flip(n).x, box(b), flip(e), flip(m).x, bend && { ...bend, axis: turn(bend.axis) });
		const back = (run: BendRun | null) => run && { ...run, a: flip(run.a), b: flip(run.b), axis: turn(run.axis) };
		return { points: tidy([s, ...r.mid.map(flip), e]), run: back(r.run), round: back(r.round) };
	}
	// One turn when both ends can simply run on to meet; otherwise round by their stubs.
	const p = { x: s.x + n.x * STUB, y: s.y + n.y * STUB };
	const q = { x: e.x + m.x * STUB, y: e.y + m.y * STUB };
	const corner = across ? { x: e.x, y: s.y } : { x: s.x, y: e.y };
	const out = (corner.x - s.x) * n.x + (corner.y - s.y) * n.y;
	const back = (corner.x - e.x) * m.x + (corner.y - e.y) * m.y;
	const mid = out >= 0 && back >= 0 ? [corner] : [p, across ? { x: p.x, y: q.y } : { x: q.x, y: p.y }, q];
	return { points: tidy([s, ...mid, e]), run: null, round: null };
}

/** The corners between two ends that leave and arrive level, going n and m along x. */
function levelElbow(a: Rect, s: Point, n: number, b: Rect, e: Point, m: number, bend?: JoinBend): { mid: Point[]; run: BendRun; round: BendRun | null } {
	// Close together, the straight part shortens so the line doesn't double back.
	const room = n === -m ? ((e.x - s.x) * n) / 2 : STUB;
	const stub = room > 0 ? Math.min(STUB, room) : STUB;
	const p = { x: s.x + n * stub, y: s.y };
	const q = { x: e.x + m * stub, y: e.y };
	const pulled = (axis: "x" | "y", auto: number, least = -Infinity, most = Infinity) => Math.min(most, Math.max(least, auto + (bend?.axis === axis ? bend.by : 0)));
	const upright = (auto: number, least: number, most: number) => {
		const x = pulled("x", auto, least, most);
		const [c, d] = [{ x, y: s.y }, { x, y: e.y }];
		return { mid: [c, d], run: { a: c, b: d, axis: "x" as const, auto, least, most } };
	};
	const level = (auto: number) => {
		const y = pulled("y", auto);
		const [c, d] = [{ x: p.x, y }, { x: q.x, y }];
		return { mid: [p, c, d, q], run: { a: c, b: d, axis: "y" as const, auto, least: -Infinity, most: Infinity } };
	};
	if (n === m) {
		const x = n > 0 ? Math.max(p.x, q.x) : Math.min(p.x, q.x);
		return { ...upright(x, n > 0 ? x : -Infinity, n > 0 ? Infinity : x), round: null };
	}
	if ((q.x - p.x) * n >= 0) {
		const round = (q.x - p.x) * n > 1 ? level((s.y + e.y) / 2) : null;
		if (round && bend?.axis === "y") return { ...round, round: round.run };
		return { ...upright((p.x + q.x) / 2, Math.min(p.x, q.x), Math.max(p.x, q.x)), round: round?.run ?? null };
	}
	// Facing away from each other: round between them, or below both when they overlap.
	const gap = s.y <= e.y ? b.y - (a.y + a.height) : a.y - (b.y + b.height);
	return { ...level(gap > 8 ? (s.y <= e.y ? a.y + a.height + gap / 2 : b.y + b.height + gap / 2) : Math.max(a.y + a.height, b.y + b.height) + STUB), round: null };
}

/** Without repeated points or ones in the middle of a straight run. */
function tidy(pts: Point[]): Point[] {
	const out: Point[] = [];
	for (const p of pts) {
		const last = out[out.length - 1];
		if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
		const before = out[out.length - 2];
		if (last && before && ((Math.abs(before.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01) || (Math.abs(before.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01)) && (last.x - before.x) * (p.x - last.x) + (last.y - before.y) * (p.y - last.y) >= 0) out.pop();
		out.push(p);
	}
	return out;
}

const lengthOf = (pts: Point[]) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

/** Whether a straight, upright or level run passes through a box, its edges left out. */
function crosses(a: Point, b: Point, r: Rect): boolean {
	const e = 1;
	return Math.max(a.x, b.x) > r.x + e && Math.min(a.x, b.x) < r.x + r.width - e && Math.max(a.y, b.y) > r.y + e && Math.min(a.y, b.y) < r.y + r.height - e;
}

/** The sides a connector reads best between: towards each other, clear of what lies between, and short. */
export function bestSides(a: Rect, b: Rect, obstacles: Rect[] = [], from?: JoinSide, to?: JoinSide): { from: JoinSide; to: JoinSide } {
	const dx = b.x + b.width / 2 - (a.x + a.width / 2);
	const dy = b.y + b.height / 2 - (a.y + a.height / 2);
	const gapX = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
	const gapY = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
	// Side by side reads across; one above the other reads down.
	const first: JoinSide = gapX >= gapY ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
	let best = { from: from ?? first, to: to ?? OPPOSITE[from ?? first] };
	let least = Infinity;
	for (const f of from ? [from] : SIDES) {
		for (const t of to ? [to] : SIDES) {
			const pts = elbow(a, f, b, t);
			let cost = lengthOf(pts) + (pts.length - 2) * 30 + (f === first ? 0 : 60) + (t === OPPOSITE[first] ? 0 : 60);
			// Through its own ends is worst: the line would run over their words.
			for (let i = 1; i < pts.length; i++) {
				for (const r of [a, b]) if (crosses(pts[i - 1], pts[i], r)) cost += 4000;
				for (const r of obstacles) if (crosses(pts[i - 1], pts[i], r)) cost += 1200;
			}
			if (cost < least) {
				least = cost;
				best = { from: f, to: t };
			}
		}
	}
	return best;
}

/** Corners as path points, rounded where there is room. */
export function rounded(pts: Point[], radius = CORNER): PathPoint[] {
	const out: PathPoint[] = [];
	// The handle length that draws a quarter circle.
	const K = 0.5523;
	pts.forEach((p, i) => {
		const a = pts[i - 1];
		const b = pts[i + 1];
		if (!a || !b) return void out.push({ x: p.x, y: p.y });
		const la = Math.hypot(p.x - a.x, p.y - a.y);
		const lb = Math.hypot(b.x - p.x, b.y - p.y);
		const r = Math.min(radius, la / 2, lb / 2);
		if (r < 1) return void out.push({ x: p.x, y: p.y });
		const ua = { x: (p.x - a.x) / la, y: (p.y - a.y) / la };
		const ub = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb };
		out.push({ x: p.x - ua.x * r, y: p.y - ua.y * r, out: { x: ua.x * r * K, y: ua.y * r * K } }, { x: p.x + ub.x * r, y: p.y + ub.y * r, in: { x: -ub.x * r * K, y: -ub.y * r * K } });
	});
	return out;
}

/** A connector's points and the place for its label, both on the canvas. */
export function routeBetween(a: Rect, b: Rect, join: Pick<Join, "fromSide" | "toSide" | "route" | "bend">, obstacles: Rect[] = []): { points: PathPoint[]; mid: Point } {
	const route: JoinRoute = join.route ?? "elbow";
	const { from, to } = bestSides(a, b, obstacles, join.fromSide, join.toSide);
	if (route === "elbow") {
		const pts = elbow(a, from, b, to, join.bend);
		return { points: rounded(pts), mid: labelSpot(pts) };
	}
	const s = sidePoint(a, from);
	const e = sidePoint(b, to);
	const mid = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
	if (route === "straight") return { points: [s, e], mid };
	const reach = Math.max(40, Math.hypot(e.x - s.x, e.y - s.y) * 0.4);
	const out = { x: NORMAL[from].x * reach, y: NORMAL[from].y * reach };
	const into = { x: NORMAL[to].x * reach, y: NORMAL[to].y * reach };
	return { points: [{ ...s, out }, { ...e, in: into }], mid: { x: mid.x + ((out.x + into.x) * 3) / 8, y: mid.y + ((out.y + into.y) * 3) / 8 } };
}

/** The middle of the longest run, where a label covers no corner. */
function labelSpot(pts: Point[]): Point {
	let best = pts[0];
	let most = -1;
	for (let i = 1; i < pts.length; i++) {
		const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
		if (d > most + 0.5) {
			most = d;
			best = { x: (pts[i].x + pts[i - 1].x) / 2, y: (pts[i].y + pts[i - 1].y) / 2 };
		}
	}
	return best;
}

/** What a connector between two layers should steer round: the page's other pieces and screens. */
export function obstaclesFor(doc: Doc, from: string, to: string): Rect[] {
	const page = doc.pageOf(from);
	if (!page) return [];
	const skip = new Set([from, to, ...doc.ancestors(from).map((n) => n.id), ...doc.ancestors(to).map((n) => n.id)]);
	const out: Rect[] = [];
	for (const id of page.children) {
		const n = doc.get(id);
		if (!n?.visible || skip.has(id) || n.join || n.kit?.kind === "label" || isArea(n) || n.kit?.kind === "marker" || n.kit?.kind === "spacing") continue;
		out.push(doc.worldBounds(id));
	}
	return out;
}

/** The side to fix a connector to when it was pulled from one: none where it would leave from there anyway, so it stays free to follow. */
export function pulledSide(doc: Doc, from: string, to: string, side: JoinSide, toSide?: JoinSide): JoinSide | undefined {
	return bestSides(doc.worldBounds(from), doc.worldBounds(to), obstaclesFor(doc, from, to), undefined, toSide).from === side ? undefined : side;
}

/** The connectors that start or end at a layer. */
export function joinsOf(doc: Doc, id: string): DNode[] {
	return [...doc.nodes.values()].filter((n) => n.join && (n.join.from === id || n.join.to === id));
}

export function labelOf(doc: Doc, connector: string): DNode | null {
	for (const n of doc.nodes.values()) if (n.kit?.kind === "label" && n.kit.for === connector) return n;
	return null;
}

/** A named part of a piece, such as the text it is read by. */
export function partOf(doc: Doc, piece: string, part: string): DNode | null {
	return doc.descendants(piece).find((n) => n.kitPart === part) ?? null;
}

/** The words a piece is known by, on one line. */
export function pieceText(doc: Doc, id: string): string {
	if (isArea(doc.get(id))) return doc.must(id).name;
	const n = doc.get(id);
	if (!n) return "";
	const t = n.type === "text" ? n : (partOf(doc, id, "label") ?? partOf(doc, id, "title") ?? partOf(doc, id, "body"));
	return (n.kit ? (t?.text ?? (n.kit.kind === "marker" ? n.name : "")) : n.name).replace(/\s+/g, " ").trim();
}

/** How a status looks: its colour, what is drawn on it, and its icon. */
export interface StatusLook {
	name: string;
	color: string;
	ink: string;
	icon: string;
}

export const STATUSES: StatusLook[] = [
	{ name: "Draft", color: "#7d828c", ink: "#ffffff", icon: "circle-dashed" },
	{ name: "In progress", color: "#a63a42", ink: "#ffffff", icon: "palette" },
	{ name: "In review", color: "#e8c95c", ink: "#2b2410", icon: "eye" },
	{ name: "Approved", color: "#4c7a34", ink: "#ffffff", icon: "thumbs-up" },
	{ name: "In development", color: "#4f78dc", ink: "#ffffff", icon: "code-xml" },
	{ name: "Done", color: "#2b2f36", ink: "#ffffff", icon: "check" },
];

/** How a status looks; one the user made up looks like a draft. */
export function statusLook(status: string): StatusLook {
	const s = status.trim().toLowerCase();
	// "Ready" is what Approved was called at first.
	return STATUSES.find((x) => x.name.toLowerCase() === (s === "ready" ? "approved" : s)) ?? STATUSES[0];
}

const SECTION_LOOKS: [about: RegExp, icon: string, hint: string][] = [
	[/^(user )?stor/i, "user", "Who it is for, and what they want to do"],
	[/^(open )?questions?$/i, "circle-help", "What is not decided yet?"],
	[/chang/i, "diff", "Since the last handoff"],
	[/component|custom part/i, "component", "What is new, and why"],
	[/state/i, "layers", "Empty, loading, error, full"],
	[/access/i, "accessibility", "Focus order, labels, contrast"],
	[/content|copy|words/i, "type", "Where the words come from"],
	[/analytic|track|metric/i, "chart-column", "What to measure"],
	[/edge|error/i, "triangle-alert", "What can go wrong"],
	[/note|behaviou?r/i, "pencil", "What should the developer know?"],
];

const sectionLook = (heading: string) => SECTION_LOOKS.find(([re]) => re.test(heading.trim()));

/** The icon beside a sheet's section, from what it is called. */
export const sectionIcon = (heading: string): string => sectionLook(heading)?.[1] ?? "text";

/** What to show where a piece has nothing written yet. */
export function hintFor(doc: Doc, n: DNode): string {
	if (n.kitPart !== "words") return "Double-click to write";
	const heading = doc.get(n.parent)?.children.map((id) => doc.get(id)).find((x) => x?.kitPart === "heading")?.text ?? "";
	return sectionLook(heading)?.[2] ?? "Double-click to write";
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

/** Whether an edit changed a layer or anything it sits in. */
function touched(tx: Transaction, id: string): boolean {
	return tx.changes.has(id) || tx.doc.ancestors(id).some((a) => a.type !== "page" && tx.changes.has(a.id));
}

/** Words and colours that follow from the design: a sheet's title, a spacing's size, a status's colour. Before layout, which they can change. */
export function settleFlowWords(tx: Transaction, fit: (id: string) => void): void {
	const { doc } = tx;
	for (const n of [...doc.nodes.values()]) {
		if (!n.kit) continue;
		const say = (part: DNode | null, text: string) => {
			if (!part || part.text === text) return;
			tx.update(part.id, { text });
			fit(part.id);
		};
		if (n.kit.kind === "sheet") {
			const screen = doc.get(n.kit.for);
			if (screen) {
				say(partOf(doc, n.id, "title"), screen.name);
				say(partOf(doc, n.id, "size"), `${Math.round(screen.width)} wide`);
			}
			for (const x of doc.descendants(n.id)) {
				// A fact with nothing in it takes no room.
				if (x.kitPart === "chip") {
					const on = !!doc.get(x.children[0])?.text?.trim();
					if (x.visible !== on) tx.update(x.id, { visible: on });
				}
				if (x.kitPart !== "section") continue;
				const pic = partOf(doc, x.id, "icon");
				const icon = sectionIcon(partOf(doc, x.id, "heading")?.text ?? "");
				if (pic && pic.icon !== icon) tx.update(pic.id, { icon });
			}
		}
		if (n.kit.kind === "spacing") say(partOf(doc, n.id, "label"), String(Math.round(Math.min(n.width, n.height))));
		if (n.kit.kind === "sheet" || n.kit.kind === "status") {
			const s = partOf(doc, n.id, "status");
			const look = statusLook(s?.text ?? "");
			const paint = (x: DNode | null | undefined, color: string) => {
				const fill = x?.fills[0];
				if (x && fill?.type === "solid" && fill.color !== color) tx.update(x.id, { fills: [{ ...fill, color }] });
			};
			const mark = partOf(doc, n.id, "status-tile");
			const pic = mark && partOf(doc, mark.id, "icon");
			paint(mark ?? doc.get(s?.parent), look.color);
			// A plain chip has its words on the colour.
			paint(mark ? pic : s, look.ink);
			if (pic && pic.icon !== look.icon) tx.update(pic.id, { icon: look.icon });
		}
	}
	settleDocks(tx);
}

/**
 * Bars that belong at a screen's edge go there when they are added, and
 * again when the screen or the bar changes size. Moved by hand, they stay
 * where they were put.
 */
function settleDocks(tx: Transaction): void {
	const { doc } = tx;
	const changed = new Set<DNode>();
	for (const id of tx.changes.keys()) {
		const n = doc.get(id);
		if (!n) continue;
		if (n.kitPart?.startsWith("dock-")) changed.add(n);
		for (const c of n.children) if (doc.get(c)?.kitPart?.startsWith("dock-")) changed.add(doc.must(c));
	}
	const resized = (n: DNode) => {
		const was = tx.changes.get(n.id);
		return !!was && (!was.before || !near(was.before.height, n.height) || !near(was.before.width, n.width));
	};
	for (const n of changed) {
		const screen = doc.get(n.parent);
		if (screen?.type !== "frame" || !(resized(n) || resized(screen) || tx.changes.get(n.id)?.before?.parent !== n.parent && tx.changes.has(n.id))) continue;
		const y = n.kitPart === "dock-top" ? 0 : screen.height - n.height;
		if (!near(n.x, 0) || !near(n.y, y) || !near(n.width, screen.width)) tx.update(n.id, { x: 0, y, width: screen.width });
	}
}

/**
 * Brings the flow up to date with an edit, after layout: annotations go
 * with their layer (`held` ones were placed by hand, so their place is
 * remembered instead), then connectors run between where things are now, and
 * labels sit on them. A connector whose end is gone goes too.
 */
export function settleFlow(tx: Transaction, held: ReadonlySet<string>): void {
	const { doc } = tx;
	settleDocks(tx);
	const joins: DNode[] = [];
	const labels: DNode[] = [];
	for (const n of [...doc.nodes.values()]) {
		if (n.join) joins.push(n);
		else if (n.kit?.kind === "label") labels.push(n);
		else if (n.kit?.for) follow(tx, n, held);
		if (n.kit?.kind === "choice") {
			const shape = partOf(doc, n.id, "shape");
			if (shape && !(near(shape.width, n.width) && near(shape.height, n.height) && near(shape.x, 0) && near(shape.y, 0))) tx.update(shape.id, { x: 0, y: 0, width: n.width, height: n.height });
		}
	}
	const spots = new Map<string, Point>();
	for (const n of joins) {
		const j = n.join as Join;
		const page = doc.pageOf(n.id)?.id;
		if (!canJoin(doc, j.from) || !canJoin(doc, j.to) || doc.pageOf(j.from)?.id !== page || doc.pageOf(j.to)?.id !== page) {
			tx.remove(n.id);
			continue;
		}
		const label = labels.find((l) => l.kit?.for === n.id);
		if (!touched(tx, n.id) && !touched(tx, j.from) && !touched(tx, j.to) && !(label && tx.changes.has(label.id))) continue;
		const r = routeBetween(doc.worldBounds(j.from), doc.worldBounds(j.to), j, obstaclesFor(doc, j.from, j.to));
		spots.set(n.id, r.mid);
		layPath(tx, n, r.points);
	}
	for (const l of labels) {
		if (!doc.get(l.kit?.for)) tx.remove(l.id);
		else {
			const at = spots.get(l.kit?.for as string);
			if (at) moveTo(tx, l, { x: at.x - l.width / 2, y: at.y - l.height / 2 });
		}
	}
}

/** Keeps an annotation where it was from its layer, or remembers its new place. */
function follow(tx: Transaction, n: DNode, held: ReadonlySet<string>): void {
	const { doc } = tx;
	const kit = n.kit as NonNullable<DNode["kit"]>;
	const target = doc.get(kit.for);
	if (!target || doc.pageOf(target.id)?.id !== doc.pageOf(n.id)?.id) {
		tx.update(n.id, { kit: { ...kit, for: undefined, at: undefined } });
		return;
	}
	const t = doc.worldBounds(target.id);
	const from = { x: t.x, y: kit.kind === "sheet" ? t.y + t.height : t.y };
	const was = tx.changes.get(n.id)?.before;
	const placed = held.has(n.id) && !!was && (was.x !== n.x || was.y !== n.y || was.parent !== n.parent);
	if (!kit.at || placed) {
		const b = doc.worldBounds(n.id);
		const at = { x: b.x - from.x, y: b.y - from.y };
		if (!kit.at || !near(kit.at.x, at.x) || !near(kit.at.y, at.y)) tx.update(n.id, { kit: { ...kit, at } });
		return;
	}
	if (touched(tx, target.id)) moveTo(tx, n, { x: from.x + kit.at.x, y: from.y + kit.at.y });
}

function moveTo(tx: Transaction, n: DNode, world: Point): void {
	const p = tx.doc.toLocal(n.parent, world);
	if (!near(p.x, n.x) || !near(p.y, n.y)) tx.update(n.id, { x: p.x, y: p.y });
}

/** Writes a connector's points, given on the canvas, into its path. */
function layPath(tx: Transaction, n: DNode, points: PathPoint[]): void {
	const o = tx.doc.toLocal(n.parent, { x: 0, y: 0 });
	const r3 = (v: number) => Math.round(v * 1000) / 1000;
	const b = pathBox(points, false);
	const local = points.map((p): PathPoint => ({ x: r3(p.x - b.x), y: r3(p.y - b.y), ...(p.in ? { in: { x: r3(p.in.x), y: r3(p.in.y) } } : {}), ...(p.out ? { out: { x: r3(p.out.x), y: r3(p.out.y) } } : {}) }));
	const next = { x: r3(b.x + o.x), y: r3(b.y + o.y), width: r3(b.width), height: r3(b.height), rotation: 0 };
	if (next.x === n.x && next.y === n.y && next.width === n.width && next.height === n.height && n.rotation === 0 && JSON.stringify(local) === JSON.stringify(n.points)) return;
	tx.update(n.id, { ...next, points: local });
}

/** Points copies of connectors and annotations at the copies of what they belonged to. */
export function relinkCopies(tx: Transaction, ids: ReadonlyMap<string, string>): void {
	for (const id of ids.values()) {
		const n = tx.doc.get(id);
		if (n?.join && (ids.has(n.join.from) || ids.has(n.join.to))) tx.update(id, { join: { ...n.join, from: ids.get(n.join.from) ?? n.join.from, to: ids.get(n.join.to) ?? n.join.to } });
		if (n?.kit?.for && ids.has(n.kit.for)) tx.update(id, { kit: { ...n.kit, for: ids.get(n.kit.for) } });
	}
}

/** The layers and what belongs with them: connectors between two of them, and those connectors' labels. */
export function withJoins(doc: Doc, ids: string[]): string[] {
	const out = new Set(ids);
	const inside = (id: string) => out.has(id) || doc.ancestors(id).some((a) => out.has(a.id));
	const nodes = [...doc.nodes.values()];
	for (const n of nodes) if (n.join && inside(n.join.from) && inside(n.join.to)) out.add(n.id);
	for (const n of nodes) if (n.kit?.kind === "label" && n.kit.for && out.has(n.kit.for)) out.add(n.id);
	return [...out];
}

/** A connector's path, before it is laid between its ends. */
export function makeConnector(join: Join, dashed: boolean, color: string): DNode {
	return makeNode("path", {
		name: "Connector",
		kit: { kind: "connector" },
		join,
		width: 1,
		height: 1,
		points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
		strokes: [{ color, opacity: 1, width: 2, visible: true, join: "round", ...(dashed ? { style: "dashed" as const, dash: [6, 6] } : {}) }],
		lineStart: "circle",
		lineEnd: "arrow",
	});
}

/** One step of a flow, for reading it as a list. */
export interface FlowStep {
	id: string;
	kind: string;
	text: string;
	next: { to: string; text: string; label: string }[];
}

/** The page's flow as steps in reading order, each with where it leads. */
export function readFlow(doc: Doc, pageId: string): FlowStep[] {
	const joins = [...doc.nodes.values()].filter((n) => n.join && doc.pageOf(n.id)?.id === pageId);
	const ends = new Set(joins.flatMap((n) => [n.join?.from as string, n.join?.to as string]));
	const shapes = doc.must(pageId).children.filter((id) => ends.has(id) || isFlowShape(doc.get(id)?.kit?.kind));
	const all = [...new Set([...shapes, ...ends])].filter((id) => doc.get(id));
	const into = new Set(joins.map((n) => n.join?.to));
	const place = new Map(all.map((id) => [id, doc.worldBounds(id)]));
	const order = (a: string, b: string) => {
		const [p, q] = [place.get(a) as Rect, place.get(b) as Rect];
		return p.x - q.x || p.y - q.y;
	};
	// From where nothing leads in, along the connectors; what is left over last.
	const out: string[] = [];
	const visit = (id: string) => {
		if (out.includes(id)) return;
		out.push(id);
		joins.filter((n) => n.join?.from === id).map((n) => n.join?.to as string).sort(order).forEach(visit);
	};
	all.filter((id) => !into.has(id)).sort(order).forEach(visit);
	[...all].sort(order).forEach(visit);
	return out.map((id) => ({
		id,
		kind: doc.must(id).kit?.kind ?? (doc.get(doc.must(id).parent)?.type === "page" ? "screen" : "layer"),
		text: pieceText(doc, id),
		next: joins.filter((n) => n.join?.from === id).map((n) => ({ to: n.join?.to as string, text: pieceText(doc, n.join?.to as string), label: pieceText(doc, labelOf(doc, n.id)?.id ?? "") })),
	}));
}
