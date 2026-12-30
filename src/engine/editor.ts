import { linksOf, setLinks } from "./node-links";
import { DesignSystem, mergeDesignSystem } from "./design-systems";
import { ReferenceFix, fixReferences } from "./references";
import { Change, Doc, History, Transaction, clone, fitGroup, makeNode, newId } from "./document";
import {
	Matrix,
	Point,
	Rect,
	apply,
	applyVector,
	invert,
	isAxisAligned,
	multiply,
	rectContainsRect,
	rectsIntersect,
	unionRects,
	boundsOfPoints,
	rectCorners,
} from "./geometry";
import { Guide, Measure } from "./snap";
import { copyLayer, restoreLayer } from "./history";
import { canKeepAspect, keepsAspect, scaleKeepingAspect } from "./aspect";
import { type Axis, gapMoves, gapOf, spacedGroups } from "./gaps";
import { type ComponentProperty, type PropertyKind, canRemoveComponent, componentOf, createInstance, detachInstance, findVariant, instanceRootOf, isTopInstance, keepOrder, parseVariant, pushOverrides, removeComponent, resetInstance, settleComponents, swapInstance, syncInstance, variantName, variantProperties, variantWord, wouldNest } from "./components";
import { applyConstraints } from "./constraints";
import { applyVariables, unbindEdited, collections, defaultCollection, findVariable, resolveVariable, setPath, variableHolder } from "./variables";
import { type ColorUse, canBind, leadingUses } from "./selection-colors";
import { ImageSource } from "./images";
import { ShaderSource } from "./shader";
import type { SwapDrag } from "./swap";
import { LayoutSlot, defaultLayout, hasLayout, listedChildren, settleLayout, sizingOf } from "./layout";
import { LayoutMotion } from "./layout-motion";
import { isOpenOutline } from "./stroke";
import type { GradientEdit } from "./gradient-edit";
import { TextMeasurer, fittedTextSize } from "./text";
import type { PenOverlay } from "./pen";
import { relinkCopies, settleFlow, settleFlowWords, withJoins } from "./flow";
import type { FlowDrag } from "./flow-edit";
import { adoptKit, kitNames } from "./kit-parts";

/** An angle in (-180, 180]. */
function normalizeDeg(d: number): number {
	const v = (((d % 360) + 540) % 360) - 180;
	return Math.round((v === -180 ? 180 : v) * 100) / 100;
}
import { distanceToPolyline, fittedContours, flattenPath, insideOutlines, isArc, pointInArc, pointInPolygon, polygonPoints } from "./shapes";
import { canBeArea, isArea, areaContents, areaProps, settleStack, topLayer, withContents } from "./areas";
import { BooleanOp, DesignFile, DNode, NodeType, isContainer, VariableCollection, VariableType, PathPoint, JoinSide } from "./types";

export type Tool = "move" | "scale" | "hand" | "frame" | "area" | "rect" | "ellipse" | "polygon" | "star" | "line" | "arrow" | "text" | "note" | "pen" | "icon";

/** The space left between an area and its copy; half of it is the room around what a new area is put round. */
const AREA_GAP = 80;

/** Tools that select and move layers by clicking and dragging them: move, and scale (whose handles scale everything inside). */
export function selects(tool: Tool): boolean {
	return tool === "move" || tool === "scale";
}

/** The kind of layer a drawing tool makes. */
export function toolLayerType(tool: Tool): NodeType | null {
	switch (tool) {
		case "move":
		case "scale":
		case "hand":
		case "pen":
			return null;
		case "star":
			return "polygon";
		case "arrow":
			return "line";
		case "note":
		case "area":
			return "frame";
		default:
			return tool;
	}
}

/** How the canvas snaps and which grids it shows: the user's preferences, the same in every design. */
export interface ViewOptions {
	snapToPixels: boolean;
	snapToObjects: boolean;
	showPixelGrid: boolean;
	grid: { show: boolean; snap: boolean; size: number };
	/** Play moving shader fills on the canvas. */
	animateShaders: boolean;
}

export const DEFAULT_VIEW_OPTIONS: ViewOptions = {
	snapToPixels: true,
	snapToObjects: true,
	showPixelGrid: true,
	grid: { show: false, snap: false, size: 8 },
	animateShaders: true,
};

/** screen = world × zoom + (x, y), in CSS pixels of the canvas. */
export interface Camera {
	x: number;
	y: number;
	zoom: number;
}

/** "blocked" says an edit was tried in a mode that doesn't allow it; "place" that there is somewhere to go back to, or no longer. */
export type EditorEvent = "doc" | "selection" | "camera" | "tool" | "overlay" | "page" | "blocked" | "place";

/** Where the user was: the page, the view and the selection. */
export interface Place {
	page: string;
	camera: Camera;
	selection: string[];
	/** What to call it: the selected layer, the page, or the design when it is another one. */
	name: string;
	/** The file it is in, when that is not the design open here. */
	away?: { readonly path: string };
}

/** What the view is for: drawing, mapping flows and annotating, linking screens, inspecting (Dev) or commenting and requests (Review). */
export type EditorMode = "design" | "flow" | "prototype" | "inspect" | "agent";

export type AlignKind = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 256;

const CLIP_MARKER = "design-canvas/clipboard";

interface ClipboardData {
	type: typeof CLIP_MARKER;
	version: 1;
	roots: string[];
	nodes: Record<string, DNode>;
	/** For roots that were in a frame: where they were in it, so they go to the same place in another. */
	inFrame?: Record<string, Matrix>;
	/** Names of the flow kit's tokens the layers use, by id. */
	kit?: Record<string, string>;
}

export interface DocChangeInfo {
	/** True while a drag is still running; false once the change is committed. */
	live: boolean;
}

/**
 * The editing session for one design file: document, selection, camera,
 * tools and every command. The UI, keyboard and agents all call into this.
 */
/** Animation frames, from the view: the engine itself doesn't touch the window. */
export interface FrameClock {
	request(cb: (now: number) => void): number;
	cancel(id: number): void;
}

export class Editor {
	readonly doc: Doc;
	readonly history = new History();
	pageId: string;
	selection: string[] = [];
	hover: string | null = null;
	hoverLabel: string | null = null;
	camera: Camera = { x: 0, y: 0, zoom: 1 };
	viewport = { width: 800, height: 600 };
	/** Screen space covered by floating panels on each side; zooming and placing aim at the rest. */
	insets = { left: 0, right: 0, top: 0, bottom: 0 };

	/** The part of the viewport that panels leave uncovered, in screen pixels. */
	visibleRect(): Rect {
		const i = this.insets;
		const width = this.viewport.width - i.left - i.right;
		const height = this.viewport.height - i.top - i.bottom;
		// Panels that leave too little room are ignored.
		if (width < 160 || height < 120) return { x: 0, y: 0, width: this.viewport.width, height: this.viewport.height };
		return { x: i.left, y: i.top, width, height };
	}

	/** The middle of the visible part of the canvas, in screen pixels. */
	visibleCenter(): Point {
		const r = this.visibleRect();
		return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
	}
	tool: Tool = "move";
	/** True while space is held for a temporary hand tool. */
	spacePan = false;
	guides: Guide[] = [];
	/** Distances drawn on the canvas: equal gaps while moving, or Alt-hover measurements. */
	measures: Measure[] = [];
	/** Layer the Alt-hover measurements point at, outlined while they show. */
	measureTarget: string | null = null;
	/** The layer whose image is being cropped, if any. */
	cropId: string | null = null;
	/** The gradient whose fill editor is open, so its handles show on the canvas. */
	gradientEdit: GradientEdit | null = null;
	/** Inspecting: distances to the hovered layer show without holding Alt. */
	inspectMode = false;
	/** Alt is held to measure, in any mode. */
	measuring = false;
	/** The mode in use: it decides what the user can change on the canvas. Agents and other commands are not held to it. */
	panelMode: EditorMode = "design";
	/** Prototype links are drawn for the whole page, not only the selection's. */
	showLinks = false;
	/** The prototype link picked on the canvas: a layer and which of its interactions. */
	protoLink: { from: string; index: number } | null = null;
	/** A link being drawn or moved: where the pointer is, in screen space, and the frame under it. */
	protoDrag: { from: string; index: number | null; at: Point; over: string | null } | null = null;

	get protoMode(): boolean {
		return this.panelMode === "prototype";
	}

	/** Whether the user can change layers in this mode. */
	get canEdit(): boolean {
		return this.panelMode === "design" || this.panelMode === "flow";
	}

	/** Mapping flows: pieces grow pluses to add and connect steps. */
	get flowMode(): boolean {
		return this.panelMode === "flow";
	}

	/** Flow pieces are out of sight, except in Flow. */
	hideFlow = false;
	/** A connector being drawn or moved: where the pointer is on screen, and the layer under it. */
	flowDrag: FlowDrag | null = null;
	/** The plus under the pointer. */
	flowHover: JoinSide | null = null;

	/** Whether a layer on the page is a flow piece that is hidden for now. */
	flowHidden(n: DNode): boolean {
		return this.hideFlow && !this.flowMode && !!n.kit && !isArea(n);
	}

	/** Whether the user can change prototype links in this mode. */
	get canLink(): boolean {
		return this.canEdit || this.panelMode === "prototype";
	}

	/** True when layers can be changed; otherwise tells listeners an edit was tried, so they can say why nothing happened. */
	allowEdit(): boolean {
		if (this.canEdit) return true;
		this.emit("blocked");
		return false;
	}

	/** Where each flow's label is drawn, by its frame, to click on. */
	readonly flowMarks = new Map<string, Rect>();

	/** The frame whose flow label is under a screen point. */
	flowMarkAt(screen: Point): string | null {
		if (!this.protoMode) return null;
		for (const [frame, r] of this.flowMarks) if (screen.x >= r.x && screen.x <= r.x + r.width && screen.y >= r.y && screen.y <= r.y + r.height) return frame;
		return null;
	}

	marquee: Rect | null = null;
	/** Signs new sticky notes; none when it gives "". */
	noteAuthor: (() => string) | null = null;
	editingTextId: string | null = null;
	snapToPixels = true;
	/** Moving and resizing line up with other layers' edges and centres. */
	snapToObjects = true;
	/** The fine grid of pixels shown when zoomed in far. */
	showPixelGrid = true;
	/** A layout grid: shown over the canvas, and what moves and sizes snap to when snap is on. */
	grid = { show: false, snap: false, size: 8 };

	/** Takes on the user's snapping and grid preferences. */
	setViewOptions(o: ViewOptions): void {
		this.snapToPixels = o.snapToPixels;
		this.snapToObjects = o.snapToObjects;
		this.showPixelGrid = o.showPixelGrid;
		this.animateShaders = o.animateShaders;
		this.grid = { ...o.grid, size: Math.max(1, Math.round(o.grid.size)) };
		this.emit("overlay");
	}

	/** The step positions and sizes snap to: the grid's size, 1 for whole pixels, or 0 for none. */
	get snapStep(): number {
		if (this.grid.snap) return Math.max(1, this.grid.size);
		return this.snapToPixels ? 1 : 0;
	}

	/** Rounds a value to the snap step. */
	snapValue(v: number): number {
		const s = this.snapStep;
		return s ? Math.round(v / s) * s : v;
	}
	/** The kind of pointer drag running, for overlays that change during it. */
	activeDrag: string | null = null;
	/** The swap dot under the pointer, and the swap being dragged. */
	swapHover: string | null = null;
	/** Whether the pointer is over the + that adds a variant. */
	variantHover = false;
	swapDrag: SwapDrag | null = null;
	/** The pen's path and points while drawing or editing one, for the overlay. */
	pen: PenOverlay | null = null;
	/** Layers being dragged out of an auto-layout flow; layout skips them. */
	floating = new Set<string>();
	/** Layers changed by name in the running edit (as by an agent), which keep their changes as instance overrides. */
	private named = new Set<string>();
	/** Layers put back from another version in the running edit: they are where they belong, so constraints leave them alone. */
	private placed = new Set<string>();
	/** Space held open in an auto-layout frame for the layers being dragged. */
	slot: LayoutSlot | null = null;
	/** Eases layers into place as auto layout moves them during a drag. */
	readonly motion = new LayoutMotion();
	/** Decoded vault images, provided by the host. */
	images: ImageSource | null = null;
	/** Programs of .glsl shader files, provided by the host. */
	shaders: ShaderSource | null = null;
	/** Whether moving shaders play on the canvas. */
	animateShaders = DEFAULT_VIEW_OPTIONS.animateShaders;
	/** Canvas colour from the app theme, used when the page sets none. */
	themeCanvas = "#f0f0f0";

	private gesture: Transaction | null = null;
	private gestureSelection: string[] = [];
	private listeners = new Map<EditorEvent, Set<(info?: DocChangeInfo) => void>>();

	constructor(file: DesignFile, readonly measurer: TextMeasurer) {
		this.doc = new Doc(file);
		this.pageId = this.doc.pages[0];
	}

	// ---------------------------------------------------------------- events

	on(event: EditorEvent, fn: (info?: DocChangeInfo) => void): () => void {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(fn);
		return () => set?.delete(fn);
	}

	emit(event: EditorEvent, info?: DocChangeInfo): void {
		this.listeners.get(event)?.forEach((fn) => fn(info));
	}

	/** Replaces the document, for example when the file changed on disk. */
	load(file: DesignFile): void {
		this.cancel();
		this.doc.load(file);
		if (!this.doc.pages.includes(this.pageId)) this.pageId = this.doc.pages[0];
		this.history.clear();
		this.selection = this.selection.filter((id) => this.doc.nodes.has(id));
		this.hover = null;
		this.emit("doc", { live: false });
		this.emit("selection");
	}

	// ---------------------------------------------------------- transactions

	get inGesture(): boolean {
		return this.gesture !== null;
	}

	/** Runs one undoable edit. */
	transact<T>(label: string, fn: (tx: Transaction) => T, coalesceKey?: string): T {
		if (this.gesture) {
			const result = fn(this.gesture);
			this.settle(this.gesture);
			this.emit("doc", { live: true });
			return result;
		}
		const before = [...this.selection];
		const tx = new Transaction(this.doc, label);
		let result: T;
		try {
			result = fn(tx);
			this.settle(tx);
		} catch (err) {
			tx.rollback();
			throw err;
		} finally {
			this.named.clear();
			this.placed.clear();
		}
		this.selection = this.selection.filter((id) => this.doc.nodes.has(id));
		const change = tx.finish(before, [...this.selection]);
		if (change) {
			this.history.push(change, coalesceKey);
			this.emit("doc", { live: false });
		}
		this.emit("selection");
		return result;
	}

	/** Starts an edit that spans many events, such as a drag. */
	begin(label: string): Transaction {
		if (this.gesture) this.commit();
		this.gesture = new Transaction(this.doc, label);
		this.gestureSelection = [...this.selection];
		return this.gesture;
	}

	commit(): Change | null {
		const tx = this.gesture;
		if (!tx) return null;
		this.gesture = null;
		if (this.floating.size || this.slot) {
			this.floating = new Set();
			this.slot = null;
			this.settle(tx);
		}
		this.selection = this.selection.filter((id) => this.doc.nodes.has(id));
		const change = tx.finish(this.gestureSelection, [...this.selection]);
		if (change) this.history.push(change);
		this.guides = [];
		this.measures = [];
		this.measureTarget = null;
		this.emit("doc", { live: false });
		this.emit("selection");
		return change;
	}

	cancel(): void {
		const tx = this.gesture;
		if (!tx) return;
		this.gesture = null;
		this.floating = new Set();
		this.motion.clear();
		this.slot = null;
		tx.rollback();
		this.selection = this.gestureSelection.filter((id) => this.doc.nodes.has(id));
		this.guides = [];
		this.measures = [];
		this.measureTarget = null;
		this.emit("doc", { live: false });
		this.emit("selection");
	}

