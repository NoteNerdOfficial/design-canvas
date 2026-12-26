import { itemRootOf } from "./components";
import { type Doc, type Transaction, clone, makeNode, newId } from "./document";
import type { Editor } from "./editor";
import type { Point } from "./geometry";
import { describeChange } from "./history";
import { applyStyleIn, matchesStyle, sharedStyles, styleUsers } from "./styles";
import type { DNode, LibraryLink, SharedStyle, TextStyle, VariableCollection } from "./types";
import { collections, getPath, setPath, variableHolder } from "./variables";

/*
 * A design can use another design's components, tokens and styles. It keeps
 * its own copy of what it uses, so it opens, exports and embeds without the
 * library, and changes in the library arrive only when they are accepted.
 *
 * A copy's id is made from the link and the id in the library, so the two are
 * matched by id whatever they are called. Copied components sit on a page
 * outside the page list.
 */

/** Marks something the library no longer has, once that was accepted. */
const KEPT = "kept";

/** The designs this one is linked to. */
export function libraryLinks(doc: Doc): LibraryLink[] {
	return variableHolder(doc)?.libraries ?? [];
}

export function findLink(doc: Doc, linkId: string | undefined): LibraryLink | undefined {
	return linkId ? libraryLinks(doc).find((l) => l.id === linkId) : undefined;
}

/** The id something from a library has in the design that uses it. */
export function localId(linkId: string, id: string): string {
	return `${linkId}~${id}`;
}

/** The id in the library of a copy, or null for something that isn't from this link. */
export function libraryId(linkId: string, id: string): string | null {
	return id.startsWith(`${linkId}~`) ? id.slice(linkId.length + 1) : null;
}

/** The link a component's copy came through, or null for a component of the design's own. */
export function linkOf(doc: Doc, id: string | undefined): LibraryLink | null {
	return (id && findLink(doc, doc.pageOf(id)?.libraryOf)) || null;
}

function holderOf(doc: Doc, linkId: string): DNode | undefined {
	for (const n of doc.nodes.values()) if (n.type === "page" && n.libraryOf === linkId) return n;
	return undefined;
}

// ------------------------------------------------------------------ copies

function copyCollection(c: VariableCollection, link: string): VariableCollection {
	const l = (id: string) => localId(link, id);
	const values = (v: Record<string, string | number>) => Object.fromEntries(Object.entries(v).map(([m, x]) => [l(m), x]));
	return { ...clone(c), id: l(c.id), library: link, modes: c.modes.map((m) => ({ ...m, id: l(m.id) })), variables: c.variables.map((v) => ({ ...clone(v), id: l(v.id), values: values(v.values) })) };
}

function copyStyle(s: SharedStyle, link: string): SharedStyle {
	return { ...clone(s), id: localId(link, s.id), library: link };
}

/** A component with everything in it as the design keeps it, root first. */
function copyComponent(from: Doc, rootId: string, link: string): DNode[] {
	const l = (id: string) => localId(link, id);
	const list = [from.must(rootId), ...from.descendants(rootId)];
	const inside = new Set(list.map((n) => n.id));
	return list.map((src) => {
		const n = clone(src);
		n.id = l(src.id);
		n.parent = src.parent ? l(src.parent) : null;
		n.children = src.children.map(l);
		for (const k of ["instanceOf", "sourceId", "textStyleId", "effectStyleId"] as const) if (n[k]) n[k] = l(n[k]);
		if (n.bindings) n.bindings = Object.fromEntries(Object.entries(n.bindings).map(([p, v]) => [p, l(v)]));
		if (n.modes) n.modes = Object.fromEntries(Object.entries(n.modes).map(([c, m]) => [l(c), l(m)]));
		// Words from a note are kept up to date in the library.
		delete n.textFrom;
		// Screens to go to are the library's; only what is inside the component comes along.
		const goes = (i: { action: string; target?: string }) => !i.target || i.action === "open" || inside.has(i.target);
		const point = <T extends { action: string; target?: string }>(i: T): T => (i.target && i.action !== "open" ? { ...i, target: l(i.target) } : i);
		if (n.interactions) n.interactions = n.interactions.filter(goes).map(point);
		if (n.interaction) {
			if (goes(n.interaction)) n.interaction = point(n.interaction);
			else delete n.interaction;
		}
		if (src.id === rootId) {
			n.x = 0;
			n.y = 0;
			delete n.constraints;
			delete n.absolute;
			if (n.sizing) n.sizing = { h: n.sizing.h === "fill" ? "fixed" : n.sizing.h, v: n.sizing.v === "fill" ? "fixed" : n.sizing.v };
		}
		return n;
	});
}

