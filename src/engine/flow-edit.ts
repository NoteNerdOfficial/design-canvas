import { type Editor, selects } from "./editor";
import { SIDES, bestSides, canJoin, labelOf, obstaclesFor, namesOn, pieceOf, pulledSide, routeBetween, sideFacing, sidePoint } from "./flow";
import { chainOf, endOf, gapsBetween, holdRun, levelRun, pruned, sharpCorners, splitRun, unbent, withoutRun } from "./flow-bends";
import { STUB, elbow } from "./flow-route";
import { addNext, connectLayers } from "./flow-kit";
import { type Point, type Rect, rectContainsRect } from "./geometry";
import { screenBox } from "./proto-edit";
import { flattenPath } from "./shapes";
import type { DNode, Join, JoinBends, JoinSide } from "./types";

/** A connector being drawn from a layer, or one of its ends being moved to another. */
export interface FlowDrag {
	/** The layer at the end that stays. */
	from: string;
	/** The side it was pulled from, for a new connector. */
	side: JoinSide | null;
	/** Moving an end of this connector, rather than drawing a new one. */
	join?: { id: string; end: "from" | "to" };
	start: Point;
	at: Point;
	over: string | null;
	/** The side of it the pointer is at; none leaves the choice to the connector. */
	overSide: JoinSide | null;
	/** The pointer has gone far enough to be a drag, not a click. */
	moved: boolean;
}

/** How far the pluses sit from a layer's edge, and how far from their middle a press counts. */
const AWAY = 22;
export const PLUS_REACH = 10;

/** The connector picked on its own. */
export function pickedJoin(ed: Editor): DNode | null {
	const n = ed.selection.length === 1 ? ed.doc.get(ed.selection[0]) : undefined;
	return n?.join ? n : null;
}

/** The layer the pluses are for: the selected one, or the flow piece it is part of. */
export function flowAnchor(ed: Editor): DNode | null {
	const id = ed.selection.length === 1 ? ed.selection[0] : null;
	return pieceOf(ed.doc, id) ?? ed.doc.get(id) ?? null;
}

/** The pluses around the selected layer in Flow: click one for the next step, or drag it to what to connect. */
export function flowPluses(ed: Editor): { side: JoinSide; p: Point }[] {
	if (!ed.flowMode || !selects(ed.tool) || ed.selection.length !== 1 || ed.editingTextId || ed.cropId || ed.activeDrag || ed.flowDrag || ed.pen) return [];
	const n = flowAnchor(ed);
	if (!n || n.locked || !canJoin(ed.doc, n.id) || n.kit?.kind === "sheet") return [];
	const b = screenBox(ed, n.id);
	const mid = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
	const at: Record<JoinSide, Point> = { top: { x: mid.x, y: b.y - AWAY }, right: { x: b.x + b.width + AWAY, y: mid.y }, bottom: { x: mid.x, y: b.y + b.height + AWAY }, left: { x: b.x - AWAY, y: mid.y } };
	return SIDES.map((side) => ({ side, p: at[side] }));
}

/** Where a picked connector can be taken hold of, on screen. */
export function joinEnds(ed: Editor): { end: "from" | "to"; p: Point }[] {
	const n = ed.flowDrag || ed.activeDrag ? null : pickedJoin(ed);
	if (!n?.points?.length || !ed.canEdit || n.locked) return [];
	const o = ed.doc.worldBounds(n.id);
	const pts = flattenPath(n.points, false);
	const on = (p: Point) => ed.worldToScreen({ x: o.x + p.x, y: o.y + p.y });
	return [
		{ end: "from", p: on(pts[0]) },
		{ end: "to", p: on(pts[pts.length - 1]) },
	];
}

/** A run shorter than this on screen is too small to take hold of, and one longer than the other also gets a dot for each half. */
const SHORT_RUN = 24;
const LONG_RUN = 130;

/** Something to bend a picked connector by, on screen: a bar that slides a run, a dot that slides half of one, or a pin the line was led through. */
export interface BendHandle {
	kind: "bar" | "dot" | "pin";
	/** The run it is on, or for a pin, which one it is. */
	index: number;
	half?: 0 | 1;
	level: boolean;
	p: Point;
}

/** The corners of a connector as it is drawn, on the canvas. */
function cornersOn(ed: Editor, n: DNode): Point[] {
	const o = ed.doc.worldBounds(n.id);
	return sharpCorners(n.points ?? []).map((p) => ({ x: o.x + p.x, y: o.y + p.y }));
}

