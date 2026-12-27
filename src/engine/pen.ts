import type { Editor } from "./editor";
import { apply, invert, Point } from "./geometry";
import { canEditAsPath, cutAtPoint, cutSegment, insertPoint, nearestSegment, shapeToPoints, toggleBend } from "./path-edit";
import { fittedContours, pathBox } from "./shapes";
import { isHead } from "./line-ends";
import { DNode, LineCap, PathPoint } from "./types";

/** What the renderer draws for the pen: the path so far and its points, in world space. */
export interface PenOverlay {
	points: PathPoint[];
	closed: boolean;
	/** The other outlines of the path being edited, such as its holes. */
	others?: PathPoint[][];
	/** Where the next segment would go while drawing. */
	cursor: Point | null;
	/** The point being dragged or last placed; its handles are shown. */
	active: number | null;
	/** Drawing near the first point would close the path. */
	closing: boolean;
	/** While editing points: what a click does. */
	mode: PenEditMode;
}

/** What a click does while editing a path's points: move them, add one on a segment, bend one, or cut there. */
export type PenEditMode = "select" | "add" | "bend" | "cut";

/** Keys that choose a mode while editing points. */
export const PEN_MODE_KEYS: Record<string, PenEditMode> = { v: "select", p: "add", b: "bend", c: "cut" };

/** Screen distance (px) for picking a point or handle. */
const PICK = 7;

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

type Drag =
	| { kind: "new-handle"; index: number; moved?: boolean; bend?: boolean }
	| { kind: "point"; index: number; start: Point; orig: PathPoint[] }
	| { kind: "handle"; index: number; side: "in" | "out"; free?: boolean };

/**
 * The pen: click to add corners, drag to pull out curve handles, click the
 * first point to close, Enter or Escape to finish. Double-clicking a path
 * edits its points: drag points or handles, double-click a point to switch
 * it between corner and curve, Delete to remove it.
 */
export class PenController {
	/** Points of the path being drawn or edited, in world space. */
	private points: PathPoint[] = [];
	/** The edited path's other outlines, such as its holes, in world space. */
	private others: PathPoint[][] = [];
	private closed = false;
	private parentId: string | null = null;
	/** The path layer whose points are being edited, or null while drawing a new one. */
	editId: string | null = null;
	private drag: Drag | null = null;
	private cursor: Point | null = null;
	private active: number | null = null;
	/** What a click does while editing points. */
	mode: PenEditMode = "select";

	constructor(private ed: Editor) {}

	/** The point last picked or added, if any. */
	get activeIndex(): number | null {
		return this.active;
	}

	setMode(mode: PenEditMode): void {
		if (!this.editId) return;
		this.mode = mode;
		this.show();
	}

	/** Drawing a new path or editing one's points. */
	get busy(): boolean {
		return this.points.length > 0 || this.editId !== null;
	}

	get drawing(): boolean {
		return this.editId === null && this.points.length > 0;
	}

	/** Starts editing a path layer's points. */
	edit(id: string): void {
		let n = this.ed.doc.get(id);
		if (!n || n.locked) return;
		// A rectangle, ellipse, polygon or line becomes a path first, looking the same.
		if (n.type !== "path") {
			if (!canEditAsPath(n)) return;
			const shape = shapeToPoints(n);
			if (!shape) return;
			const was = n.type;
			this.ed.transact("Edit as path", (tx) =>
				tx.update(id, {
					type: "path",
					points: shape.points,
					closed: shape.closed,
					height: was === "line" ? 0.01 : n?.height,
					cornerRadius: 0,
					cornerRadii: undefined,
					pointCount: undefined,
					innerRadius: undefined,
				}),
			);
			n = this.ed.doc.must(id);
		}
		this.finish();
		this.mode = "select";
		this.editId = id;
		[this.points, ...this.others] = toWorld(this.ed, n);
		this.closed = !!n.closed;
		this.active = null;
		this.ed.select([id]);
		this.show();
	}

