import { DesignFile, DNode, NodeType } from "./types";
import { IDENTITY, Matrix, Point, Rect, apply, boundsOfPoints, invert, multiply, rectCorners, translateRotate } from "./geometry";

let idCounter = 0;
export function newId(): string {
	idCounter = (idCounter + 1) % 1679616;
	return Date.now().toString(36) + "-" + idCounter.toString(36) + Math.floor(Math.random() * 1296).toString(36);
}

export function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

const TYPE_NAMES: Record<NodeType, string> = {
	page: "Page",
	frame: "Frame",
	group: "Group",
	rect: "Rectangle",
	ellipse: "Ellipse",
	polygon: "Polygon",
	path: "Path",
	line: "Line",
	text: "Text",
	icon: "Icon",
};

export function makeNode(type: NodeType, props: Partial<DNode> = {}): DNode {
	const base: DNode = {
		id: newId(),
		type,
		name: TYPE_NAMES[type],
		parent: null,
		children: [],
		x: 0,
		y: 0,
		width: 100,
		height: 100,
		rotation: 0,
		visible: true,
		locked: false,
		opacity: 1,
		fills: [],
		strokes: [],
		effects: [],
		cornerRadius: 0,
	};
	switch (type) {
		case "frame":
			base.fills = [{ type: "solid", color: "#ffffff", opacity: 1, visible: true }];
			base.clipsContent = true;
			break;
		case "path":
			base.points = [];
			base.closed = false;
			base.strokes = [{ color: "#000000", opacity: 1, width: 2, visible: true }];
			break;
		case "polygon":
			base.pointCount = 3;
			base.fills = [{ type: "solid", color: "#d9d9d9", opacity: 1, visible: true }];
			break;
		case "icon":
			base.width = 24;
			base.height = 24;
			base.icon = "heart";
			base.iconSet = "lucide";
			base.fills = [{ type: "solid", color: "#1e1e1e", opacity: 1, visible: true }];
			break;
		case "rect":
		case "ellipse":
			base.fills = [{ type: "solid", color: "#d9d9d9", opacity: 1, visible: true }];
			break;
		case "line":
			base.height = 0;
			base.strokes = [{ color: "#000000", opacity: 1, width: 1, visible: true }];
			break;
		case "text":
			base.fills = [{ type: "solid", color: "#000000", opacity: 1, visible: true }];
			base.text = "";
			base.textResize = "width";
			base.textStyle = {
				fontFamily: "Inter",
				fontSize: 16,
				fontWeight: 400,
				lineHeight: null,
				letterSpacing: 0,
				align: "left",
			};
			break;
	}
	const node = { ...base, ...props };
	if (!props.name) node.name = TYPE_NAMES[type];
	return node;
}

export function emptyFile(): DesignFile {
	const page = makeNode("page", { name: "Page 1", width: 0, height: 0 });
	return { format: "design-canvas", version: 1, pages: [page.id], nodes: { [page.id]: page } };
}

/** A change to one node: its state before and after (null when absent). */
export interface NodeChange {
	before: DNode | null;
	after: DNode | null;
}

export interface Change {
	label: string;
	/** Edits with the same key in quick succession merge into one step. */
	key?: string;
	time?: number;
	nodes: Map<string, NodeChange>;
	/** The page list before and after, when the step added, removed or reordered pages. */
	pages?: { before: string[]; after: string[] };
	selectionBefore: string[];
	selectionAfter: string[];
}

/**
 * The node tree. Read it freely; change it only through a Transaction so
 * undo and redo see every edit.
 */
export class Doc {
	readonly nodes = new Map<string, DNode>();
	pages: string[] = [];
	/** Layers changed since the renderer last looked, so it can redraw only those. */
	readonly dirty = new Set<string>();
	/** Set when everything changed, such as after loading a file. */
	allDirty = true;

	constructor(file: DesignFile) {
		this.load(file);
	}

	load(file: DesignFile): void {
		this.allDirty = true;
		this.nodes.clear();
		for (const [id, node] of Object.entries(file.nodes)) this.nodes.set(id, node);
		this.pages = [...file.pages];
		this.repair();
	}

