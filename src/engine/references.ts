import { DNode } from "./types";

/** Splits link text into its path and its "#heading" part. */
export function splitLink(raw: string): { path: string; subpath: string } {
	// Typed wikilinks work too: [[Note#Heading|shown text]].
	const m = /^\s*!?\[\[([^\]|]*)(?:\|[^\]]*)?\]\]\s*$/.exec(raw);
	const link = m ? m[1] : raw;
	const i = link.indexOf("#");
	return i < 0 ? { path: link, subpath: "" } : { path: link.slice(0, i), subpath: link.slice(i) };
}

/** True when link text could have meant the file that used to be at oldPath. */
export function linkMeant(link: string, oldPath: string): boolean {
	const path = splitLink(link).path.trim().toLowerCase();
	if (!path) return false;
	const old = oldPath.toLowerCase();
	const noExt = old.replace(/\.md$/, "");
	const base = noExt.split("/").pop() ?? noExt;
	return path === old || path === noExt || path === base || path === (old.split("/").pop() ?? old);
}

export interface ReferenceFix {
	/** The new path for an image, or null to leave it. */
	image(path: string): string | null;
	/** The new link text for a layer link, or null to leave it. */
	link(link: string): string | null;
}

/**
 * Applies path and link changes to layers. Returns the changed layers'
 * new properties by id.
 */
export function fixReferences(nodes: Iterable<DNode>, fix: ReferenceFix): Map<string, Partial<DNode>> {
	const out = new Map<string, Partial<DNode>>();
	for (const n of nodes) {
		const patch: Partial<DNode> = {};
		if (n.fills.some((f) => f.type === "image" && fix.image(f.path) !== null)) {
			patch.fills = n.fills.map((f) => {
				if (f.type !== "image") return f;
				const p = fix.image(f.path);
				return p === null ? f : { ...f, path: p };
			});
		}
		if (n.link) {
			const l = fix.link(n.link);
			if (l !== null && l !== n.link) patch.link = l;
		}
		if (Object.keys(patch).length) out.set(n.id, patch);
	}
	return out;
}
