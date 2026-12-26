import { type Editor, selects } from "./editor";
import type { Point } from "./geometry";

export const VARIANT_REACH = 10;

/** The + under a selected main component, variant or component set, which adds a variant: where it is on screen. */
export function variantButton(ed: Editor): Point | null {
	if (!ed.canEdit || !selects(ed.tool) || ed.selection.length !== 1 || ed.editingTextId || ed.cropId || ed.activeDrag) return null;
	const n = ed.doc.get(ed.selection[0]);
	if (!n || n.locked || !(n.isComponent || n.isComponentSet)) return null;
	const parent = ed.doc.get(n.parent);
	const b = ed.doc.worldBounds(parent?.isComponentSet ? parent.id : n.id);
	const p = ed.worldToScreen({ x: b.x + b.width / 2, y: b.y + b.height });
	// Below the label with the size.
	return { x: p.x, y: p.y + 44 };
}

export function overVariantButton(ed: Editor, screen: Point): boolean {
	const p = variantButton(ed);
	return !!p && Math.hypot(screen.x - p.x, screen.y - p.y) <= VARIANT_REACH;
}