	/** Drops dangling references so a hand-edited file still opens. */
	private repair(): void {
		this.pages = this.pages.filter((id) => this.nodes.has(id));
		if (this.pages.length === 0) {
			const page = makeNode("page", { name: "Page 1", width: 0, height: 0 });
			this.nodes.set(page.id, page);
			this.pages.push(page.id);
		}
		for (const node of this.nodes.values()) {
			node.children = (node.children ?? []).filter((c) => this.nodes.get(c)?.parent === node.id);
		}
		for (const node of this.nodes.values()) {
			if (node.type === "page") continue;
			const parent = node.parent ? this.nodes.get(node.parent) : undefined;
			if (!parent) {
				this.nodes.delete(node.id);
			} else if (!parent.children.includes(node.id)) {
				parent.children.push(node.id);
			}
		}
		// Areas once had their name in a text layer inside them; it is the layer's own name now, shown above it.
		for (const node of this.nodes.values()) {
			const label = node.kit?.kind === "area" ? this.nodes.get(node.children.find((c) => this.nodes.get(c)?.kitPart === "label") ?? "") : undefined;
			if (!label) continue;
			node.name = label.text?.trim() || node.name;
			node.children = node.children.filter((c) => c !== label.id);
			delete node.layout;
			delete node.sizing;
			this.nodes.delete(label.id);
		}
	}

	toFile(): DesignFile {
		const nodes: Record<string, DNode> = {};
		// Stable order: depth-first from each page, so diffs follow the tree.
		const visit = (id: string) => {
			const n = this.nodes.get(id);
			if (!n) return;
			nodes[id] = n;
			n.children.forEach(visit);
		};
		this.pages.forEach(visit);
		for (const n of this.nodes.values()) if (n.type === "page" && n.libraryOf) visit(n.id);
		return { format: "design-canvas", version: 1, pages: [...this.pages], nodes };
	}

	get(id: string | null | undefined): DNode | undefined {
		return id ? this.nodes.get(id) : undefined;
	}

	must(id: string): DNode {
		const n = this.nodes.get(id);
		if (!n) throw new Error(`No node ${id}`);
		return n;
	}

	/** Ancestors from the parent up to the page. */
	ancestors(id: string): DNode[] {
		const out: DNode[] = [];
		let cur = this.get(this.get(id)?.parent);
		while (cur) {
			out.push(cur);
			cur = this.get(cur.parent);
		}
		return out;
	}

	isAncestor(ancestorId: string, id: string): boolean {
		return this.ancestors(id).some((a) => a.id === ancestorId);
	}

	pageOf(id: string): DNode | undefined {
		const n = this.get(id);
		if (!n) return undefined;
		if (n.type === "page") return n;
		const a = this.ancestors(id);
		return a[a.length - 1];
	}

	/** Depth below the page (page children are depth 1). */
	depth(id: string): number {
		return this.ancestors(id).length;
	}

	descendants(id: string): DNode[] {
		const out: DNode[] = [];
		const visit = (nid: string) => {
			const n = this.get(nid);
			if (!n) return;
			for (const c of n.children) {
				const child = this.get(c);
				if (child) {
					out.push(child);
					visit(c);
				}
			}
		};
		visit(id);
		return out;
	}

	localMatrix(node: DNode): Matrix {
		return node.type === "page" ? [...IDENTITY] : translateRotate(node.x, node.y, node.rotation);
	}

	worldMatrix(id: string): Matrix {
		const n = this.get(id);
		if (!n) return [...IDENTITY];
		let m = this.localMatrix(n);
		let cur = this.get(n.parent);
		while (cur) {
			m = multiply(this.localMatrix(cur), m);
			cur = this.get(cur.parent);
		}
		return m;
	}

	/** World matrix of a node's parent: the space its x and y live in. */
	parentMatrix(id: string): Matrix {
		const n = this.get(id);
		return n?.parent ? this.worldMatrix(n.parent) : [...IDENTITY];
	}

	worldCorners(id: string): Point[] {
		const n = this.must(id);
		const m = this.worldMatrix(id);
		return rectCorners({ x: 0, y: 0, width: n.width, height: n.height }).map((p) => apply(m, p));
	}

	worldBounds(id: string): Rect {
		return boundsOfPoints(this.worldCorners(id));
	}

	/** World bounds including visible children, for groups and export; what a frame clips off doesn't count. */
	visualBounds(id: string): Rect {
		const pts = this.worldCorners(id);
		const inside = (n: DNode) => {
			if (n.type === "frame" && n.clipsContent) return;
			for (const cid of n.children) {
				const c = this.must(cid);
				if (!c.visible) continue;
				pts.push(...this.worldCorners(cid));
				inside(c);
			}
		};
		inside(this.must(id));
		return boundsOfPoints(pts);
	}

	toLocal(parentId: string | null, world: Point): Point {
		const m = parentId ? this.worldMatrix(parentId) : [...IDENTITY] as Matrix;
		return apply(invert(m), world);
	}
}

/** Collects every edit to the document so it can be undone as one step. */
export class Transaction {
	readonly changes = new Map<string, NodeChange>();
	/** Where layers built from parts began, so what is in a frame can follow when it is given another size. */
	readonly made = new Map<string, { x: number; y: number; width: number; height: number }>();
	private pagesBefore: string[];

