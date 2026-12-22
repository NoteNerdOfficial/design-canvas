/**
 * Where the engine gets decoded images from. The host (the Obsidian view)
 * reads files from the vault; the engine only asks by path.
 */
export interface ImageSource {
	/** The decoded image, or null while it loads or when it is missing. */
	get(path: string): HTMLImageElement | null;
	/** Resolves when the image has loaded or failed. */
	load(path: string): Promise<HTMLImageElement | null>;
	/** A data: URL of the file, for SVG export. */
	dataUrl(path: string): Promise<string | null>;
}

/** Image paths used by these nodes and everything inside them. */
export function imagePathsIn(nodes: Iterable<{ fills: { type: string; path?: string }[] }>): string[] {
	const out = new Set<string>();
	for (const n of nodes) for (const f of n.fills) if (f.type === "image" && f.path) out.add(f.path);
	return [...out];
}

/** Draw rectangle for an image in a box: fill covers it, fit shows it whole. */
export function imageRect(iw: number, ih: number, w: number, h: number, mode: "fill" | "fit" | "crop", crop?: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
	if (mode === "crop" && crop) return { x: crop.x * w, y: crop.y * h, width: crop.width * w, height: crop.height * h };
	if (iw <= 0 || ih <= 0) return { x: 0, y: 0, width: w, height: h };
	const s = mode !== "fit" ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
	const dw = iw * s;
	const dh = ih * s;
	return { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh };
}