// ------------------------------------------------------------ fingerprints

/** JSON with its keys in order, so the same content always reads the same. */
function steady(v: unknown): string {
	return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
}

/** A short number for a text (cyrb53): different texts give different ones. */
function hash(text: string): string {
	let a = 0xdeadbeef;
	let b = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 2654435761);
		b = Math.imul(b ^ c, 1597334677);
	}
	a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
	b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
	return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** What something in a library is like now, or null when the library doesn't have it. */
function fingerprint(from: Doc, id: string): string | null {
	const c = collections(from).find((x) => x.id === id);
	if (c) return hash(steady({ ...c, library: undefined }));
	const s = sharedStyles(from).find((x) => x.id === id);
	if (s) return hash(steady({ ...s, library: undefined }));
	const root = from.get(id);
	if (!root || !(root.isComponent || root.isComponentSet)) return null;
	const styles = new Map(sharedStyles(from).map((x) => [x.id, x]));
	const list = [root, ...from.descendants(id)].map((n) => {
		const out: Record<string, unknown> = { ...n, parent: n.id === id ? null : n.parent, locked: undefined };
		// Where it sits in the library doesn't matter.
		if (n.id === id) for (const k of ["x", "y", "constraints", "absolute"]) delete out[k];
		// A token's or style's new value is that token's or style's change, not the component's.
		const text = n.textStyleId ? styles.get(n.textStyleId) : undefined;
		if (text && matchesStyle(n, text)) delete out.textStyle;
		const effects = n.effectStyleId ? styles.get(n.effectStyleId) : undefined;
		if (effects && matchesStyle(n, effects)) delete out.effects;
		const plain = clone(out);
		for (const path of Object.keys(n.bindings ?? {})) blank(plain, path);
		return plain;
	});
	return hash(steady(list));
}

function blank(at: Record<string, unknown>, path: string): void {
	const keys = path.split(".");
	let cur: unknown = at;
	for (const k of keys.slice(0, -1)) cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined;
	if (cur && typeof cur === "object") (cur as Record<string, unknown>)[keys[keys.length - 1]] = null;
}

// ------------------------------------------------------------------ taking

/** Copies things from a library into the design, inside an edit, with what they need. */
class Taker {
	readonly seen: Record<string, string>;
	private readonly done = new Set<string>();

	constructor(
		private readonly ed: Editor,
		private readonly tx: Transaction,
		private readonly link: LibraryLink,
		private readonly from: Doc,
	) {
		this.seen = { ...link.seen };
	}

	private get doc(): Doc {
		return this.ed.doc;
	}

	/** Takes one thing as the library has it now. */
	take(id: string): void {
		if (this.done.has(id)) return;
		this.done.add(id);
		const print = fingerprint(this.from, id);
		if (!print) return this.release(id);
		const c = collections(this.from).find((x) => x.id === id);
		const s = sharedStyles(this.from).find((x) => x.id === id);
		if (c) this.takeCollection(c);
		else if (s) this.takeStyle(s);
		else {
			this.takeComponent(id);
			// What is in a set now goes with the set.
			for (const n of this.from.descendants(id)) delete this.seen[n.id];
		}
		this.seen[id] = print;
	}

	finish(): void {
		saveLink(this.tx, { ...this.link, seen: this.seen });
	}

	/** The library no longer has it: tokens and styles become the design's own, a component's copy stays as it is. */
	private release(id: string): void {
		const local = localId(this.link.id, id);
		this.seen[id] = KEPT;
		const holder = variableHolder(this.doc) as DNode;
		this.tx.mutate(holder.id, (h) => {
			for (const x of [...(h.variables ?? []), ...(h.styles ?? [])]) if (x.id === local) delete x.library;
		});
	}

	private takeCollection(c: VariableCollection): void {
		const holder = variableHolder(this.doc) as DNode;
		const next = copyCollection(c, this.link.id);
		const was = holder.variables?.find((x) => x.id === next.id);
		this.tx.mutate(holder.id, (h) => (h.variables = was ? h.variables?.map((x) => (x.id === next.id ? next : x)) : [...(h.variables ?? []), next]));
		// Layers using a token that is gone keep the value they have.
		const gone = new Set((was?.variables ?? []).map((v) => v.id).filter((v) => !next.variables.some((x) => x.id === v)));
		if (!gone.size) return;
		for (const n of [...this.doc.nodes.values()]) {
			if (!Object.values(n.bindings ?? {}).some((v) => gone.has(v))) continue;
			this.tx.mutate(n.id, (m) => {
				m.bindings = Object.fromEntries(Object.entries(m.bindings ?? {}).filter(([, v]) => !gone.has(v)));
				if (!Object.keys(m.bindings).length) delete m.bindings;
			});
		}
	}