/** The picked connector, when it is one that can be bent. */
function bendable(ed: Editor): { n: DNode; join: Join; corners: Point[] } | null {
	const n = ed.flowDrag || ed.activeDrag ? null : pickedJoin(ed);
	if (!n?.join || !ed.canEdit || n.locked || (n.join.route ?? "elbow") !== "elbow" || !ed.doc.get(n.join.from) || !ed.doc.get(n.join.to)) return null;
	const corners = cornersOn(ed, n);
	return corners.length > 1 ? { n, join: n.join, corners } : null;
}

const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Whether a line passes a place. One that something now covers it doesn't. */
const onLine = (corners: Point[], p: Point) => corners.some((b, i) => {
	const a = corners[i - 1];
	return !!a && p.x >= Math.min(a.x, b.x) - 1 && p.x <= Math.max(a.x, b.x) + 1 && p.y >= Math.min(a.y, b.y) - 1 && p.y <= Math.max(a.y, b.y) + 1;
});

/** What a picked connector can be bent by, clear of its label. */
export function bendHandles(ed: Editor): BendHandle[] {
	const it = bendable(ed);
	if (!it) return [];
	const { n, join, corners } = it;
	const label = labelOf(ed.doc, n.id);
	const words = label && screenBox(ed, label.id);
	const free = (p: Point) => !words || !pointInRect(p, { x: words.x - 6, y: words.y - 6, width: words.width + 12, height: words.height + 12 });
	const pins = join.steer ? (join.via ?? []).map((v, index): BendHandle => ({ kind: "pin", index, level: v.axis === "y", p: ed.worldToScreen(v) })).filter((_, i) => onLine(corners, (join.via ?? [])[i])) : [];
	const out: BendHandle[] = [];
	const pts = corners.map((p) => ed.worldToScreen(p));
	for (let i = 1; i < pts.length; i++) {
		const [a, b] = [pts[i - 1], pts[i]];
		const long = Math.hypot(b.x - a.x, b.y - a.y);
		if (long < SHORT_RUN) continue;
		const level = Math.abs(a.y - b.y) < 0.5;
		// Not on top of an end, which is taken hold of to move it.
		const clear = (p: Point) => free(p) && !within(p, pts[0], 16) && !within(p, pts[pts.length - 1], 16) && !pins.some((q) => within(q.p, p, 20));
		const spot = [0.5, 0.35, 0.65, 0.2, 0.8].map((t) => mix(a, b, t)).find(clear);
		if (spot) out.push({ kind: "bar", index: i - 1, level, p: spot });
		if (join.steer || long < LONG_RUN || pts.length === 2) continue;
		for (const half of [0, 1] as const) {
			const p = mix(a, b, half ? 0.82 : 0.18);
			if (clear(p) && !(spot && within(spot, p, 20))) out.push({ kind: "dot", index: i - 1, half, level, p });
		}
	}
	return [...out, ...pins];
}

/** Lets connectors find their own way round what is between their ends, or stops it, which leaves them as they are to bend by hand. */
export function setSteer(ed: Editor, ids: string[], on: boolean): void {
	const kept = new Map(ids.map((id) => [id, on ? null : bendsAsDrawn(ed, id)]));
	ed.updateNodes(ids, (n) => n.join && (n.join = { ...unbent(n.join), steer: on || undefined, ...(kept.get(n.id) ? { bends: kept.get(n.id) as JoinBends } : {}) }), undefined, on ? "Route around frames" : "Stop routing around frames");
}

/** A connector's line as bends made by hand; none when that is how it runs by itself. */
function bendsAsDrawn(ed: Editor, id: string): JoinBends | null {
	const n = ed.doc.get(id);
	return n?.join && (n.join.route ?? "elbow") === "elbow" ? asBends(ed, n.join, cornersOn(ed, n)) : null;
}

function asBends(ed: Editor, join: Join, corners: Point[]): JoinBends | null {
	const line = chainOf(corners);
	if (!line || plainly(ed, join, corners)) return null;
	return { from: line.from, to: line.to, runs: line.chain.slice(1, -1) };
}

/** The line a connector has without any bends. */
function plainRoute(ed: Editor, join: Join): Point[] {
	const [a, b] = [ed.doc.worldBounds(join.from), ed.doc.worldBounds(join.to)];
	const { from, to } = bestSides(a, b, obstaclesFor(ed.doc, join.from, join.to), join.fromSide, join.toSide);
	return elbow(a, from, b, to);
}

