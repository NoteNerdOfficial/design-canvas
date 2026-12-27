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
const ROOT_OWN = new Set(["id", "parent", "children", "x", "y", "rotation", "name", "constraints", "sizing", "absolute", "locked", "visible", "instanceOf", "sourceId", "overrides", "isComponent", "isComponentSet", "modes", "exposes", "description", "docs"]);
/** Properties a node inside an instance keeps for itself. */
const CHILD_OWN = new Set(["id", "parent", "children", "locked", "instanceOf", "sourceId", "overrides", "isComponent", "isComponentSet", "description", "docs"]);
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

/** Whether placing a component inside another would put that one inside itself, straight away or further down. */
export function wouldNest(doc: Doc, hostId: string, mainId: string): boolean {
	const seen = new Set<string>();
	const holds = (id: string): boolean => {
		if (id === hostId) return true;
		if (seen.has(id) || !doc.get(id)) return false;
		seen.add(id);
		return doc.descendants(id).some((n) => !!n.instanceOf && holds(n.instanceOf));
	};
	return holds(mainId);
}

/** The outermost component or set a layer is in (itself included): what a library is taken in units of. */
export function itemRootOf(doc: Doc, id: string): string {
	let out = id;
	for (const a of doc.ancestors(id)) if (a.isComponent || a.isComponentSet) out = a.id;
	return out;
}

/** True when no ancestor is an instance: the instance is synced on its own. */
export function isTopInstance(doc: Doc, n: DNode): boolean {
	return !!n.instanceOf && !doc.ancestors(n.id).some((a) => !!a.instanceOf);
}

/** What a swapped instance takes from the layer it stands in for; the rest is the component's it was swapped to. */
const PLACED = ["x", "y", "rotation", "name", "constraints", "sizing", "absolute", "visible", "modes", "exposes"] as const;

/** The component an instance inside another was swapped to there, or null when it is the one the outer component has. */
function swappedTo(doc: Doc, n: DNode, source: DNode): DNode | null {
	if (!n.instanceOf || !source.instanceOf || n.instanceOf === source.instanceOf) return null;
	const main = doc.get(n.instanceOf);
	return main?.isComponent ? main : null;
}

/** What an instance node follows: its source or, once swapped, the other component in the source's place. */
function follows(doc: Doc, n: DNode, source: DNode): DNode {
	const main = isTopInstance(doc, n) ? null : swappedTo(doc, n, source);
	if (!main) return source;
	const out = { ...main } as unknown as Props;
	for (const k of PLACED) {
		const v = (source as unknown as Props)[k];
		if (v === undefined) delete out[k];
		else out[k] = v;
	}
	return { ...(out as unknown as DNode), parent: source.parent };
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
	const mirrored = doc.get(n.sourceId);
	if (!mirrored) return [];
	const source = follows(doc, n, mirrored);
	// An instance inside another is a layer of that one, which decides where it is and whether it shows.
	const isRoot = isTopInstance(doc, n);
	const own = isRoot ? ROOT_OWN : CHILD_OWN;
	const out: string[] = [];
	const a = n as unknown as Props;
	const b = source as unknown as Props;
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		if (own.has(key) || (GEOMETRY as readonly string[]).includes(key)) continue;
		if (!same(a[key], b[key])) out.push(key);
	}
	if (reordered(doc, n, source)) out.push("children");
	if (!isRoot && swappedTo(doc, n, mirrored)) out.push("instanceOf");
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
	delete copy.description;
	delete copy.docs;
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
		const from = doc.get(c.sourceId);
		if (!from) continue;
		// An instance in here follows a swap in the component, unless it was swapped here.
		const kept = c.overrides?.includes("instanceOf") && !!swappedTo(doc, c, from);
		if (!kept && from.instanceOf && c.instanceOf !== from.instanceOf) tx.update(id, { instanceOf: from.instanceOf });
		const s = follows(doc, doc.must(id), from);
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
	// With those that hold a changed component further in.
	for (const n of doc.nodes.values()) if (n.instanceOf && mains.has(n.instanceOf)) instances.add((instanceRootOf(doc, n.id) as DNode).id);
	const all = [...doc.nodes.values()].filter((n) => instances.has(n.id) && isTopInstance(doc, n));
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
	// A variant's own name lists its properties; what is placed is called after the set.
	const set = tx.doc.get(main.parent);
	if (set?.isComponentSet) root.name = set.name;
	root.instanceOf = main.id;
	root.sourceId = main.id;
	delete root.isComponent;
	delete root.isComponentSet;
	delete root.overrides;
	delete root.constraints;
	delete root.description;
	delete root.docs;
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

/** Whether a layer is a component that can be turned back into a frame. A variant is one only as part of its set, and a library's belong to the library. */
export function canRemoveComponent(doc: Doc, n: DNode): boolean {
	return (!!n.isComponentSet || (!!n.isComponent && !doc.get(n.parent)?.isComponentSet)) && !doc.pageOf(n.id)?.libraryOf;
}

/** Everything that follows a component or a set: instances of its own, and those inside other instances. */
export function instancesOf(doc: Doc, id: string): DNode[] {
	const n = doc.must(id);
	const mains = new Set(n.isComponentSet ? n.children : [id]);
	return [...doc.nodes.values()].filter((x) => x.instanceOf && mains.has(x.instanceOf));
}

/**
 * Turns a main component, or a set with all its variants, back into plain
 * frames. Its instances stay as they look, as plain layers. Returns how many
 * instances there were.
 */
