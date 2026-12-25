import { constrain } from "./constraints";
import { Doc, Transaction, clone, newId } from "./document";
import { TextMeasurer, fittedTextSize } from "./text";
import { DNode } from "./types";

/** Sides of a text layer that its content decides, so they are never overrides. */
function derived(n: DNode): Set<string> {
	if (n.type !== "text") return new Set();
	if (n.textResize === "width") return new Set(["width", "height"]);
	if (n.textResize === "height") return new Set(["height"]);
	return new Set();
}

/** Properties an instance root keeps for itself. */
const ROOT_OWN = new Set(["id", "parent", "children", "x", "y", "rotation", "name", "constraints", "sizing", "absolute", "locked", "visible", "instanceOf", "sourceId", "overrides", "isComponent", "isComponentSet", "modes"]);
/** Properties a node inside an instance keeps for itself. */
const CHILD_OWN = new Set(["id", "parent", "children", "locked", "instanceOf", "sourceId", "overrides", "isComponent", "isComponentSet"]);
const GEOMETRY = ["x", "y", "width", "height"] as const;

type Props = Record<string, unknown>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The instance root a node belongs to (itself included), or null. */
export function instanceRootOf(doc: Doc, id: string): DNode | null {
	let cur = doc.get(id);
	let found: DNode | null = null;
	while (cur) {
		if (cur.instanceOf) found = cur;
		cur = doc.get(cur.parent);
	}
	return found;
}

/** The main component a node belongs to (itself included), or null. */
export function componentOf(doc: Doc, id: string): DNode | null {
	let cur = doc.get(id);
	while (cur) {
		if (cur.isComponent) return cur;
		cur = doc.get(cur.parent);
	}
	return null;
}

/** True when no ancestor is an instance: the instance is synced on its own. */
function isTopInstance(doc: Doc, n: DNode): boolean {
	return !!n.instanceOf && !doc.ancestors(n.id).some((a) => !!a.instanceOf);
}

/** Where an instance child should sit: its source's geometry, following constraints when the parent's size differs. */
function expectedGeometry(source: DNode, sourceParent: DNode | null, parent: DNode | null): Record<(typeof GEOMETRY)[number], number> {
	const g = { x: source.x, y: source.y, width: source.width, height: source.height };
	if (!sourceParent || !parent) return g;
	const cons = source.constraints ?? { h: "left", v: "top" };
	const h = constrain(source.x, source.width, sourceParent.width, parent.width, cons.h);
	const v = constrain(source.y, source.height, sourceParent.height, parent.height, cons.v);
	return { x: h.pos, y: v.pos, width: source.type === "line" ? source.width : h.size, height: source.type === "line" ? source.height : v.size };
}

/** Whether an instance node has its children in an order of its own. Its overrides then list "children". */
function reordered(doc: Doc, n: DNode, source: DNode): boolean {
	const mine = n.children.map((id) => doc.get(id)?.sourceId).filter((id): id is string => !!id && source.children.includes(id));
	return !same(mine, source.children.filter((id) => mine.includes(id)));
}

/** Notes whether an instance node's children are in an order of its own, so the component doesn't put them back. */
export function keepOrder(tx: Transaction, id: string | null): void {
	const n = tx.doc.get(id);
	const source = n && tx.doc.get(n.sourceId);
	if (!n || !source || !instanceRootOf(tx.doc, n.id)) return;
	const rest = (n.overrides ?? []).filter((k) => k !== "children");
	const keys = reordered(tx.doc, n, source) ? [...rest, "children"] : rest;
	if (!same(n.overrides ?? [], keys)) tx.update(n.id, { overrides: keys.length ? keys : undefined });
}

/** Properties of an instance node that differ from its source: its overrides. */
export function differingKeys(doc: Doc, n: DNode): string[] {
	const source = doc.get(n.sourceId);
	if (!source) return [];
	const isRoot = !!n.instanceOf;
	const own = isRoot ? ROOT_OWN : CHILD_OWN;
	const out: string[] = [];
	const a = n as unknown as Props;
	const b = source as unknown as Props;
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		if (own.has(key) || (GEOMETRY as readonly string[]).includes(key)) continue;
		if (!same(a[key], b[key])) out.push(key);
	}
	if (reordered(doc, n, source)) out.push("children");
	if (isRoot) {
		if (n.width !== source.width) out.push("width");
		if (n.height !== source.height) out.push("height");
	} else {
		const exp = expectedGeometry(source, doc.get(source.parent) ?? null, doc.get(n.parent) ?? null);
		const auto = derived(n);
		for (const k of GEOMETRY) if (!auto.has(k) && Math.abs(n[k] - exp[k]) > 0.01) out.push(k);
	}
	return out;
}