function plainly(ed: Editor, join: Join, corners: Point[]): boolean {
	const plain = plainRoute(ed, join);
	return plain.length === corners.length && plain.every((p, i) => within(p, corners[i], 1));
}

/** The line a drag would leave, on screen. */
export function dragRoute(ed: Editor): ReturnType<typeof routeBetween> | null {
	const d = ed.flowDrag;
	if (!d?.moved || !ed.doc.get(d.from)) return null;
	const own = screenBox(ed, d.from);
	const tip: Rect = d.over ? screenBox(ed, d.over) : { x: d.at.x, y: d.at.y, width: 0, height: 0 };
	const side = d.side ?? undefined;
	const at = d.overSide ?? undefined;
	const join = d.join && ed.doc.get(d.join.id)?.join;
	// Moving the start: the line still runs towards the end that stays.
	return d.join?.end === "from" ? routeBetween(tip, own, { fromSide: at, toSide: join?.toSide, route: join?.route }) : routeBetween(own, tip, { fromSide: side ?? join?.fromSide, route: join?.route, toSide: d.over ? at : sideFacing(tip, { x: own.x + own.width / 2, y: own.y + own.height / 2 }) });
}

const pointInRect = (p: Point, r: Rect) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

/** How near a side's dot counts as on it, and how far in from an edge does on the layer an end is already at. */
const DOT_REACH = 14;
const EDGE_REACH = 24;
/** The same where an item in that layer lies under the pointer, which can be joined too. */
const RIM_REACH = 8;

/** The side of a layer a point on screen is at: by its dot, or with a reach, anywhere along it that near. The middle is none of them. */
function sideAt(ed: Editor, id: string, screen: Point, edge = 0): JoinSide | null {
	const b = screenBox(ed, id);
	const inside = pointInRect(screen, b);
	const third = Math.min(b.width, b.height) / 3;
	const off = (side: JoinSide): number => {
		const p = sidePoint(b, side);
		if (!edge) return Math.hypot(p.x - screen.x, p.y - screen.y);
		const x = Math.max(b.x - screen.x, 0, screen.x - b.x - b.width);
		const y = Math.max(b.y - screen.y, 0, screen.y - b.y - b.height);
		return side === "top" || side === "bottom" ? Math.hypot(p.y - screen.y, x) : Math.hypot(p.x - screen.x, y);
	};
	const side = SIDES.reduce((best, s) => (off(s) < off(best) ? s : best));
	return off(side) <= (inside ? Math.min(edge || DOT_REACH, third) : DOT_REACH) ? side : null;
}

const within = (a: Point, b: Point, r: number) => Math.hypot(a.x - b.x, a.y - b.y) <= r;

export interface FlowHost {
	/** A connector was let go over empty canvas: ask what goes there. */
	pickNext?(from: string, side: JoinSide, at: Point): void;
	/** Starts typing into a text layer. */
	type(id: string): void;
}

/** A bend under the pointer: a run of the line as it was when it was taken hold of, or a place a steering line is led through. */
type Pulled = { id: string; start: Point; moved: boolean } & (
	| { kind: "run"; from: JoinSide; to: JoinSide; chain: number[]; now: number[]; run: number; level: boolean; least: number; most: number; spots: number[]; boxes: Rect[] }
	| { kind: "pin"; index: number; axis: "x" | "y"; isNew: boolean }
);

/** The one of some places nearest to another, if it is within reach. */
function closest(all: number[], v: number, reach: number): number | null {
	let best: number | null = null;
	for (const x of all) if (Math.abs(x - v) <= (best === null ? reach : Math.abs(best - v))) best = x;
	return best;
}

/** How far along a line the place on it nearest to a point is. */
function reachOf(corners: Point[], p: Point): number {
	let [best, least, gone] = [0, Infinity, 0];
	for (let i = 1; i < corners.length; i++) {
		const [a, b] = [corners[i - 1], corners[i]];
		const q = { x: Math.max(Math.min(a.x, b.x), Math.min(p.x, Math.max(a.x, b.x))), y: Math.max(Math.min(a.y, b.y), Math.min(p.y, Math.max(a.y, b.y))) };
		const off = Math.hypot(p.x - q.x, p.y - q.y);
		if (off < least) [best, least] = [gone + Math.hypot(q.x - a.x, q.y - a.y), off];
		gone += Math.hypot(b.x - a.x, b.y - a.y);
	}
	return best;
}

