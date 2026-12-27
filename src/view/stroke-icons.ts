import { addIcon } from "obsidian";

/** Icons for stroke position, joins and caps, drawn in the 100-unit box Obsidian's icons use. */
const ICONS: Record<string, string> = {
	// Position: the shape's edge as a thin line, the stroke as a band inside, on or outside it.
	"dc-stroke-inside": '<rect x="31" y="31" width="38" height="38" fill="none" stroke="currentColor" stroke-width="12"/><rect x="25" y="25" width="50" height="50" fill="none" stroke="currentColor" stroke-width="3" opacity="0.55"/>',
	"dc-stroke-center": '<rect x="25" y="25" width="50" height="50" fill="none" stroke="currentColor" stroke-width="12" opacity="0.85"/><rect x="25" y="25" width="50" height="50" fill="none" style="stroke: var(--background-secondary, #fff)" stroke-width="3"/>',
	"dc-stroke-outside": '<rect x="19" y="19" width="62" height="62" fill="none" stroke="currentColor" stroke-width="12"/><rect x="25" y="25" width="50" height="50" fill="none" stroke="currentColor" stroke-width="3" opacity="0.55"/>',
	// Sides: a faint square with one edge drawn heavy.
	"dc-side-top": '<rect x="20" y="20" width="60" height="60" fill="none" stroke="currentColor" stroke-width="5" opacity="0.35"/><path d="M14 20 H86" stroke="currentColor" stroke-width="13"/>',
	"dc-side-right": '<rect x="20" y="20" width="60" height="60" fill="none" stroke="currentColor" stroke-width="5" opacity="0.35"/><path d="M80 14 V86" stroke="currentColor" stroke-width="13"/>',
	"dc-side-bottom": '<rect x="20" y="20" width="60" height="60" fill="none" stroke="currentColor" stroke-width="5" opacity="0.35"/><path d="M14 80 H86" stroke="currentColor" stroke-width="13"/>',
	"dc-side-left": '<rect x="20" y="20" width="60" height="60" fill="none" stroke="currentColor" stroke-width="5" opacity="0.35"/><path d="M20 14 V86" stroke="currentColor" stroke-width="13"/>',
	// Joins: the stroke as a hatched band round one corner, its outer edge drawn with each join.
	"dc-join-miter": '<clipPath id="dcjm"><path d="M20 88 V20 H88 V50 H50 V88 Z"/></clipPath><g clip-path="url(#dcjm)" stroke="currentColor" stroke-width="3" opacity="0.6"><path d="M-100 100 L0 0"/><path d="M-89 100 L11 0"/><path d="M-78 100 L22 0"/><path d="M-67 100 L33 0"/><path d="M-56 100 L44 0"/><path d="M-45 100 L55 0"/><path d="M-34 100 L66 0"/><path d="M-23 100 L77 0"/><path d="M-12 100 L88 0"/><path d="M-1 100 L99 0"/><path d="M10 100 L110 0"/><path d="M21 100 L121 0"/><path d="M32 100 L132 0"/><path d="M43 100 L143 0"/><path d="M54 100 L154 0"/><path d="M65 100 L165 0"/><path d="M76 100 L176 0"/><path d="M87 100 L187 0"/><path d="M98 100 L198 0"/></g><path d="M20 88 V20 H88 M50 88 V50 H88" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="miter"/>',
	"dc-join-round": '<clipPath id="dcjr"><path d="M20 88 V56 A36 36 0 0 1 56 20 H88 V50 H50 V88 Z"/></clipPath><g clip-path="url(#dcjr)" stroke="currentColor" stroke-width="3" opacity="0.6"><path d="M-100 100 L0 0"/><path d="M-89 100 L11 0"/><path d="M-78 100 L22 0"/><path d="M-67 100 L33 0"/><path d="M-56 100 L44 0"/><path d="M-45 100 L55 0"/><path d="M-34 100 L66 0"/><path d="M-23 100 L77 0"/><path d="M-12 100 L88 0"/><path d="M-1 100 L99 0"/><path d="M10 100 L110 0"/><path d="M21 100 L121 0"/><path d="M32 100 L132 0"/><path d="M43 100 L143 0"/><path d="M54 100 L154 0"/><path d="M65 100 L165 0"/><path d="M76 100 L176 0"/><path d="M87 100 L187 0"/><path d="M98 100 L198 0"/></g><path d="M20 88 V56 A36 36 0 0 1 56 20 H88 M50 88 V50 H88" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="miter"/>',
	"dc-join-bevel": '<clipPath id="dcjb"><path d="M20 88 V52 L52 20 H88 V50 H50 V88 Z"/></clipPath><g clip-path="url(#dcjb)" stroke="currentColor" stroke-width="3" opacity="0.6"><path d="M-100 100 L0 0"/><path d="M-89 100 L11 0"/><path d="M-78 100 L22 0"/><path d="M-67 100 L33 0"/><path d="M-56 100 L44 0"/><path d="M-45 100 L55 0"/><path d="M-34 100 L66 0"/><path d="M-23 100 L77 0"/><path d="M-12 100 L88 0"/><path d="M-1 100 L99 0"/><path d="M10 100 L110 0"/><path d="M21 100 L121 0"/><path d="M32 100 L132 0"/><path d="M43 100 L143 0"/><path d="M54 100 L154 0"/><path d="M65 100 L165 0"/><path d="M76 100 L176 0"/><path d="M87 100 L187 0"/><path d="M98 100 L198 0"/></g><path d="M20 88 V52 L52 20 H88 M50 88 V50 H88" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="miter"/>',
	// Caps: the stroke as a band, its centre line ending at a dot where the path ends.
	"dc-cap-butt": '<path d="M94 34 H32 V66 H94" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="miter"/><path d="M38 50 H94" stroke="currentColor" stroke-width="4"/><circle cx="32" cy="50" r="6" fill="none" stroke="currentColor" stroke-width="4"/>',
	"dc-cap-round": '<path d="M94 34 H32 A16 16 0 0 0 32 66 H94" fill="none" stroke="currentColor" stroke-width="5"/><path d="M38 50 H94" stroke="currentColor" stroke-width="4"/><circle cx="32" cy="50" r="6" fill="none" stroke="currentColor" stroke-width="4"/>',
	"dc-cap-square": '<path d="M94 34 H16 V66 H94" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="miter"/><path d="M38 50 H94" stroke="currentColor" stroke-width="4"/><circle cx="32" cy="50" r="6" fill="none" stroke="currentColor" stroke-width="4"/>',
	// Variable binding: a diamond, outlined when free and filled when bound.
	"dc-variable": '<path d="M50 14 86 50 50 86 14 50Z" fill="none" stroke="currentColor" stroke-width="9" stroke-linejoin="round"/>',
	"dc-variable-bound": '<path d="M50 14 86 50 50 86 14 50Z" fill="currentColor" stroke="currentColor" stroke-width="9" stroke-linejoin="round"/>',
	// Ellipse arc: start (a circle with an arrow along it), sweep (a filled wedge), ratio (a ring).
	"dc-arc-start": '<path d="M78 34 A34 34 0 1 0 84 54" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><path d="M50 50 H86" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><path d="M66 20 80 34 64 44" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>',
	"dc-arc-sweep": '<circle cx="50" cy="50" r="34" fill="none" stroke="currentColor" stroke-width="8"/><path d="M50 50 V16 A34 34 0 1 1 16 50 Z" fill="currentColor"/>',
	"dc-arc-ratio": '<circle cx="50" cy="50" r="34" fill="none" stroke="currentColor" stroke-width="8"/><circle cx="50" cy="50" r="15" fill="none" stroke="currentColor" stroke-width="8"/>',
	// Requests for agents: a speech bubble open at its top right, where an outlined four-pointed star sits.
	"dc-agent-review": '<g fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="M42 16 H24 A10 10 0 0 0 14 26 V88 L32 72 H72 A10 10 0 0 0 82 62 V58"/><path d="M73 6 C75 19 80 24 93 26 C80 28 75 33 73 46 C71 33 66 28 53 26 C66 24 71 19 73 6 Z"/></g>',
	// Type: line height, letter spacing, vertical trim, and the shared styles' four dots.
	"dc-line-height": '<g fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 14 H82"/><path d="M18 86 H82"/><path d="M32 70 50 30 68 70"/><path d="M39 56 H61"/></g>',
	"dc-letter-spacing": '<g fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18 V82"/><path d="M86 18 V82"/><path d="M32 70 50 30 68 70"/><path d="M39 56 H61"/></g>',
	"dc-trim-none": '<g fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 12 H82"/><path d="M18 88 H82"/><path d="M34 66 50 34 66 66"/><path d="M40 55 H60"/></g>',
	"dc-trim-cap": '<g fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 24 H82"/><path d="M18 76 H82"/><path d="M34 76 50 24 66 76"/><path d="M40 58 H60"/></g>',
	"dc-styles": '<g fill="none" stroke="currentColor" stroke-width="8"><circle cx="30" cy="30" r="12"/><circle cx="70" cy="30" r="12"/><circle cx="30" cy="70" r="12"/><circle cx="70" cy="70" r="12"/></g>',
	// Settings: two upright sliders, one set low and one high.
	"dc-sliders": '<g fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"><path d="M31 14 V56"/><circle cx="31" cy="70" r="14"/><circle cx="69" cy="30" r="14"/><path d="M69 44 V86"/></g>',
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