/** Copies a source subtree into an instance, linking each copy to its source. */
function cloneLinked(tx: Transaction, sourceId: string, parentId: string, index: number): DNode {
	const doc = tx.doc;
	const src = doc.must(sourceId);
	const copy = clone(src);
	copy.id = newId();
	copy.children = [];
	copy.sourceId = src.id;
	delete copy.overrides;
	delete copy.isComponent;
	delete copy.isComponentSet;
	// A nested instance copied into an instance is synced through its outer instance.
	tx.insert(copy, parentId, index);
	for (const c of src.children) cloneLinked(tx, c, copy.id, copy.children.length);
	return copy;
}

/** Brings one instance node and its subtree in line with its source. */
function syncNode(tx: Transaction, inst: DNode, source: DNode, isRoot: boolean, measurer: TextMeasurer | null): void {
	const doc = tx.doc;
	const own = isRoot ? ROOT_OWN : CHILD_OWN;
	const kept = new Set(inst.overrides ?? []);
	const patch: Props = {};
	const a = inst as unknown as Props;
	const b = source as unknown as Props;
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		if (own.has(key) || kept.has(key) || (GEOMETRY as readonly string[]).includes(key)) continue;
		if (!same(a[key], b[key])) patch[key] = b[key] === undefined ? undefined : clone(b[key]);
	}
	if (isRoot) {
		if (!kept.has("width") && inst.width !== source.width) patch.width = source.width;
		if (!kept.has("height") && inst.height !== source.height) patch.height = source.height;
	}
	if (Object.keys(patch).length) tx.update(inst.id, patch);

	// Children: the same set as the source, with copies made for new ones, in its order unless the instance has its own.
	const bySource = new Map<string, string>();
	for (const id of inst.children) {
		const c = doc.must(id);
		if (c.sourceId) bySource.set(c.sourceId, id);
	}
	for (const id of [...inst.children]) {
		const c = doc.must(id);
		if (!c.sourceId || !source.children.includes(c.sourceId)) tx.remove(id);
	}
	const order: string[] = [];
	for (const sid of source.children) {
		const existing = bySource.get(sid);
		order.push(existing && doc.get(existing) ? existing : cloneLinked(tx, sid, inst.id, inst.children.length).id);
	}
	if (kept.has("children")) {
		const now = doc.must(inst.id).children;
		const had = order.filter((id) => [...bySource.values()].includes(id)).sort((x, y) => now.indexOf(x) - now.indexOf(y));
		// A layer new to the component goes after the one it follows there.
		order.forEach((id, i) => {
			if (!had.includes(id)) had.splice(i ? had.indexOf(order[i - 1]) + 1 : 0, 0, id);
		});
		order.splice(0, order.length, ...had);
	}
	if (!same(doc.must(inst.id).children, order)) tx.update(inst.id, { children: order });

	const parent = doc.must(inst.id);
	for (const id of order) {
		const c = doc.must(id);
		const s = doc.get(c.sourceId);
		if (!s) continue;
		// Geometry follows the source, adjusted by constraints when this level is a different size.
		const exp = expectedGeometry(s, source, parent);
		const keep = new Set([...(c.overrides ?? []), ...derived(c)]);
		const g: Partial<DNode> = {};
		for (const k of GEOMETRY) if (!keep.has(k) && Math.abs(c[k] - exp[k]) > 0.001) g[k] = exp[k];
		if (Object.keys(g).length) tx.update(id, g);
		syncNode(tx, doc.must(id), s, false, measurer);
	}
	// Text that sizes itself refits to its own (possibly overridden) content.
	const self = doc.must(inst.id);
	if (self.type === "text" && measurer) {
		const size = fittedTextSize(self, measurer);
		if (size && (size.width !== self.width || size.height !== self.height)) tx.update(self.id, size);
	}
}

export function syncInstance(tx: Transaction, instanceId: string, measurer: TextMeasurer | null = null): void {
	const inst = tx.doc.get(instanceId);
	const main = inst ? tx.doc.get(inst.instanceOf) : null;
	if (!inst || !main || !main.isComponent) return;
	syncNode(tx, inst, main, true, measurer);
}

/**
 * Records overrides for instance nodes the user edited, then updates every
 * instance whose main component (or which itself) changed.
 */
export function settleComponents(tx: Transaction, edited: ReadonlySet<string>, measurer: TextMeasurer | null = null): void {
	const doc = tx.doc;
	const touched = [...tx.changes.keys()].filter((id) => doc.nodes.has(id));
	for (const id of touched) {
		if (!edited.has(id)) continue;
		const n = doc.must(id);
		if (!n.sourceId || !instanceRootOf(doc, id)) continue;
		const keys = differingKeys(doc, n);
		if (!same([...(n.overrides ?? [])].sort(), [...keys].sort())) tx.update(id, { overrides: keys.length ? keys : undefined });
	}
	const mains = new Set<string>();
	const instances = new Set<string>();
	for (const id of touched) {
		const c = componentOf(doc, id);
		if (c) mains.add(c.id);
		const r = instanceRootOf(doc, id);
		if (r) instances.add(r.id);
	}
	if (!mains.size && !instances.size) return;
	// Instances inside main components first, so instances of those components see the result.
	const all = [...doc.nodes.values()].filter((n) => isTopInstance(doc, n) && (mains.has(n.instanceOf as string) || instances.has(n.id)));
	all.sort((a, b) => Number(!componentOf(doc, a.id)) - Number(!componentOf(doc, b.id)));
	for (const n of all) syncInstance(tx, n.id, measurer);
}