	/** Pointer down in world space; returns true when the pen used it. */
	down(world: Point, screen: Point, alt: boolean): boolean {
		const ed = this.ed;
		const pick = PICK / ed.camera.zoom;
		if (this.editId) {
			let hit = this.pickAt(world, pick);
			const switched = !hit && this.switchOutline(world, pick);
			if (switched) hit = this.pickAt(world, pick);
			const seg = hit ? null : nearestSegment(this.points, this.closed, world);
			const onSegment = seg && seg.distance <= pick ? seg : null;
			if (this.mode === "cut" && (hit || onSegment)) {
				this.cut(hit && !hit.side ? { point: hit.index } : onSegment ? { segment: onSegment.index } : null);
				return true;
			}
			if (this.mode === "bend" && hit && !hit.side) {
				const p = this.points[hit.index];
				this.active = hit.index;
				if (p.in || p.out) {
					this.points = toggleBend(this.points, this.closed, hit.index);
					ed.transact("Bend point", () => this.writeBack());
					this.show();
					return true;
				}
				ed.begin("Bend point");
				this.drag = { kind: "new-handle", index: hit.index, bend: true };
				this.show();
				return true;
			}
			if (this.mode === "add" && !hit && onSegment) {
				const r = insertPoint(this.points, this.closed, onSegment.index, onSegment.t);
				ed.begin("Add point");
				this.points = r.points;
				this.active = r.index;
				this.writeBack();
				this.drag = { kind: "point", index: r.index, start: world, orig: this.points.map(copyPoint) };
				this.show();
				return true;
			}
			if (!hit && switched) return true;
			if (!hit) {
				this.finish();
				return false;
			}
			ed.begin("Edit path");
			if (hit.side) {
				this.drag = { kind: "handle", index: hit.index, side: hit.side, free: this.mode === "bend" };
			} else {
				this.drag = { kind: "point", index: hit.index, start: world, orig: this.points.map(copyPoint) };
				// Alt-pressing a corner pulls out new handles.
				if (alt) this.drag = { kind: "new-handle", index: hit.index };
			}
			this.active = hit.index;
			this.show();
			return true;
		}

		// Drawing.
		if (this.points.length >= 2 && dist(world, this.points[0]) <= pick) {
			this.closed = true;
			this.commitDraft();
			return true;
		}
		if (!this.points.length) this.parentId = ed.frameAt(world)?.id ?? null;
		this.points.push({ x: world.x, y: world.y });
		this.active = this.points.length - 1;
		this.drag = { kind: "new-handle", index: this.active };
		this.cursor = null;
		void screen;
		this.show();
		return true;
	}

	/** Pointer move; returns true when the pen used it. */
	move(world: Point, shift: boolean): boolean {
		const d = this.drag;
		if (!d) {
			if (!this.drawing) return false;
			this.cursor = shift ? snap45(this.points[this.points.length - 1], world) : world;
			this.show();
			return true;
		}
		const p = this.points[d.index];
		if (d.kind === "new-handle") {
			d.moved = true;
			const out = { x: world.x - p.x, y: world.y - p.y };
			if (Math.hypot(out.x, out.y) * this.ed.camera.zoom < 3) {
				delete p.in;
				delete p.out;
			} else {
				p.out = out;
				p.in = { x: -out.x, y: -out.y };
			}
		} else if (d.kind === "handle") {
			const v = { x: world.x - p.x, y: world.y - p.y };
			p[d.side] = v;
			// The opposite handle stays in line, so the curve stays smooth; bending moves one alone.
			const other = d.side === "in" ? "out" : "in";
			const o = p[other];
			if (o && !d.free) {
				const len = Math.hypot(o.x, o.y);
				const vl = Math.hypot(v.x, v.y) || 1;
				p[other] = { x: (-v.x / vl) * len, y: (-v.y / vl) * len };
			}
		} else {
			let dx = world.x - d.start.x;
			let dy = world.y - d.start.y;
			if (shift) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
			const o = d.orig[d.index];
			p.x = o.x + dx;
			p.y = o.y + dy;
		}
		if (this.editId) this.writeBack();
		this.show();
		return true;
	}

	/** Pointer up; returns true when the pen used it. */
	up(): boolean {
		const d = this.drag;
		if (!d) return false;
		// Bending a corner with a click and no drag gives it smooth handles.
		if (d.kind === "new-handle" && d.bend && !d.moved) {
			this.points = toggleBend(this.points, this.closed, d.index);
			this.writeBack();
		}
		this.drag = null;
		if (this.editId) this.ed.commit();
		this.show();
		return true;
	}

	/** Double-click while editing: a point switches between corner and curve. */
	doubleClick(world: Point): boolean {
		if (!this.editId) return false;
		const hit = this.pickAt(world, PICK / this.ed.camera.zoom);
		if (!hit || hit.side) return false;
		const p = this.points[hit.index];
		if (p.in || p.out) {
			delete p.in;
			delete p.out;
		} else {
			const n = this.points.length;
			const prev = this.points[(hit.index - 1 + n) % n];
			const next = this.points[(hit.index + 1) % n];
			const v = { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 };
			p.out = v;
			p.in = { x: -v.x, y: -v.y };
		}
		this.ed.transact("Edit path", () => this.writeBack());
		this.show();
		return true;
	}