	/** Marks a layer as already where it belongs in the running edit, so constraints leave it alone. */
	markPlaced(id: string): void {
		this.placed.add(id);
	}

	/** Marks a layer as changed on purpose in the running edit, so an instance keeps the change. */
	markEdited(id: string): void {
		this.named.add(id);
	}

	/** Tells listeners about edits made inside the running gesture. */
	changed(): void {
		if (this.gesture) this.settle(this.gesture);
		this.emit("doc", { live: true });
	}

	/** Brings auto layout up to date with the edits in a transaction. */
	private settle(tx: Transaction): void {
		settleStack(tx);
		const pinned = new Set(this.selection);
		if (this.editingTextId) pinned.add(this.editingTextId);
		const still = this.placed.size ? new Set([...pinned, ...this.placed]) : pinned;
		unbindEdited(tx, pinned);
		settleComponents(tx, new Set([...pinned, ...this.named]), this.measurer);
		applyVariables(tx);
		applyConstraints(tx, still);
		settleLayout(tx, this.measurer, this.floating, this.slot);
		// Frames that auto layout resized pass the change on to their children.
		applyConstraints(tx, still);
		// Layout can resize a main component; its instances follow, then lay out.
		settleComponents(tx, new Set(), this.measurer);
		applyVariables(tx);
		settleFlowWords(tx, (id) => this.fitText(tx, id));
		settleLayout(tx, this.measurer, this.floating, this.slot);
		// Connectors run between where everything has come to rest.
		settleFlow(tx, new Set([...still, ...this.floating, ...this.named]));
	}

	/** Puts one frame or layer back as it was in another version, as one step to undo. Returns false when it is like that already. */
	restoreFrom(from: Doc, id: string): boolean {
		if (this.gesture) this.commit();
		// Selected layers count as edited by hand, which would loosen them from their tokens.
		this.select([]);
		let changed = false;
		const off = this.on("doc", () => (changed = true));
		try {
			this.transact(`Restore ${from.must(id).name}`, (tx) => {
				for (const x of restoreLayer(tx, from, id)) this.placed.add(x);
			});
		} finally {
			off();
		}
		this.select([id]);
		return changed;
	}

	/** Adds one frame or layer as it was in another version beside the one there is now, as one step to undo. Returns the copy's name. */
	copyFrom(from: Doc, id: string, label: string): string {
		if (this.gesture) this.commit();
		// Selected layers count as edited by hand, which would loosen them from their tokens.
		this.select([]);
		const was = from.must(id).name;
		const root = this.transact(`Add earlier ${was}`, (tx) => {
			const ids = copyLayer(tx, from, id);
			for (const x of ids) this.placed.add(x);
			const page = this.doc.must(ids[0]).parent as string;
			tx.update(ids[0], { name: this.copyName(`${was} (${label})`, page, ids[0]) });
			return ids[0];
		});
		this.select([root]);
		return this.doc.must(root).name;
	}

	undo(): void {
		if (this.editingTextId) return;
		// An edit still open (a drag whose release never arrived) is closed first, so undo takes it back instead of doing nothing.
		if (this.gesture) this.commit();
		const c = this.history.undo(this.doc);
		if (!c) return;
		this.selection = c.selectionBefore.filter((id) => this.doc.nodes.has(id));
		this.followChange(c);
		this.emit("doc", { live: false });
		this.emit("selection");
	}

	redo(): void {
		if (this.editingTextId) return;
		if (this.gesture) this.commit();
		const c = this.history.redo(this.doc);
		if (!c) return;
		this.selection = c.selectionAfter.filter((id) => this.doc.nodes.has(id));
		this.followChange(c);
		this.emit("doc", { live: false });
		this.emit("selection");
	}

	/** After undo or redo, shows the page the change happened on. */
	private followChange(c: Change): void {
		// Copies of a library's components are on a page nobody sees.
		const seen = (id: string) => {
			const p = this.pageOf(id);
			return p && this.doc.pages.includes(p) ? p : null;
		};
		let page = this.selection.length ? seen(this.selection[0]) : null;
		if (!page) {
			for (const id of c.nodes.keys()) {
				page = seen(id);
				if (page) break;
			}
		}
		if (!this.doc.pages.includes(this.pageId)) page = page ?? this.doc.pages[0];
		if (page && page !== this.pageId) this.showPage(page, false);
		this.selection = this.selection.filter((id) => this.pageOf(id) === this.pageId);
	}

	// ----------------------------------------------------------------- pages

	/** Where each page's view was left, so switching back returns to it. */
	private pageCameras = new Map<string, Camera>();

	get pages(): DNode[] {
		return this.doc.pages.map((id) => this.doc.must(id));
	}

	/** The page a layer is on. */
	pageOf(id: string): string | null {
		let n = this.doc.get(id);
		while (n && n.type !== "page") n = n.parent ? this.doc.get(n.parent) : undefined;
		return n?.id ?? null;
	}

	/** Shows another page, with the view it had when last left. */
	showPage(id: string, clearSelection = true): void {
		if (!this.doc.pages.includes(id) || id === this.pageId) return;
		if (this.gesture) this.commit();
		this.pageCameras.set(this.pageId, { ...this.camera });
		this.pageId = id;
		if (clearSelection) this.selection = [];
		this.hover = null;
		this.hoverLabel = null;
		const cam = this.pageCameras.get(id);
		if (cam) this.setCamera(cam);
		else if (this.page.children.length) this.zoomToFit();
		else this.setCamera({ x: this.visibleCenter().x, y: this.visibleCenter().y, zoom: 1 });
		this.emit("page");
		this.emit("doc", { live: false });
		this.emit("selection");
	}

	// ---------------------------------------------------------------- places

	/** Where jumps started from, the latest last. */
	private places: Place[] = [];

	/** Where the user is now. */
	here(): Place {
		const one = this.selection.length === 1 ? this.doc.get(this.selection[0]) : null;
		return { page: this.pageId, camera: { ...this.camera }, selection: [...this.selection], name: (one ?? this.page).name };
	}

	/** Runs something that takes the user elsewhere, and remembers where they were so they can go back. */
	jump(go: () => void, from: Place = this.here()): void {
		go();
		const c = this.camera;
		if (from.page === this.pageId && Math.abs(from.camera.x - c.x) < 1 && Math.abs(from.camera.y - c.y) < 1 && Math.abs(from.camera.zoom - c.zoom) < 0.001) return;
		this.places.push(from);
		if (this.places.length > 20) this.places.shift();
		this.emit("place");
	}

	/** Opens a place in another design. Set by the view. */
	leave: ((to: Place) => void) | null = null;

	/** Remembers the design the user came here from, so going back returns to it. */
	cameFrom(from: Place): void {
		this.places.push(from);
		this.emit("place");
	}

	/** Shows a place in this design again. */
	showPlace(to: Place): void {
		if (!this.doc.pages.includes(to.page)) return;
		this.showPage(to.page);
		this.select(to.selection.filter((id) => this.pageOf(id) === to.page));
		this.setCamera(to.camera);
	}

	/** Where going back leads, if anywhere. Places on deleted pages are passed over. */
	get lastPlace(): Place | null {
		const gone = (p: Place) => !p.away && !this.doc.pages.includes(p.page);
		while (this.places.length && gone(this.places[this.places.length - 1])) this.places.pop();
		return this.places[this.places.length - 1] ?? null;
	}

	/** Returns to where the last jump started. False when there is nowhere to go back to. */
	goBack(): boolean {
		const to = this.lastPlace;
		if (!to) return false;
		this.places.pop();
		if (to.away) this.leave?.(to);
		else this.showPlace(to);
		this.emit("place");
		return true;
	}

	/** Forgets where jumps started, as when another design is opened. */
	forgetPlaces(): void {
		if (!this.places.length) return;
		this.places = [];
		this.emit("place");
	}