/** Makes a new instance of a main component as a sibling-less root under a parent. */
export function createInstance(tx: Transaction, mainId: string, parentId: string, at: { x: number; y: number }): DNode {
	const main = tx.doc.must(mainId);
	const root = clone(main);
	root.id = newId();
	root.children = [];
	root.x = at.x;
	root.y = at.y;
	root.instanceOf = main.id;
	root.sourceId = main.id;
	delete root.isComponent;
	delete root.isComponentSet;
	delete root.overrides;
	delete root.constraints;
	tx.insert(root, parentId);
	syncInstance(tx, root.id);
	return root;
}

/** Turns an instance back into plain layers. */
export function detachInstance(tx: Transaction, id: string): void {
	const visit = (nid: string) => {
		tx.mutate(nid, (n) => {
			delete n.instanceOf;
			delete n.sourceId;
			delete n.overrides;
		});
		for (const c of tx.doc.must(nid).children) visit(c);
	};
	visit(id);
}

/** Drops all overrides in an instance so it matches its main again. */
export function resetInstance(tx: Transaction, id: string): void {
	const visit = (nid: string) => {
		if (tx.doc.must(nid).overrides) tx.update(nid, { overrides: undefined });
		for (const c of tx.doc.must(nid).children) visit(c);
	};
	visit(id);
	syncInstance(tx, id);
}

// ------------------------------------------------------------- variants

/** Reads "Size=Small, State=Hover" into properties. */
export function parseVariant(name: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const part of name.split(",")) {
		const i = part.indexOf("=");
		if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
	}
	return out;
}

export function variantName(props: Record<string, string>): string {
	return Object.entries(props)
		.map(([k, v]) => `${k}=${v}`)
		.join(", ");
}

/** Variant properties of a component set: each property with its values in order. */
export function variantProperties(doc: Doc, setId: string): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const id of doc.must(setId).children) {
		const c = doc.must(id);
		if (!c.isComponent) continue;
		for (const [k, v] of Object.entries(parseVariant(c.name))) {
			const vals = out.get(k) ?? [];
			if (!vals.includes(v)) vals.push(v);
			out.set(k, vals);
		}
	}
	return out;
}

/** The variant in a set matching the wanted properties best (all of them if possible). */
export function findVariant(doc: Doc, setId: string, wanted: Record<string, string>, changed: string): DNode | null {
	let best: DNode | null = null;
	let bestScore = -1;
	for (const id of doc.must(setId).children) {
		const c = doc.must(id);
		if (!c.isComponent) continue;
		const props = parseVariant(c.name);
		if (props[changed] !== wanted[changed]) continue;
		const score = Object.entries(wanted).filter(([k, v]) => props[k] === v).length;
		if (score > bestScore) {
			best = c;
			bestScore = score;
		}
	}
	return best;
}

/**
 * Points an instance at another main component, keeping overrides on layers
 * whose names match along the same path.
 */
export function swapInstance(tx: Transaction, instanceId: string, mainId: string): void {
	const doc = tx.doc;
	const kept = new Map<string, Props>();
	const orders = new Map<string, string[]>();
	const collect = (id: string, path: string) => {
		const n = doc.must(id);
		if (n.overrides?.includes("children")) orders.set(path, n.children.map((c) => doc.must(c).name));
		if (path && n.overrides?.length) {
			const vals: Props = {};
			for (const k of n.overrides) if (k !== "children") vals[k] = clone((n as unknown as Props)[k]);
			kept.set(path, vals);
		}
		for (const c of n.children) collect(c, `${path}/${doc.must(c).name}`);
	};
	collect(instanceId, "");
	for (const c of [...doc.must(instanceId).children]) tx.remove(c);
	const own = doc.must(instanceId).overrides?.filter((k) => k !== "children");
	tx.update(instanceId, { instanceOf: mainId, sourceId: mainId, overrides: own?.length ? own : undefined });
	syncInstance(tx, instanceId);
	const restore = (id: string, path: string) => {
		const vals = kept.get(path);
		if (vals && Object.keys(vals).length) tx.update(id, { ...(vals as Partial<DNode>), overrides: Object.keys(vals) });
		const names = orders.get(path);
		if (names) {
			const kids = doc.must(id).children;
			// Only layers both have trade places; the rest stay where the new component has them.
			const both = kids.filter((c) => names.includes(doc.must(c).name));
			const sorted = [...both].sort((x, y) => names.indexOf(doc.must(x).name) - names.indexOf(doc.must(y).name));
			tx.update(id, { children: kids.map((c) => (both.includes(c) ? (sorted.shift() as string) : c)) });
			keepOrder(tx, id);
		}
		for (const c of doc.must(id).children) restore(c, `${path}/${doc.must(c).name}`);
	};
	restore(instanceId, "");
}