/** Adding and joining pieces on the canvas. */
export class FlowEditor {
	constructor(private readonly ed: Editor, private readonly host: FlowHost) {}

	private plusAt(screen: Point): JoinSide | null {
		return flowPluses(this.ed).find((h) => within(h.p, screen, PLUS_REACH + 2))?.side ?? null;
	}

	private endAt(screen: Point): "from" | "to" | null {
		return joinEnds(this.ed).find((h) => within(h.p, screen, 9))?.end ?? null;
	}

	/** The bend being pulled: a run of a chain by how far, or a pin the line is led through. */
	private bend: Pulled | null = null;

	/** What there is to bend the line by under the pointer: one of its handles, or anywhere along a run. */
	private bendAt(screen: Point): BendHandle | null {
		const { ed } = this;
		const it = bendable(ed);
		if (!it) return null;
		const hit = bendHandles(ed).filter((h) => within(h.p, screen, h.kind === "dot" ? 7 : 10)).sort((p, q) => Math.hypot(p.p.x - screen.x, p.p.y - screen.y) - Math.hypot(q.p.x - screen.x, q.p.y - screen.y))[0];
		if (hit) return hit;
		const label = labelOf(ed.doc, it.n.id);
		if (label && pointInRect(screen, screenBox(ed, label.id))) return null;
		const pts = it.corners.map((p) => ed.worldToScreen(p));
		for (let i = 1; i < pts.length; i++) {
			const [a, b] = [pts[i - 1], pts[i]];
			const level = Math.abs(a.y - b.y) < 0.5;
			const [along, off] = level ? (["x", "y"] as const) : (["y", "x"] as const);
			if (Math.abs(a[along] - b[along]) < SHORT_RUN) continue;
			if (screen[along] >= Math.min(a[along], b[along]) && screen[along] <= Math.max(a[along], b[along]) && Math.abs(screen[off] - a[off]) <= 6) return { kind: "bar", index: i - 1, level, p: screen };
		}
		return null;
	}

	/** Takes hold of a handle: nothing changes before it is moved. */
	private takeBend(h: BendHandle, screen: Point): boolean {
		const { ed } = this;
		const it = bendable(ed);
		if (!it) return false;
		const { n, join, corners } = it;
		const base = { id: n.id, start: screen, moved: false };
		if (join.steer) {
			const at = ed.screenToWorld(screen);
			const via = join.via ?? [];
			// A new place goes among the others in the order the line reaches them.
			const index = h.kind === "pin" ? h.index : via.filter((v) => reachOf(corners, v) < reachOf(corners, at)).length;
			this.bend = { ...base, kind: "pin", index, axis: h.level ? "y" : "x", isNew: h.kind !== "pin" };
			return true;
		}
		const line = chainOf(corners);
		if (!line) return false;
		const [a, b] = [ed.doc.worldBounds(join.from), ed.doc.worldBounds(join.to)];
		const [S, T] = [endOf(a, line.from), endOf(b, line.to)];
		let { chain } = line;
		let run = h.index;
		let pts = corners;
		if (h.kind === "dot") {
			const [p, q] = [corners[run], corners[run + 1]];
			const middle = mix(p, q, 0.5);
			chain = splitRun(chain, run, h.level ? middle.x : middle.y);
			// Its corners too, so that the straight part at an end is measured on its own half.
			pts = [...corners.slice(0, run + 1), middle, middle, ...corners.slice(run + 1)];
			run += h.half ? 2 : 0;
		}
		const held = holdRun(pts, chain, run, S, T);
		const plain = chainOf(plainRoute(ed, join));
		const level = levelRun(line.from, held.run);
		const spots = plain?.chain.filter((_, i) => i > 0 && i < plain.chain.length - 1 && levelRun(plain.from, i) === level) ?? [];
		const room = Math.abs(T.along - S.along) / 2;
		const stub = held.chain.length === 3 && S.sign === -T.sign && room > 0 ? Math.min(STUB, room) : STUB;
		const names = namesOn(ed.doc, join.from);
		this.bend = {
			...base,
			kind: "run",
			from: line.from,
			to: line.to,
			chain: held.chain,
			now: held.chain,
			run: held.run,
			level,
			least: Math.max(-Infinity, ...(held.run === 1 && S.sign > 0 ? [S.along + stub] : []), ...(held.run === held.chain.length - 2 && T.sign > 0 ? [T.along + stub] : [])),
			most: Math.min(Infinity, ...(held.run === 1 && S.sign < 0 ? [S.along - stub] : []), ...(held.run === held.chain.length - 2 && T.sign < 0 ? [T.along - stub] : [])),
			spots,
			boxes: [a, b, ...obstaclesFor(ed.doc, join.from, join.to), ...names],
		};
		return true;
	}