export function removeComponent(tx: Transaction, id: string): number {
	const doc = tx.doc;
	const n = doc.must(id);
	const instances = instancesOf(doc, id);
	const own = instances.filter((x) => isTopInstance(doc, x));
	// One inside another instance still follows the layer it mirrors there, which is a plain frame from now on.
	for (const x of instances) {
		if (own.includes(x)) continue;
		tx.mutate(x.id, (m) => {
			delete m.instanceOf;
			const rest = (m.overrides ?? []).filter((k) => k !== "instanceOf");
			if (rest.length) m.overrides = rest;
			else delete m.overrides;
		});
	}
	for (const x of own) detachInstance(tx, x.id);
	const plain = [n.id, ...(n.isComponentSet ? n.children : [])];
	for (const p of plain) {
		tx.mutate(p, (m) => {
			delete m.isComponent;
			delete m.isComponentSet;
		});
	}
	for (const x of [n, ...doc.descendants(id)]) if (x.exposes) tx.mutate(x.id, (m) => delete m.exposes);
	return own.length;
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

/**
 * Takes what was changed in an instance into its main component, so every
 * other instance follows. Returns the ids of the layers changed in the main.
 */
export function pushOverrides(tx: Transaction, instanceId: string): string[] {
	const doc = tx.doc;
	const out: string[] = [];
	const visit = (id: string, target?: string) => {
		const n = doc.must(id);
		const source = doc.get(target ?? n.sourceId);
		const swap = !!source && n.instanceOf !== undefined && !!n.overrides?.includes("instanceOf");
		const keys = (n.overrides ?? []).filter((k) => k !== "instanceOf");
		if (source && swap) {
			swapInstance(tx, source.id, n.instanceOf as string);
			out.push(source.id);
		}
		if (source && (keys.length || swap)) {
			const from = n as unknown as Props;
			tx.mutate(source.id, (m) => {
				const to = m as unknown as Props;
				for (const key of keys) {
					if (key === "children") {
						const order = n.children.map((c) => doc.get(c)?.sourceId).filter((c): c is string => !!c && m.children.includes(c));
						if (order.length === m.children.length) m.children = order;
					} else if (from[key] === undefined) delete to[key];
					else to[key] = clone(from[key]);
				}
			});
			tx.update(id, { overrides: undefined });
			out.push(source.id);
		}
		for (const c of [...doc.must(id).children]) {
			// What is in a swapped instance mirrors the other component, which stays as it is: changes go to the same layer in the outer one.
			const same = swap || target ? doc.get(source?.id)?.children.find((x) => doc.get(x)?.sourceId === doc.get(c)?.sourceId) : undefined;
			if (same || !(swap || target)) visit(c, same);
		}
	};
	visit(instanceId);
	return out;
}

// ------------------------------------------------- component properties

/** What a property sets: a text layer's words, whether a layer shows, or which component an instance is of. */
export type PropertyKind = "text" | "visible" | "swap";

/** Something an instance can set from the panel. */
export interface ComponentProperty {
	name: string;
	kind: PropertyKind;
	/** The layers it sets: more than one when they share the name. */
	ids: string[];
}

/** Whether a layer has what a kind of property sets. */
export function canSet(n: DNode, kind: PropertyKind): boolean {
	return kind === "text" ? n.type === "text" : kind === "swap" ? !!n.instanceOf : true;
}

/** The layers that are the same one in each variant of a set, by name; just the layer itself outside a set. */
export function sameInVariants(doc: Doc, id: string): string[] {
	const n = doc.get(id);
	const main = componentOf(doc, id);
	const set = main ? doc.get(main.parent) : null;
	if (!n || !set?.isComponentSet) return n ? [id] : [];
	const nested = (x: DNode) => doc.ancestors(x.id).some((a) => !!a.instanceOf);
	return doc.descendants(set.id).filter((x) => x.id === id || (x.name === n.name && x.type === n.type && !x.isComponent && !!x.instanceOf === !!n.instanceOf && !nested(x))).map((x) => x.id);
}

/** The properties of a component or an instance, in layer order. Those of components nested inside are theirs, not listed here. */
export function componentProperties(doc: Doc, rootId: string): ComponentProperty[] {
	const out: ComponentProperty[] = [];
	const visit = (id: string) => {
		const n = doc.get(id);
		if (!n) return;
		if (id !== rootId) {
			for (const kind of ["visible", "swap", "text"] as const) {
				const name = n.exposes?.[kind];
				if (!name || !canSet(n, kind)) continue;
				const same = out.find((p) => p.name === name && p.kind === kind);
				if (same) same.ids.push(id);
				else out.push({ name, kind, ids: [id] });
			}
			if (n.instanceOf) return;
		}
		n.children.forEach(visit);
	};
	visit(rootId);
	return out;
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

/** A property's name or value without the signs that separate them in a variant's name. */
export function variantWord(text: string): string {
	return text.replace(/[=,]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Whether two variants in a set have the same values, so an instance can only reach one of them. */
export function variantsClash(doc: Doc, setId: string): boolean {
	const seen = doc.must(setId).children.map((id) => doc.must(id)).filter((c) => c.isComponent).map((c) => JSON.stringify(Object.entries(parseVariant(c.name)).sort()));
	return new Set(seen).size < seen.length;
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
	const inst = doc.must(instanceId);
	const own = (inst.overrides ?? []).filter((k) => k !== "children" && k !== "instanceOf");
	// Inside another instance it goes on standing in for the same layer of that one, with the swap as a change of its own.
	const nested = !isTopInstance(doc, inst);
	if (nested && doc.get(inst.sourceId)?.instanceOf !== mainId) own.push("instanceOf");
	tx.update(instanceId, { instanceOf: mainId, sourceId: nested ? inst.sourceId : mainId, overrides: own.length ? own : undefined });
	syncInstance(tx, nested ? (instanceRootOf(doc, instanceId) as DNode).id : instanceId);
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
