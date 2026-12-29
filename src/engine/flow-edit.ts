import { type Editor, selects } from "./editor";
import { type BendRun, SIDES, bentElbow, bestSides, canJoin, labelOf, obstaclesFor, pieceOf, pulledSide, routeBetween, sideFacing, sidePoint } from "./flow";
import { addNext, connectLayers } from "./flow-kit";
import { type Point, type Rect, rectContainsRect } from "./geometry";
import { screenBox } from "./proto-edit";
import { flattenPath } from "./shapes";
import type { DNode, JoinSide } from "./types";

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

/** A run shorter than this on screen is too small to take hold of: the connector is as good as straight. */
const SHORT_RUN = 24;

/** The run of a picked connector that can be pulled to bend it elsewhere, on screen, with its handle clear of the label. */
export function joinBend(ed: Editor): (BendRun & { id: string; by: number; handle: Point }) | null {
	const n = ed.flowDrag || ed.activeDrag ? null : pickedJoin(ed);
	const j = n?.join;
	if (!n || !j || !ed.canEdit || n.locked || (j.route ?? "elbow") !== "elbow" || !ed.doc.get(j.from) || !ed.doc.get(j.to)) return null;
	const [a, b] = [ed.doc.worldBounds(j.from), ed.doc.worldBounds(j.to)];
	const { from, to } = bestSides(a, b, obstaclesFor(ed.doc, j.from, j.to), j.fromSide, j.toSide);
	const { run, round } = bentElbow(a, from, b, to, j.bend);
	const long = (r: BendRun) => Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y) * ed.camera.zoom;
	const r = run && long(run) < SHORT_RUN && round ? round : run;
	if (!r || long(r) < SHORT_RUN) return null;
	const [p, q] = [ed.worldToScreen(r.a), ed.worldToScreen(r.b)];
	const along = (t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
	const label = labelOf(ed.doc, n.id);
	const covered = label && pointInRect(along(0.5), screenBox(ed, label.id));
	return { ...r, a: p, b: q, id: n.id, by: j.bend?.axis === r.axis ? j.bend.by : 0, handle: along(covered ? 0.2 : 0.5) };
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

/** Adding and joining pieces on the canvas. */
export class FlowEditor {
	constructor(private readonly ed: Editor, private readonly host: FlowHost) {}

	private plusAt(screen: Point): JoinSide | null {
		return flowPluses(this.ed).find((h) => within(h.p, screen, PLUS_REACH + 2))?.side ?? null;
	}

	private endAt(screen: Point): "from" | "to" | null {
		return joinEnds(this.ed).find((h) => within(h.p, screen, 9))?.end ?? null;
	}

	/** The bend being pulled: where the pointer took hold of it, and where it was then. */
	private bend: { id: string; axis: "x" | "y"; auto: number; least: number; most: number; at: number; from: number; moved: boolean } | null = null;

	private bendAt(screen: Point) {
		const r = joinBend(this.ed);
		if (!r) return null;
		const label = labelOf(this.ed.doc, r.id);
		if (label && pointInRect(screen, screenBox(this.ed, label.id))) return null;
		const [along, off] = r.axis === "x" ? (["y", "x"] as const) : (["x", "y"] as const);
		const on = screen[along] >= Math.min(r.a[along], r.b[along]) && screen[along] <= Math.max(r.a[along], r.b[along]) && Math.abs(screen[off] - r.a[off]) <= 6;
		return on || within(r.handle, screen, 9) ? r : null;
	}

	private pullBend(screen: Point): void {
		const { ed, bend: d } = this;
		if (!d) return;
		if (!d.moved) {
			if (Math.abs(screen[d.axis] - d.at) < 4) return;
			d.moved = true;
			ed.begin("Bend the connector");
		}
		const pull = d.from + (screen[d.axis] - d.at) / ed.camera.zoom;
		const by = Math.round(Math.min(d.most, Math.max(d.least, d.auto + pull)) - d.auto);
		// Near where it would be by itself, it goes back to that.
		const bend = Math.abs(by) * ed.camera.zoom < 6 ? undefined : { axis: d.axis, by };
		ed.updateNodes([d.id], (n) => n.join && (n.join = { ...n.join, bend }), undefined, "Bend the connector");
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
				this.bend = { id: r.id, axis: r.axis, auto: r.auto, least: r.least, most: r.most, at: screen[r.axis], from: r.by, moved: false };
				return true;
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

	move(screen: Point, whole: boolean): boolean {
		const ed = this.ed;
		if (this.bend) {
			this.pullBend(screen);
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
			if (this.bend.moved) ed.commit();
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
				ed.updateNodes([id], (n) => n.join && (n.join = { ...n.join, [end]: over, bend: undefined, [end === "from" ? "fromSide" : "toSide"]: overSide ?? undefined }), undefined, "Move the connector");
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
		const pull = (axis: "x" | "y") => (axis === "x" ? "ew-resize" : "ns-resize");
		if (this.bend) return pull(this.bend.axis);
		if (this.ed.flowDrag) return this.ed.flowDrag.moved ? "crosshair" : "pointer";
		if (this.plusAt(screen)) return "pointer";
		if (this.endAt(screen)) return "grab";
		const r = this.bendAt(screen);
		return r && pull(r.axis);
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