	private takeStyle(s: SharedStyle): void {
		const holder = variableHolder(this.doc) as DNode;
		const next = copyStyle(s, this.link.id);
		const was = holder.styles?.find((x) => x.id === next.id);
		// Layers changed since they took the style keep their changes.
		const users = was ? styleUsers(this.doc, next.id).filter((n) => matchesStyle(n, was)).map((n) => n.id) : [];
		this.tx.mutate(holder.id, (h) => (h.styles = was ? h.styles?.map((x) => (x.id === next.id ? next : x)) : [...(h.styles ?? []), next]));
		applyStyleIn(this.ed, this.tx, users, next);
	}

	private takeComponent(rootId: string): void {
		const { doc, tx, from } = this;
		this.takeNeeds(rootId);
		let page = holderOf(doc, this.link.id);
		if (!page) page = tx.addHolder(makeNode("page", { name: `${this.link.name} components`, width: 0, height: 0, libraryOf: this.link.id }));
		const next = copyComponent(from, rootId, this.link.id);
		const root = next[0];
		root.parent = page.id;
		const stay = new Set(next.map((n) => n.id));
		const old = doc.get(root.id) ? doc.descendants(root.id).map((n) => n.id).filter((id) => !stay.has(id)) : [];
		// A variant the library dropped stays while the design uses it.
		const used = usedMains(doc);
		const variants = doc.get(root.id)?.isComponentSet ? doc.must(root.id).children.filter((c) => !stay.has(c) && used.has(c)) : [];
		const spared = new Set(variants.flatMap((v) => [v, ...doc.descendants(v).map((n) => n.id)]));
		root.children = [...root.children, ...variants];
		const children = new Map(next.map((n) => [n.id, n.children]));
		for (const n of next) {
			n.children = [];
			// A component that was on its own here moves into its set.
			const before = doc.get(n.id)?.parent;
			if (before && before !== n.parent && !stay.has(before)) tx.mutate(before, (m) => (m.children = m.children.filter((c) => c !== n.id)));
			if (!doc.get(n.id)) tx.insert(n, n.parent as string);
			else
				tx.mutate(n.id, (m) => {
					for (const k of Object.keys(m)) delete (m as unknown as Record<string, unknown>)[k];
					Object.assign(m, n);
				});
		}
		for (const [id, kids] of children) tx.mutate(id, (m) => (m.children = kids));
		const doomed = old.filter((id) => !spared.has(id));
		for (const id of doomed) tx.mutate(id, (m) => (m.children = []));
		for (const id of doomed) tx.remove(id);
		// Everything is where the library has it already.
		for (const id of stay) this.ed.markPlaced(id);
	}

	/** Takes the tokens, styles and components a component uses that the design doesn't have, or has without the part it uses. */
	private takeNeeds(rootId: string): void {
		const { doc, from } = this;
		const here = (id: string) => localId(this.link.id, id);
		const variables = new Set(collections(doc).flatMap((c) => c.variables.map((v) => v.id)));
		const styles = new Set(sharedStyles(doc).map((s) => s.id));
		for (const n of [from.must(rootId), ...from.descendants(rootId)]) {
			for (const v of Object.values(n.bindings ?? {})) {
				const c = variables.has(here(v)) ? undefined : collections(from).find((x) => x.variables.some((y) => y.id === v));
				if (c) this.take(c.id);
			}
			for (const s of [n.textStyleId, n.effectStyleId]) if (s && !styles.has(here(s)) && sharedStyles(from).some((x) => x.id === s)) this.take(s);
			if (n.instanceOf && !doc.get(here(n.instanceOf)) && from.get(n.instanceOf)) {
				const root = itemRootOf(from, n.instanceOf);
				if (root !== rootId) this.take(root);
			}
		}
	}
}

function saveLink(tx: Transaction, link: LibraryLink): void {
	const holder = variableHolder(tx.doc);
	if (!holder) return;
	tx.mutate(holder.id, (h) => {
		const list = h.libraries ?? [];
		h.libraries = list.some((l) => l.id === link.id) ? list.map((l) => (l.id === link.id ? link : l)) : [...list, link];
	});
}