	private pullBend(screen: Point, free: boolean): void {
		const { ed, bend: d } = this;
		if (!d) return;
		if (!d.moved) {
			if (within(screen, d.start, 4)) return;
			d.moved = true;
			ed.begin("Bend the connector");
		}
		const z = ed.camera.zoom;
		const at = ed.screenToWorld(screen);
		if (d.kind === "pin") return this.leadThrough(d, at, free);
		const k = d.level ? "y" : "x";
		const auto = d.chain[d.run];
		let v = Math.min(d.most, Math.max(d.least, Math.round(auto + (screen[k] - d.start[k]) / z)));
		const reach: [number, number] = [Math.min(d.chain[d.run - 1], d.chain[d.run + 1]), Math.max(d.chain[d.run - 1], d.chain[d.run + 1])];
		let snapped = false;
		if (!free && ed.snapToObjects) {
			// In line with the runs beside it, or where it runs by itself, before the middle of a gap.
			const inLine = [d.chain[d.run - 2], d.chain[d.run + 2], ...d.spots].filter((x) => x !== undefined);
			const o = d.level ? at.x : at.y;
			const gaps = [...gapsBetween(d.boxes, k, reach), ...gapsBetween(d.boxes, k, [o - 1, o + 1])];
			const to = closest(inLine, v, 8 / z) ?? closest(gaps, v, 12 / z);
			if (to !== null && to >= d.least && to <= d.most) {
				v = to;
				snapped = true;
			}
		}
		d.now = d.chain.map((c, i) => (i === d.run ? v : c));
		this.lay(d.id, { bends: { from: d.from, to: d.to, runs: d.now.slice(1, -1) } });
		ed.guides = snapped ? [{ axis: k, pos: v, from: reach[0], to: reach[1] }] : [];
	}

	/** Leads a steering connector through the gap at the pointer. */
	private leadThrough(d: Pulled & { kind: "pin" }, at: Point, free: boolean): void {
		const { ed } = this;
		const join = ed.doc.get(d.id)?.join;
		if (!join) return;
		const [k, o] = d.axis === "x" ? (["x", "y"] as const) : (["y", "x"] as const);
		const boxes = [ed.doc.worldBounds(join.from), ed.doc.worldBounds(join.to), ...obstaclesFor(ed.doc, join.from, join.to)];
		const all = [...boxes, ...namesOn(ed.doc, join.from)];
		const spot = { x: Math.round(at.x), y: Math.round(at.y) };
		const inside = boxes.some((r) => pointInRect(at, r));
		// Over a layer it goes to the nearest gap, however far.
		const gap = closest(gapsBetween(all, k, [at[o] - 1, at[o] + 1]), at[k], inside ? Infinity : 40 / ed.camera.zoom);
		const snapped = gap !== null && !free && ed.snapToObjects;
		if (snapped) spot[k] = gap;
		const via = [...(join.via ?? [])];
		via.splice(d.index, d.isNew ? 0 : 1, { ...spot, axis: d.axis });
		d.isNew = false;
		this.lay(d.id, { via });
		const half = 40 / ed.camera.zoom;
		ed.guides = snapped ? [{ axis: k, pos: spot[k], from: at[o] - half, to: at[o] + half }] : [];
	}

	/** Changes how a connector is bent. Its ends are noted again as the line is laid. */
	private lay(id: string, how: Pick<Join, "bends" | "via">): void {
		this.ed.updateNodes([id], (n) => n.join && (n.join = { ...unbent(n.join), ...how }), undefined, "Bend the connector");
	}