	constructor(readonly doc: Doc, readonly label: string) {
		this.pagesBefore = [...doc.pages];
	}

	private touch(id: string): void {
		this.doc.dirty.add(id);
		if (this.changes.has(id)) return;
		const n = this.doc.get(id);
		this.changes.set(id, { before: n ? clone(n) : null, after: null });
	}

	update(id: string, patch: Partial<DNode>): DNode {
		this.touch(id);
		const n = this.doc.must(id);
		Object.assign(n, patch);
		return n;
	}

	/** Changes a node in place through a callback, for nested edits like fills. */
	mutate(id: string, fn: (node: DNode) => void): DNode {
		this.touch(id);
		const n = this.doc.must(id);
		fn(n);
		return n;
	}

	insert(node: DNode, parentId: string, index?: number): DNode {
		const parent = this.doc.must(parentId);
		this.touch(node.id);
		this.touch(parentId);
		node.parent = parentId;
		this.doc.nodes.set(node.id, node);
		const i = index === undefined ? parent.children.length : Math.max(0, Math.min(index, parent.children.length));
		parent.children.splice(i, 0, node.id);
		return node;
	}

	/** Adds a page node to the page list. */
	addPage(page: DNode, index = this.doc.pages.length): DNode {
		this.touch(page.id);
		page.parent = null;
		this.doc.nodes.set(page.id, page);
		this.doc.pages = [...this.doc.pages];
		this.doc.pages.splice(Math.max(0, Math.min(index, this.doc.pages.length)), 0, page.id);
		return page;
	}

	/** Adds a page that isn't in the page list, to keep a library's components on. */
	addHolder(page: DNode): DNode {
		this.touch(page.id);
		page.parent = null;
		this.doc.nodes.set(page.id, page);
		return page;
	}

	/** Takes such a page away with everything on it, or lists it as a page of its own. */
	releaseHolder(id: string, keep: boolean): void {
		const n = this.doc.get(id);
		if (!n?.libraryOf) return;
		if (!keep) for (const c of [...n.children]) this.remove(c);
		this.touch(id);
		if (keep) {
			delete n.libraryOf;
			this.doc.pages = [...this.doc.pages, id];
		} else this.doc.nodes.delete(id);
	}

	/** Removes a page and everything on it; the last page stays. */
	removePage(id: string): void {
		const n = this.doc.get(id);
		if (!n || n.type !== "page" || this.doc.pages.length <= 1) return;
		for (const c of [...n.children]) this.remove(c);
		this.touch(id);
		this.doc.nodes.delete(id);
		this.doc.pages = this.doc.pages.filter((p) => p !== id);
	}

	movePage(id: string, index: number): void {
		const pages = this.doc.pages.filter((p) => p !== id);
		pages.splice(Math.max(0, Math.min(index, pages.length)), 0, id);
		this.doc.pages = pages;
	}

	remove(id: string): void {
		const n = this.doc.get(id);
		if (!n || n.type === "page") return;
		for (const c of [...n.children]) this.remove(c);
		this.touch(id);
		if (n.parent) {
			const parent = this.doc.get(n.parent);
			if (parent) {
				this.touch(parent.id);
				parent.children = parent.children.filter((c) => c !== id);
			}
		}
		this.doc.nodes.delete(id);
	}

	/** Moves a node to a new parent and index, keeping where it sits on screen. */
	reparent(id: string, parentId: string, index?: number): void {
		const n = this.doc.must(id);
		if (id === parentId || this.doc.isAncestor(id, parentId)) return;
		const world = this.doc.worldMatrix(id);
		const oldParent = this.doc.get(n.parent);
		this.touch(id);
		this.touch(parentId);
		if (oldParent) {
			this.touch(oldParent.id);
			const oldIndex = oldParent.children.indexOf(id);
			oldParent.children.splice(oldIndex, 1);
			if (oldParent.id === parentId && index !== undefined && oldIndex < index) index -= 1;
		}
		const parent = this.doc.must(parentId);
		const local = multiply(invert(this.doc.worldMatrix(parentId)), world);
		n.parent = parentId;
		n.x = local[4];
		n.y = local[5];
		n.rotation = Math.round(((Math.atan2(local[1], local[0]) * 180) / Math.PI) * 100) / 100;
		const i = index === undefined ? parent.children.length : Math.max(0, Math.min(index, parent.children.length));
		parent.children.splice(i, 0, id);
	}

	/** Records the after-state. Returns null when nothing changed. */
	finish(selectionBefore: string[], selectionAfter: string[]): Change | null {
		for (const [id, change] of this.changes) {
			const n = this.doc.get(id);
			change.after = n ? clone(n) : null;
			if (JSON.stringify(change.before) === JSON.stringify(change.after)) this.changes.delete(id);
		}
		const pagesChanged = this.pagesBefore.join() !== this.doc.pages.join();
		if (this.changes.size === 0 && !pagesChanged) return null;
		const change: Change = { label: this.label, nodes: this.changes, selectionBefore, selectionAfter };
		if (pagesChanged) change.pages = { before: this.pagesBefore, after: [...this.doc.pages] };
		return change;
	}

