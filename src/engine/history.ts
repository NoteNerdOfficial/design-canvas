import { Doc } from "./document";
import type { DNode } from "./types";

/** What changed between two versions of a design, by layer id. */
export interface DocDiff {
	added: string[];
	removed: string[];
	changed: string[];
}

function own(n: DNode): string {
	// A layer's own properties: its children are compared on their own.
	const { children: _children, ...rest } = n;
	void _children;
	return JSON.stringify(rest);
}

/** Layers added, removed and changed from an older version to a newer one. Pages are left out. */
export function diffDocs(older: Doc, newer: Doc): DocDiff {
	const added: string[] = [];
	const removed: string[] = [];
	const changed: string[] = [];
	for (const [id, n] of newer.nodes) {
		if (n.type === "page") continue;
		const was = older.get(id);
		if (!was) added.push(id);
		else if (own(was) !== own(n)) changed.push(id);
	}
	for (const [id, n] of older.nodes) if (n.type !== "page" && !newer.get(id)) removed.push(id);
	return { added, removed, changed };
}

/**
 * Keeps only the outermost of a set of layers: when a frame and the layers in
 * it all changed, the frame alone is enough to point at.
 */
export function outermost(doc: Doc, ids: string[]): string[] {
	const set = new Set(ids);
	return ids.filter((id) => {
		let p = doc.get(id)?.parent;
		while (p) {
			if (set.has(p)) return false;
			p = doc.get(p)?.parent ?? null;
		}
		return true;
	});
}