	/** A page name not used yet: "Page 2", "Page 3" ... */
	private nextPageName(base = "Page"): string {
		const names = new Set(this.pages.map((p) => p.name));
		for (let k = this.doc.pages.length + 1; ; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`;
	}

	addPage(name?: string, after = this.pageId): string {
		const page = makeNode("page", { name: name?.trim() || this.nextPageName() });
		this.transact("Add page", (tx) => tx.addPage(page, this.doc.pages.indexOf(after) + 1));
		this.showPage(page.id);
		return page.id;
	}

	renamePage(id: string, name: string): void {
		const n = this.doc.get(id);
		if (!n || n.type !== "page" || !name.trim() || n.name === name.trim()) return;
		this.transact("Rename page", (tx) => tx.update(id, { name: name.trim() }));
		this.emit("page");
	}

	/** Copies a page and everything on it; copied main components stay main components. */
	duplicatePage(id: string): string | null {
		const src = this.doc.get(id);
		if (!src || src.type !== "page") return null;
		const page = makeNode("page", { name: this.copyPageName(src.name), fills: clone(src.fills) });
		this.transact("Duplicate page", (tx) => {
			tx.addPage(page, this.doc.pages.indexOf(id) + 1);
			// One id map across the page, so instances on the copy point at the copy's components.
			// cloneTree and descendants both visit depth first, so copies line up with their originals.
			const ids = new Map<string, string>();
			for (const top of src.children) {
				const nodes = this.cloneTree(top);
				const originals = [top, ...this.doc.descendants(top).map((d) => d.id)];
				nodes.forEach((n, i) => ids.set(originals[i], n.id));
				this.insertTree(tx, nodes, page.id);
			}
			for (const nid of this.doc.descendants(page.id).map((d) => d.id)) {
				const n = this.doc.must(nid);
				if (n.instanceOf && ids.has(n.instanceOf)) tx.update(nid, { instanceOf: ids.get(n.instanceOf) });
				if (n.sourceId && ids.has(n.sourceId)) tx.update(nid, { sourceId: ids.get(n.sourceId) });
			}
			relinkCopies(tx, ids);
		});
		this.showPage(page.id);
		return page.id;
	}

	private copyPageName(name: string): string {
		const names = new Set(this.pages.map((p) => p.name));
		const base = `${name} copy`;
		if (!names.has(base)) return base;
		for (let k = 2; ; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`;
	}

	/** Deletes a page and its layers (never the last one). Variables, styles and linked libraries move to the new first page. */
	deletePage(id: string): void {
		if (this.doc.pages.length <= 1 || !this.doc.pages.includes(id)) return;
		const index = this.doc.pages.indexOf(id);
		const wasCurrent = id === this.pageId;
		this.transact("Delete page", (tx) => {
			const first = id === this.doc.pages[0] ? this.doc.must(id) : null;
			const { variables, styles, libraries } = first ?? {};
			tx.removePage(id);
			if (first) tx.update(this.doc.pages[0], { variables, styles, libraries });
		});
		if (wasCurrent) this.showPage(this.doc.pages[Math.max(0, index - 1)]);
		this.emit("page");
	}

	movePage(id: string, index: number): void {
		if (!this.doc.pages.includes(id)) return;
		this.transact("Move page", (tx) => {
			const first = this.doc.pages[0];
			tx.movePage(id, index);
			// Variables, styles and linked libraries live on the first page; they follow when another page takes its place.
			const now = this.doc.pages[0];
			if (now !== first) {
				const { variables, styles, libraries } = this.doc.must(first);
				tx.update(first, { variables: undefined, styles: undefined, libraries: undefined });
				tx.update(now, { variables, styles, libraries });
			}
		});
		this.emit("page");
	}

	// -------------------------------------------------------------- queries

	get page(): DNode {
		return this.doc.must(this.pageId);
	}

	node(id: string): DNode | undefined {
		return this.doc.get(id);
	}

	selectedNodes(): DNode[] {
		return this.selection.map((id) => this.doc.get(id)).filter((n): n is DNode => !!n);
	}

	/** Selected nodes that have no selected ancestor. */
	topSelection(ids: string[] = this.selection): string[] {
		const set = new Set(ids);
		return ids.filter((id) => this.doc.nodes.has(id) && !this.doc.ancestors(id).some((a) => set.has(a.id)));
	}

	selectionBounds(): Rect | null {
		return unionRects(this.topSelection().map((id) => this.doc.worldBounds(id)));
	}

	/** Paint order from bottom to top: every visible node below the page. */
	paintOrder(rootId = this.pageId): string[] {
		const out: string[] = [];
		const visit = (id: string) => {
			const n = this.doc.get(id);
			if (!n) return;
			for (const c of n.children) {
				out.push(c);
				visit(c);
			}
		};
		visit(rootId);
		return out;
	}

	/** The colour behind the design: the page's own fill, or the theme's. */
	canvasColor(): string {
		const fill = this.page.fills.find((f) => f.visible && f.type === "solid");
		return fill && fill.type === "solid" ? fill.color : this.themeCanvas;
	}

	/** Default text colour for a new layer: readable on the canvas, black inside frames. */
	textColorFor(parentId: string): string {
		if (parentId !== this.pageId) return "#000000";
		return luminance(this.canvasColor()) < 0.45 ? "#ffffff" : "#000000";
	}

	// --------------------------------------------------------------- camera

	screenToWorld(p: Point): Point {
		return { x: (p.x - this.camera.x) / this.camera.zoom, y: (p.y - this.camera.y) / this.camera.zoom };
	}

	worldToScreen(p: Point): Point {
		return { x: p.x * this.camera.zoom + this.camera.x, y: p.y * this.camera.zoom + this.camera.y };
	}

	/** Moves the view at once. A glide still under way stops, so it can't pull the view back. */
	setCamera(cam: Camera): void {
		this.stopGlide();
		this.placeCamera(cam);
	}

	/** Whether the view is easing to a place it was sent to. */
	get gliding(): boolean {
		return this.glide !== 0;
	}

	private stopGlide(): void {
		if (this.glide) this.glideClock?.cancel(this.glide);
		this.glide = 0;
	}

	private placeCamera(cam: Camera): void {
		this.camera = { ...cam, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom)) };
		this.emit("camera");
	}

	/** Zooms around a screen point, keeping the world under it still. */
	zoomAt(screen: Point, zoom: number): void {
		const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
		const world = this.screenToWorld(screen);
		this.setCamera({ zoom: z, x: screen.x - world.x * z, y: screen.y - world.y * z });
	}

	zoomBy(factor: number): void {
		this.zoomAt(this.visibleCenter(), this.camera.zoom * factor);
	}

	/** Steps through rounded zoom levels, the way most canvases do. */
	zoomStep(direction: 1 | -1): void {
		const levels = [0.02, 0.05, 0.1, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 32, 64, 128, 256];
		const z = this.camera.zoom;
		const next = direction > 0 ? levels.find((l) => l > z * 1.001) : [...levels].reverse().find((l) => l < z * 0.999);
		if (next) this.zoomAt(this.visibleCenter(), next);
	}

	zoomToRect(r: Rect, padding = 64, maxZoom = 1): void {
		this.setCamera(this.cameraFor(r, padding, maxZoom));
	}

	/** The camera that shows a rect in the visible part of the canvas, with room around it. */
	cameraFor(r: Rect, padding = 64, maxZoom = 1): Camera {
		const v = this.visibleRect();
		const c = this.visibleCenter();
		const vw = Math.max(1, v.width - padding * 2);
		const vh = Math.max(1, v.height - padding * 2);
		const zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, vw / Math.max(1, r.width), vh / Math.max(1, r.height)));
		return { zoom, x: c.x - (r.x + r.width / 2) * zoom, y: c.y - (r.y + r.height / 2) * zoom };
	}

	private glide = 0;
	private glideClock: FrameClock | undefined;

	/**
	 * Moves the camera to show a rect, easing there over a moment so the eye
	 * can follow where it went. Without a frame clock (reduced motion, tests) it jumps. Zoom eases in
	 * log space, so going from far out to close in feels even.
	 */
	glideToRect(r: Rect, padding = 64, maxZoom = 1, frames?: FrameClock): void {
		const to = this.cameraFor(r, padding, maxZoom);
		this.stopGlide();
		this.glideClock = frames;
		if (!frames) return this.setCamera(to);
		const raf = (cb: (now: number) => void) => frames.request(cb);
		const from = { ...this.camera };
		const c = this.visibleCenter();
		// The world points at the centre of the view, before and after, so the path is a straight pan with an even zoom.
		const wFrom = { x: (c.x - from.x) / from.zoom, y: (c.y - from.y) / from.zoom };
		const wTo = { x: (c.x - to.x) / to.zoom, y: (c.y - to.y) / to.zoom };
		let start = -1;
		const ms = 240;
		const step = (now: number) => {
			if (start < 0) start = now;
			const t = Math.min(1, (now - start) / ms);
			const e = 1 - Math.pow(1 - t, 3);
			const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * e);
			const wx = wFrom.x + (wTo.x - wFrom.x) * e;
			const wy = wFrom.y + (wTo.y - wFrom.y) * e;
			this.placeCamera({ zoom, x: c.x - wx * zoom, y: c.y - wy * zoom });
			this.glide = t < 1 ? raf(step) : 0;
		};
		this.glide = raf(step);
	}

	zoomToFit(): void {
		const r = unionRects(this.page.children.map((id) => this.doc.visualBounds(id)));
		if (r) this.zoomToRect(r);
		else this.setCamera({ ...this.visibleCenter(), zoom: 1 });
	}

	zoomToSelection(): void {
		const r = this.selectionBounds();
		if (r) this.zoomToRect(r, 64, 8);
		else this.zoomToFit();
	}

	// ---------------------------------------------------------- hit testing

	/** Whether a world point falls on a node's own shape. */
	private hitsShape(n: DNode, world: Point, tolerance: number): boolean {
		const local = apply(invert(this.doc.worldMatrix(n.id)), world);
		const { x, y } = local;
		const t = tolerance;
		switch (n.type) {
			case "line":
				return x >= -t && x <= n.width + t && Math.abs(y) <= Math.max(t, (n.strokes[0]?.width ?? 1) / 2 + t);
			case "ellipse": {
				if (isArc(n)) return pointInArc(local, n);
				const rx = n.width / 2 + t;
				const ry = n.height / 2 + t;
				const dx = x - n.width / 2;
				const dy = y - n.height / 2;
				return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1;
			}
			case "polygon":
				return pointInPolygon(local, polygonPoints(n));
			case "path": {
				const outlines = fittedContours(n).map((c, i) => flattenPath(c, i > 0 || !!n.closed));
				const filled = n.closed || n.fills.some((f) => f.visible);
				if (filled && outlines[0].length > 2 && insideOutlines(local, outlines, !!n.evenOdd)) return true;
				const reach = Math.max(t, (n.strokes[0]?.width ?? 1) / 2 + t);
				return outlines.some((pts) => distanceToPolyline(local, pts) <= reach);
			}
			case "group":
			case "page":
				return false;
			default:
				return x >= -t && x <= n.width + t && y >= -t && y <= n.height + t;
		}
	}

	private insideBox(n: DNode, world: Point): boolean {
		const local = apply(invert(this.doc.worldMatrix(n.id)), world);
		return local.x >= 0 && local.y >= 0 && local.x <= n.width && local.y <= n.height;
	}

	/** Whether a point inside a layer's box is by its edge, where an area is taken hold of. */
	private nearEdge(n: DNode, world: Point): boolean {
		const p = apply(invert(this.doc.worldMatrix(n.id)), world);
		return Math.min(p.x, p.y, n.width - p.x, n.height - p.y) <= 8 / this.camera.zoom;
	}

	/** Path from a page child down to the topmost node under the point; with under, one that is under any connectors there. */
	hitPath(world: Point, under = false): DNode[] {
		const tol = 3 / this.camera.zoom;
		const visit = (id: string, path: DNode[]): DNode[] | null => {
			const n = this.doc.get(id);
			if (!n || !n.visible || n.locked) return null;
			const here = [...path, n];
			const clips = n.type === "frame" && n.clipsContent;
			if (!clips || this.insideBox(n, world)) {
				for (let i = n.children.length - 1; i >= 0; i--) {
					const hit = visit(n.children[i], here);
					if (hit) return hit;
				}
			}
			return this.hitsShape(n, world, n.type === "frame" ? 0 : tol) ? here : null;
		};
		const page = this.page;
		// An area is behind whatever is in it, screens included.
		let area: DNode[] | null = null;
		for (let i = page.children.length - 1; i >= 0; i--) {
			if (this.hideFlow && this.flowHidden(this.doc.must(page.children[i]))) continue;
			const top = this.doc.must(page.children[i]);
			if (under && (top.join || top.kit?.kind === "label")) continue;
			const hit = visit(page.children[i], []);
			if (hit && !isArea(hit[0])) return hit;
			if (hit && !area && (hit.length > 1 || this.nearEdge(hit[0], world))) area = hit;
		}
		return area ?? [];
	}

	/**
	 * Which node a click selects. Clicks pick the layer at the level of the
	 * current selection, or a top-level layer; deep picks the innermost.
	 */
	resolveTarget(path: DNode[], deep: boolean): DNode | null {
		if (path.length === 0) return null;
		// A label is part of its connector; the rest of the kit is picked whole, then double-clicked into.
		if (path[0].kit?.kind === "label") return this.doc.get(path[0].kit.for) ?? path[0];
		// Inspecting goes straight to the deepest layer; ⌘ then picks the one that holds it.
		if (deep !== this.inspectMode) {
			// Groups are never the deepest pick; their children are.
			return path[path.length - 1];
		}
		const first = this.doc.get(this.selection[0]);
		if (first && first.parent !== this.pageId) {
			const sameLevel = path.find((n) => n.parent === first.parent);
			if (sameLevel) return sameLevel;
			const parentAt = path.findIndex((n) => n.id === first.parent);
			if (parentAt >= 0) return path[parentAt + 1] ?? path[parentAt];
		}
		const top = path[0];
		if (top.type === "frame" && top.children.length > 0 && !top.instanceOf && !top.kit) {
			// A top-level frame with content behaves like a board: clicks reach its layers.
			return path[1] ?? null;
		}
		return top;
	}

	/** The node a double-click on the canvas should move into. */
	drillTarget(path: DNode[]): DNode | null {
		for (const id of this.selection) {
			const i = path.findIndex((n) => n.id === id);
			if (i >= 0 && path[i + 1]) return path[i + 1];
		}
		return null;
	}

	/** Innermost visible frame whose box holds the point, skipping some ids. */
	frameAt(world: Point, exclude: Set<string> = new Set()): DNode | null {
		const visit = (id: string): DNode | null => {
			const n = this.doc.get(id);
			// Flow pieces hold their own words and nothing else.
			if (!n || !n.visible || n.kit || exclude.has(id)) return null;
			if (n.type === "frame" && !this.insideBox(n, world)) return null;
			if (n.type !== "frame" && n.type !== "group" && n.type !== "page") return null;
			for (let i = n.children.length - 1; i >= 0; i--) {
				const hit = visit(n.children[i]);
				if (hit) return hit;
			}
			return n.type === "frame" ? n : null;
		};
		const page = this.page;
		for (let i = page.children.length - 1; i >= 0; i--) {
			const hit = visit(page.children[i]);
			if (hit) return hit;
		}
		return null;
	}

	/** Nodes a marquee drawn inside the given parent selects. */
	nodesInRect(r: Rect, parentId: string): string[] {
		const parent = this.doc.get(parentId);
		if (!parent) return [];
		return parent.children.filter((id) => {
			const n = this.doc.must(id);
			if (!n.visible || n.locked || n.kit?.kind === "label" || this.flowHidden(n)) return false;
			const b = this.doc.worldBounds(id);
			// Frames at page level must be fully covered so dragging across them selects their content instead.
			if (isArea(n)) return rectContainsRect(r, b);
			if (n.type === "frame" && parentId === this.pageId && n.children.length > 0 && !n.kit) return rectContainsRect(r, b);
			return rectsIntersect(r, b);
		});
	}

	/** Bounds of the name labels drawn above top-level frames, in screen space. */
	frameLabelRect(id: string): Rect | null {
		const n = this.doc.get(id);
		if (!n || n.type !== "frame" || n.parent !== this.pageId || !n.visible || (n.kit && !isArea(n))) return null;
		const tl = this.worldToScreen(apply(this.doc.worldMatrix(id), { x: 0, y: 0 }));
		const style = { fontFamily: "system-ui", fontSize: 11, fontWeight: 500, lineHeight: null, letterSpacing: 0, align: "left" as const };
		const width = Math.min(this.measurer.measure(n.name, style) + 2, Math.max(20, n.width * this.camera.zoom));
		return { x: tl.x, y: tl.y - 18, width, height: 16 };
	}

	/** The note chip beside a linked layer under the pointer, in screen space. A selected layer has the note button instead, and a top-level one its own mark. */
	linkBadgeRect(id: string): Rect | null {
		const n = this.doc.get(id);
		if (!n?.link || !n.visible || this.inGesture || this.flowHidden(n)) return null;
		if (this.hover !== id || this.selection.includes(id) || this.frameMarks.has(`${id}|links`)) return null;
		const b = this.doc.worldBounds(id);
		const tr = this.worldToScreen({ x: b.x + b.width, y: b.y });
		return { x: tr.x + 6, y: tr.y, width: 20, height: 20 };
	}

	/** The linked layer whose chip is under a screen point. */
	linkBadgeAt(screen: Point): string | null {
		const r = this.hover && this.linkBadgeRect(this.hover);
		return r && screen.x >= r.x && screen.x <= r.x + r.width && screen.y >= r.y && screen.y <= r.y + r.height ? this.hover : null;
	}

	/** Where the note marks after frame names were last drawn, in screen space, keyed "frameId|kind". */
	readonly frameMarks = new Map<string, Rect>();
	/** The frame mark under the pointer, as "frameId|kind". */
	hoverFrameMark: string | null = null;

	/** The frame mark under a screen point, as "frameId|kind". */
	frameMarkAt(screen: Point): string | null {
		for (const [key, r] of this.frameMarks) {
			if (screen.x >= r.x && screen.x <= r.x + r.width && screen.y >= r.y && screen.y <= r.y + r.height) return key;
		}
		return null;
	}

	labelAt(screen: Point): string | null {
		const page = this.page;
		for (let i = page.children.length - 1; i >= 0; i--) {
			const r = this.frameLabelRect(page.children[i]);
			if (r && screen.x >= r.x && screen.x <= r.x + r.width && screen.y >= r.y && screen.y <= r.y + r.height) {
				if (!this.doc.must(page.children[i]).locked) return page.children[i];
			}
		}
		return null;
	}

	// ------------------------------------------------------------ selection

	select(ids: string[]): void {
		const next = ids.filter((id) => this.doc.nodes.has(id) && id !== this.pageId);
		if (next.length === this.selection.length && next.every((id, i) => id === this.selection[i])) return;
		this.selection = next;
		this.emit("selection");
	}

	toggleSelect(id: string): void {
		if (this.selection.includes(id)) this.select(this.selection.filter((s) => s !== id));
		else {
			// Mixing levels is confusing: drop selected ancestors and descendants.
			const keep = this.selection.filter((s) => !this.doc.isAncestor(s, id) && !this.doc.isAncestor(id, s));
			this.select([...keep, id]);
		}
	}

	selectAll(): void {
		const first = this.doc.get(this.selection[0]);
		const parent = first?.parent ? this.doc.must(first.parent) : this.page;
		this.select(parent.children.filter((id) => !this.doc.must(id).locked && this.doc.must(id).visible && !this.flowHidden(this.doc.must(id)) && this.doc.must(id).kit?.kind !== "label"));
	}

	selectParent(): void {
		const parents = new Set<string>();
		for (const n of this.selectedNodes()) if (n.parent && n.parent !== this.pageId) parents.add(n.parent);
		this.select([...parents]);
	}

	selectChildren(): void {
		const kids: string[] = [];
		for (const n of this.selectedNodes()) if (isContainer(n)) kids.push(...n.children);
		if (kids.length) this.select(kids);
	}

	selectSibling(direction: 1 | -1): void {
		const n = this.doc.get(this.selection[this.selection.length - 1]);
		if (!n || !n.parent) {
			const first = direction > 0 ? topLayer(this.doc, this.pageId) : this.page.children[0];
			if (first) this.select([first]);
			return;
		}
		// Tab follows the order of the layers panel.
		const sibs = listedChildren(this.doc.must(n.parent));
		const i = sibs.indexOf(n.id) + direction;
		this.select([sibs[(i + sibs.length) % sibs.length]]);
	}

	setTool(tool: Tool): void {
		if (this.tool === tool) return;
		this.tool = tool;
		this.emit("tool");
	}

	// ---------------------------------------------------------- edit helpers

	/** Refits auto-sized text after a text or style change. */
	fitText(tx: Transaction, id: string): void {
		const n = this.doc.get(id);
		if (!n || n.type !== "text") return;
		const size = fittedTextSize(n, this.measurer);
		if (size && (size.width !== n.width || size.height !== n.height)) tx.update(id, size);
	}

	/** Refits the groups holding or being these nodes, innermost first. */
	refitGroups(tx: Transaction, ids: Iterable<string>): void {
		const groups = new Set<string>();
		for (const id of ids) {
			const n = this.doc.get(id);
			if (!n) continue;
			if (n.type === "group") groups.add(id);
			for (const a of this.doc.ancestors(id)) if (a.type === "group") groups.add(a.id);
		}
		[...groups]
			.sort((a, b) => this.doc.depth(b) - this.doc.depth(a))
			.forEach((g) => fitGroup(tx, g));
	}

	/** Moves nodes by a world-space vector. */
	moveBy(tx: Transaction, ids: string[], delta: Point, starts?: Map<string, Point>): void {
		for (const id of ids) {
			const n = this.doc.must(id);
			const local = applyVector(invert(this.doc.parentMatrix(id)), delta);
			const start = starts?.get(id) ?? { x: n.x, y: n.y };
			tx.update(id, { x: start.x + local.x, y: start.y + local.y });
		}
	}

	/** What each area held when it was last moved, and where that left it. */
	private readonly lastHeld = new Map<string, { held: string[]; at: string; time: number }>();

	/** What goes with an area. One moved in quick steps keeps what it set out with, and picks up nothing it passes over. */
	private heldBy(id: string): string[] {
		const last = this.lastHeld.get(id);
		const n = this.doc.must(id);
		if (last && last.at === `${n.x},${n.y}` && Date.now() - last.time < 1000) return last.held.filter((c) => this.doc.nodes.has(c));
		return areaContents(this.doc, id);
	}

	/** Moves layers one at a time, each area with what is in it, apart from layers that are moved themselves. */
	private carrying(ids: string[]): (tx: Transaction, id: string, delta: Point) => void {
		const held = new Map(ids.map((id) => [id, this.heldBy(id)]));
		const moved = new Set(ids);
		return (tx, id, delta) => {
			const own = held.get(id) ?? [];
			const along = own.filter((c) => !moved.has(c));
			along.forEach((c) => moved.add(c));
			this.moveBy(tx, [id, ...along], delta);
			const n = this.doc.must(id);
			if (isArea(n)) this.lastHeld.set(id, { held: own, at: `${n.x},${n.y}`, time: Date.now() });
		};
	}

	/** Puts a node's top-left corner at a world position (rotation unchanged). */
	placeAt(tx: Transaction, id: string, world: Point): void {
		const n = this.doc.must(id);
		const p = n.parent ? this.doc.toLocal(n.parent, world) : world;
		tx.update(id, { x: p.x, y: p.y });
	}

	// ---------------------------------------------------------------- commands

	/** Creates a layer in the innermost frame under its top-left corner. */
	createNode(type: NodeType, world: Rect, props: Partial<DNode> = {}, parentId?: string): DNode {
		return this.transact(`Create ${type}`, (tx) => {
			const parent = parentId ? this.doc.must(parentId) : this.frameAt({ x: world.x + world.width / 2, y: world.y + world.height / 2 }) ?? this.page;
			const local = parent.type === "page" ? { x: world.x, y: world.y } : this.doc.toLocal(parent.id, world);
			const node = makeNode(type, { x: local.x, y: local.y, width: world.width, height: world.height, ...props });
			if (type === "frame" && parent.type === "page" && !props.name) node.name = this.nextName("Frame");
			tx.insert(node, parent.id);
			this.fitText(tx, node.id);
			this.selection = [node.id];
			return node;
		});
	}

	nextName(base: string): string {
		let max = 0;
		for (const n of this.doc.nodes.values()) {
			const m = new RegExp(`^${base} (\\d+)$`).exec(n.name);
			if (m) max = Math.max(max, Number(m[1]));
		}
		return `${base} ${max + 1}`;
	}

	/**
	 * The name for a copy of a top-level frame: the next free number after
	 * its name ("Home" gives "Home 2", "Home 2" gives "Home 3"), so screens on
	 * the canvas stay easy to tell apart. Copies inside frames keep their name.
	 */
	copyName(name: string, pageId = this.pageId, except?: string): string {
		const page = this.doc.get(pageId);
		const names = (page?.children ?? []).filter((id) => id !== except).map((id) => this.doc.get(id)?.name ?? "");
		if (!names.includes(name)) return name;
		const m = /^(.*?) (\d+)$/.exec(name);
		const base = m ? m[1] : name;
		let max = 1;
		const same = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+)$`);
		for (const n of names) {
			const k = same.exec(n);
			if (k) max = Math.max(max, Number(k[1]));
		}
		return `${base} ${max + 1}`;
	}

	/** Renames a new top-level frame that shares its name with another one on the page. */
	private nameCopy(tx: Transaction, id: string): void {
		const n = this.doc.must(id);
		if (n.parent !== this.pageId || n.type !== "frame" || n.instanceOf || n.kit) return;
		const name = this.copyName(n.name, this.pageId, id);
		if (name !== n.name) tx.update(id, { name });
	}

	/** Deletes the selected layers; an area goes with what is in it. */
	deleteSelection(): void {
		const ids = withContents(this.doc, this.topSelection());
		if (!ids.length) return;
		this.transact("Delete", (tx) => {
			const parents = new Set(ids.map((id) => this.doc.must(id).parent).filter((p): p is string => !!p));
			ids.forEach((id) => tx.remove(id));
			this.selection = [];
			this.refitGroups(tx, parents);
		});
	}

	/** Copies a subtree with new ids; returns the copy's nodes, root first. */
	private cloneTree(id: string, source: (id: string) => DNode | undefined = (i) => this.doc.get(i), ids?: Map<string, string>): DNode[] {
		const out: DNode[] = [];
		const visit = (nid: string, parent: string | null) => {
			const n = source(nid);
			if (!n) return;
			const copy = clone(n);
			copy.id = newId();
			ids?.set(nid, copy.id);
			copy.parent = parent;
			copy.children = [];
			out.push(copy);
			for (const c of n.children) {
				const before = out.length;
				visit(c, copy.id);
				if (out.length > before) copy.children.push(out[before].id);
			}
		};
		visit(id, null);
		return out;
	}

	/** Inserts cloned nodes: the root at an index, the rest under their parents. */
	private insertTree(tx: Transaction, nodes: DNode[], parentId: string, index?: number): DNode {
		const [root, ...rest] = nodes;
		root.children = [];
		tx.insert(root, parentId, index);
		for (const n of rest) {
			n.children = [];
			tx.insert(n, n.parent as string);
		}
		// insert() rebuilt children in visiting order, which matches the source order.
		return root;
	}

	duplicate(tx: Transaction, ids: string[], offset: Point = { x: 0, y: 0 }): string[] {
		const out: string[] = [];
		const ordered = this.inPaintOrder(withJoins(this.doc, ids));
		const copies = new Map<string, string>();
		for (const id of ordered) {
			const n = this.doc.must(id);
			const parent = this.doc.must(n.parent as string);
			const nodes = this.cloneTree(id, undefined, copies);
			const root = this.insertTree(tx, nodes, parent.id, parent.children.indexOf(id) + 1);
			// A copy of a main component is an instance of it.
			if (n.isComponent) {
				for (const c of [...root.children]) tx.remove(c);
				tx.update(root.id, { isComponent: undefined, instanceOf: n.id, sourceId: n.id, overrides: undefined, constraints: undefined });
				syncInstance(tx, root.id);
			}
			if (offset.x || offset.y) this.moveBy(tx, [root.id], offset);
			this.nameCopy(tx, root.id);
			if (root.kit?.kind !== "label") out.push(root.id);
		}
		relinkCopies(tx, copies);
		return out;
	}

	duplicateSelection(): void {
		const top = this.topSelection();
		const ids = withContents(this.doc, top);
		if (!ids.length) return;
		// A copy of an area lying over the first would hold what is in both.
		const box = top.some((id) => isArea(this.doc.get(id))) ? unionRects(ids.map((id) => this.doc.worldBounds(id))) : null;
		this.transact("Duplicate", (tx) => {
			const copies = this.duplicate(tx, ids, box ? { x: Math.ceil(box.width) + AREA_GAP, y: 0 } : { x: 10, y: 10 });
			this.selection = copies;
			this.refitGroups(tx, copies);
		});
	}

	/** Sorts ids bottom to top, as they are painted. */
	inPaintOrder(ids: string[]): string[] {
		const order = this.paintOrder();
		const rank = new Map(order.map((id, i) => [id, i]));
		return [...ids].sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
	}

	private wrap(type: "group" | "frame", label?: string, then?: (tx: Transaction, wrapper: string, ids: string[]) => void): void {
		// Areas stay on the page, behind everything, and connectors above everything, following what they join.
		const ids = this.inPaintOrder(this.topSelection()).filter((id) => !isArea(this.doc.get(id)) && !this.doc.get(id)?.join);
		if (!ids.length) return;
		this.transact(label ?? (type === "group" ? "Group" : "Frame selection"), (tx) => {
			const topmost = this.doc.must(ids[ids.length - 1]);
			const parentId = topmost.parent as string;
			const parent = this.doc.must(parentId);
			const index = parent.children.indexOf(topmost.id) + 1;
			const pm = this.doc.worldMatrix(parentId);
			const bounds = unionRects(
				ids.map((id) => {
					const corners = this.doc.worldCorners(id).map((p) => apply(invert(pm), p));
					return unionRects(corners.map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 }))) as Rect;
				}),
			) as Rect;
			const wrapper = makeNode(type, {
				x: bounds.x,
				y: bounds.y,
				width: bounds.width,
				height: bounds.height,
				name: type === "frame" && parent.type === "page" ? this.nextName("Frame") : undefined,
			});
			if (type === "frame") wrapper.clipsContent = false;
			tx.insert(wrapper, parentId, index);
			for (const id of ids) tx.reparent(id, wrapper.id);
			then?.(tx, wrapper.id, ids);
			if (type === "group") fitGroup(tx, wrapper.id);
			this.refitGroups(tx, [parentId]);
			this.selection = [wrapper.id];
		});
	}

	/**
	 * Combines the selected shapes into one (a boolean group painted with the
	 * bottom shape's fill and stroke), or changes how a selected boolean group
	 * combines. False when there is nothing to combine.
	 */
	combineSelection(op: BooleanOp): boolean {
		const sel = this.topSelection().map((id) => this.doc.must(id));
		const names: Record<BooleanOp, string> = { union: "Union", subtract: "Subtract", intersect: "Intersect", exclude: "Exclude" };
		if (sel.length === 1 && sel[0].type === "group") {
			const g = sel[0];
			this.updateNodes([g.id], (n) => {
				if (!n.booleanOp || n.name === names[n.booleanOp]) n.name = names[op];
				n.booleanOp = op;
				if (!n.fills.length) {
					const bottom = this.doc.get(n.children[0]);
					n.fills = clone(bottom?.fills.length ? bottom.fills : [{ type: "solid", color: "#d9d9d9", opacity: 1, visible: true }]);
					n.strokes = clone(bottom?.strokes ?? []);
				}
			}, "boolean-op", "Combine shapes");
			return true;
		}
		if (sel.length < 2) return false;
		this.wrap("group", "Combine shapes", (tx, wrapper, ids) => {
			const bottom = this.doc.must(ids[0]);
			const fills = bottom.fills;
			tx.update(wrapper, {
				name: names[op],
				booleanOp: op,
				fills: clone(fills.length ? fills : [{ type: "solid", color: "#d9d9d9", opacity: 1, visible: true }]),
				strokes: clone(bottom.strokes),
			});
		});
		return true;
	}

	/**
	 * Masks with the bottom selected layer: several layers are grouped and the
	 * bottom one masks the rest; one layer inside a group or frame turns its
	 * mask on or off. False when one top-level layer has nothing to mask.
	 */
	maskSelection(): boolean {
		const ids = this.inPaintOrder(this.topSelection());
		if (!ids.length) return false;
		if (ids.length === 1) {
			const n = this.doc.must(ids[0]);
			if (this.doc.get(n.parent)?.type === "page") return false;
			this.updateNodes([n.id], (m) => (m.isMask ? delete m.isMask : (m.isMask = true)), "mask", n.isMask ? "Stop masking" : "Use as mask");
			return true;
		}
		this.wrap("group", "Mask", (tx, wrapper, inner) => {
			tx.update(inner[0], { isMask: true });
			tx.update(wrapper, { name: "Mask group" });
		});
		return true;
	}

	// ---------------------------------------------------------- auto layout

	/**
	 * Adds auto layout: to a selected frame, guessing direction, gap and
	 * padding from how its children sit; otherwise wraps the selection in a
	 * new auto-layout frame.
	 */
	addAutoLayout(): void {
		const sel = this.topSelection();
		if (sel.some((id) => isArea(this.doc.get(id)))) return;
		if (!sel.length) return;
		const only = sel.length === 1 ? this.doc.must(sel[0]) : null;
		if (only && only.type === "frame" && !only.layout) {
			this.transact("Add auto layout", (tx) => this.applyInferredLayout(tx, only.id, true));
			return;
		}
		if (only && hasLayout(only)) return;
		this.wrap("frame");
		const frame = this.selection[0];
		if (!frame) return;
		this.transact(
			"Add auto layout",
			(tx) => {
				tx.update(frame, { fills: [], clipsContent: false });
				this.applyInferredLayout(tx, frame, false);
			},
			undefined,
		);
		// Wrapping and layout read as one step.
		this.history.mergeLast();
	}

	private applyInferredLayout(tx: Transaction, frameId: string, keepPadding: boolean): void {
		const f = this.doc.must(frameId);
		const kids = f.children.map((id) => this.doc.must(id)).filter((c) => c.visible);
		const spanX = kids.length ? Math.max(...kids.map((c) => c.x + c.width)) - Math.min(...kids.map((c) => c.x)) : 0;
		const spanY = kids.length ? Math.max(...kids.map((c) => c.y + c.height)) - Math.min(...kids.map((c) => c.y)) : 0;
		const sumW = kids.reduce((s, c) => s + c.width, 0);
		const sumH = kids.reduce((s, c) => s + c.height, 0);
		// Side by side when the children spread more across than down.
		const direction = kids.length > 1 && spanX - sumW >= spanY - sumH && spanX >= spanY ? "horizontal" : "vertical";
		const layout = defaultLayout(direction);
		const horizontal = direction === "horizontal";
		const sorted = [...kids].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
		if (sorted.length > 1) {
			const gaps = sorted.slice(1).map((c, i) => (horizontal ? c.x - (sorted[i].x + sorted[i].width) : c.y - (sorted[i].y + sorted[i].height)));
			layout.gap = Math.max(0, Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length));
		}
		if (keepPadding && kids.length) {
			const minX = Math.min(...kids.map((c) => c.x));
			const minY = Math.min(...kids.map((c) => c.y));
			const maxX = Math.max(...kids.map((c) => c.x + c.width));
			const maxY = Math.max(...kids.map((c) => c.y + c.height));
			const r = (v: number) => Math.max(0, Math.round(v));
			layout.padding = { top: r(minY), left: r(minX), right: r(f.width - maxX), bottom: r(f.height - maxY) };
		} else if (!keepPadding) {
			layout.padding = { top: 0, right: 0, bottom: 0, left: 0 };
		}
		tx.update(frameId, { layout, sizing: { h: "hug", v: "hug" }, children: [...sorted.map((c) => c.id), ...f.children.filter((id) => !sorted.some((c) => c.id === id))] });
	}

	removeAutoLayout(): void {
		const ids = this.selection.filter((id) => hasLayout(this.doc.get(id)));
		if (!ids.length) return;
		this.transact("Remove auto layout", (tx) => {
			for (const id of ids) {
				tx.update(id, { layout: null, sizing: undefined });
				for (const c of this.doc.must(id).children) if (this.doc.must(c).sizing) tx.update(c, { sizing: undefined });
			}
		});
	}

	/** Sets how width or height is decided, keeping text resize modes in step. */
	setSizing(axis: "h" | "v", mode: "fixed" | "hug" | "fill"): void {
		this.transact(
			"Sizing",
			(tx) => {
				for (const id of this.selection) {
					const n = this.doc.must(id);
					const cur = sizingOf(n, this.doc.get(n.parent));
					const next = { ...cur, [axis]: mode };
					const patch: Partial<DNode> = { sizing: next };
					if (n.type === "text") {
						if (axis === "h") patch.textResize = mode === "hug" ? "width" : "height";
						else if (mode === "fixed") patch.textResize = "fixed";
						else if (n.textResize === "fixed") patch.textResize = "height";
					}
					tx.update(id, patch);
				}
			},
		);
	}

	// ------------------------------------------------------------ variables

	/** Changes the file's variables through a callback, creating the default collection first if needed. */
	editVariables(label: string, fn: (cols: VariableCollection[]) => void, key?: string): void {
		const holder = variableHolder(this.doc);
		if (!holder) return;
		this.transact(
			label,
			(tx) =>
				tx.mutate(holder.id, (n) => {
					// A linked library's tokens are changed in the library: they aren't offered, and come after the design's own.
					const linked = (n.variables ?? []).filter((c) => c.library);
					const own = (n.variables ?? []).filter((c) => !c.library);
					if (!own.length) own.push(defaultCollection());
					fn(own);
					n.variables = [...own, ...linked];
				}),
			key,
		);
	}

	/**
	 * Adds a design system's tokens as a collection of its own. Adding one the
	 * file already has refreshes its values in place, keeping its ids (and so
	 * every binding). An empty starter collection is replaced.
	 */
	addDesignSystem(system: DesignSystem): string {
		let id = "";
		this.editVariables(`Add ${system.name}`, (cols) => (id = mergeDesignSystem(cols, system)));
		return id;
	}

	/** Adds a variable to a collection (the first when left out), named after a group when given one ("brand/"). */
	addVariable(type: VariableType, name?: string, collectionId?: string): string {
		const id = newId();
		this.editVariables("Add variable", (cols) => {
			const c = cols.find((x) => x.id === collectionId) ?? cols[0];
			// A name ending in a slash is a group: the new variable goes in it with a numbered name.
			const group = name?.endsWith("/") ? name : "";
			const base = group ? `${group}${type === "color" ? "color" : "number"}` : name ?? (type === "color" ? "color" : "number");
			let k = c.variables.length + 1;
			let final = name && !group ? name : `${base}-${k}`;
			while (c.variables.some((v) => v.name === final)) final = `${base}-${++k}`;
			const values: Record<string, string | number> = {};
			c.modes.forEach((m, i) => (values[m.id] = type === "color" ? (i === 0 ? "#000000" : "#ffffff") : 8));
			c.variables.push({ id, name: final, type, values });
		});
		return id;
	}

	/** Whether a token, set or mode comes from a linked library, which is where it is changed. */
	isLinked(id: string): boolean {
		return collections(this.doc).some((c) => !!c.library && (c.id === id || c.modes.some((m) => m.id === id) || c.variables.some((v) => v.id === id)));
	}

	setVariableValue(variableId: string, modeId: string, value: string | number, key?: string): void {
		if (this.isLinked(variableId)) return;
		this.editVariables(
			"Variable value",
			(cols) => {
				for (const c of cols) {
					const v = c.variables.find((x) => x.id === variableId);
					if (v) v.values[modeId] = value;
				}
			},
			key,
		);
	}

	renameVariable(variableId: string, name: string): void {
		if (this.isLinked(variableId)) return;
		this.editVariables("Rename variable", (cols) => {
			for (const c of cols) {
				const v = c.variables.find((x) => x.id === variableId);
				if (v) v.name = name;
			}
		});
	}

	/** Deletes a variable; layers bound to it keep their current values. */
	deleteVariable(variableId: string): void {
		const holder = variableHolder(this.doc);
		if (!holder || this.isLinked(variableId)) return;
		this.transact("Delete variable", (tx) => {
			tx.mutate(holder.id, (n) => {
				for (const c of n.variables ?? []) c.variables = c.variables.filter((v) => v.id !== variableId);
			});
			for (const n of this.doc.nodes.values()) {
				if (!n.bindings || !Object.values(n.bindings).includes(variableId)) continue;
				tx.mutate(n.id, (m) => {
					for (const [p, v] of Object.entries(m.bindings ?? {})) if (v === variableId) delete m.bindings?.[p];
					if (m.bindings && !Object.keys(m.bindings).length) delete m.bindings;
				});
			}
		});
	}

	addMode(name?: string, collectionId?: string): void {
		if (collectionId && this.isLinked(collectionId)) return;
		this.editVariables("Add mode", (cols) => {
			const c = cols.find((x) => x.id === collectionId) ?? cols[0];
			const mode = { id: newId(), name: name ?? `Mode ${c.modes.length + 1}` };
			const from = c.modes[c.modes.length - 1]?.id;
			c.modes.push(mode);
			for (const v of c.variables) v.values[mode.id] = from !== undefined ? v.values[from] : v.type === "color" ? "#000000" : 0;
		});
	}

	renameCollection(collectionId: string, name: string): void {
		if (this.isLinked(collectionId)) return;
		this.editVariables("Rename collection", (cols) => {
			const c = cols.find((x) => x.id === collectionId);
			if (c) c.name = name;
		});
	}

	renameMode(modeId: string, name: string): void {
		if (this.isLinked(modeId)) return;
		this.editVariables("Rename mode", (cols) => {
			for (const c of cols) {
				const m = c.modes.find((x) => x.id === modeId);
				if (m) m.name = name;
			}
		});
	}

	removeMode(modeId: string): void {
		if (this.isLinked(modeId)) return;
		this.editVariables("Remove mode", (cols) => {
			for (const c of cols) {
				if (c.modes.length < 2 || !c.modes.some((m) => m.id === modeId)) continue;
				c.modes = c.modes.filter((m) => m.id !== modeId);
				for (const v of c.variables) delete v.values[modeId];
			}
		});
	}

	/** Binds a property of the selected layers to a variable, or unbinds with null. */
	bindVariable(ids: string[], path: string, variableId: string | null): void {
		this.transact("Bind variable", (tx) => {
			for (const id of ids) {
				tx.mutate(id, (n) => {
					if (variableId) n.bindings = { ...n.bindings, [path]: variableId };
					else if (n.bindings) {
						delete n.bindings[path];
						if (!Object.keys(n.bindings).length) delete n.bindings;
					}
				});
			}
		});
	}

	/**
	 * Gives the selected layers one colour: the top fill, or the stroke of
	 * lines and of shapes with only a stroke. A group's layers each take it.
	 * Pictures keep their own colours. Returns how many layers changed.
	 */
	paintSelection(color: string): number {
		const paths = new Map<string, string>();
		const visit = (id: string) => {
			const n = this.doc.get(id);
			if (!n || n.locked || n.type === "page") return;
			if (n.type === "group" && !n.booleanOp) return n.children.forEach(visit);
			const top = n.fills.reduce((at, f, i) => (f.visible ? i : at), -1);
			const stroke = n.strokes.findIndex((s) => s.visible);
			if (isOpenOutline(n) || (top < 0 && stroke >= 0 && n.type !== "text" && n.type !== "icon")) paths.set(id, `strokes.${Math.max(0, stroke)}.color`);
			else if (n.fills[top]?.type !== "image") paths.set(id, `fills.${top < 0 ? n.fills.length : top}.color`);
		};
		this.topSelection().forEach(visit);
		if (!paths.size) return 0;
		this.transact("Pick colour", (tx) => {
			for (const [id, path] of paths) {
				const [kind, at] = path.split(".");
				const i = Number(at);
				tx.mutate(id, (n) => {
					if (kind === "strokes") n.strokes[i] = n.strokes[i] ? { ...n.strokes[i], color } : { color, opacity: 1, width: 1, visible: true };
					else {
						const was = n.fills[i];
						n.fills[i] = was?.type === "solid" ? { ...was, color } : { type: "solid", color, opacity: was?.opacity ?? 1, visible: true };
					}
					if (n.bindings) {
						const { [path]: _, ...rest } = n.bindings;
						if (Object.keys(rest).length) n.bindings = rest;
						else delete n.bindings;
					}
				});
				this.markEdited(id);
			}
		});
		return paths.size;
	}

	/** Gives colours in the selection another colour, or a variable to follow; a null variable keeps the colour and lets go. */
	recolor(uses: ColorUse[], to: { color: string } | { variable: string | null }, key?: string): void {
		const list = leadingUses(this.doc, uses);
		if (!list.length) return;
		this.transact(
			"Selection colour",
			(tx) => {
				for (const { id, path } of list) {
					const variable = "variable" in to ? to.variable : null;
					// What can't follow a variable takes its colour.
					const color = "color" in to ? to.color : variable && !canBind(path) ? resolveVariable(this.doc, id, variable) : undefined;
					tx.mutate(id, (n) => {
						const { [path]: _, ...rest } = n.bindings ?? {};
						if (variable && canBind(path)) n.bindings = { ...rest, [path]: variable };
						else if (Object.keys(rest).length) n.bindings = rest;
						else delete n.bindings;
						if (color !== undefined) setPath(n, path, color);
					});
					this.markEdited(id);
				}
			},
			key,
		);
	}

	/** Picks the mode a frame or page shows a set of variables in; null goes back to inheriting. The set is the mode's, or the first. */
	setMode(ids: string[], modeId: string | null, collectionId?: string): void {
		const all = collections(this.doc);
		const c = all.find((x) => (modeId ? x.modes.some((m) => m.id === modeId) : x.id === collectionId)) ?? all[0];
		if (!c) return;
		this.transact("Variable mode", (tx) => {
			for (const id of ids) {
				tx.mutate(id, (n) => {
					if (modeId) n.modes = { ...n.modes, [c.id]: modeId };
					else if (n.modes) {
						delete n.modes[c.id];
						if (!Object.keys(n.modes).length) delete n.modes;
					}
				});
			}
		});
	}

	/** The variable a property is bound to on all the given layers, if they agree. */
	boundVariable(ids: string[], path: string): string | null {
		const vals = new Set(ids.map((id) => this.doc.get(id)?.bindings?.[path] ?? null));
		const only = vals.size === 1 ? [...vals][0] : null;
		return only && findVariable(this.doc, only) ? only : null;
	}

	// ----------------------------------------------------------- components

	/** Makes the selected frame a main component, wrapping other selections in one first. */
	createComponent(): void {
		const sel = this.topSelection();
		if (sel.some((id) => isArea(this.doc.get(id)))) return;
		if (!sel.length) return;
		const only = sel.length === 1 ? this.doc.must(sel[0]) : null;
		if (only && (only.isComponent || only.instanceOf || only.isComponentSet)) return;
		if (only && only.type === "frame") {
			this.transact("Create component", (tx) => tx.update(only.id, { isComponent: true }));
			return;
		}
		this.wrap("frame");
		const frame = this.selection[0];
		if (!frame) return;
		this.transact("Create component", (tx) => tx.update(frame, { isComponent: true, fills: [], name: this.nextName("Component") }));
		this.history.mergeLast();
	}

	/** Places a new instance of a main component beside it, or at a point. */
	/** Places an instance of a component at a world point, inside the frame there, or on the page itself with onPage. */
	createInstanceOf(mainId: string, at?: Point, onPage = false): DNode | null {
		const main = this.doc.get(mainId);
		if (!main?.isComponent) return null;
		return this.transact("Create instance", (tx) => {
			const b = this.doc.worldBounds(main.id);
			const world = at ?? { x: b.x + b.width + 40, y: b.y };
			// Never inside its own component (it would contain itself), another instance or a component set.
			const nests = (n: DNode) => {
				const host = componentOf(this.doc, n.id);
				return !!host && wouldNest(this.doc, host.id, main.id);
			};
			let parent = (onPage ? null : this.frameAt(world)) ?? this.page;
			while (parent.type !== "page" && (nests(parent) || parent.id === main.id || this.doc.isAncestor(main.id, parent.id) || instanceRootOf(this.doc, parent.id) || parent.isComponentSet)) {
				parent = this.doc.get(parent.parent) ?? this.page;
			}
			const local = parent.type === "page" ? world : this.doc.toLocal(parent.id, world);
			const inst = createInstance(tx, main.id, parent.id, local);
			this.selection = [inst.id];
			return inst;
		});
	}

	detachSelection(): void {
		const roots = this.selection.map((id) => this.doc.get(id)).filter((n): n is DNode => !!n?.instanceOf);
		if (!roots.length) return;
		this.transact("Detach instance", (tx) => roots.forEach((r) => detachInstance(tx, r.id)));
	}

	/** Turns the selected main components and sets back into plain frames, and their instances into plain layers. Returns how many instances. */
	removeComponents(): number {
		const list = this.selectedNodes().filter((n) => canRemoveComponent(this.doc, n));
		if (!list.length) return 0;
		return this.transact("Remove component", (tx) => list.reduce((sum, n) => sum + removeComponent(tx, n.id), 0));
	}

	resetSelection(): void {
		const roots = [...new Set(this.selection.map((id) => instanceRootOf(this.doc, id)?.id).filter((id): id is string => !!id))];
		if (!roots.length) return;
		this.transact("Reset instance", (tx) => roots.forEach((r) => resetInstance(tx, r)));
	}

	/** Selects the main component of the selected instance, or of the instance the selected layer is in, and brings it into view on its own page. */
	goToMain(): void {
		const n = this.doc.get(this.selection[0]);
		const mainId = n?.instanceOf ?? (n ? instanceRootOf(this.doc, n.id)?.instanceOf : null);
		const page = mainId ? this.pageOf(mainId) : null;
		if (!mainId || !page || !this.doc.pages.includes(page)) return;
		this.jump(() => {
			this.showPage(page);
			this.select([mainId]);
			this.zoomToSelection();
		});
	}

	/** The selected instances that can be swapped, reset to the main or pushed to it: not those nested in another. */
	selectedInstances(): DNode[] {
		return this.selectedNodes().filter((n) => isTopInstance(this.doc, n));
	}

	/** Why a component can't take the place of the selected instances, or null when it can. */
	swapRefused(mainId: string): string | null {
		for (const n of this.selectedInstances()) {
			const host = componentOf(this.doc, n.id);
			if (host && wouldNest(this.doc, host.id, mainId)) return "A component can't be placed inside itself.";
		}
		return null;
	}

	/** Turns the selected instances into instances of another component. Changes stay on layers both have by the same name. */
	swapInstances(mainId: string): boolean {
		const main = this.doc.get(mainId);
		const list = this.selectedInstances().filter((n) => n.instanceOf !== mainId);
		if (!main?.isComponent || !list.length || this.swapRefused(mainId)) return false;
		const label = (id: string | undefined) => {
			const m = this.doc.get(id);
			const set = this.doc.get(m?.parent);
			return set?.isComponentSet ? set.name : m?.name;
		};
		this.transact("Swap instance", (tx) => {
			for (const n of list) {
				// An instance still called after its component takes the new one's name.
				const named = [this.doc.get(n.instanceOf)?.name, label(n.instanceOf)].includes(n.name);
				swapInstance(tx, n.id, mainId);
				if (named) tx.update(n.id, { name: label(mainId) ?? main.name });
			}
			this.refitGroups(tx, list.map((n) => n.id));
		});
		return true;
	}

	/** Instances of a component, or of any variant of a set, by the page they are on. Those inside other instances are left out. */
	instancesOf(id: string): Map<string, string[]> {
		const n = this.doc.get(id);
		const mains = new Set(n?.isComponentSet ? n.children : [id]);
		const out = new Map<string, string[]>();
		for (const p of this.doc.pages) {
			const found = this.doc.descendants(p).filter((x) => x.instanceOf && mains.has(x.instanceOf) && isTopInstance(this.doc, x)).map((x) => x.id);
			if (found.length) out.set(p, found);
		}
		return out;
	}

	/** Selects a component's instances on this page, or on the first page that has any. Returns how many there are on other pages, or null when there are none at all. */
	selectInstances(id: string): number | null {
		const all = this.instancesOf(id);
		if (!all.size) return null;
		const page = all.has(this.pageId) ? this.pageId : [...all.keys()][0];
		const ids = all.get(page) as string[];
		if (page === this.pageId) this.select(ids);
		else
			this.jump(() => {
				this.showPage(page);
				this.select(ids);
				this.zoomToSelection();
			});
		return [...all.values()].reduce((sum, x) => sum + x.length, 0) - ids.length;
	}

	/** Whether the selected instance has changes its main component could take. */
	canPush(): boolean {
		const list = this.selectedInstances();
		if (list.length !== 1 || !this.doc.get(list[0].instanceOf)?.isComponent || this.doc.pageOf(list[0].instanceOf as string)?.libraryOf) return false;
		return [list[0], ...this.doc.descendants(list[0].id)].some((n) => !!n.overrides?.length);
	}

	/** Takes the selected instance's changes into its main component; other instances follow, except where they were changed themselves. */
	pushToMain(): boolean {
		if (!this.canPush()) return false;
		const inst = this.selectedInstances()[0];
		this.transact("Push changes to main component", (tx) => {
			for (const id of pushOverrides(tx, inst.id)) {
				// What sits in a component nested in the main is an override there.
				this.markEdited(id);
				this.markPlaced(id);
				this.fitText(tx, id);
			}
			for (const n of this.doc.descendants(inst.instanceOf as string)) this.markPlaced(n.id);
		});
		return true;
	}

	/** Gives instances a property that sets these layers' words, whether they show or what component they are, under a name; null takes it away. */
	expose(ids: string[], kind: PropertyKind, name: string | null): void {
		const word = name?.trim() || undefined;
		const list = ids.filter((id) => this.doc.get(id) && this.doc.must(id).exposes?.[kind] !== word);
		if (!list.length) return;
		this.transact(word ? "Component property" : "Delete component property", (tx) => {
			for (const id of list)
				tx.mutate(id, (m) => {
					const next = { ...m.exposes, [kind]: word };
					if (next.text || next.visible || next.swap) m.exposes = next;
					else delete m.exposes;
				});
		});
	}

	/** Sets a component property: on an instance as its own change, or in the main component as what instances start with. */
	setProperty(p: ComponentProperty, value: string | boolean, key?: string): void {
		if (p.kind === "swap") return void this.swapNested(p.ids, String(value));
		this.updateNodes(
			p.ids,
			(n) => {
				this.markEdited(n.id);
				if (p.kind === "text") {
					n.text = String(value);
					// Words from a note would come back over these.
					delete n.textFrom;
				} else n.visible = !!value;
			},
			key,
			"Component property",
		);
	}

	/** Why a component can't take the place of these instances, or null when it can. */
	nestedSwapRefused(ids: string[], mainId: string): string | null {
		for (const id of ids) {
			const hosts = [componentOf(this.doc, id)?.id, ...this.doc.ancestors(id).map((a) => a.instanceOf)].filter((x): x is string => !!x);
			if (hosts.some((h) => wouldNest(this.doc, h, mainId))) return "A component can't be placed inside itself.";
		}
		return null;
	}

	/** Turns instances inside a component, or inside another instance, into instances of another component. */
	swapNested(ids: string[], mainId: string): boolean {
		const main = this.doc.get(mainId);
		const list = ids.map((id) => this.doc.get(id)).filter((n): n is DNode => !!n?.instanceOf && n.instanceOf !== mainId);
		if (!main?.isComponent || !list.length || this.nestedSwapRefused(ids, mainId)) return false;
		this.transact("Swap instance", (tx) => {
			for (const n of list) swapInstance(tx, n.id, mainId);
		});
		return true;
	}

	/** Says what a component or set is for, and where it is documented. Empty takes it away. */
	describe(id: string, patch: { description?: string; docs?: string }, key?: string): void {
		this.updateNodes([id], (n) => {
			for (const k of ["description", "docs"] as const) {
				if (patch[k] === undefined) continue;
				if (patch[k]?.trim()) n[k] = patch[k];
				else delete n[k];
			}
		}, key, "Describe component");
	}

	/** Puts selected main components side by side in a component set, as variants. Names like "Button/Small" give the set's name and each variant's value. */
	combineAsVariants(): void {
		const comps = this.topSelection().map((id) => this.doc.must(id));
		if (!comps.length || !comps.every((c) => c.isComponent) || new Set(comps.map((c) => c.parent)).size !== 1) return;
		const paths = comps.map((c) => c.name.split("/").map((s) => s.trim()));
		const shared = comps.length > 1 && paths.every((p) => p.length > 1 && p[0] && p[0] === paths[0][0]) ? paths[0][0] : null;
		this.wrap("frame", "Combine as variants", (tx, set) => {
			this.doc.must(set).children.forEach((id, i) => {
				const c = this.doc.must(id);
				if (Object.keys(parseVariant(c.name)).length) return;
				const values = shared ? c.name.split("/").slice(1) : [c.name];
				tx.update(id, { name: variantName(Object.fromEntries(values.map((v, k) => [`Property ${k + 1}`, variantWord(v) || `Variant ${i + 1}`]))) });
			});
			this.makeSet(tx, set, shared ?? this.nextName("Component set"), "horizontal");
		});
	}

	/** Turns a frame around main components into their component set. */
	private makeSet(tx: Transaction, id: string, name: string, direction: "horizontal" | "vertical"): void {
		const set = this.doc.must(id);
		// The padding goes around the components, which stay where they were.
		const free = !hasLayout(this.doc.get(set.parent));
		tx.update(id, {
			isComponentSet: true,
			name,
			...(free ? { x: set.x - 24, y: set.y - 24 } : {}),
			fills: [],
			strokes: [{ color: "#8b5cf6", opacity: 1, width: 1, visible: true, style: "dashed", dash: [6, 4] }],
			cornerRadius: 8,
			layout: { direction, gap: 24, padding: { top: 24, right: 24, bottom: 24, left: 24 }, justify: "start", align: "start" },
			sizing: { h: "hug", v: "hug" },
		});
	}

	/** Adds a variant: a copy of the given one, or of a set's last. A component on its own gets a set around it first. */
	addVariant(id: string): void {
		const n = this.doc.get(id);
		if (!n || !(n.isComponent || n.isComponentSet)) return;
		const parent = this.doc.get(n.parent);
		const set = n.isComponentSet ? n : parent?.isComponentSet ? parent : null;
		const mains = (s: DNode) => s.children.filter((c) => this.doc.must(c).isComponent);
		const copy = (tx: Transaction, setId: string, from: string): string => {
			const s = this.doc.must(setId);
			const root = this.insertTree(tx, this.cloneTree(from), setId);
			const props = parseVariant(root.name);
			const key = Object.keys(props)[0] ?? "Property 1";
			const taken = new Set(mains(s).map((c) => parseVariant(this.doc.must(c).name)[key]));
			let k = 2;
			while (taken.has(`Variant ${k}`)) k++;
			tx.update(root.id, { name: variantName({ ...props, [key]: `Variant ${k}` }) });
			return root.id;
		};
		if (set) {
			const from = n.isComponent ? n.id : mains(set).pop();
			if (from) this.transact("Add variant", (tx) => (this.selection = [copy(tx, set.id, from)]));
			return;
		}
		let made = "";
		this.selection = [n.id];
		this.wrap("frame", "Add variant", (tx, wrapper) => {
			const name = n.name;
			const { description, docs } = n;
			tx.mutate(n.id, (m) => {
				m.name = variantName({ "Property 1": "Default" });
				// What it is for goes for all its variants.
				delete m.description;
				delete m.docs;
			});
			if (description || docs) tx.update(wrapper, { ...(description ? { description } : {}), ...(docs ? { docs } : {}) });
			this.makeSet(tx, wrapper, name, this.roomForVariant(n, wrapper));
			made = copy(tx, wrapper, n.id);
		});
		if (made) this.select([made]);
	}

	/** Which way a new set grows: down for wide components and across for tall ones, unless only the other way is free of what is beside it. */
	private roomForVariant(n: DNode, wrapper: string): "horizontal" | "vertical" {
		const b = this.doc.worldBounds(n.id);
		const beside = (this.doc.get(this.doc.must(wrapper).parent)?.children ?? []).filter((id) => id !== wrapper).map((id) => this.doc.worldBounds(id));
		const free = (way: "horizontal" | "vertical") => {
			const w = b.width * (way === "horizontal" ? 2 : 1) + (way === "horizontal" ? 72 : 48);
			const h = b.height * (way === "vertical" ? 2 : 1) + (way === "vertical" ? 72 : 48);
			return !beside.some((o) => o.x < b.x - 24 + w && o.x + o.width > b.x - 24 && o.y < b.y - 24 + h && o.y + o.height > b.y - 24);
		};
		const [first, other] = n.width > n.height ? (["vertical", "horizontal"] as const) : (["horizontal", "vertical"] as const);
		return !free(first) && free(other) ? other : first;
	}

	/** Rewrites the properties of every variant in a set. */
	private editVariants(setId: string, label: string, fn: (props: [string, string][]) => [string, string][]): void {
		const set = this.doc.get(setId);
		if (!set?.isComponentSet) return;
		this.transact(label, (tx) => {
			for (const id of set.children) {
				const c = this.doc.must(id);
				if (c.isComponent) tx.update(id, { name: variantName(Object.fromEntries(fn(Object.entries(parseVariant(c.name))))) });
			}
		});
	}

	/** Gives a set one more variant property, the same on every variant to begin with. */
	addVariantProperty(setId: string): void {
		if (!this.doc.get(setId)?.isComponentSet) return;
		const has = variantProperties(this.doc, setId);
		let k = has.size + 1;
		while (has.has(`Property ${k}`)) k++;
		this.editVariants(setId, "Add variant property", (props) => [...props, [`Property ${k}`, "Default"]]);
	}

	/** Renames a variant property. False when the name is empty or taken. */
	renameVariantProperty(setId: string, from: string, to: string): boolean {
		const name = variantWord(to);
		if (!name || name === from || variantProperties(this.doc, setId).has(name)) return false;
		this.editVariants(setId, "Rename variant property", (props) => props.map(([k, v]) => [k === from ? name : k, v]));
		return true;
	}

	/** Renames one value of a variant property on every variant that has it. */
	renameVariantValue(setId: string, prop: string, from: string, to: string): boolean {
		const word = variantWord(to);
		if (!word || word === from) return false;
		this.editVariants(setId, "Rename variant value", (props) => props.map(([k, v]) => [k, k === prop && v === from ? word : v]));
		return true;
	}

	/** Takes a variant property away. A set keeps at least one. */
	removeVariantProperty(setId: string, name: string): void {
		if (variantProperties(this.doc, setId).size < 2) return;
		this.editVariants(setId, "Delete variant property", (props) => props.filter(([k]) => k !== name));
	}

	/** Sets what a variant is for one of its set's properties. */
	setVariantValue(variantId: string, prop: string, value: string): boolean {
		const c = this.doc.get(variantId);
		const word = variantWord(value);
		if (!c?.isComponent || !word || parseVariant(c.name)[prop] === word) return false;
		this.transact("Variant value", (tx) => tx.update(variantId, { name: variantName({ ...parseVariant(c.name), [prop]: word }) }));
		return true;
	}

	/** Switches an instance to the variant with one property changed. */
	setVariant(instanceId: string, prop: string, value: string): void {
		const inst = this.doc.get(instanceId);
		const main = inst ? this.doc.get(inst.instanceOf) : null;
		const set = main ? this.doc.get(main.parent) : null;
		if (!inst || !main || !set?.isComponentSet) return;
		const wanted = { ...parseVariant(main.name), [prop]: value };
		const target = findVariant(this.doc, set.id, wanted, prop);
		if (!target || target.id === main.id) return;
		this.transact("Change variant", (tx) => swapInstance(tx, inst.id, target.id));
	}

	groupSelection(): void {
		this.wrap("group");
	}

	frameSelection(): void {
		this.wrap("frame");
	}

	/** Puts an area round the selected layers, with room for the names above them. */
	areaSelection(): void {
		const tops = new Set(this.topSelection().map((id) => [id, ...this.doc.ancestors(id).map((a) => a.id)].find((a) => this.doc.get(a)?.parent === this.pageId) ?? id));
		const box = unionRects([...tops].map((id) => this.doc.worldBounds(id)));
		if (!box) return;
		this.transact("Add area", (tx) => {
			const pad = AREA_GAP / 2;
			const area = makeNode("frame", { ...areaProps(), name: this.nextName("Area"), x: Math.floor(box.x - pad), y: Math.floor(box.y - pad), width: Math.ceil(box.width + pad * 2), height: Math.ceil(box.height + pad * 2) });
			tx.insert(area, this.pageId, 0);
			this.selection = [area.id];
		});
	}

	/** Turns the selected top-level frames into areas. What was in them goes onto the page, where it was. Returns how many connectors went, since nothing can be joined to an area. */
	turnIntoAreas(): number {
		const ids = this.topSelection().filter((id) => canBeArea(this.doc, id));
		if (!ids.length) return 0;
		const joins = () => [...this.doc.nodes.values()].filter((n) => n.join).length;
		const before = joins();
		this.transact("Turn into area", (tx) => {
			for (const id of ids) {
				const n = this.doc.must(id);
				let at = this.page.children.indexOf(id);
				for (const c of [...n.children]) tx.reparent(c, this.pageId, ++at);
				tx.update(id, { kit: { kind: "area" }, layout: undefined, sizing: undefined, clipsContent: false });
			}
			this.selection = ids;
		});
		return before - joins();
	}

	ungroupSelection(): void {
		const ids = this.topSelection().filter((id) => {
			const t = this.doc.must(id).type;
			return t === "group" || t === "frame";
		});
		if (!ids.length) return;
		this.transact("Ungroup", (tx) => {
			const released: string[] = [];
			for (const id of ids) {
				const g = this.doc.must(id);
				const parentId = g.parent as string;
				let index = this.doc.must(parentId).children.indexOf(id);
				for (const c of [...g.children]) {
					tx.reparent(c, parentId, index + 1);
					index++;
					released.push(c);
				}
				released.push(...areaContents(this.doc, id));
				tx.remove(id);
				this.refitGroups(tx, [parentId]);
			}
			this.selection = [...new Set(released)].filter((id) => this.doc.nodes.has(id));
		});
	}

	/** Changes stacking within each parent. */
	reorder(mode: "forward" | "backward" | "front" | "back"): void {
		const ids = this.topSelection();
		if (!ids.length) return;
		this.transact("Reorder", (tx) => {
			const byParent = new Map<string, string[]>();
			for (const id of ids) {
				const p = this.doc.must(id).parent as string;
				byParent.set(p, [...(byParent.get(p) ?? []), id]);
			}
			for (const [pid, moving] of byParent) {
				tx.mutate(pid, (parent) => {
					const kids = parent.children;
					const set = new Set(moving);
					if (mode === "front") parent.children = [...kids.filter((k) => !set.has(k)), ...kids.filter((k) => set.has(k))];
					else if (mode === "back") parent.children = [...kids.filter((k) => set.has(k)), ...kids.filter((k) => !set.has(k))];
					else if (mode === "forward") {
						for (let i = kids.length - 2; i >= 0; i--) {
							if (set.has(kids[i]) && !set.has(kids[i + 1])) [kids[i], kids[i + 1]] = [kids[i + 1], kids[i]];
						}
					} else {
						for (let i = 1; i < kids.length; i++) {
							if (set.has(kids[i]) && !set.has(kids[i - 1])) [kids[i], kids[i - 1]] = [kids[i - 1], kids[i]];
						}
					}
				});
			}
		});
	}

	/** Moves a node in the tree, as the layers panel does when you drop it. */
	moveInTree(ids: string[], parentId: string, index: number): void {
		const parent = this.doc.get(parentId);
		if (!parent || !isContainer(parent)) return;
		const moving = this.inPaintOrder(this.topSelection(ids)).filter((id) => id !== parentId && !this.doc.isAncestor(id, parentId));
		if (!moving.length) return;
		this.transact("Move layer", (tx) => {
			const oldParents = moving.map((id) => this.doc.must(id).parent as string);
			let i = index;
			for (const id of moving) {
				tx.reparent(id, parentId, i);
				i = this.doc.must(parentId).children.indexOf(id) + 1;
			}
			this.refitGroups(tx, [...oldParents, ...moving]);
		});
	}

	align(kind: AlignKind): void {
		const ids = this.topSelection();
		if (!ids.length) return;
		let ref: Rect | null;
		if (ids.length > 1) ref = this.selectionBounds();
		else {
			const parent = this.doc.get(this.doc.must(ids[0]).parent);
			ref = parent && parent.type !== "page" ? this.doc.worldBounds(parent.id) : null;
		}
		if (!ref) return;
		const r = ref;
		const move = this.carrying(ids);
		this.transact("Align", (tx) => {
			for (const id of ids) {
				const b = this.doc.worldBounds(id);
				const d = { x: 0, y: 0 };
				if (kind === "left") d.x = r.x - b.x;
				if (kind === "hcenter") d.x = r.x + r.width / 2 - (b.x + b.width / 2);
				if (kind === "right") d.x = r.x + r.width - (b.x + b.width);
				if (kind === "top") d.y = r.y - b.y;
				if (kind === "vcenter") d.y = r.y + r.height / 2 - (b.y + b.height / 2);
				if (kind === "bottom") d.y = r.y + r.height - (b.y + b.height);
				move(tx, id, d);
			}
			this.refitGroups(tx, ids);
		});
	}

	/** The two selected layers, when they can trade places. */
	swapPair(): [DNode, DNode] | null {
		const ids = this.topSelection();
		if (ids.length !== 2 || this.swapBlocked()) return null;
		return [this.doc.must(ids[0]), this.doc.must(ids[1])];
	}

	/** Why two selected layers can't trade places, or null when they can. */
	swapBlocked(): string | null {
		const ids = this.topSelection();
		if (ids.length !== 2) return null;
		const [a, b] = ids.map((id) => this.doc.must(id));
		if (a.locked || b.locked) return "Unlock both layers to swap them.";
		// An instance can order what it holds, but which layers it holds comes from its component.
		const held = (n: DNode) => !!n.parent && instanceRootOf(this.doc, n.parent) !== null;
		if (a.parent !== b.parent && (held(a) || held(b))) return "Layers inside an instance can only swap with others in the same frame.";
		return null;
	}

	private inFlow(n: DNode): boolean {
		return hasLayout(this.doc.get(n.parent)) && !n.absolute;
	}

	/**
	 * Two layers trade places. Side by side, they keep the space they take up
	 * together and the gap between them; in auto layout they trade their order;
	 * in different frames each goes to the other's frame.
	 */
	swapPositions(): void {
		const pair = this.swapPair();
		if (!pair) return;
		const [a, b] = pair;
		const boxA = this.doc.worldBounds(a.id);
		const boxB = this.doc.worldBounds(b.id);
		const flowA = this.inFlow(a);
		const flowB = this.inFlow(b);
		const parents = [a.parent as string, b.parent as string];
		const move = this.carrying([a.id, b.id]);
		this.transact("Swap positions", (tx) => {
			if (a.parent === b.parent && !flowA && !flowB) {
				// Mirrored within the space both take up; lined-up edges stay lined up.
				const shift = (p: number, w: number, q: number, v: number): [number, number] => {
					if (Math.abs(p - q) < 0.5 || Math.abs(p + w - q - v) < 0.5) return [0, 0];
					const ends = Math.min(p, q) + Math.max(p + w, q + v);
					return [ends - w - 2 * p, ends - v - 2 * q];
				};
				const [ax, bx] = shift(boxA.x, boxA.width, boxB.x, boxB.width);
				const [ay, by] = shift(boxA.y, boxA.height, boxB.y, boxB.height);
				move(tx, a.id, { x: ax, y: ay });
				move(tx, b.id, { x: bx, y: by });
			} else {
				const at = (id: string, parent: string) => this.doc.must(parent).children.indexOf(id);
				const [i, j] = [at(a.id, parents[0]), at(b.id, parents[1])];
				if (parents[0] === parents[1]) {
					tx.mutate(parents[0], (p) => {
						[p.children[i], p.children[j]] = [p.children[j], p.children[i]];
					});
					keepOrder(tx, parents[0]);
				} else {
					tx.reparent(a.id, parents[1], j);
					tx.reparent(b.id, parents[0], i);
				}
				const [absA, absB] = [a.absolute, b.absolute];
				if (absA !== absB) {
					tx.update(a.id, { absolute: absB });
					tx.update(b.id, { absolute: absA });
				}
				// Auto layout places what it holds; anything else goes to the corner the other one had.
				const to = (id: string, box: Rect) => {
					const now = this.doc.worldBounds(id);
					this.moveBy(tx, [id], { x: box.x - now.x, y: box.y - now.y });
				};
				if (!flowB) to(a.id, boxB);
				if (!flowA) to(b.id, boxA);
			}
			this.refitGroups(tx, [...parents, a.id, b.id]);
		});
	}

	/** Spaces three or more layers evenly between the outermost two. */
	distribute(axis: "x" | "y"): void {
		const ids = this.topSelection();
		if (ids.length < 3) return;
		const move = this.carrying(ids);
		this.transact("Distribute", (tx) => {
			const items = ids.map((id) => ({ id, b: this.doc.worldBounds(id) }));
			const pos = (r: Rect) => (axis === "x" ? r.x : r.y);
			const size = (r: Rect) => (axis === "x" ? r.width : r.height);
			items.sort((a, b) => pos(a.b) - pos(b.b));
			const first = items[0].b;
			const last = items[items.length - 1].b;
			const total = pos(last) + size(last) - pos(first);
			const used = items.reduce((s, it) => s + size(it.b), 0);
			const gap = (total - used) / (items.length - 1);
			let cursor = pos(first);
			for (const it of items) {
				const delta = cursor - pos(it.b);
				move(tx, it.id, axis === "x" ? { x: delta, y: 0 } : { x: 0, y: delta });
				cursor += size(it.b) + gap;
			}
			this.refitGroups(tx, ids);
		});
	}

	/** The selected layers' boxes, and what has space between it. Nothing when auto layout places any of them. */
	private spaced(): { ids: string[]; boxes: Rect[]; groups: Partial<Record<Axis, number[][]>> } {
		const ids = this.topSelection();
		const boxes = ids.map((id) => this.doc.worldBounds(id));
		const placed = ids.some((id) => !this.doc.must(id).absolute && hasLayout(this.doc.get(this.doc.must(id).parent)));
		return { ids, boxes, groups: placed ? {} : spacedGroups(boxes) };
	}

	/** The space between the selected layers, across and down: null where it differs, left out where there is none to set. */
	selectionGaps(): Partial<Record<Axis, number | null>> {
		const { boxes, groups } = this.spaced();
		return { ...(groups.x ? { x: gapOf(boxes, groups.x, "x") } : {}), ...(groups.y ? { y: gapOf(boxes, groups.y, "y") } : {}) };
	}

	/** Moves the selected layers to be this far apart. The first one stays. */
	setSelectionGap(axis: Axis, gap: number, key?: string): void {
		const { ids, boxes, groups } = this.spaced();
		const along = groups[axis];
		if (!along) return;
		const move = this.carrying(ids);
		const moves = gapMoves(boxes, along, axis, gap);
		this.transact(
			"Spacing",
			(tx) => {
				ids.forEach((id, i) => moves[i] && move(tx, id, axis === "x" ? { x: moves[i], y: 0 } : { x: 0, y: moves[i] }));
				this.refitGroups(tx, ids);
			},
			key,
		);
	}

	nudge(dx: number, dy: number): void {
		const ids = this.topSelection().filter((id) => !this.doc.must(id).locked);
		if (!ids.length) return;
		const move = this.carrying(ids);
		this.transact(
			"Nudge",
			(tx) => {
				for (const id of ids) move(tx, id, { x: dx, y: dy });
				this.refitGroups(tx, ids);
			},
			"nudge",
		);
	}

	/**
	 * Edits node properties. Edits with the same coalesce key within a second
	 * merge into one undo step, so scrubbing a field is one step.
	 */
	updateNodes(ids: string[], fn: (node: DNode, tx: Transaction) => void, coalesceKey?: string, label = "Edit"): void {
		if (!ids.length) return;
		this.transact(
			label,
			(tx) => {
				for (const id of ids) {
					if (!this.doc.nodes.has(id)) continue;
					tx.mutate(id, (n) => fn(n, tx));
					this.fitText(tx, id);
				}
				this.refitGroups(tx, ids);
			},
			coalesceKey,
		);
	}

	setVisible(ids: string[], visible: boolean): void {
		this.updateNodes(ids, (n) => (n.visible = visible), undefined, visible ? "Show" : "Hide");
	}

	setLocked(ids: string[], locked: boolean): void {
		this.updateNodes(ids, (n) => (n.locked = locked), undefined, locked ? "Lock" : "Unlock");
		if (locked) this.select(this.selection.filter((id) => !ids.includes(id)));
	}

	rename(id: string, name: string): void {
		const trimmed = name.trim();
		if (!trimmed) return;
		this.updateNodes([id], (n) => (n.name = trimmed), undefined, "Rename");
	}

	/** Locks these layers' proportions, or frees them. */
	setAspectLock(ids: string[], on: boolean): void {
		this.updateNodes(ids, (n) => {
			if (on && canKeepAspect(n)) n.lockAspect = true;
			else delete n.lockAspect;
		}, undefined, on ? "Lock proportions" : "Unlock proportions");
	}

	/** Sets the size of a node from the properties panel, keeping text modes sensible. */
	resizeTo(ids: string[], width: number | null, height: number | null, coalesceKey?: string): void {
		this.updateNodes(
			ids,
			(n, tx) => {
				const kept = keepsAspect(n) && (width === null) !== (height === null);
				// A typed size is a size of its own, where the side filled its parent or hugged what is inside.
				if (n.sizing) {
					const cur = sizingOf(n, this.doc.get(n.parent));
					const next = { h: kept || width !== null ? ("fixed" as const) : cur.h, v: kept || height !== null ? ("fixed" as const) : cur.v };
					if (next.h !== cur.h || next.v !== cur.v) n.sizing = next;
				}
				const k = kept ? scaleKeepingAspect(n.width, n.height, width !== null ? width / n.width : (height as number) / n.height) : 1;
				if (n.type === "group") {
					// A group is as big as what is inside it, so that is what changes size.
					const sx = kept ? k : width !== null && n.width > 0 ? Math.max(1, width) / n.width : 1;
					const sy = kept ? k : height !== null && n.height > 0 ? Math.max(1, height) / n.height : 1;
					this.stretchChildren(tx, n, sx, sy);
					return;
				}
				if (kept) {
					n.width *= k;
					n.height *= k;
					return;
				}
				if (width !== null) n.width = Math.max(n.type === "line" ? 0 : 1, width);
				if (height !== null && n.type !== "line") n.height = Math.max(1, height);
				if (n.type === "text") {
					if (height !== null) n.textResize = "fixed";
					else if (width !== null && n.textResize === "width") n.textResize = "height";
				}
			},
			coalesceKey,
			"Resize",
		);
	}

	/** Stretches what is inside a group, through nested groups. */
	private stretchChildren(tx: Transaction, group: DNode, sx: number, sy: number): void {
		for (const id of group.children) {
			const c = this.doc.must(id);
			tx.update(id, { x: c.x * sx, y: c.y * sy, width: Math.max(c.type === "line" ? 0 : 1, c.width * sx), height: c.type === "line" ? 0 : Math.max(1, c.height * sy) });
			if (c.type === "text") {
				if (c.textResize === "width") tx.update(id, { textResize: "height" });
				this.fitText(tx, id);
			}
			if (c.type === "group") this.stretchChildren(tx, c, sx, sy);
		}
	}

	/** Sets world-space position of the selection's top-left from the panel. */
	setWorldPosition(ids: string[], x: number | null, y: number | null, coalesceKey?: string): void {
		const move = this.carrying(ids);
		this.transact(
			"Move",
			(tx) => {
				for (const id of ids) {
					const n = this.doc.must(id);
					// The panel shows positions relative to the parent frame, as most tools do.
					const parent = this.doc.get(n.parent);
					const rel = parent && parent.type !== "page" ? apply(this.doc.worldMatrix(parent.id), { x: 0, y: 0 }) : { x: 0, y: 0 };
					const b = this.doc.worldBounds(id);
					const d = { x: x === null ? 0 : x + rel.x - b.x, y: y === null ? 0 : y + rel.y - b.y };
					move(tx, id, d);
				}
				this.refitGroups(tx, ids);
			},
			coalesceKey,
		);
	}

	/** Rotates each node around its own centre to an absolute angle. */
	setRotation(ids: string[], deg: number, coalesceKey?: string): void {
		this.transact(
			"Rotate",
			(tx) => {
				for (const id of ids) {
					if (isArea(this.doc.get(id))) continue;
					const n = this.doc.must(id);
					const c = apply(this.doc.worldMatrix(id), { x: n.width / 2, y: n.height / 2 });
					const delta = deg - n.rotation;
					this.rotateAround(tx, id, c, delta, this.doc.worldMatrix(id));
				}
				this.refitGroups(tx, ids);
			},
			coalesceKey,
		);
	}

	/** Turns the selection by a number of degrees about the selection's centre. */
	rotateSelectionBy(delta: number): void {
		const ids = this.topSelection().filter((id) => !this.doc.must(id).locked && !isArea(this.doc.get(id)));
		if (!ids.length) return;
		const b = unionRects(ids.map((id) => this.doc.worldBounds(id)));
		if (!b) return;
		const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
		this.transact("Rotate", (tx) => {
			for (const id of ids) this.rotateAround(tx, id, c, delta, this.doc.worldMatrix(id));
			this.refitGroups(tx, ids);
		});
	}

	/**
	 * Mirrors the selection left to right ("x") or top to bottom ("y") about
	 * its centre. Contents are mirrored too: paths' points, children's places,
	 * arrow ends, text alignment and auto layout order. Text and images keep
	 * reading the right way round.
	 */
	flipSelection(axis: "x" | "y"): void {
		const ids = this.topSelection().filter((id) => !this.doc.must(id).locked && !isArea(this.doc.get(id)));
		if (!ids.length) return;
		const b = unionRects(ids.map((id) => this.doc.worldBounds(id)));
		if (!b) return;
		const mid = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
		this.transact(axis === "x" ? "Flip horizontal" : "Flip vertical", (tx) => {
			for (const id of ids) {
				const n = this.doc.must(id);
				const center = apply(this.doc.worldMatrix(id), { x: n.width / 2, y: n.height / 2 });
				const target = axis === "x" ? { x: 2 * mid.x - center.x, y: center.y } : { x: center.x, y: 2 * mid.y - center.y };
				// The layer's own angle in the world, so the mirror works inside rotated parents too.
				const world = this.doc.worldMatrix(id);
				const parentAngle = (Math.atan2(world[1], world[0]) * 180) / Math.PI - n.rotation;
				const worldAngle = n.rotation + parentAngle;
				// Flipping top to bottom is flipping left to right and turning half way round.
				const newWorldAngle = axis === "x" ? -worldAngle : 180 - worldAngle;
				this.mirrorContents(tx, id);
				tx.update(id, { rotation: normalizeDeg(newWorldAngle - parentAngle) });
				const now = apply(this.doc.worldMatrix(id), { x: n.width / 2, y: n.height / 2 });
				this.moveBy(tx, [id], { x: target.x - now.x, y: target.y - now.y });
			}
			this.refitGroups(tx, ids);
		});
	}

	/** Mirrors what's inside a layer left to right, in its own space. */
	private mirrorContents(tx: Transaction, id: string): void {
		const n = this.doc.must(id);
		const W = n.width;
		switch (n.type) {
			case "path": {
				// Points are refitted to the box when drawn, so negating x is enough.
				const mirror = (p: PathPoint) => {
					const q: PathPoint = { x: -p.x, y: p.y };
					if (p.in) q.in = { x: -p.in.x, y: p.in.y };
					if (p.out) q.out = { x: -p.out.x, y: p.out.y };
					return q;
				};
				tx.update(id, { points: (n.points ?? []).map(mirror), ...(n.contours ? { contours: n.contours.map((c) => c.map(mirror)) } : {}) });
				break;
			}
			case "line":
				tx.update(id, { lineStart: n.lineEnd, lineEnd: n.lineStart });
				break;
			case "ellipse":
				if (isArc(n)) tx.update(id, { arcStart: normalizeDeg(180 - (n.arcStart ?? 0) - (n.arcSweep ?? 360)) });
				break;
			case "text": {
				const align = n.textStyle?.align;
				if (n.textStyle && (align === "left" || align === "right")) tx.mutate(id, (m) => m.textStyle && (m.textStyle.align = align === "left" ? "right" : "left"));
				break;
			}
		}
		if (n.cornerRadii) {
			const [tl, tr, br, bl] = n.cornerRadii;
			tx.update(id, { cornerRadii: [tr, tl, bl, br] });
		}
		if (!n.children.length) return;
		if (hasLayout(n) && n.layout) {
			const l = n.layout;
			const swap = <T extends string>(v: T): T => (v === "start" ? "end" : v === "end" ? "start" : v) as T;
			tx.mutate(id, (m) => {
				if (!m.layout) return;
				if (l.direction === "horizontal") m.children = [...m.children].reverse();
				else if (l.direction === "grid") m.layout.justify = swap(m.layout.justify);
				else m.layout.align = swap(m.layout.align);
				const p = m.layout.padding;
				m.layout.padding = { ...p, left: p.right, right: p.left };
			});
		}
		for (const cid of n.children) {
			const c = this.doc.must(cid);
			if (!hasLayout(n) || c.absolute) {
				const r = (c.rotation * Math.PI) / 180;
				const half = { x: (Math.cos(r) * c.width - Math.sin(r) * c.height) / 2, y: (Math.sin(r) * c.width + Math.cos(r) * c.height) / 2 };
				const cx = c.x + half.x;
				const cy = c.y + half.y;
				const rot = normalizeDeg(-c.rotation);
				const r2 = (rot * Math.PI) / 180;
				const half2 = { x: (Math.cos(r2) * c.width - Math.sin(r2) * c.height) / 2, y: (Math.sin(r2) * c.width + Math.cos(r2) * c.height) / 2 };
				const cons = c.constraints;
				const hc = cons?.h === "left" ? "right" : cons?.h === "right" ? "left" : cons?.h;
				tx.update(cid, { rotation: rot, x: W - cx - half2.x, y: cy - half2.y, ...(cons && hc ? { constraints: { ...cons, h: hc } } : {}) });
			} else if (c.rotation) {
				tx.update(cid, { rotation: normalizeDeg(-c.rotation) });
			}
			this.mirrorContents(tx, cid);
		}
	}

	/** Rotates a node from a starting world matrix by delta degrees about a world point. */
	rotateAround(tx: Transaction, id: string, center: Point, delta: number, startWorld: Matrix): void {
		const r = (delta * Math.PI) / 180;
		const cos = Math.cos(r);
		const sin = Math.sin(r);
		const rot: Matrix = [cos, sin, -sin, cos, center.x - cos * center.x + sin * center.y, center.y - sin * center.x - cos * center.y];
		const world = multiply(rot, startWorld);
		const local = multiply(invert(this.doc.parentMatrix(id)), world);
		let deg = (Math.atan2(local[1], local[0]) * 180) / Math.PI;
		deg = Math.round(deg * 100) / 100;
		if (Math.abs(deg) < 1e-6 || Math.abs(Math.abs(deg) - 360) < 1e-6) deg = 0;
		tx.update(id, { x: local[4], y: local[5], rotation: deg === -180 ? 180 : deg });
	}

	/** Whether all of a node's ancestors and itself are unrotated. */
	isAxisAligned(id: string): boolean {
		return isAxisAligned(this.doc.worldMatrix(id));
	}

	// ---------------------------------------------------------------- clipboard

	copySelection(): string | null {
		const ids = this.inPaintOrder(withJoins(this.doc, withContents(this.doc, this.topSelection())));
		if (!ids.length) return null;
		const nodes: Record<string, DNode> = {};
		const inFrame: Record<string, Matrix> = {};
		for (const id of ids) {
			const root = clone(this.doc.must(id));
			const frame = this.doc.ancestors(id).find((a) => a.type === "frame");
			if (frame) inFrame[id] = multiply(invert(this.doc.worldMatrix(frame.id)), this.doc.worldMatrix(id));
			// Store roots in world space so they paste where they were.
			const w = this.doc.worldMatrix(id);
			root.x = w[4];
			root.y = w[5];
			root.rotation = Math.round(((Math.atan2(w[1], w[0]) * 180) / Math.PI) * 100) / 100;
			root.parent = null;
			nodes[id] = root;
			for (const d of this.doc.descendants(id)) nodes[d.id] = clone(d);
		}
		const data: ClipboardData = { type: CLIP_MARKER, version: 1, roots: ids, nodes, inFrame, kit: kitNames(this.doc, Object.values(nodes)) };
		return JSON.stringify(data);
	}

	static isClipboardData(text: string): boolean {
		return text.startsWith(`{"type":"${CLIP_MARKER}"`);
	}

	/** The frame a paste goes into: the selected one, or the one the selected layer is in. Null is the page. */
	private pasteFrame(roots: string[]): DNode | null {
		if (this.selection.length === 0) return null;
		const parents = new Set(this.selection.map((id) => this.doc.get(id)?.parent));
		const only = this.selection.length === 1 ? this.doc.get(this.selection[0]) : null;
		// With the copied layers still selected, their copies go beside them rather than inside.
		let at = only?.type === "frame" && !roots.includes(only.id) ? only : parents.size === 1 ? this.doc.get([...parents][0]) : undefined;
		// What is in an instance comes from its component, so nothing can be added there.
		const inst = at ? instanceRootOf(this.doc, at.id) : null;
		if (inst) at = this.doc.get(inst.parent);
		while (at && at.type !== "frame") at = this.doc.get(at.parent);
		return at ?? null;
	}

	/**
	 * Pastes copied layers into the selected frame, or the page. Layers that
	 * were in a frame take the same place in the new one; if that is outside
	 * it, they go to its middle together, arranged as they were.
	 */
	paste(text: string): void {
		let data: ClipboardData;
		try {
			data = JSON.parse(text) as ClipboardData;
		} catch {
			return;
		}
		if (data.type !== CLIP_MARKER) return;
		// Flow pieces stay on the page.
		const target = data.roots.some((id) => data.nodes[id]?.kit) ? null : this.pasteFrame(data.roots);
		const parentId = target?.id ?? this.page.id;
		this.transact("Paste", (tx) => {
			if (data.kit) adoptKit(tx, data.nodes, data.kit);
			const pm = this.doc.worldMatrix(parentId);
			const out: string[] = [];
			const placed = data.roots.filter((id) => data.nodes[id]).map((id) => {
				const n = data.nodes[id];
				const world: Matrix = multiply([1, 0, 0, 1, n.x, n.y], rotationMatrix(n.rotation));
				const local = (target && data.inFrame?.[id]) || multiply(invert(pm), world);
				const box = boundsOfPoints(rectCorners({ x: 0, y: 0, width: n.width, height: n.height }).map((p) => apply(local, p)));
				return { id, local, box, kept: !!(target && data.inFrame?.[id]) };
			});
			const all = unionRects(placed.map((p) => p.box));
			let shift = { x: 0, y: 0 };
			if (target && all) {
				const inside = { x: 0, y: 0, width: target.width, height: target.height };
				const fine = placed.every((p) => p.kept) ? rectsIntersect(inside, all) : rectContainsRect(inside, all);
				if (!fine) shift = { x: (target.width - all.width) / 2 - all.x, y: (target.height - all.height) / 2 - all.y };
			}
			// Pasted over the area it was copied from, an area would hold what is in both, so it goes beside it.
			const areas = placed.filter((p) => isArea(data.nodes[p.id]));
			const taken = this.page.children.filter((id) => isArea(this.doc.get(id))).map((id) => this.doc.worldBounds(id));
			const clash = (t: Rect, r: Rect) => rectsIntersect(t, r) && !(rectContainsRect(t, r) && t.width > r.width);
			while (all && areas.some((p) => taken.some((t) => clash(t, { ...p.box, x: p.box.x + shift.x })))) shift = { x: shift.x + Math.ceil(all.width) + AREA_GAP, y: 0 };
			const copies = new Map<string, string>();
			for (const { id: rootId, local } of placed) {
				const nodes = this.cloneTree(rootId, (id) => data.nodes[id], copies);
				if (!nodes.length) continue;
				const root = nodes[0];
				root.x = local[4] + shift.x;
				root.y = local[5] + shift.y;
				root.rotation = Math.round(((Math.atan2(local[1], local[0]) * 180) / Math.PI) * 100) / 100;
				const inserted = this.insertTree(tx, nodes, parentId);
				this.nameCopy(tx, inserted.id);
				if (inserted.kit?.kind !== "label") out.push(inserted.id);
			}
			relinkCopies(tx, copies);
			this.selection = out;
			this.refitGroups(tx, out);
		});
	}

	/**
	 * Swaps each selected layer for a copy of what was copied: the copy takes
	 * the layer's place in its parent, centred where the layer was, and the
	 * layer goes. With nothing selected it pastes as usual.
	 */
	pasteReplace(text: string): boolean {
		let data: ClipboardData;
		try {
			data = JSON.parse(text) as ClipboardData;
		} catch {
			return false;
		}
		if (data.type !== CLIP_MARKER || !data.roots.length) return false;
		const targets = this.selectedNodes().filter((n) => n.type !== "page");
		if (!targets.length) return false;
		this.transact("Paste to replace", (tx) => {
			const out: string[] = [];
			for (const target of targets) {
				const parent = this.doc.get(target.parent);
				if (!parent) continue;
				const nodes = this.cloneTree(data.roots[0], (id) => data.nodes[id]);
				if (!nodes.length) continue;
				const root = nodes[0];
				// Centred on the layer it replaces, in the parent's own space.
				root.x = target.x + target.width / 2 - root.width / 2;
				root.y = target.y + target.height / 2 - root.height / 2;
				root.rotation = target.rotation;
				const index = parent.children.indexOf(target.id);
				const inserted = this.insertTree(tx, nodes, parent.id, index);
				if (target.absolute) tx.mutate(inserted.id, (n) => (n.absolute = true));
				if (target.sizing) tx.mutate(inserted.id, (n) => (n.sizing = { ...target.sizing! }));
				tx.remove(target.id);
				out.push(inserted.id);
			}
			this.selection = out;
			this.refitGroups(tx, out);
		});
		return true;
	}

	/**
	 * Places an image as a rectangle with an image fill, centred on a world
	 * point (the middle of the view by default). Large images are scaled down
	 * to fit the view; small ones keep their natural size.
	 */
	insertImage(path: string, natural: { width: number; height: number }, at?: Point, name?: string): DNode {
		const c = at ?? this.screenToWorld(this.visibleCenter());
		return this.transact("Place image", (tx) => {
			const parent = this.frameAt(c) ?? this.page;
			const maxW = (this.viewport.width * 0.8) / this.camera.zoom;
			const maxH = (this.viewport.height * 0.8) / this.camera.zoom;
			const w0 = Math.max(1, natural.width);
			const h0 = Math.max(1, natural.height);
			const s = Math.min(1, maxW / w0, maxH / h0);
			const width = Math.max(1, Math.round(w0 * s));
			const height = Math.max(1, Math.round(h0 * s));
			const base = name ?? (path.split("/").pop() ?? "Image").replace(/\.[^.]+$/, "");
			const node = makeNode("rect", { name: base || "Image", width, height });
			node.fills = [{ type: "image", path, mode: "fill", opacity: 1, visible: true }];
			tx.insert(node, parent.id);
			this.placeAt(tx, node.id, { x: Math.round(c.x - width / 2), y: Math.round(c.y - height / 2) });
			this.selection = [node.id];
			return node;
		});
	}

	/**
	 * Adds a ready-made tree of layers (top layer first, parents before
	 * children) centred on a point, and selects its top layer.
	 */
	insertLayers(nodes: DNode[], at?: Point, label = "Import"): DNode | null {
		const [root, ...rest] = nodes;
		if (!root) return null;
		const c = at ?? this.screenToWorld(this.visibleCenter());
		return this.transact(label, (tx) => {
			const kids = new Map(nodes.map((n) => [n.id, n.children]));
			for (const n of nodes) n.children = [];
			root.x = Math.round(c.x - root.width / 2);
			root.y = Math.round(c.y - root.height / 2);
			tx.insert(root, this.page.id);
			for (const n of rest) tx.insert(n, n.parent as string);
			// Insert keeps order by arrival; restore the drawing's order where it differs.
			for (const n of nodes) if ((kids.get(n.id) ?? []).join() !== n.children.join()) tx.update(n.id, { children: kids.get(n.id) ?? [] });
			this.selection = [root.id];
			return root;
		});
	}

	/** Points image fills at a file's new path after it was renamed or moved. */
	renameImagePath(oldPath: string, newPath: string): boolean {
		const ids = [...this.doc.nodes.values()].filter((n) => n.fills.some((f) => f.type === "image" && f.path === oldPath)).map((n) => n.id);
		if (!ids.length) return false;
		this.transact("Update image path", (tx) => {
			for (const id of ids) {
				tx.mutate(id, (n) => {
					for (const f of n.fills) if (f.type === "image" && f.path === oldPath) f.path = newPath;
				});
			}
		});
		return true;
	}

	/** Updates image paths and layer links after files move, as one step. */
	applyReferenceFix(fix: ReferenceFix): boolean {
		const patches = fixReferences(this.doc.nodes.values(), fix);
		if (!patches.size) return false;
		this.transact("Update links", (tx) => {
			for (const [id, patch] of patches) tx.update(id, patch);
		});
		return true;
	}

	/** Links the selected layers to one more note. */
	addLink(link: string): void {
		this.changeLinks("Add link", (links) => [...links, link]);
	}

	/** Takes a link off the selected layers; the rest stay. */
	removeLink(link: string): void {
		this.changeLinks("Remove link", (links) => links.filter((l) => l !== link));
	}

	private changeLinks(label: string, change: (links: string[]) => string[]): void {
		const ids = this.selection;
		if (!ids.length) return;
		this.transact(label, (tx) => {
			for (const id of ids) tx.mutate(id, (n) => setLinks(n, change(linksOf(n))));
		});
	}

	/**
	 * Adds a built tree (root first, then descendants depth-first) to the page,
	 * to the right of what is there; selects it and returns its root id.
	 */
	addTree(nodes: DNode[], label: string): string {
		const root = nodes[0];
		const right = this.page.children.reduce((m, id) => {
			const b = this.doc.worldBounds(id);
			return Math.max(m, b.x + b.width);
		}, -Infinity);
		root.x = Number.isFinite(right) ? Math.round(right + 160) : 0;
		root.y = 0;
		this.transact(label, (tx) => {
			this.insertTree(tx, nodes, this.pageId);
			for (const n of nodes) if (n.type === "text") this.fitText(tx, n.id);
			this.selection = [root.id];
		});
		return root.id;
	}

	/** Pastes plain text as a new text layer in the middle of the view. */
	pasteText(text: string): void {
		const c = this.screenToWorld(this.visibleCenter());
		this.transact("Paste text", (tx) => {
			const parent = this.frameAt(c) ?? this.page;
			const node = makeNode("text", { text, name: text.slice(0, 40).split("\n")[0] || "Text" });
			node.fills = [{ type: "solid", color: this.textColorFor(parent.id), opacity: 1, visible: true }];
			tx.insert(node, parent.id);
			this.fitText(tx, node.id);
			this.placeAt(tx, node.id, { x: Math.round(c.x - node.width / 2), y: Math.round(c.y - node.height / 2) });
			this.selection = [node.id];
		});
	}
}

export function rotationMatrix(deg: number): Matrix {
	const r = (deg * Math.PI) / 180;
	return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
}

/** Relative luminance (0..1) of a #rrggbb or rgb()/rgba() colour; 1 when it cannot be read. */
export function luminance(color: string): number {
	let r: number, g: number, b: number;
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
	const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color.trim());
	if (hex) {
		const h = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
		r = parseInt(h.slice(0, 2), 16);
		g = parseInt(h.slice(2, 4), 16);
		b = parseInt(h.slice(4, 6), 16);
	} else if (rgb) {
		[r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
	} else return 1;
	const lin = (v: number) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
	};
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
