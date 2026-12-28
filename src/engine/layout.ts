import { keepsAspect } from "./aspect";
import { Doc, Transaction } from "./document";
import type { Point, Rect } from "./geometry";
import { TextMeasurer, layoutNodeText } from "./text";
import { AutoLayout, DNode, SizingMode } from "./types";

export type LayoutFrame = DNode & { layout: AutoLayout };

export function hasLayout(n: DNode | null | undefined): n is LayoutFrame {
	return !!n && n.type === "frame" && !!n.layout;
}

/** A layer's children as the layers panel lists them: in flow order for auto layout, else the front of the stack first. */
export function listedChildren(n: DNode): string[] {
	return hasLayout(n) ? [...n.children] : [...n.children].reverse();
}

export function defaultLayout(direction: AutoLayout["direction"] = "vertical"): AutoLayout {
	return { direction, gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, justify: "start", align: "start" };
}

interface Size {
	w: number;
	h: number;
}

/** Empty space held in an auto-layout frame where dragged layers will land. */
export interface LayoutSlot {
	frame: string;
	/** Position among the frame's flowing children. */
	index: number;
	w: number;
	h: number;
	/** Where the last layout put it, in the frame's own space. */
	at?: Rect;
}

/** A flowing child, or the slot (node null). */
interface Item {
	node: DNode | null;
	w: number;
	h: number;
}

/** The sizing that applies to a node: hug only means something for auto-layout frames and text. */
export function sizingOf(n: DNode, parent: DNode | null | undefined): { h: SizingMode; v: SizingMode } {
	const s = n.sizing ?? { h: "fixed", v: "fixed" };
	const fillOk = hasLayout(parent) && !n.absolute;
	const fix = (m: SizingMode, hugOk: boolean): SizingMode => (m === "fill" && !fillOk ? "fixed" : m === "hug" && !hugOk ? "fixed" : m);
	if (n.type === "text") {
		const h: SizingMode = s.h === "fill" && fillOk ? "fill" : n.textResize === "width" ? "hug" : "fixed";
		const v: SizingMode = s.v === "fill" && fillOk ? "fill" : n.textResize === "fixed" ? "fixed" : "hug";
		return { h, v };
	}
	const hugOk = hasLayout(n);
	return { h: fix(s.h, hugOk), v: fix(s.v, hugOk) };
}

/**
 * Lays out auto-layout frames: a measure pass works out hug sizes from the
 * leaves up, then a place pass hands fill space down and positions children.
 */
export class LayoutEngine {
	private measured = new Map<string, Size>();

	constructor(
		private readonly tx: Transaction,
		private readonly measurer: TextMeasurer,
		/** Layers being dragged: left out of the flow until dropped. */
		private readonly floating: ReadonlySet<string> = new Set(),
		private readonly slot: LayoutSlot | null = null,
	) {}

	private get doc(): Doc {
		return this.tx.doc;
	}

	private flow(frame: DNode): DNode[] {
		return frame.children.map((id) => this.doc.must(id)).filter((c) => c.visible && !c.absolute && !this.floating.has(c.id));
	}

	/** Flowing children with their wanted sizes, plus the slot when it is in this frame. */
	private items(frame: DNode): Item[] {
		const items: Item[] = this.flow(frame).map((c) => ({ node: c, ...this.measure(c) }));
		if (this.slot && this.slot.frame === frame.id) items.splice(Math.min(this.slot.index, items.length), 0, { node: null, w: this.slot.w, h: this.slot.h });
		return items;
	}

	/** The size a node wants by itself (its hug size where it hugs, else its current size). */
	measure(n: DNode): Size {
		const cached = this.measured.get(n.id);
		if (cached) return cached;
		const parent = this.doc.get(n.parent);
		const sizing = sizingOf(n, parent);
		let size: Size = { w: n.width, h: n.height };
		if (n.type === "text") {
			const t = layoutNodeText({ ...n, textResize: sizing.h === "hug" ? "width" : "height" }, this.measurer);
			if (t) {
				const round = (v: number) => Math.ceil(v * 100) / 100;
				size = { w: sizing.h === "hug" ? round(Math.max(1, t.width)) : n.width, h: sizing.v === "hug" ? round(t.height) : n.height };
			}
		} else if (hasLayout(n) && n.layout.direction === "grid") {
			const g = this.gridMetrics(n, this.items(n));
			const l = n.layout;
			const hugW = g.cols * g.colW + l.gap * Math.max(0, g.cols - 1) + l.padding.left + l.padding.right;
			const hugH = g.rowH.reduce((a, b) => a + b, 0) + g.rowGap * Math.max(0, g.rowH.length - 1) + l.padding.top + l.padding.bottom;
			size = { w: sizing.h === "hug" ? hugW : n.width, h: sizing.v === "hug" ? hugH : n.height };
		} else if (hasLayout(n)) {
			const { layout: l } = n;
			const kids = this.items(n);
			const horizontal = l.direction === "horizontal";
			const gaps = l.justify === "space-between" || l.justify === "space-around" ? 0 : l.gap * Math.max(0, kids.length - 1);
			const main = kids.reduce((s, k) => s + (horizontal ? k.w : k.h), 0) + gaps;
			const cross = kids.reduce((m, k) => Math.max(m, horizontal ? k.h : k.w), 0);
			const hugW = (horizontal ? main : cross) + l.padding.left + l.padding.right;
			const hugH = (horizontal ? cross : main) + l.padding.top + l.padding.bottom;
			size = { w: sizing.h === "hug" ? hugW : n.width, h: sizing.v === "hug" ? Math.max(hugH, n.minHeight ?? 0) : n.height };
		}
		this.measured.set(n.id, size);
		return size;
	}

