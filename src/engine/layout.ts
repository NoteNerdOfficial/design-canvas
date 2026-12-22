import { Doc, Transaction } from "./document";
import { Point, apply } from "./geometry";
import { TextMeasurer, layoutNodeText } from "./text";
import { AutoLayout, DNode, SizingMode } from "./types";

export type LayoutFrame = DNode & { layout: AutoLayout };

export function hasLayout(n: DNode | null | undefined): n is LayoutFrame {
	return !!n && n.type === "frame" && !!n.layout;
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
		} else if (hasLayout(n)) {
			const { layout: l } = n;
			const kids = this.items(n);
			const horizontal = l.direction === "horizontal";
			const gaps = l.justify === "space-between" || l.justify === "space-around" ? 0 : l.gap * Math.max(0, kids.length - 1);
			const main = kids.reduce((s, k) => s + (horizontal ? k.w : k.h), 0) + gaps;
			const cross = kids.reduce((m, k) => Math.max(m, horizontal ? k.h : k.w), 0);
			const hugW = (horizontal ? main : cross) + l.padding.left + l.padding.right;
			const hugH = (horizontal ? cross : main) + l.padding.top + l.padding.bottom;
			size = { w: sizing.h === "hug" ? hugW : n.width, h: sizing.v === "hug" ? hugH : n.height };
		}
		this.measured.set(n.id, size);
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
		const s = this.measure(root);
		this.place(root, s.w, s.h);
	}
}

/** The outermost auto-layout frame whose layout depends on this node, if any. */
export function layoutRoot(doc: Doc, id: string): DNode | null {
	let cur = doc.get(id);
	let root: DNode | null = hasLayout(cur) ? cur : null;
	let parent = cur ? doc.get(cur.parent) : null;
	while (hasLayout(parent)) {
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

/**
 * Where a point would drop into an auto-layout frame: the child index to
 * insert at and a line (in world space) marking the spot.
 */
export function dropTarget(doc: Doc, frame: LayoutFrame, world: Point, exclude: ReadonlySet<string>): { index: number; flowIndex: number; line: { x1: number; y1: number; x2: number; y2: number } } {
	const l = frame.layout;
	const horizontal = l.direction === "horizontal";
	const p = doc.toLocal(frame.id, world);
	const flow = frame.children.map((id) => doc.must(id)).filter((c) => c.visible && !c.absolute && !exclude.has(c.id));
	const start = (c: DNode) => (horizontal ? c.x : c.y);
	const end = (c: DNode) => (horizontal ? c.x + c.width : c.y + c.height);
	const at = horizontal ? p.x : p.y;
	let k = flow.findIndex((c) => (start(c) + end(c)) / 2 > at);
	if (k < 0) k = flow.length;
	const next = flow[k];
	const prev = flow[k - 1];
	// Index into the full child list, counting layers that are not in the flow.
	const index = next ? frame.children.indexOf(next.id) : prev ? frame.children.indexOf(prev.id) + 1 : frame.children.length;
	const mainStart = horizontal ? l.padding.left : l.padding.top;
	let pos: number;
	if (prev && next) pos = (end(prev) + start(next)) / 2;
	else if (next) pos = Math.max(0, start(next) - Math.min(l.gap, 8) / 2);
	else if (prev) pos = end(prev) + Math.min(l.gap, 8) / 2;
	else pos = mainStart;
	const c0 = horizontal ? l.padding.top : l.padding.left;
	const c1 = horizontal ? frame.height - l.padding.bottom : frame.width - l.padding.right;
	const m = doc.worldMatrix(frame.id);
	const a = apply(m, horizontal ? { x: pos, y: c0 } : { x: c0, y: pos });
	const b = apply(m, horizontal ? { x: pos, y: c1 } : { x: c1, y: pos });
	return { index, flowIndex: k, line: { x1: a.x, y1: a.y, x2: b.x, y2: b.y } };
}
