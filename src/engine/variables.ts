import { Doc, Transaction, newId } from "./document";
import { DNode, Variable, VariableCollection } from "./types";

/** The node that holds the file's variables: the first page. */
export function variableHolder(doc: Doc): DNode | null {
	return doc.get(doc.pages[0]) ?? null;
}

export function collections(doc: Doc): VariableCollection[] {
	return variableHolder(doc)?.variables ?? [];
}

export function findVariable(doc: Doc, id: string): { collection: VariableCollection; variable: Variable } | null {
	for (const collection of collections(doc)) {
		const variable = collection.variables.find((v) => v.id === id);
		if (variable) return { collection, variable };
	}
	return null;
}

export function defaultCollection(): VariableCollection {
	return { id: newId(), name: "Tokens", modes: [{ id: newId(), name: "Light" }, { id: newId(), name: "Dark" }], variables: [] };
}

/** The mode a layer sees: the nearest frame or page that picks one, else the first mode. */
export function modeFor(doc: Doc, nodeId: string, collection: VariableCollection): string {
	let cur = doc.get(nodeId);
	while (cur) {
		const m = cur.modes?.[collection.id];
		if (m && collection.modes.some((x) => x.id === m)) return m;
		cur = doc.get(cur.parent);
	}
	return collection.modes[0]?.id ?? "";
}

/** The value a variable has for a layer, in the mode that layer sees. */
export function resolveVariable(doc: Doc, nodeId: string, variableId: string): string | number | undefined {
	const found = findVariable(doc, variableId);
	if (!found) return undefined;
	const mode = modeFor(doc, nodeId, found.collection);
	return found.variable.values[mode] ?? found.variable.values[found.collection.modes[0]?.id ?? ""];
}

type Obj = Record<string, unknown>;

export function getPath(node: DNode, path: string): unknown {
	let cur: unknown = node;
	for (const key of path.split(".")) {
		if (cur === null || typeof cur !== "object") return undefined;
		cur = (cur as Obj)[key];
	}
	return cur;
}

/** Sets a value at a path; returns false when the path does not exist on this layer. */
export function setPath(node: DNode, path: string, value: unknown): boolean {
	const keys = path.split(".");
	let cur: unknown = node;
	for (const key of keys.slice(0, -1)) {
		if (cur === null || typeof cur !== "object") return false;
		cur = (cur as Obj)[key];
	}
	if (cur === null || typeof cur !== "object") return false;
	const last = keys[keys.length - 1];
	if (!(last in (cur as Obj))) return false;
	(cur as Obj)[last] = value;
	return true;
}

function subtree(doc: Doc, id: string): DNode[] {
	const n = doc.get(id);
	return n ? [n, ...doc.descendants(id)] : [];
}

/**
 * Writes variable values into bound properties for every layer the edit may
 * have affected: all of them when the variables changed, otherwise the
 * touched layers and what is inside them (a mode change reaches down).
 */
export function applyVariables(tx: Transaction): void {
	const doc = tx.doc;
	const holder = variableHolder(doc);
	if (!holder?.variables?.length) return;
	const all = tx.changes.has(holder.id);
	const nodes = all ? [...doc.nodes.values()] : [...new Set([...tx.changes.keys()].flatMap((id) => subtree(doc, id)))];
	for (const n of nodes) {
		if (!n.bindings) continue;
		for (const [path, vid] of Object.entries(n.bindings)) {
			const value = resolveVariable(doc, n.id, vid);
			if (value === undefined || getPath(n, path) === value) continue;
			tx.mutate(n.id, (m) => setPath(m, path, value));
		}
	}
}

/**
 * Unbinds properties the user set by hand on the layers they edited, so the
 * new value sticks instead of being replaced by the variable's.
 */
export function unbindEdited(tx: Transaction, edited: ReadonlySet<string>): void {
	const doc = tx.doc;
	for (const id of edited) {
		const change = tx.changes.get(id);
		const n = doc.get(id);
		if (!change?.before || !n?.bindings) continue;
		const before = change.before;
		for (const [path, vid] of Object.entries(n.bindings)) {
			// A binding added in this edit is not a hand edit.
			if (before.bindings?.[path] !== vid) continue;
			const now = getPath(n, path);
			if (now === getPath(before, path) || now === resolveVariable(doc, id, vid)) continue;
			tx.mutate(id, (m) => {
				delete m.bindings?.[path];
				if (m.bindings && !Object.keys(m.bindings).length) delete m.bindings;
			});
		}
	}
}

export interface VariableGroup {
	/** The group's name, or "" for variables that share no group. */
	name: string;
	variables: Variable[];
}

/** A variable's name without its group: the part after the last slash. */
export function variableLeaf(name: string): string {
	const i = name.lastIndexOf("/");
	return i >= 0 ? name.slice(i + 1) : name;
}

/**
 * Sorts variables into groups for lists: by the path before the last slash
 * when names have one ("color/brand/primary"), otherwise by a first word two
 * or more names share ("primary", "primary-foreground"; "Text 1", "Text 2").
 * The rest share one group with no name. Groups keep the order variables
 * first appear in.
 */
export function variableGroups(vars: Variable[]): VariableGroup[] {
	const word = (name: string) => /^[^\s\-_./]+/.exec(name.trim())?.[0].toLowerCase() ?? "";
	const counts = new Map<string, number>();
	for (const v of vars) if (!v.name.includes("/")) counts.set(word(v.name), (counts.get(word(v.name)) ?? 0) + 1);
	const groups = new Map<string, Variable[]>();
	const label = new Map<string, string>();
	for (const v of vars) {
		let key = "";
		if (v.name.includes("/")) key = v.name.slice(0, v.name.lastIndexOf("/"));
		else if ((counts.get(word(v.name)) ?? 0) >= 2) {
			key = word(v.name);
			// Shown with the capitals of the first name that has it.
			if (!label.has(key)) label.set(key, /^[^\s\-_./]+/.exec(v.name.trim())?.[0] ?? key);
		}
		const list = groups.get(key) ?? [];
		list.push(v);
		groups.set(key, list);
	}
	const out = [...groups].map(([key, variables]) => ({ name: label.get(key) ?? key, variables }));
	// The ungrouped rest goes last.
	return [...out.filter((g) => g.name), ...out.filter((g) => !g.name)];
}

/** Whether a variable matches a search: by its name, or for colours by hex. */
export function variableMatches(v: Variable, query: string, mode: string): boolean {
	const q = query.trim().toLowerCase();
	if (!q) return true;
	if (v.name.toLowerCase().includes(q)) return true;
	const value = v.values[mode];
	return typeof value === "string" ? value.toLowerCase().replace("#", "").startsWith(q.replace("#", "")) : String(value) === q;
}