	/** A grid's columns, widest cell and each row's tallest cell, from its items' wanted sizes. */
	private gridMetrics(n: LayoutFrame, kids: Item[]): { cols: number; colW: number; rowH: number[]; rowGap: number } {
		const l = n.layout;
		const cols = Math.max(1, Math.round(l.columns ?? 2));
		const rows = Math.ceil(kids.length / cols);
		const rowH = Array.from({ length: rows }, (_, r) => kids.slice(r * cols, r * cols + cols).reduce((m, k) => Math.max(m, k.h), 0));
		const colW = kids.reduce((m, k) => Math.max(m, k.w), 0);
		return { cols, colW, rowH, rowGap: l.rowGap ?? l.gap };
	}

	/** Places a grid's children in rows of equal columns; fill takes the whole cell. */
	private placeGrid(n: LayoutFrame, w: number, h: number): void {
		const l = n.layout;
		const pad = l.padding;
		const kids = this.items(n);
		const g = this.gridMetrics(n, kids);
		const sizing = sizingOf(n, this.doc.get(n.parent));
		const innerW = w - pad.left - pad.right;
		const innerH = h - pad.top - pad.bottom;
		const cellW = sizing.h === "hug" ? g.colW : Math.max(1, (innerW - l.gap * (g.cols - 1)) / g.cols);
		// A grid of fixed height shares it between its rows; one that hugs gives each row its tallest cell.
		const rowH = sizing.v === "hug" || !g.rowH.length ? g.rowH : g.rowH.map(() => Math.max(1, (innerH - g.rowGap * (g.rowH.length - 1)) / g.rowH.length));
		let top = pad.top;
		kids.forEach((k, i) => {
			const r = Math.floor(i / g.cols);
			const c = i % g.cols;
			if (c === 0 && r > 0) top += rowH[r - 1] + g.rowGap;
			if (!k.node) {
				if (this.slot) this.slot.at = { x: pad.left + c * (cellW + l.gap), y: top, width: Math.min(k.w, cellW), height: Math.min(k.h, rowH[r]) };
				return;
			}
			const s = sizingOf(k.node, n);
			const [cw, ch] = this.keepAspect(k.node, s, s.h === "fill" ? cellW : k.w, s.v === "fill" ? rowH[r] : k.h);
			const left = pad.left + c * (cellW + l.gap);
			const dx = l.justify === "center" ? (cellW - cw) / 2 : l.justify === "end" ? cellW - cw : 0;
			const dy = l.align === "center" ? (rowH[r] - ch) / 2 : l.align === "end" ? rowH[r] - ch : 0;
			const x = left + dx;
			const y = top + dy;
			if (k.node.x !== x || k.node.y !== y || k.node.rotation !== 0) this.tx.update(k.node.id, { x, y, rotation: 0 });
			this.place(this.doc.must(k.node.id), cw, ch);
		});
	}

	/** Set when a side followed the other in the last pass. */
	private followed = false;

	/** The size a child gets: with its proportions locked and one side filling, the other side follows. */
	private keepAspect(c: DNode, s: { h: SizingMode; v: SizingMode }, w: number, h: number): [number, number] {
		if (!keepsAspect(c) || !(s.h === "fill" ? s.v === "fixed" : s.v === "fill" && s.h === "fixed")) return [w, h];
		const size: [number, number] = s.h === "fill" ? [w, Math.max(1, (w * c.height) / c.width)] : [Math.max(1, (h * c.width) / c.height), h];
		if (Math.abs(size[0] - c.width) > 0.001 || Math.abs(size[1] - c.height) > 0.001) this.followed = true;
		return size;
	}

