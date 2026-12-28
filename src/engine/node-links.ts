import type { DNode } from "./types";

/** Every note or file a layer links to, in order. */
export const linksOf = (n: Pick<DNode, "link" | "links">): string[] => [...(n.link ? [n.link] : []), ...(n.links ?? [])];

/** Sets a layer's links. The first is kept apart, as designs had only that one before a layer could have several. */
export function setLinks(n: DNode, links: string[]): void {
	const [first, ...rest] = [...new Set(links.map((l) => l.trim()).filter(Boolean))];
	if (first) n.link = first;
	else delete n.link;
	if (rest.length) n.links = rest;
	else delete n.links;
}

/** Applies a fix to each link, such as after a note was renamed. Returns the new links, or null when none changed. */
export function fixLinks(n: DNode, fix: (link: string) => string | null): string[] | null {
	const old = linksOf(n);
	const now = old.map((l) => fix(l) ?? l);
	return now.some((l, i) => l !== old[i]) ? now : null;
}