	/** Enter, Escape, Delete and Backspace; returns true when used. */
	key(key: string): boolean {
		if (!this.busy) return false;
		const mode = this.editId ? PEN_MODE_KEYS[key.toLowerCase()] : undefined;
		if (mode) {
			this.setMode(mode);
			return true;
		}
		if (key === "Enter" || key === "Escape") {
			this.finish();
			return true;
		}
		if ((key === "Delete" || key === "Backspace") && this.active !== null) {
			if (this.drawing) {
				this.points.pop();
				this.active = this.points.length ? this.points.length - 1 : null;
				if (!this.points.length) this.reset();
			} else if (this.points.length > 2) {
				this.points.splice(this.active, 1);
				this.active = null;
				this.ed.transact("Delete point", () => this.writeBack());
			}
			this.show();
			return true;
		}
		return false;
	}

	/** Ends drawing (keeping a path of two or more points) or editing. */
	finish(): void {
		if (this.drag && this.editId) this.ed.commit();
		this.drag = null;
		if (this.drawing) {
			if (this.points.length >= 2) this.commitDraft();
			else this.reset();
			return;
		}
		this.reset();
	}

	private reset(): void {
		this.points = [];
		this.others = [];
		this.closed = false;
		this.editId = null;
		this.parentId = null;
		this.cursor = null;
		this.active = null;
		this.drag = null;
		this.mode = "select";
		this.ed.pen = null;
		this.ed.emit("overlay");
	}

	/** Makes the drawn points into a path layer. */
	private commitDraft(): void {
		const ed = this.ed;
		const pts = this.points.map(copyPoint);
		const closed = this.closed;
		const parentId = this.parentId;
		this.reset();
		const box = pathBox(pts, closed);
		const local = pts.map((p) => ({ ...p, x: p.x - box.x, y: p.y - box.y }));
		const parent = parentId ? ed.doc.get(parentId) : null;
		const color = ed.textColorFor(parent?.id ?? ed.pageId);
		const n = ed.createNode(
			"path",
			{ x: box.x, y: box.y, width: Math.max(box.width, 0.01), height: Math.max(box.height, 0.01) },
			{ points: local, closed, strokes: [{ color, opacity: 1, width: 2, visible: true }], name: closed ? "Shape" : "Path" },
			parent?.id,
		);
		ed.select([n.id]);
		ed.setTool("move");
	}

	/** Writes the edited world points back into the layer, refitting its box. */
	private writeBack(): void {
		const id = this.editId;
		if (!id) return;
		const ed = this.ed;
		const toLocal = invert(ed.doc.worldMatrix(id));
		const [local, ...more] = [this.points, ...this.others].map((list) => list.map((p) => {
			const q: PathPoint = apply(toLocal, p);
			for (const side of ["in", "out"] as const) {
				const h = p[side];
				if (!h) continue;
				const tip = apply(toLocal, { x: p.x + h.x, y: p.y + h.y });
				q[side] = { x: tip.x - q.x, y: tip.y - q.y };
			}
			return q;
		}));
		const box = pathBox(local, this.closed, more);
		const fromBox = (p: PathPoint) => ({ ...p, x: p.x - box.x, y: p.y - box.y });
		const origin = apply(ed.doc.worldMatrix(id), { x: box.x, y: box.y });
		ed.transact("Edit path", (tx) => {
			tx.update(id, {
				closed: this.closed,
				points: local.map(fromBox),
				...(more.length ? { contours: more.map((c) => c.map(fromBox)) } : {}),
				width: Math.max(box.width, 0.01),
				height: Math.max(box.height, 0.01),
			});
			ed.placeAt(tx, id, origin);
		});
	}