	/** Gives a node its final size and, for auto-layout frames, places its children. */
	place(n: DNode, w: number, h: number): void {
		if (n.width !== w || n.height !== h) {
			const patch: Partial<DNode> = { width: w, height: h };
			// Text given a width by its parent wraps instead of growing.
			if (n.type === "text" && n.textResize === "width" && w !== n.width && sizingOf(n, this.doc.get(n.parent)).h === "fill") patch.textResize = "height";
			this.tx.update(n.id, patch);
		}
		if (!hasLayout(n)) return;
		if (n.layout.direction === "grid") return this.placeGrid(n, w, h);
		const l = n.layout;
		const horizontal = l.direction === "horizontal";
		const pad = l.padding;
		const innerMain = (horizontal ? w - pad.left - pad.right : h - pad.top - pad.bottom);
		const innerCross = (horizontal ? h - pad.top - pad.bottom : w - pad.left - pad.right);
		const kids = this.items(n);
		const info = kids.map((k) => {
			const s = k.node ? sizingOf(k.node, n) : { h: "fixed", v: "fixed" };
			return { c: k.node, fillMain: (horizontal ? s.h : s.v) === "fill", fillCross: (horizontal ? s.v : s.h) === "fill", main: horizontal ? k.w : k.h, cross: horizontal ? k.h : k.w };
		});
		const spaceBetween = l.justify === "space-between" && kids.length > 1;
		const spaceAround = l.justify === "space-around" && kids.length > 0;
		const gapTotal = spaceBetween || spaceAround ? 0 : l.gap * Math.max(0, kids.length - 1);
		const fixedMain = info.filter((i) => !i.fillMain).reduce((s, i) => s + i.main, 0);
		const fills = info.filter((i) => i.fillMain).length;
		const share = fills ? Math.max(1, (innerMain - gapTotal - fixedMain) / fills) : 0;
		for (const i of info) {
			if (i.fillMain) i.main = share;
			if (i.fillCross) i.cross = Math.max(1, innerCross);
			if (!i.c) continue;
			const [cw, ch] = this.keepAspect(i.c, sizingOf(i.c, n), horizontal ? i.main : i.cross, horizontal ? i.cross : i.main);
			[i.main, i.cross] = horizontal ? [cw, ch] : [ch, cw];
		}
		const used = info.reduce((s, i) => s + i.main, 0);
		// Space around: equal space on both sides of each item, so half a gap at the ends.
		const around = spaceAround ? Math.max(0, (innerMain - used) / kids.length) : 0;
		const gap = spaceBetween ? Math.max(0, (innerMain - used) / (kids.length - 1)) : spaceAround ? around : l.gap;
		const free = innerMain - used - gapTotal;
		let cursor = spaceAround ? around / 2 : spaceBetween || l.justify === "start" ? 0 : l.justify === "center" ? free / 2 : free;
		for (const i of info) {
			const crossOffset = l.align === "start" ? 0 : l.align === "center" ? (innerCross - i.cross) / 2 : innerCross - i.cross;
			const x = horizontal ? pad.left + cursor : pad.left + crossOffset;
			const y = horizontal ? pad.top + crossOffset : pad.top + cursor;
			const cw = horizontal ? i.main : i.cross;
			const ch = horizontal ? i.cross : i.main;
			if (!i.c) {
				if (this.slot) this.slot.at = { x, y, width: cw, height: ch };
				cursor += i.main + gap;
				continue;
			}
			if (i.c.x !== x || i.c.y !== y || i.c.rotation !== 0) this.tx.update(i.c.id, { x, y, rotation: 0 });
			this.place(this.doc.must(i.c.id), cw, ch);
			cursor += i.main + gap;
		}
	}

	/** Lays out a whole auto-layout tree from its outermost frame. */
	run(root: DNode): void {
		// A side that followed another can change what hugs around it, which is only known once it is placed.
		for (let pass = 0; pass < 3; pass++) {
			this.followed = false;
			const s = this.measure(root);
			this.place(root, s.w, s.h);
			if (!this.followed) return;
			this.measured.clear();
		}
	}
}

/** The outermost auto-layout frame whose layout depends on this node, if any. */
export function layoutRoot(doc: Doc, id: string): DNode | null {
	let cur = doc.get(id);
	let root: DNode | null = hasLayout(cur) ? cur : null;
	let parent = cur ? doc.get(cur.parent) : null;
	// A layer placed by hand in an auto-layout frame is not part of its flow: it lays out by itself.
	while (hasLayout(parent) && !cur?.absolute) {
		root = parent;
		cur = parent;
		parent = doc.get(cur.parent);
	}
	return root;
}

/** Re-runs auto layout for every tree an edit touched. */
/** True when nothing that shapes a frame's own layout changed: it only moved. Its children's changes are checked on their own. */
function onlyMoved(before: DNode | null, after: DNode): boolean {
	if (!before) return false;
	return (
		before.width === after.width &&
		before.height === after.height &&
		before.visible === after.visible &&
		before.children.length === after.children.length &&
		before.children.every((c, i) => c === after.children[i]) &&
		JSON.stringify(before.layout) === JSON.stringify(after.layout) &&
		JSON.stringify(before.sizing) === JSON.stringify(after.sizing)
	);
}