/** The components the design's pages use, with those used inside them. */
function usedMains(doc: Doc): Set<string> {
	const out = new Set<string>();
	const visit = (nodes: DNode[]) => {
		for (const n of nodes) {
			if (!n.instanceOf || out.has(n.instanceOf)) continue;
			out.add(n.instanceOf);
			if (doc.get(n.instanceOf)) visit(doc.descendants(n.instanceOf));
		}
	};
	for (const p of doc.pages) visit(doc.descendants(p));
	return out;
}

/** The library components the design uses, by the id of the component or set. */
function usedItems(doc: Doc): Set<string> {
	return new Set([...usedMains(doc)].filter((id) => doc.get(id)).map((id) => itemRootOf(doc, id)));
}

/** Runs an edit with nothing selected: selected layers count as edited by hand, which would loosen them from their tokens and main components. */
function unselected<T>(ed: Editor, label: string, fn: (tx: Transaction) => T): T {
	const sel = ed.selection;
	ed.select([]);
	try {
		return ed.transact(label, fn);
	} finally {
		ed.select(sel);
	}
}

/** The tokens and styles a library offers: its own, and only sets with something in them. */
function offered(from: Doc): string[] {
	return [...collections(from).filter((c) => !c.library && c.variables.length), ...sharedStyles(from).filter((s) => !s.library)].map((x) => x.id);
}

/** Links a design as a library and takes its tokens and styles. Components are taken when they are used. */
export function linkLibrary(ed: Editor, path: string, name: string, from: Doc): string {
	const had = libraryLinks(ed.doc).find((l) => l.path === path);
	if (had) return had.id;
	const link: LibraryLink = { id: newId(), path, name, seen: {} };
	unselected(ed, `Link ${name}`, (tx) => {
		const taker = new Taker(ed, tx, link, from);
		for (const id of offered(from)) taker.take(id);
		taker.finish();
	});
	return link.id;
}

/** Points a link at the library's new place, after it was moved or renamed. */
export function moveLibrary(ed: Editor, linkId: string, path: string, name: string): void {
	const link = findLink(ed.doc, linkId);
	if (link && (link.path !== path || link.name !== name)) ed.transact("Move library", (tx) => saveLink(tx, { ...link, path, name }));
}

/** Makes sure a library's component is in the design, and gives its id there. One the design already uses stays as it is until its update is accepted. */
function bring(ed: Editor, link: LibraryLink, from: Doc, mainId: string): { id: string; taken: boolean } {
	const id = localId(link.id, mainId);
	const root = itemRootOf(from, mainId);
	if (ed.doc.get(id) && usedItems(ed.doc).has(itemRootOf(ed.doc, id))) return { id, taken: false };
	if (ed.doc.get(id) && link.seen[root] === fingerprint(from, root)) return { id, taken: false };
	unselected(ed, `Add from ${link.name}`, (tx) => {
		const taker = new Taker(ed, tx, link, from);
		taker.take(root);
		taker.finish();
	});
	return { id, taken: true };
}

/** Brings a library's component into the design and does something with it, as one step to undo. */
export function useFromLibrary(ed: Editor, linkId: string, from: Doc, mainId: string, use: (id: string) => boolean): boolean {
	const link = findLink(ed.doc, linkId);
	if (!link || !from.get(mainId)?.isComponent) return false;
	const { id, taken } = bring(ed, link, from, mainId);
	const done = use(id);
	if (done && taken) ed.history.mergeLast();
	return done;
}

/** Places an instance of a library's component, as one step to undo. */
export function placeFromLibrary(ed: Editor, linkId: string, from: Doc, mainId: string, at: Point, onPage = false): DNode | null {
	const link = findLink(ed.doc, linkId);
	if (!link || !from.get(mainId)?.isComponent) return null;
	const { id, taken } = bring(ed, link, from, mainId);
	const made = ed.createInstanceOf(id, at, onPage);
	if (made && taken) ed.history.mergeLast();
	return made;
}

/** Turns the selected instances into instances of a library's component, as one step to undo. */
export function swapFromLibrary(ed: Editor, linkId: string, from: Doc, mainId: string): boolean {
	return !!ed.selectedInstances().length && useFromLibrary(ed, linkId, from, mainId, (id) => ed.swapInstances(id));
}