	/** Puts every touched node back as it was. */
	rollback(): void {
		applyStates(this.doc, this.changes, "before");
		this.doc.pages = this.pagesBefore;
	}
}

export function applyStates(doc: Doc, changes: Map<string, NodeChange>, which: "before" | "after"): void {
	for (const [id, change] of changes) {
		doc.dirty.add(id);
		const state = change[which];
		if (state) doc.nodes.set(id, clone(state));
		else doc.nodes.delete(id);
	}
}

export class History {
	private undoStack: Change[] = [];
	private redoStack: Change[] = [];
	private readonly limit = 500;

	/** Folds the newest step into the one before it, so they undo together. */
	mergeLast(): void {
		const last = this.undoStack.pop();
		const prev = this.undoStack[this.undoStack.length - 1];
		if (!last) return;
		if (!prev) {
			this.undoStack.push(last);
			return;
		}
		for (const [id, c] of last.nodes) {
			const p = prev.nodes.get(id);
			if (p) p.after = c.after;
			else prev.nodes.set(id, c);
		}
		prev.selectionAfter = last.selectionAfter;
		prev.label = last.label;
		if (last.pages) prev.pages = { before: prev.pages?.before ?? last.pages.before, after: last.pages.after };
	}

	push(change: Change, key?: string): void {
		const now = Date.now();
		const top = this.undoStack[this.undoStack.length - 1];
		if (key && top && top.key === key && top.time !== undefined && now - top.time < 1000 && this.redoStack.length === 0 && !change.pages && !top.pages) {
			for (const [id, c] of change.nodes) {
				const prev = top.nodes.get(id);
				if (prev) prev.after = c.after;
				else top.nodes.set(id, c);
			}
			top.selectionAfter = change.selectionAfter;
			top.time = now;
			return;
		}
		change.key = key;
		change.time = now;
		this.undoStack.push(change);
		if (this.undoStack.length > this.limit) this.undoStack.shift();
		this.redoStack = [];
	}

	undo(doc: Doc): Change | null {
		const c = this.undoStack.pop();
		if (!c) return null;
		applyStates(doc, c.nodes, "before");
		if (c.pages) doc.pages = [...c.pages.before];
		this.redoStack.push(c);
		return c;
	}

	redo(doc: Doc): Change | null {
		const c = this.redoStack.pop();
		if (!c) return null;
		applyStates(doc, c.nodes, "after");
		if (c.pages) doc.pages = [...c.pages.after];
		this.undoStack.push(c);
		return c;
	}

	clear(): void {
		this.undoStack = [];
		this.redoStack = [];
	}

	get canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	get canRedo(): boolean {
		return this.redoStack.length > 0;
	}
}

/** Resizes a group to fit its children, keeping them where they are on screen. */
export function fitGroup(tx: Transaction, groupId: string): void {
	const doc = tx.doc;
	const g = doc.get(groupId);
	if (!g || g.type !== "group") return;
	if (g.children.length === 0) {
		tx.remove(groupId);
		return;
	}
	// Bounds of the children in the group's own space.
	const pts: Point[] = [];
	for (const cid of g.children) {
		const c = doc.must(cid);
		const m = doc.localMatrix(c);
		for (const p of rectCorners({ x: 0, y: 0, width: c.width, height: c.height })) pts.push(apply(m, p));
	}
	const b = boundsOfPoints(pts);
	if (Math.abs(b.x) < 1e-9 && Math.abs(b.y) < 1e-9 && Math.abs(b.width - g.width) < 1e-9 && Math.abs(b.height - g.height) < 1e-9) return;
	for (const cid of g.children) {
		const c = doc.must(cid);
		tx.update(cid, { x: c.x - b.x, y: c.y - b.y });
	}
	const origin = apply(doc.localMatrix(g), { x: b.x, y: b.y });
	tx.update(groupId, { x: origin.x, y: origin.y, width: b.width, height: b.height });
}

/** Refits every group that contains any of the given nodes, innermost first. */
export function fitAncestorGroups(tx: Transaction, ids: Iterable<string>): void {
	const groups: string[] = [];
	for (const id of ids) {
		for (const a of tx.doc.ancestors(id)) {
			if (a.type === "group" && !groups.includes(a.id)) groups.push(a.id);
		}
	}
	groups.sort((a, b) => tx.doc.depth(b) - tx.doc.depth(a));
	for (const g of groups) fitGroup(tx, g);
}

