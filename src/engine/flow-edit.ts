import { type Editor, selects } from "./editor";
import { SIDES, canJoin, pieceOf, routeBetween, sideFacing } from "./flow";
import { addNext, connectLayers } from "./flow-kit";
import type { Point, Rect } from "./geometry";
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

/** The line a drag would leave, on screen. */
export function dragRoute(ed: Editor): ReturnType<typeof routeBetween> | null {
	const d = ed.flowDrag;
	if (!d?.moved || !ed.doc.get(d.from)) return null;
	const own = screenBox(ed, d.from);
	const tip: Rect = d.over ? screenBox(ed, d.over) : { x: d.at.x, y: d.at.y, width: 0, height: 0 };
	const side = d.side ?? undefined;
	// Moving the start: the line still runs towards the end that stays.
	return d.join?.end === "from" ? routeBetween(tip, own, {}) : routeBetween(own, tip, { fromSide: side, toSide: d.over ? undefined : sideFacing(tip, { x: own.x + own.width / 2, y: own.y + own.height / 2 }) });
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

	/** Notes the plus under the pointer; true while there is one. */
	hover(screen: Point): boolean {
		const side = this.ed.spacePan ? null : this.plusAt(screen);
		if (side !== this.ed.flowHover) {
			this.ed.flowHover = side;
			this.ed.emit("overlay");
		}
		return !!side;
	}

	down(screen: Point): boolean {
		const ed = this.ed;
		const side = this.plusAt(screen);
		const from = side && flowAnchor(ed)?.id;
		if (from) ed.flowDrag = { from, side, start: screen, at: screen, over: null, moved: false };
		else {
			const end = this.endAt(screen);
			const n = end && pickedJoin(ed);
			if (!end || !n?.join) return false;
			ed.flowDrag = { from: end === "from" ? n.join.to : n.join.from, side: null, join: { id: n.id, end }, start: screen, at: screen, over: null, moved: false };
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

	move(screen: Point, whole: boolean): boolean {
		const ed = this.ed;
		const d = ed.flowDrag;
		if (!d) return false;
		d.at = screen;
		d.moved ||= !within(screen, d.start, 4);
		d.over = d.moved ? this.target(screen, whole, d.from) : null;
		ed.emit("overlay");
		return true;
	}

	up(): boolean {
		const ed = this.ed;
		const d = ed.flowDrag;
		if (!d) return false;
		ed.flowDrag = null;
		if (d.join) {
			const { id, end } = d.join;
			const over = d.over;
			if (over && d.moved)
				ed.updateNodes([id], (n) => n.join && (n.join = { ...n.join, [end]: over, fromSide: undefined, toSide: undefined }), undefined, "Move the connector");
		} else if (!d.moved) {
			const made = addNext(ed, d.from, d.side as JoinSide);
			if (made.text) this.host.type(made.text);
		} else if (d.over) connectLayers(ed, d.from, d.over);
		else this.host.pickNext?.(d.from, d.side as JoinSide, ed.screenToWorld(d.at));
		ed.emit("overlay");
		return true;
	}

	/** Gives up a drag under way. */
	cancel(): boolean {
		if (!this.ed.flowDrag) return false;
		this.ed.flowDrag = null;
		this.ed.emit("overlay");
		return true;
	}

	cursor(screen: Point): string | null {
		if (this.ed.flowDrag) return this.ed.flowDrag.moved ? "crosshair" : "pointer";
		if (this.plusAt(screen)) return "pointer";
		return this.endAt(screen) ? "grab" : null;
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