export function settleLayout(tx: Transaction, measurer: TextMeasurer, floating: ReadonlySet<string> = new Set(), slot: LayoutSlot | null = null): void {
	const roots = new Set<string>();
	for (const id of [...tx.changes.keys(), ...(slot ? [slot.frame] : [])]) {
		const n = tx.doc.get(id);
		const before = tx.changes.get(id)?.before;
		// Taken out of its frame's flow, or put back: the others close up or make room.
		if (n && before && !before.absolute !== !n.absolute) {
			const around = layoutRoot(tx.doc, n.parent ?? "");
			if (around) roots.add(around.id);
		}
		const r = layoutRoot(tx.doc, id);
		if (!r) continue;
		// A layout frame that only moved lays out the same; dragging many frames stays fast.
		if (r.id === id && id !== slot?.frame && onlyMoved(tx.changes.get(id)?.before ?? null, r)) continue;
		roots.add(r.id);
	}
	for (const id of roots) {
		const n = tx.doc.get(id);
		if (n) new LayoutEngine(tx, measurer, floating, slot).run(n);
	}
}

/** A place among a frame's children: in the whole list, and counting only the flowing ones. */
export interface DropSpot {
	index: number;
	flowIndex: number;
}

function flowing(doc: Doc, frame: LayoutFrame, exclude: ReadonlySet<string>): DNode[] {
	return frame.children.map((id) => doc.must(id)).filter((c) => c.visible && !c.absolute && !exclude.has(c.id));
}

/** The place before the k-th flowing child, counting layers that are not in the flow. */
function spotAt(frame: LayoutFrame, flow: DNode[], k: number): DropSpot {
	const next = flow[k];
	const prev = flow[k - 1];
	return { index: next ? frame.children.indexOf(next.id) : prev ? frame.children.indexOf(prev.id) + 1 : frame.children.length, flowIndex: k };
}

/** Where a layer comes to lie in an auto-layout frame when it is brought in at a point. */
export function dropTarget(doc: Doc, frame: LayoutFrame, world: Point, exclude: ReadonlySet<string>): DropSpot {
	const horizontal = frame.layout.direction === "horizontal";
	const p = doc.toLocal(frame.id, world);
	const flow = flowing(doc, frame, exclude);
	if (frame.layout.direction === "grid") {
		if (!flow.length) return spotAt(frame, flow, 0);
		const far = (c: DNode) => Math.hypot(c.x + c.width / 2 - p.x, c.y + c.height / 2 - p.y);
		const best = flow.reduce((b, c, i) => (far(c) < far(flow[b]) ? i : b), 0);
		return spotAt(frame, flow, p.x > flow[best].x + flow[best].width / 2 ? best + 1 : best);
	}
	const k = flow.findIndex((c) => (horizontal ? c.x + c.width / 2 > p.x : c.y + c.height / 2 > p.y));
	return spotAt(frame, flow, k < 0 ? flow.length : k);
}

/**
 * Where a layer already held over a frame moves to, given its box now and the
 * place kept open for it. It trades places with a neighbour once its leading
 * edge passes the neighbour's middle; as the neighbour then moves the other
 * way, going back takes at least the gap between them, so nothing flickers.
 */
export function shiftTarget(doc: Doc, frame: LayoutFrame, box: Rect, exclude: ReadonlySet<string>, from: number): DropSpot {
	const flow = flowing(doc, frame, exclude);
	const c = doc.toLocal(frame.id, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
	let k = Math.max(0, Math.min(from, flow.length));
	if (frame.layout.direction === "grid") {
		// The cell its middle is over becomes its own.
		const i = flow.findIndex((n) => c.x >= n.x && c.x <= n.x + n.width && c.y >= n.y && c.y <= n.y + n.height);
		const last = flow[flow.length - 1];
		if (i >= 0) k = i >= k ? i + 1 : i;
		else if (last && (c.y > last.y + last.height || (c.y > last.y && c.x > last.x + last.width))) k = flow.length;
		return spotAt(frame, flow, k);
	}
	const horizontal = frame.layout.direction === "horizontal";
	const middle = (n: DNode) => (horizontal ? n.x + n.width / 2 : n.y + n.height / 2);
	const at = horizontal ? c.x : c.y;
	const half = (horizontal ? box.width : box.height) / 2;
	const start = k;
	while (k < flow.length && at + half > middle(flow[k])) k++;
	if (k === start) while (k > 0 && at - half < middle(flow[k - 1])) k--;
	return spotAt(frame, flow, k);
}