// ----------------------------------------------------------------- updates

export interface LibraryUpdate {
	/** Its id in the library. */
	id: string;
	kind: "tokens" | "text" | "effect" | "component";
	change: "changed" | "new" | "removed";
	name: string;
	/** What changed, one short phrase each. */
	details: string[];
	/** The component's copy here now, when it goes into a set the design doesn't have yet. */
	was?: string;
}

/** What the library has that the design hasn't taken yet: changes to what it uses, and new tokens and styles. */
export function libraryUpdates(doc: Doc, linkId: string, from: Doc): LibraryUpdate[] {
	const link = findLink(doc, linkId);
	if (!link) return [];
	const used = usedItems(doc);
	const out: LibraryUpdate[] = [];
	for (const [id, seen] of Object.entries(link.seen)) {
		if (seen === KEPT) continue;
		const local = localId(link.id, id);
		// A component that was put in a set since: the set is what there is to take.
		const root = from.get(id)?.isComponent ? itemRootOf(from, id) : id;
		if (root !== id) {
			if (!used.has(local) || out.some((u) => u.id === root)) continue;
			const set = from.must(root);
			const variants = set.children.filter((c) => from.get(c)?.isComponent).length;
			out.push({ id: root, kind: "component", change: "changed", name: set.name, details: [`Now a component set with ${variants} ${variants === 1 ? "variant" : "variants"} to choose from`], was: local });
			continue;
		}
		const now = fingerprint(from, id);
		if (now === seen || out.some((u) => u.id === id)) continue;
		const c = collections(doc).find((x) => x.id === local);
		const s = sharedStyles(doc).find((x) => x.id === local);
		const n = doc.get(local);
		if (n && !used.has(local)) continue;
		const mine = c ?? s ?? n;
		if (!mine) continue;
		const kind = c ? "tokens" : s ? s.kind : "component";
		if (!now) {
			out.push({ id, kind, change: "removed", name: mine.name, details: [kind === "component" ? "No longer in the library. The copy here stays." : "No longer in the library. It becomes this design's own."] });
			continue;
		}
		const theirs = collections(from).find((x) => x.id === id) ?? sharedStyles(from).find((x) => x.id === id) ?? from.must(id);
		const details = c ? tokenChanges(c, copyCollection(theirs as VariableCollection, link.id)) : s ? styleChanges(s, theirs as SharedStyle) : layerChanges(doc, copyComponent(from, id, link.id));
		if (mine.name !== theirs.name) details.unshift(`Renamed from ${mine.name}`);
		out.push({ id, kind, change: "changed", name: theirs.name, details });
	}
	for (const id of offered(from)) {
		if (link.seen[id]) continue;
		const c = collections(from).find((x) => x.id === id);
		const s = sharedStyles(from).find((x) => x.id === id);
		if (c) out.push({ id, kind: "tokens", change: "new", name: c.name, details: [`${c.variables.length} ${c.variables.length === 1 ? "token" : "tokens"}`] });
		else if (s) out.push({ id, kind: s.kind, change: "new", name: s.name, details: s.text ? [typeText(s.text)] : [] });
	}
	const order = ["tokens", "text", "effect", "component"];
	return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
}

/** Takes the chosen updates, as one step to undo. Instances keep their own changes. */
export function applyUpdates(ed: Editor, linkId: string, from: Doc, ids: string[]): void {
	const link = findLink(ed.doc, linkId);
	if (!link || !ids.length) return;
	unselected(ed, `Update from ${link.name}`, (tx) => {
		const taker = new Taker(ed, tx, link, from);
		// Tokens and styles first, so components meet them as they are now.
		const isLayer = (id: string) => Number(!!from.get(id));
		for (const id of [...ids].sort((a, b) => isLayer(a) - isLayer(b))) taker.take(id);
		taker.finish();
	});
}

function tokenChanges(was: VariableCollection, now: VariableCollection): string[] {
	const out: string[] = [];
	const old = new Map(was.variables.map((v) => [v.id, v]));
	const list = (what: string, names: string[]) => {
		if (names.length) out.push(`${what}: ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`);
	};
	const changed = now.variables.filter((v) => old.has(v.id) && steady(old.get(v.id)?.values) !== steady(v.values));
	const mode = now.modes[0]?.id ?? "";
	list("Changed", changed.map((v) => {
		const a = old.get(v.id)?.values[mode];
		const b = v.values[mode];
		return a === b ? v.name : `${v.name} ${a ?? "none"} → ${b ?? "none"}`;
	}));
	list("New", now.variables.filter((v) => !old.has(v.id)).map((v) => v.name));
	list("Removed", was.variables.filter((v) => !now.variables.some((x) => x.id === v.id)).map((v) => v.name));
	list("Renamed", now.variables.filter((v) => old.has(v.id) && old.get(v.id)?.name !== v.name).map((v) => `${old.get(v.id)?.name} → ${v.name}`));
	if (steady(was.modes) !== steady(now.modes)) out.push(`Modes: ${now.modes.map((m) => m.name).join(", ")}`);
	return out;
}