	/** Lets go of a bend: runs in line become one, and what changes nothing isn't kept. */
	private dropBend(d: Pulled): void {
		const { ed } = this;
		const n = ed.doc.get(d.id);
		if (n?.join && d.kind === "run") {
			const runs = pruned(d.now).slice(1, -1);
			this.lay(d.id, plainly(ed, n.join, cornersOn(ed, n)) ? {} : { bends: { from: d.from, to: d.to, runs } });
		} else if (d.kind === "pin" && n?.join?.via) {
			const was = cornersOn(ed, n);
			const { via } = n.join;
			this.lay(d.id, { via: via.filter((_, i) => i !== d.index) });
			const now = cornersOn(ed, ed.doc.must(d.id));
			if (now.length !== was.length || now.some((p, i) => !within(p, was[i], 1))) this.lay(d.id, { via });
		}
		ed.guides = [];
		ed.commit();
	}

	/** A double-click on a bend made by hand takes it out. */
	doubleClick(screen: Point): boolean {
		const { ed } = this;
		const it = bendable(ed);
		const h = it && bendHandles(ed).find((x) => x.kind !== "dot" && within(x.p, screen, 10));
		if (!it || !h) return false;
		const { n, join, corners } = it;
		if (h.kind === "pin") {
			const via = join.via?.filter((_, i) => i !== h.index);
			this.lay(n.id, via?.length ? { via } : {});
			return true;
		}
		const line = join.bends && chainOf(corners);
		const chain = line && withoutRun(line.chain, h.index);
		if (!line || !chain) return false;
		ed.begin("Bend the connector");
		this.lay(n.id, { bends: { from: line.from, to: line.to, runs: chain.slice(1, -1) } });
		if (plainly(ed, join, cornersOn(ed, ed.doc.must(n.id)))) this.lay(n.id, {});
		ed.commit();
		return true;
	}

	/** Notes the plus under the pointer; true while there is one. */
	hover(screen: Point): boolean {
		const side = this.ed.spacePan ? null : this.plusAt(screen);
		if (side !== this.ed.flowHover) {
			this.ed.flowHover = side;
			this.ed.emit("overlay");
		}
		return !!side;
	}

	down(screen: Point, adding = false): boolean {
		const ed = this.ed;
		const side = this.plusAt(screen);
		const from = side && flowAnchor(ed)?.id;
		if (from) ed.flowDrag = { from, side, start: screen, at: screen, over: null, overSide: null, moved: false };
		else {
			const end = this.endAt(screen);
			const n = end && pickedJoin(ed);
			if (!end || !n?.join) {
				const r = adding ? null : this.bendAt(screen);
				if (!r) return false;
				return this.takeBend(r, screen);
			}
			ed.flowDrag = { from: end === "from" ? n.join.to : n.join.from, side: null, join: { id: n.id, end }, start: screen, at: screen, over: null, overSide: null, moved: false };
		}
		ed.flowHover = null;
		ed.emit("overlay");
		return true;
	}

	/**
	 * The layer a connector let go here would join: a whole piece, or the item
	 * under the pointer in a frame. The frame itself is joined over its empty
	 * space, or anywhere in it with whole.
	 */
	private target(screen: Point, whole: boolean, from: string): string | null {
		const { doc } = this.ed;
		// The frames the start is in can't be its target, but what is beside it in them can.
		const path = this.ed.hitPath(this.ed.screenToWorld(screen), true).filter((n) => !doc.isAncestor(n.id, from));
		if (!path.length) return null;
		const piece = pieceOf(doc, path[0].id);
		const about = doc.get(from)?.kit?.kind;
		// Annotations point at the very layer, words included.
		const exact = about === "note" || about === "numbered" || about === "question";
		const id = piece?.id ?? (whole ? path[0] : exact ? path[path.length - 1] : this.item(path)).id;
		return id !== from && canJoin(doc, id) && !doc.isAncestor(id, from) ? id : null;
	}

	/** The item meant by a point, given the layers there from the outermost in. */
	private item(path: DNode[]): DNode {
		const { doc } = this.ed;
		// What an instance holds comes from its component, so it is joined whole.
		const inst = path.findIndex((n) => n.instanceOf);
		let i = inst >= 0 ? inst : path.length - 1;
		// The words or icon on a button stand for the button.
		if (i > 0 && path[i - 1].parent !== this.ed.pageId && (path[i].type === "text" || path[i].type === "icon") && path[i - 1].type === "frame" && path[i - 1].children.length === 1) i--;
		// A layer that fills the one it is in, such as a background or what holds its content, is that one's empty space.
		const size = (n: DNode) => {
			const b = doc.worldBounds(n.id);
			return b.width * b.height;
		};
		while (i > 0 && size(path[i]) >= size(path[i - 1]) * 0.8) i--;
		return path[i];
	}

