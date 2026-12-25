/** Size of the agent button beside the selection, and its distance from it. */
const SIZE = 24;
const GAP = 10;
/** Kept between the button and a panel. */
const EDGE = 8;
/** A selection narrower than this on screen has no room for the button inside it. */
const ROOMY = 80;

/**
 * Where the agent button goes for a selection, in screen coordinates: just
 * right of its top-right corner, or, where a panel covers that, inside the
 * corner (left of a small selection). Null when none of the selection's width
 * is in view between the panels.
 */
export function handleSpot(sel: { left: number; right: number; top: number }, view: { left: number; right: number }): { x: number; y: number } | null {
	const min = view.left + EDGE;
	const max = view.right - EDGE - SIZE;
	if (max < min || sel.right <= view.left || sel.left >= view.right) return null;
	const beside = sel.right + GAP;
	if (beside <= max) return { x: Math.max(min, beside), y: sel.top };
	if (sel.right - sel.left < ROOMY) return { x: Math.max(min, Math.min(max, sel.left - GAP - SIZE)), y: sel.top };
	return { x: Math.max(min, Math.min(max, sel.right - GAP - SIZE)), y: sel.top + GAP };
}
