import { emptyFile, makeNode } from "./document";
import { DNode, DesignFile } from "./types";

export interface BuiltInTemplate {
	id: string;
	name: string;
	description: string;
	build(): DesignFile;
}

function withFrames(frames: { name: string; width: number; height: number }[]): DesignFile {
	const file = emptyFile();
	const page = file.nodes[file.pages[0]];
	let x = 0;
	for (const f of frames) {
		const n: DNode = makeNode("frame", { name: f.name, x, y: 0, width: f.width, height: f.height, clipsContent: true, parent: page.id });
		file.nodes[n.id] = n;
		page.children.push(n.id);
		x += f.width + 120;
	}
	return file;
}

/** Starting points that ship with the plugin. */
export const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
	{ id: "blank", name: "Blank", description: "An empty canvas", build: () => emptyFile() },
	{ id: "mobile", name: "Mobile app", description: "Three 390 × 844 screens", build: () => withFrames([1, 2, 3].map((i) => ({ name: `Screen ${i}`, width: 390, height: 844 }))) },
	{ id: "tablet", name: "Tablet", description: "One 768 × 1024 screen", build: () => withFrames([{ name: "Tablet", width: 768, height: 1024 }]) },
	{ id: "web", name: "Website", description: "Desktop, tablet and mobile pages", build: () => withFrames([{ name: "Desktop", width: 1440, height: 1024 }, { name: "Tablet", width: 768, height: 1024 }, { name: "Mobile", width: 390, height: 844 }]) },
	{ id: "slides", name: "Slides", description: "Three 1920 × 1080 slides", build: () => withFrames([1, 2, 3].map((i) => ({ name: `Slide ${i}`, width: 1920, height: 1080 }))) },
	{ id: "social", name: "Social posts", description: "Square, portrait and story sizes", build: () => withFrames([{ name: "Square", width: 1080, height: 1080 }, { name: "Portrait", width: 1080, height: 1350 }, { name: "Story", width: 1080, height: 1920 }]) },
];

/**
 * A fresh copy of a design to start from: every layer gets a new id, so
 * designs made from the same template never share ids.
 */
export function copyWithNewIds(file: DesignFile): DesignFile {
	const ids = new Map<string, string>();
	let n = 0;
	const stamp = Date.now().toString(36);
	// Copies of a library's components keep theirs, which is how they are matched to the library.
	const copied = new Set(Object.values(file.nodes).filter((x) => x.libraryOf).map((x) => x.id));
	const linked = (id: string | null | undefined): boolean => !!id && (copied.has(id) || linked(file.nodes[id]?.parent));
	for (const id of Object.keys(file.nodes)) if (!linked(id)) ids.set(id, `${stamp}-${(n++).toString(36)}`);
	const map = (id: string | null | undefined) => (id ? ids.get(id) ?? id : id);
	const nodes: Record<string, DNode> = {};
	for (const node of Object.values(file.nodes)) {
		const copy = structuredClone(node);
		copy.id = map(copy.id) as string;
		copy.parent = map(copy.parent) ?? null;
		copy.children = copy.children.map((c) => map(c) as string);
		if (copy.instanceOf) copy.instanceOf = map(copy.instanceOf) as string;
		if (copy.sourceId) copy.sourceId = map(copy.sourceId) as string;
		if (copy.join) copy.join = { ...copy.join, from: map(copy.join.from) as string, to: map(copy.join.to) as string };
		if (copy.kit?.for) copy.kit = { ...copy.kit, for: map(copy.kit.for) as string };
		nodes[copy.id] = copy;
	}
	return { ...file, pages: file.pages.map((p) => map(p) as string), nodes };
}