	/**
	 * Cuts at a point or a segment. A closed path opens there; an open one
	 * splits, and the second piece becomes a new layer styled like this one.
	 */
	private cut(at: { point: number } | { segment: number } | null): void {
		const id = this.editId;
		// A shape with holes has no single line to cut.
		if (!id || !at || this.others.length) return;
		const ed = this.ed;
		const pieces = "point" in at ? cutAtPoint(this.points, this.closed, at.point) : cutSegment(this.points, this.closed, at.segment);
		if (!pieces.length) return;
		const n = ed.doc.must(id);
		ed.begin("Cut path");
		this.points = pieces[0].points;
		this.closed = pieces[0].closed;
		this.active = null;
		this.writeBack();
		const rest = pieces[1];
		// Each piece keeps the end it had; where they came apart, neither has a head.
		const open = (c: LineCap | undefined) => (c && isHead(c) ? "none" : c);
		const ends = { lineStart: open(n.lineStart), lineEnd: n.lineEnd };
		if (rest && ends.lineEnd !== undefined) ed.transact("Cut path", (tx) => tx.update(id, { lineEnd: open(ends.lineEnd) }));
		let second: string | null = null;
		if (rest) {
			const box = pathBox(rest.points, false);
			const local = rest.points.map((p) => ({ ...p, x: p.x - box.x, y: p.y - box.y }));
			const parent = ed.doc.get(n.parent ?? "");
			const created = ed.createNode(
				"path",
				{ x: box.x, y: box.y, width: Math.max(box.width, 0.01), height: Math.max(box.height, 0.01) },
				{ points: local, closed: false, ...(ends.lineStart ? { lineStart: ends.lineStart } : {}), ...(ends.lineEnd ? { lineEnd: ends.lineEnd } : {}), name: n.name, fills: n.fills.map((f) => ({ ...f })), strokes: n.strokes.map((s) => ({ ...s })), effects: n.effects.map((e) => ({ ...e })), opacity: n.opacity },
				parent && parent.type !== "page" ? parent.id : undefined,
			);
			second = created.id;
		}
		ed.commit();
		// The piece being edited stays selected; the other is a layer of its own.
		ed.select([id]);
		void second;
		this.mode = "select";
		this.show();
	}

	/** Makes the outline whose point or edge is under a world point the one being edited. The order of outlines doesn't change what is drawn. */
	private switchOutline(world: Point, r: number): boolean {
		if (!this.others.length || !this.closed) return false;
		const own = nearestSegment(this.points, this.closed, world);
		if (own && own.distance <= r) return false;
		const i = this.others.findIndex((c) => (nearestSegment(c, true, world)?.distance ?? Infinity) <= r);
		if (i < 0) return false;
		[this.points, this.others[i]] = [this.others[i], this.points];
		this.active = null;
		this.show();
		return true;
	}

	/** The point or handle under a world point, handles of the active point first. */
	private pickAt(world: Point, r: number): { index: number; side?: "in" | "out" } | null {
		if (this.active !== null) {
			const p = this.points[this.active];
			for (const side of ["in", "out"] as const) {
				const h = p?.[side];
				if (h && dist(world, { x: p.x + h.x, y: p.y + h.y }) <= r) return { index: this.active, side };
			}
		}
		let best: { index: number; d: number } | null = null;
		this.points.forEach((p, index) => {
			const d = dist(world, p);
			if (d <= r && (!best || d < best.d)) best = { index, d };
		});
		return best ? { index: (best as { index: number }).index } : null;
	}

	private show(): void {
		const pick = PICK / this.ed.camera.zoom;
		this.ed.pen = {
			points: this.points,
			closed: this.closed,
			...(this.others.length ? { others: this.others } : {}),
			cursor: this.cursor,
			active: this.active,
			closing: this.drawing && this.points.length >= 2 && !!this.cursor && dist(this.cursor, this.points[0]) <= pick,
			mode: this.mode,
		};
		this.ed.emit("overlay");
	}
}

function copyPoint(p: PathPoint): PathPoint {
	const q: PathPoint = { x: p.x, y: p.y };
	if (p.in) q.in = { ...p.in };
	if (p.out) q.out = { ...p.out };
	return q;
}

/** A path layer's outlines in world space, the main one first, handles as world offsets. */
function toWorld(ed: Editor, n: DNode): PathPoint[][] {
	const m = ed.doc.worldMatrix(n.id);
	return fittedContours(n).map((c) => c.map((p) => {
		const q: PathPoint = apply(m, p);
		for (const side of ["in", "out"] as const) {
			const h = p[side];
			if (!h) continue;
			const tip = apply(m, { x: p.x + h.x, y: p.y + h.y });
			q[side] = { x: tip.x - q.x, y: tip.y - q.y };
		}
		return q;
	}));
}

/** The point moved onto the nearest 45° line from an anchor. */
function snap45(from: Point, to: Point): Point {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const len = Math.hypot(dx, dy);
	const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
	return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
}
