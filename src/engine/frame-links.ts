import type { Doc } from "./document";

/**
 * How many layers in each top-level frame are tied to a note, the frame
 * included: a linked note, or words that come from a note.
 */
export function linkCounts(doc: Doc): Map<string, number> {
	const counts = new Map<string, number>();
	for (const pageId of doc.pages) {
		for (const top of doc.must(pageId).children) {
			let n = 0;
			const walk = (id: string) => {
				const node = doc.get(id);
				if (!node) return;
				if (node.link || node.textFrom) n++;
				node.children.forEach(walk);
			};
			walk(top);
			if (n) counts.set(top, n);
		}
	}
	return counts;
}