function typeText(t: TextStyle): string {
	return `${t.fontFamily} ${t.fontSize}/${t.lineHeight ?? "auto"} ${t.fontWeight}`;
}

function styleChanges(was: SharedStyle, now: SharedStyle): string[] {
	if (was.text && now.text) {
		const [a, b] = [typeText(was.text), typeText(now.text)];
		if (a !== b) return [`${a} → ${b}`];
	}
	return steady([was.text, was.effects]) === steady([now.text, now.effects]) ? [] : ["Settings changed"];
}

/** What differs between a component's copy and the library's, by layer. */
function layerChanges(doc: Doc, next: DNode[]): string[] {
	const out: string[] = [];
	const root = next[0];
	const ids = new Set(next.map((n) => n.id));
	const added = next.filter((n) => !doc.get(n.id)).length;
	const removed = doc.descendants(root.id).filter((n) => !ids.has(n.id)).length;
	for (const n of next) {
		const was = doc.get(n.id);
		if (!was) continue;
		const place = n === root ? { x: was.x, y: was.y, constraints: was.constraints, absolute: was.absolute, sizing: was.sizing } : {};
		// Which layers it holds is counted above, and which tokens it uses says little to a reader.
		const now: DNode = { ...n, ...place, children: was.children, parent: was.parent, bindings: was.bindings };
		// A token's new value is listed with the token.
		for (const path of Object.keys(n.bindings ?? {})) if (was.bindings?.[path] === n.bindings?.[path]) setPath(now, path, clone(getPath(was, path)));
		if (steady(was) === steady(now)) continue;
		for (const d of describeChange(was, now)) out.push(n === root ? d : `${n.name}: ${d}`);
	}
	const layers = (k: number) => `${k} ${k === 1 ? "layer" : "layers"}`;
	const all = [...(added ? [`${layers(added)} added`] : []), ...(removed ? [`${layers(removed)} removed`] : []), ...out];
	if (!all.length) return ["Small changes inside"];
	return all.length > 5 ? [...all.slice(0, 4), `and ${all.length - 4} more changes`] : all;
}

// --------------------------------------------------------------- unlinking

/**
 * Ends a link. What the design uses becomes its own: tokens and styles stay
 * in its lists, and components get a page of their own. The rest goes.
 */
export function unlinkLibrary(ed: Editor, linkId: string): void {
	const doc = ed.doc;
	const link = findLink(doc, linkId);
	if (!link) return;
	unselected(ed, `Unlink ${link.name}`, (tx) => {
		const page = holderOf(doc, linkId);
		if (page) {
			const used = usedItems(doc);
			for (const id of [...page.children]) if (!used.has(id)) tx.remove(id);
			const keep = page.children.length > 0;
			let x = 0;
			for (const id of page.children) {
				tx.update(id, { x, y: 0 });
				ed.markPlaced(id);
				x += Math.round(doc.must(id).width) + 80;
			}
			tx.releaseHolder(page.id, keep);
		}
		const nodes = [...doc.nodes.values()];
		const bound = new Set(nodes.flatMap((n) => Object.values(n.bindings ?? {})));
		const styled = new Set(nodes.flatMap((n) => [n.textStyleId, n.effectStyleId]));
		tx.mutate((variableHolder(doc) as DNode).id, (h) => {
			h.variables = (h.variables ?? []).filter((c) => c.library !== linkId || c.variables.some((v) => bound.has(v.id)));
			h.styles = (h.styles ?? []).filter((s) => s.library !== linkId || styled.has(s.id));
			for (const x of [...h.variables, ...h.styles]) if (x.library === linkId) delete x.library;
			h.libraries = (h.libraries ?? []).filter((l) => l.id !== linkId);
			for (const k of ["variables", "styles", "libraries"] as const) if (!h[k]?.length) delete h[k];
		});
	});
	ed.emit("page");
}
