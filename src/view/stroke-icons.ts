import { addIcon } from "obsidian";

/** Icons for stroke position, joins and caps, drawn in the 100-unit box Obsidian's icons use. */
const ICONS: Record<string, string> = {
	// Position: the shape's edge as a thin line, the stroke as a band inside, on or outside it.
	"dc-stroke-inside": '<rect x="31" y="31" width="38" height="38" fill="none" stroke="currentColor" stroke-width="12"/><rect x="25" y="25" width="50" height="50" fill="none" stroke="currentColor" stroke-width="3" opacity="0.55"/>',
	"dc-stroke-center": '<rect x="25" y="25" width="50" height="50" fill="none" stroke="currentColor" stroke-width="12" opacity="0.85"/><rect x="25" y="25" width="50" height="50" fill="none" style="stroke: var(--background-secondary, #fff)" stroke-width="3"/>',
	"dc-stroke-outside": '<rect x="19" y="19" width="62" height="62" fill="none" stroke="currentColor" stroke-width="12"/><rect x="25" y="25" width="50" height="50" fill="none" stroke="currentColor" stroke-width="3" opacity="0.55"/>',
	// Joins: one corner drawn with each.
	"dc-join-miter": '<path d="M24 82V24h58" fill="none" stroke="currentColor" stroke-width="16" stroke-linejoin="miter"/>',
	"dc-join-round": '<path d="M24 82V24h58" fill="none" stroke="currentColor" stroke-width="16" stroke-linejoin="round"/>',
	"dc-join-bevel": '<path d="M24 82V24h58" fill="none" stroke="currentColor" stroke-width="16" stroke-linejoin="bevel"/>',
	// Caps: a line's end against a guide where the line stops.
	"dc-cap-butt": '<path d="M14 50h52" fill="none" stroke="currentColor" stroke-width="20" stroke-linecap="butt"/><path d="M66 22v56" stroke="currentColor" stroke-width="3" opacity="0.55"/>',
	"dc-cap-round": '<path d="M14 50h52" fill="none" stroke="currentColor" stroke-width="20" stroke-linecap="round"/><path d="M66 22v56" stroke="currentColor" stroke-width="3" opacity="0.55"/>',
	"dc-cap-square": '<path d="M14 50h52" fill="none" stroke="currentColor" stroke-width="20" stroke-linecap="square"/><path d="M66 22v56" stroke="currentColor" stroke-width="3" opacity="0.55"/>',
	// Variable binding: a diamond, outlined when free and filled when bound.
	"dc-variable": '<path d="M50 14 86 50 50 86 14 50Z" fill="none" stroke="currentColor" stroke-width="9" stroke-linejoin="round"/>',
	"dc-variable-bound": '<path d="M50 14 86 50 50 86 14 50Z" fill="currentColor" stroke="currentColor" stroke-width="9" stroke-linejoin="round"/>',
	// Tile: four repeats of one square.
	"dc-tile": '<g fill="none" stroke="currentColor" stroke-width="8"><rect x="16" y="16" width="30" height="30" rx="4"/><rect x="54" y="16" width="30" height="30" rx="4"/><rect x="16" y="54" width="30" height="30" rx="4"/><rect x="54" y="54" width="30" height="30" rx="4"/></g>',
};

let registered = false;

/** Adds the panel's own icons once. */
export function registerPanelIcons(): void {
	if (registered) return;
	registered = true;
	for (const [id, svg] of Object.entries(ICONS)) addIcon(id, svg);
}
