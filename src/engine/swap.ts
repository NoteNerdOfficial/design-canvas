import { type Editor, selects } from "./editor";
import type { Point, Rect } from "./geometry";

/** The dot in the middle of each of two selected layers: dragging one onto the other layer swaps them. */
export interface SwapHandle {
	id: string;
	other: string;
	/** On screen. */
	p: Point;
}

/** A swap being dragged. */
export interface SwapDrag {
	id: string;
	other: string;
	/** How far the dot has gone, in the design's units. */
	by: Point;
	/** Over the other layer, so letting go swaps them. */
	over: boolean;
}

/** On screen, how large a layer has to be for a dot to leave room to grab the layer itself. */
const SMALLEST = 28;
export const SWAP_REACH = 8;

export function swapHandles(ed: Editor): SwapHandle[] {
	const pair = ed.canEdit && selects(ed.tool) && !ed.editingTextId && !ed.cropId ? ed.swapPair() : null;
	if (!pair) return [];
	const z = ed.camera.zoom;
	const boxes = pair.map((n) => ed.doc.worldBounds(n.id));
	if (boxes.some((b) => Math.min(b.width, b.height) * z < SMALLEST)) return [];
	const [p, q] = boxes.map((b) => ed.worldToScreen({ x: b.x + b.width / 2, y: b.y + b.height / 2 }));
	// One on top of the other: there is nothing to drag across.
	if (Math.hypot(p.x - q.x, p.y - q.y) < SWAP_REACH * 2 + 4) return [];
	return [
		{ id: pair[0].id, other: pair[1].id, p },
		{ id: pair[1].id, other: pair[0].id, p: q },
	];
}

export function swapHandleAt(ed: Editor, screen: Point): SwapHandle | null {
	return swapHandles(ed).find((h) => Math.hypot(screen.x - h.p.x, screen.y - h.p.y) <= SWAP_REACH) ?? null;
}

export function inside(p: Point, r: Rect): boolean {
	return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
}