	/** What a connector let go here would join, and at which side of it. */
	private aim(d: FlowDrag, screen: Point, whole: boolean): [string | null, JoinSide | null] {
		const { ed } = this;
		const over = this.target(screen, whole, d.from);
		// An end pulled along the layer it is at goes to the nearest side, whatever lies there in it or behind it.
		const now = d.join && ed.doc.get(d.join.id)?.join?.[d.join.end];
		if (now && !(whole && over !== now) && (!over || over === now || pointInRect(screen, screenBox(ed, now)) || rectContainsRect(ed.doc.worldBounds(over), ed.doc.worldBounds(now)))) {
			const item = over && ed.doc.isAncestor(now, over);
			const side = item ? (sideAt(ed, now, screen) ?? sideAt(ed, now, screen, RIM_REACH)) : sideAt(ed, now, screen, EDGE_REACH);
			if (side) return [now, side];
		}
		// A dot can be reached for from just outside its layer.
		if (d.over && !whole && d.over !== over) {
			const side = sideAt(ed, d.over, screen);
			if (side) return [d.over, side];
		}
		return [over, over ? sideAt(ed, over, screen) : null];
	}

	move(screen: Point, whole: boolean, free = false): boolean {
		const ed = this.ed;
		if (this.bend) {
			this.pullBend(screen, free);
			return true;
		}
		const d = ed.flowDrag;
		if (!d) return false;
		d.at = screen;
		d.moved ||= !within(screen, d.start, 4);
		[d.over, d.overSide] = d.moved ? this.aim(d, screen, whole) : [null, null];
		ed.emit("overlay");
		return true;
	}

	up(): boolean {
		const ed = this.ed;
		if (this.bend) {
			if (this.bend.moved) this.dropBend(this.bend);
			this.bend = null;
			return true;
		}
		const d = ed.flowDrag;
		if (!d) return false;
		ed.flowDrag = null;
		if (d.join) {
			const { id, end } = d.join;
			const { over, overSide } = d;
			if (over && d.moved)
				ed.updateNodes([id], (n) => n.join && (n.join = { ...unbent(n.join), [end]: over, [end === "from" ? "fromSide" : "toSide"]: overSide ?? undefined }), undefined, "Move the connector");
		} else if (!d.moved) {
			const made = addNext(ed, d.from, d.side as JoinSide);
			if (made.text) this.host.type(made.text);
		} else if (d.over) {
			const toSide = d.overSide ?? undefined;
			connectLayers(ed, d.from, d.over, { fromSide: pulledSide(ed.doc, d.from, d.over, d.side as JoinSide, toSide), toSide });
		}
		else this.host.pickNext?.(d.from, d.side as JoinSide, ed.screenToWorld(d.at));
		ed.emit("overlay");
		return true;
	}

	/** Gives up a drag under way. */
	cancel(): boolean {
		if (this.bend) {
			this.ed.guides = [];
			if (this.bend.moved) this.ed.cancel();
			this.bend = null;
			return true;
		}
		if (!this.ed.flowDrag) return false;
		this.ed.flowDrag = null;
		this.ed.emit("overlay");
		return true;
	}

	cursor(screen: Point): string | null {
		const pull = (level: boolean) => (level ? "ns-resize" : "ew-resize");
		if (this.bend) return this.bend.kind === "pin" ? "grabbing" : pull(this.bend.level);
		if (this.ed.flowDrag) return this.ed.flowDrag.moved ? "crosshair" : "pointer";
		if (this.plusAt(screen)) return "pointer";
		if (this.endAt(screen)) return "grab";
		const r = this.bendAt(screen);
		return r && (r.kind === "pin" ? "grab" : pull(r.level));
	}
}

/** The text a double-click on a flow piece types into: the one under the pointer, or its main words. */
export function wordsToType(ed: Editor, piece: DNode, path: DNode[]): string | null {
	const deepest = path[path.length - 1];
	if (deepest?.type === "text") return deepest.id;
	// In a sheet, a press beside the words of a section is for that section.
	const near = [...path].reverse().map((n) => ed.doc.descendants(n.id).filter((x) => x.type === "text" && x.kitPart !== "heading" && x.kitPart !== "tag" && x.kitPart !== "number")).find((l) => l.length);
	const own = near ?? ed.doc.descendants(piece.id).filter((x) => x.type === "text");
	return own[0]?.id ?? null;
}
