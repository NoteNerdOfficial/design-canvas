import { linksOf } from "./node-links";
import { isArea, areaProps, withContents } from "./areas";
import { keepsAspect, scaleKeepingAspect } from "./aspect";
import { canEditAsPath } from "./path-edit";
import { makeNode } from "./document";
import { Editor, Tool, selects, toolLayerType } from "./editor";
import { Matrix, Point, Rect, apply, applyVector, invert, matrixRotation, rectFromPoints, unionRects } from "./geometry";
import { Handle, Renderer, selectionBox, selectionHandles } from "./render";
import { LayoutFrame, dropTarget, hasLayout, layoutRoot, shiftTarget, sizingOf } from "./layout";
import { Edge, measureBetween, snapRect } from "./snap";
import { inside, swapHandleAt } from "./swap";
import { overVariantButton } from "./variant-button";
import { PenController } from "./pen";
import { CropController, imageFillOf } from "./crop";
import { GradientController, gradientHit, gradientMarks } from "./gradient-edit";
import { ProtoEditor } from "./proto-edit";
import { FlowEditor, wordsToType } from "./flow-edit";
import { labelOf, partOf } from "./flow";
import { setLabel } from "./flow-kit";
import { TextEditOverlay } from "./text-edit";
import { instanceRootOf } from "./components";
import { DNode, JoinSide, NodeType, TextResize } from "./types";
import { descendants, scaledStyle } from "./scale";

interface Size {
	x: number;
	y: number;
	w: number;
	h: number;
}

type Drag =
	| { kind: "pan"; startScreen: Point; cam: { x: number; y: number } }
	| { kind: "marquee"; start: Point; parentId: string; base: string[] }
	| {
			kind: "move";
			start: Point;
			startScreen: Point;
			ids: string[];
			starts: Map<string, Point>;
			bounds: Rect;
			targets: Rect[];
			active: boolean;
			clickTarget: string | null;
			/** The drag was tried in a mode where layers stay put. */
			held?: boolean;
			/** The press landed on a layer inside a selected frame. */
			insideSelection?: boolean;
			wasSelected: boolean;
			/** Auto-layout frame and child index the layers will drop into. */
			layoutDrop: { frame: string; index: number } | null;
			/** The auto-layout frame the drag began in and the layers' place there, until they first leave it. */
			home?: { frame: string; index: number } | null;
	  }
	| {
			kind: "resize";
			handle: Handle;
			start: Point;
			single: { id: string; s: Size; world: Matrix; aligned: boolean; textResize?: TextResize } | null;
			multi: { box: Rect; items: { id: string; wb: Rect; s: Size; aligned: boolean }[] } | null;
			starts: Map<string, Size>;
			targets: Rect[];
	  }
	| { kind: "rotate"; center: Point; startAngle: number; items: { id: string; world: Matrix; rot: number }[] }
	/** A selected layer's dot, dragged onto the other one to swap them. */
	| { kind: "swap"; id: string; other: string; start: Point; startScreen: Point }
	| { kind: "line-end"; id: string; fixed: Point; end: 0 | 1 }
	| { kind: "create"; type: NodeType; tool: Tool; start: Point; startScreen: Point; id: string | null };

const ROTATE_CURSOR =
	`url("data:image/svg+xml,${encodeURIComponent(
		'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M6 15a7 7 0 1 1 3 4" fill="none" stroke="white" stroke-width="4" stroke-linecap="round"/><path d="M6 15a7 7 0 1 1 3 4" fill="none" stroke="black" stroke-width="1.6" stroke-linecap="round"/><path d="M3 12l3 4 3-4" fill="black" stroke="white" stroke-width="1"/></svg>',
	)}") 12 12, crosshair`;

const RESIZE_CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

function pointInPolygon(p: Point, poly: Point[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i];
		const b = poly[j];
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-12) + a.x) inside = !inside;
	}
	return inside;
}

export interface InteractionHost {
	/** Right-click on the canvas, after the selection was updated. */
	contextMenu?(e: MouseEvent): void;
	/** Double-click on a frame name label. */
	renameLabel?(id: string): void;
	/** Click on a linked layer's open-link chip; split when a modifier was held. */
	openLink?(link: string, split: boolean): void;
	/** A layer has several links: ask which to open. */
	chooseLink?(links: string[], e: MouseEvent): void;
	/** Click on a flow's label, to play from its frame. */
	playFrom?(frame: string): void;
	/** A connector was let go over empty canvas: ask what goes there. */
	pickNext?(from: string, side: JoinSide, at: Point): void;
	/** Before typing on the canvas into words from a note: true when they are better changed there, and it was opened. */
	editElsewhere?(id: string): boolean;
	/** Click on a frame's decision or link count. */
	openMark?(key: string, beside: boolean): void;
}

/** A sticky note's card and writing. */
const NOTE_COLOR = "#fde68a";
const NOTE_INK = "#3f3416";

/** Turns pointer and wheel input on the canvas into editor commands. */
export class Interaction {
	readonly text: TextEditOverlay;
	readonly pen: PenController;
	readonly crop: CropController;
	readonly gradient: GradientController;
	readonly proto: ProtoEditor;
	readonly flow: FlowEditor;
	private drag: Drag | null = null;
	/** With the scale tool, each layer under a handle drag as it was when the drag began. */
	private scaleFrom: Map<string, DNode> | null = null;
	private lastScreen: Point = { x: 0, y: 0 };
	private disposers: (() => void)[] = [];

	constructor(
		private readonly canvas: HTMLCanvasElement,
		private readonly container: HTMLElement,
		private readonly editor: Editor,
		private readonly renderer: Renderer,
		private readonly host: InteractionHost = {},
	) {
		this.text = new TextEditOverlay(container, editor);
		this.pen = new PenController(editor);
		this.crop = new CropController(editor);
		this.gradient = new GradientController(editor);
		this.proto = new ProtoEditor(editor);
		this.flow = new FlowEditor(editor, { pickNext: (from, side, at) => host.pickNext?.(from, side, at), type: (id) => this.text.start(id) });
		this.disposers.push(editor.on("selection", () => {
			if (editor.protoLink && !editor.selection.includes(editor.protoLink.from)) editor.protoLink = null;
		}));
		this.disposers.push(editor.on("tool", () => this.crop.finish()));
		this.disposers.push(editor.on("selection", () => this.crop.id && !editor.selection.includes(this.crop.id) && this.crop.finish()));
		// With two layers picked while inspecting, the space between them shows without hovering.
		this.disposers.push(editor.on("selection", () => editor.inspectMode && this.updateMeasure()));
		// Switching tools ends a path being drawn; choosing the pen ends point editing.
		this.disposers.push(editor.on("tool", () => this.pen.finish()));
		const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
			canvas.addEventListener(type, fn as EventListener, opts);
			this.disposers.push(() => canvas.removeEventListener(type, fn as EventListener, opts));
		};
		on("pointerdown", (e) => this.onDown(e));
		on("pointermove", (e) => this.onMove(e));
		on("pointerup", (e) => this.onUp(e));
		on("pointercancel", () => this.cancelDrag());
		// The pointer can be lost without a release (another window takes it): end the drag as if released.
		on("lostpointercapture", (e) => {
			if (this.drag && e.buttons === 0) this.onUp(e);
		});
		on("pointerleave", () => {
			this.editor.hoverFrameMark = null;
			if (!this.drag && (this.editor.hover || this.editor.hoverLabel)) {
				this.editor.hover = null;
				this.editor.hoverLabel = null;
				this.editor.emit("overlay");
			}
			if (!this.drag) this.updateMeasure();
		});
		on("blur", () => {
			if (this.editor.spacePan) {
				this.editor.spacePan = false;
				this.updateCursor();
			}
		});
		on("wheel", (e) => this.onWheel(e), { passive: false });
		on("dblclick", (e) => this.onDoubleClick(e));
		on("contextmenu", (e) => this.onContextMenu(e));
	}

	dispose(): void {
		this.text.finish();
		this.disposers.forEach((d) => d());
	}

	get dragging(): boolean {
		return this.drag !== null;
	}

	private screenPoint(e: MouseEvent): Point {
		const r = this.canvas.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	private world(e: MouseEvent): Point {
		return this.editor.screenToWorld(this.screenPoint(e));
	}

	/** Whether a press leaves the gradient being edited open: on its handles, or to move the view. */
	keepsGradient(e: PointerEvent): boolean {
		const ed = this.editor;
		return e.button === 1 || ed.spacePan || ed.tool === "hand" || !!gradientHit(ed, this.screenPoint(e));
	}

	private get threshold(): number {
		return 5 / this.editor.camera.zoom;
	}

	// ------------------------------------------------------------ handles

	private handleAt(screen: Point): { handle: Handle | null; rotate: boolean } {
		// The layer's own handles are put away while a gradient's show.
		const box = this.editor.canEdit && !gradientMarks(this.editor) ? selectionBox(this.editor) : null;
		if (!box || this.editor.selectedNodes().some((n) => n.locked)) return { handle: null, rotate: false };
		for (const h of selectionHandles(box)) {
			if (Math.hypot(screen.x - h.p.x, screen.y - h.p.y) <= 6) return { handle: h, rotate: false };
		}
		// A name starts right by a corner: a press on it is for the name. Areas don't turn.
		if (!box.isLine && !pointInPolygon(screen, box.corners) && !this.editor.labelAt(screen) && !this.editor.selectedNodes().some(isArea)) {
			for (const c of box.corners) {
				const d = Math.hypot(screen.x - c.x, screen.y - c.y);
				if (d > 5 && d < 18) return { handle: null, rotate: true };
			}
		}
		return { handle: null, rotate: false };
	}

	private resizeCursor(h: Handle): string {
		const box = selectionBox(this.editor);
		const deg = (Math.atan2(h.hy, h.hx) * 180) / Math.PI + (box?.rotation ?? 0);
		const idx = ((Math.round(deg / 45) % 4) + 4) % 4;
		return RESIZE_CURSORS[idx];
	}

	setCursor(cursor: string): void {
		if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
	}

	updateCursor(screen: Point = this.lastScreen): void {
		const ed = this.editor;
		if (this.drag?.kind === "pan") return this.setCursor("grabbing");
		if (ed.spacePan || ed.tool === "hand") return this.setCursor("grab");
		if (!selects(ed.tool)) return this.setCursor(ed.tool === "text" ? "text" : "crosshair");
		if (this.pen.editId) return this.setCursor(this.pen.mode === "add" || this.pen.mode === "cut" ? "crosshair" : "default");
		const grab = this.gradient.cursor(screen);
		if (grab) return this.setCursor(grab);
		if (overVariantButton(ed, screen)) return this.setCursor("pointer");
		const { handle, rotate } = this.handleAt(screen);
		if (handle) return this.setCursor(handle.kind.startsWith("end") ? "crosshair" : this.resizeCursor(handle));
		if (rotate) return this.setCursor(ROTATE_CURSOR);
		if (ed.swapDrag) return this.setCursor("grabbing");
		if (swapHandleAt(ed, screen)) return this.setCursor("grab");
		const flow = this.flow.cursor(screen);
		if (flow) return this.setCursor(flow);
		const proto = this.proto.cursor(screen);
		if (proto) return this.setCursor(proto);
		if (ed.flowMarkAt(screen)) return this.setCursor("pointer");
		if (ed.linkBadgeAt(screen)) return this.setCursor("pointer");
		if (ed.frameMarkAt(screen)) return this.setCursor("pointer");
		this.setCursor("default");
	}

	// ------------------------------------------------------------ snapping

	/** Boxes the moving layers can line up with: siblings and their parent. */
	private snapTargets(ids: string[]): Rect[] {
		const doc = this.editor.doc;
		const moving = new Set(ids);
		const out: Rect[] = [];
		const parents = new Set(ids.map((id) => doc.must(id).parent as string));
		for (const pid of parents) {
			const p = doc.must(pid);
			if (p.type !== "page") out.push(doc.worldBounds(pid));
			for (const c of p.children) {
				const n = doc.must(c);
				if (!moving.has(c) && n.visible) out.push(doc.worldBounds(c));
			}
		}
		return out;
	}

	private snap(r: Rect, targets: Rect[], e: MouseEvent, x: Edge[] = ["min", "mid", "max"], y: Edge[] = ["min", "mid", "max"], spacing = false) {
		// Holding Ctrl turns snapping off for fine placement.
		if ((e.ctrlKey && !e.metaKey) || !this.editor.snapToObjects) return { dx: 0, dy: 0, guides: [], measures: [] };
		return snapRect(r, targets, this.threshold, { x, y, spacing });
	}

	// ------------------------------------------------------------ measuring

	/**
	 * Holding Alt with a selection shows what Dev does: distances to the hovered
	 * layer or the parent frame, the space between two layers, and a frame's
	 * padding and gaps.
	 */
	setAlt(down: boolean): void {
		if (this.editor.measuring !== down) {
			this.editor.measuring = down;
			this.editor.emit("overlay");
		}
		this.updateMeasure();
	}

	private updateMeasure(): void {
		const ed = this.editor;
		let measures: typeof ed.measures = [];
		let target: string | null = null;
		const box = ed.selection.length && ed.selection.every((id) => ed.doc.nodes.has(id)) ? ed.selectionBounds() : null;
		const on = ed.measuring || ed.inspectMode;
		if (on && !this.drag && box && selects(ed.tool) && !ed.editingTextId) {
			const pair = ed.selection.length === 2 ? ed.selection : null;
			if (ed.hover && !ed.selection.includes(ed.hover) && ed.doc.nodes.has(ed.hover)) target = ed.hover;
			else if (pair) measures = measureBetween(ed.doc.worldBounds(pair[0]), ed.doc.worldBounds(pair[1]));
			else {
				const parent = ed.doc.get(ed.doc.must(ed.selection[0]).parent ?? "");
				if (parent && parent.type !== "page" && ed.selection.every((id) => ed.doc.must(id).parent === parent.id)) target = parent.id;
			}
			if (target) measures = measureBetween(box, ed.doc.worldBounds(target));
		}
		const changed = target !== ed.measureTarget || JSON.stringify(measures) !== JSON.stringify(ed.measures);
		if (!changed) return;
		ed.measures = measures;
		ed.measureTarget = target;
		ed.emit("overlay");
	}

	// ------------------------------------------------------------ pointer

	private onDown(e: PointerEvent): void {
		const ed = this.editor;
		const screen = this.screenPoint(e);
		this.lastScreen = screen;
		if (this.text.active) this.text.finish();
		this.canvas.focus({ preventScroll: true });
		if (e.button === 2) return;

		const world = ed.screenToWorld(screen);
		const pan = e.button === 1 || ed.spacePan || ed.tool === "hand";
		if (e.button !== 0 && !pan) return;
		if (!pan && this.crop.active) {
			this.canvas.setPointerCapture(e.pointerId);
			if (this.crop.down(world)) return;
		}
		if (!pan && selects(ed.tool) && this.gradient.down(screen)) {
			this.canvas.setPointerCapture(e.pointerId);
			return;
		}
		if (!pan && !this.pen.busy && selects(ed.tool) && this.flow.down(screen, e.shiftKey)) {
			this.canvas.setPointerCapture(e.pointerId);
			return;
		}
		const flow = !pan && selects(ed.tool) ? ed.flowMarkAt(screen) : null;
		if (flow) {
			this.host.playFrom?.(flow);
			return;
		}
		if (!pan && !this.pen.busy && selects(ed.tool) && this.proto.down(screen)) {
			this.canvas.setPointerCapture(e.pointerId);
			return;
		}
		if (!pan && this.pen.busy) {
			this.canvas.setPointerCapture(e.pointerId);
			if (this.pen.down(world, screen, e.altKey)) return;
		}
		if (!pan && ed.tool === "pen") {
			this.canvas.setPointerCapture(e.pointerId);
			this.pen.down(world, screen, e.altKey);
			return;
		}
		if (!pan && selects(ed.tool)) {
			const linked = ed.linkBadgeAt(screen);
			const links = linked ? linksOf(ed.doc.must(linked)) : [];
			if (links.length) {
				if (links.length > 1 && this.host.chooseLink) this.host.chooseLink(links, e);
				else this.host.openLink?.(links[0], e.metaKey || e.ctrlKey);
				return;
			}
			const mark = this.host.openMark ? ed.frameMarkAt(screen) : null;
			if (mark) return this.host.openMark?.(mark, e.metaKey || e.ctrlKey);
		}
		this.canvas.setPointerCapture(e.pointerId);

		if (pan) {
			this.drag = { kind: "pan", startScreen: screen, cam: { x: ed.camera.x, y: ed.camera.y } };
			this.updateCursor(screen);
			return;
		}

		const type = toolLayerType(ed.tool);
		if (type) {
			this.drag = { kind: "create", type, tool: ed.tool, start: world, startScreen: screen, id: null };
			return;
		}

		if (overVariantButton(ed, screen)) return ed.addVariant(ed.selection[0]);
		const { handle, rotate } = this.handleAt(screen);
		if (handle) return this.startResize(handle, world);
		if (rotate) return this.startRotate(world);
		// With a key held, a press there is for the layer: adding to the selection, copying it, reaching inside it.
		const swap = e.shiftKey || e.altKey || e.metaKey || e.ctrlKey ? null : swapHandleAt(ed, screen);
		if (swap) {
			this.drag = { kind: "swap", id: swap.id, other: swap.other, start: world, startScreen: screen };
			return;
		}

		const label = ed.labelAt(screen);
		const deep = e.metaKey || (e.ctrlKey && !e.altKey);
		const path = ed.hitPath(world);
		const target = label ? ed.doc.must(label) : ed.resolveTarget(path, deep);

		if (target) {
			const wasSelected = ed.selection.includes(target.id);
			// Pressing on a layer inside a selected frame drags the selection; a plain click still selects the layer.
			const selectedAncestor = !wasSelected && !e.shiftKey && !label ? ed.doc.ancestors(target.id).find((a) => ed.selection.includes(a.id)) : undefined;
			if (selectedAncestor) {
				this.startMove(world, screen, target.id, true, true);
				return;
			}
			if (e.shiftKey) ed.toggleSelect(target.id);
			else if (!wasSelected) ed.select([target.id]);
			if (!ed.selection.length) return;
			this.startMove(world, screen, target.id, wasSelected);
			return;
		}

		// Dragging inside a multiple selection's box moves it.
		const box = selectionBox(ed);
		if (box && ed.selection.length > 1 && pointInPolygon(screen, box.corners) && !e.shiftKey) {
			this.startMove(world, screen, null, true);
			return;
		}

		const top = path[0];
		const parentId = top && top.type === "frame" && top.children.length > 0 ? top.id : ed.pageId;
		if (!e.shiftKey) ed.select([]);
		this.drag = { kind: "marquee", start: world, parentId, base: e.shiftKey ? [...ed.selection] : [] };
	}

	private startMove(world: Point, screen: Point, clickTarget: string | null, wasSelected: boolean, insideSelection = false): void {
		const ed = this.editor;
		// Connectors go where their ends go.
		const ids = withContents(ed.doc, ed.topSelection().filter((id) => !ed.doc.must(id).locked && !ed.doc.must(id).join));
		if (!ids.length) return;
		this.drag = {
			kind: "move",
			start: world,
			startScreen: screen,
			ids,
			starts: new Map(ids.map((id) => [id, { x: ed.doc.must(id).x, y: ed.doc.must(id).y }])),
			bounds: unionRects(ids.map((id) => ed.doc.worldBounds(id))) as Rect,
			targets: [],
			active: false,
			clickTarget,
			insideSelection,
			wasSelected,
			layoutDrop: null,
		};
	}

	private startResize(handle: Handle, world: Point): void {
		const ed = this.editor;
		const ids = ed.topSelection();
		const tx = ed.begin("Resize");
		ed.activeDrag = "resize";
		// Resizing by hand fixes that side's size instead of hugging or filling.
		for (const id of ids) {
			const n = ed.doc.must(id);
			const cur = sizingOf(n, ed.doc.get(n.parent));
			// Locked proportions bring the other side along.
			const both = keepsAspect(n);
			const next = { h: both || handle.hx !== 0 ? "fixed" : cur.h, v: both || handle.hy !== 0 ? "fixed" : cur.v } as const;
			if (n.sizing && (next.h !== n.sizing.h || next.v !== n.sizing.v)) tx.update(id, { sizing: { ...next } });
			else if (!n.sizing && n.type === "frame" && (cur.h !== next.h || cur.v !== next.v)) tx.update(id, { sizing: { ...next } });
		}
		const starts = new Map<string, Size>();
		const remember = (id: string) => {
			const n = ed.doc.must(id);
			starts.set(id, { x: n.x, y: n.y, w: n.width, h: n.height });
			if (n.type === "group") n.children.forEach(remember);
		};
		ids.forEach(remember);
		// The scale tool remembers each layer as it was, to scale everything from there.
		this.scaleFrom = ed.tool === "scale" ? new Map([...ids.map((id) => ed.doc.must(id)), ...descendants((id) => ed.doc.get(id), ids)].map((n) => [n.id, structuredClone(n)])) : null;
		if (handle.kind === "end0" || handle.kind === "end1") {
			const n = ed.doc.must(ids[0]);
			const m = ed.doc.worldMatrix(n.id);
			const fixed = apply(m, handle.kind === "end1" ? { x: 0, y: 0 } : { x: n.width, y: 0 });
			this.drag = { kind: "line-end", id: n.id, fixed, end: handle.kind === "end1" ? 1 : 0 };
			return;
		}
		if (ids.length === 1) {
			const n = ed.doc.must(ids[0]);
			this.drag = {
				kind: "resize",
				handle,
				start: world,
				single: { id: n.id, s: starts.get(n.id) as Size, world: ed.doc.worldMatrix(n.id), aligned: ed.isAxisAligned(n.id), textResize: n.textResize },
				multi: null,
				starts,
				targets: this.snapTargets(ids),
			};
			return;
		}
		this.drag = {
			kind: "resize",
			handle,
			start: world,
			single: null,
			multi: {
				box: ed.selectionBounds() as Rect,
				items: ids.map((id) => ({ id, wb: ed.doc.worldBounds(id), s: starts.get(id) as Size, aligned: ed.isAxisAligned(id) })),
			},
			starts,
			targets: this.snapTargets(ids),
		};
	}

	private startRotate(world: Point): void {
		const ed = this.editor;
		const box = selectionBox(ed);
		if (!box) return;
		const ids = ed.topSelection();
		const cs = box.corners.map((p) => ed.screenToWorld(p));
		const center = { x: (cs[0].x + cs[2].x) / 2, y: (cs[0].y + cs[2].y) / 2 };
		ed.begin("Rotate");
		ed.activeDrag = "rotate";
		this.drag = {
			kind: "rotate",
			center,
			startAngle: (Math.atan2(world.y - center.y, world.x - center.x) * 180) / Math.PI,
			items: ids.map((id) => ({ id, world: ed.doc.worldMatrix(id), rot: matrixRotation(ed.doc.worldMatrix(id)) })),
		};
	}

	private onMove(e: PointerEvent): void {
		const ed = this.editor;
		const screen = this.screenPoint(e);
		this.lastScreen = screen;
		const world = ed.screenToWorld(screen);
		const d = this.drag;
		if (!d && this.crop.move(world)) return;
		if (!d && this.gradient.move(world, { shift: e.shiftKey, free: e.ctrlKey && !e.metaKey })) return;
		if (!d && this.flow.move(screen, e.metaKey || e.ctrlKey, e.ctrlKey && !e.metaKey)) return this.updateCursor(screen);
		if (!d && this.proto.move(screen)) return this.setCursor("grabbing");
		if (!d && this.pen.move(world, e.shiftKey)) return;
		if (!d) return this.updateHover(screen, world, e);

		switch (d.kind) {
			case "pan":
				ed.setCamera({ zoom: ed.camera.zoom, x: d.cam.x + screen.x - d.startScreen.x, y: d.cam.y + screen.y - d.startScreen.y });
				break;
			case "marquee": {
				const r = rectFromPoints(d.start, world);
				ed.marquee = r;
				const hits = ed.nodesInRect(r, d.parentId);
				ed.select([...d.base, ...hits.filter((h) => !d.base.includes(h))]);
				ed.emit("overlay");
				break;
			}
			case "move":
				this.dragMove(d, world, screen, e);
				break;
			case "resize":
				this.dragResize(d, world, e);
				break;
			case "rotate":
				this.dragRotate(d, world, e);
				break;
			case "line-end":
				this.dragLineEnd(d, world, e);
				break;
			case "swap":
				if (!ed.swapDrag && Math.hypot(screen.x - d.startScreen.x, screen.y - d.startScreen.y) < 3) break;
				ed.activeDrag = "swap";
				ed.hover = null;
				ed.swapDrag = { id: d.id, other: d.other, by: { x: world.x - d.start.x, y: world.y - d.start.y }, over: inside(world, ed.doc.worldBounds(d.other)) };
				this.setCursor("grabbing");
				ed.emit("overlay");
				break;
			case "create":
				this.dragCreate(d, world, screen, e);
				break;
		}
	}

	private updateHover(screen: Point, world: Point, e: PointerEvent): void {
		const ed = this.editor;
		const dot = ed.spacePan ? null : (swapHandleAt(ed, screen)?.id ?? null);
		if (dot !== ed.swapHover) {
			ed.swapHover = dot;
			ed.emit("overlay");
		}
		let hover: string | null = null;
		let label: string | null = null;
		const next = this.flow.hover(screen);
		const plus = !ed.spacePan && overVariantButton(ed, screen);
		if (plus !== ed.variantHover) {
			ed.variantHover = plus;
			ed.emit("overlay");
		}
		if (selects(ed.tool) && !ed.spacePan && !plus && !next) {
			label = ed.labelAt(screen);
			if (!label && !this.handleAt(screen).handle) {
				hover = ed.resolveTarget(ed.hitPath(world), e.metaKey || e.ctrlKey)?.id ?? null;
			}
		}
		const mark = ed.frameMarkAt(screen);
		if (hover !== ed.hover || label !== ed.hoverLabel || mark !== ed.hoverFrameMark) {
			ed.hover = hover;
			ed.hoverLabel = label;
			ed.hoverFrameMark = mark;
			ed.emit("overlay");
		}
		this.setAlt(e.altKey);
		this.updateCursor(screen);
	}

	private dragMove(d: Extract<Drag, { kind: "move" }>, world: Point, screen: Point, e: PointerEvent): void {
		const ed = this.editor;
		if (!d.active) {
			if (Math.hypot(screen.x - d.startScreen.x, screen.y - d.startScreen.y) < 3) return;
			if (d.held) return;
			if (!ed.allowEdit()) {
				d.held = true;
				return;
			}
			d.active = true;
			const tx = ed.begin("Move");
			ed.activeDrag = "move";
			if (e.altKey) {
				// Alt-drag leaves the originals and moves copies.
				const copies = ed.duplicate(tx, d.ids);
				ed.selection = copies;
				d.ids = copies;
				d.starts = new Map(copies.map((id) => [id, { x: ed.doc.must(id).x, y: ed.doc.must(id).y }]));
				ed.emit("selection");
			}
			d.targets = this.snapTargets(d.ids);
			// Layers leave any auto-layout flow while dragged; a place is kept open where they would land.
			ed.floating = new Set(d.ids);
			d.home = this.homeOf(d.ids);
		}
		const delta = { x: world.x - d.start.x, y: world.y - d.start.y };
		if (e.shiftKey) {
			if (Math.abs(delta.x) > Math.abs(delta.y)) delta.y = 0;
			else delta.x = 0;
		}
		const held = { ...d.bounds, x: d.bounds.x + delta.x, y: d.bounds.y + delta.y };
		const over = this.dropFrame(d, world, held);
		const was = ed.slot;
		if (hasLayout(over) && !e.metaKey) {
			const from = was?.frame === over.id ? was.index : d.home?.frame === over.id ? d.home.index : null;
			const drop = from === null ? dropTarget(ed.doc, over, world, ed.floating) : shiftTarget(ed.doc, over, held, ed.floating, from);
			d.layoutDrop = { frame: over.id, index: drop.index };
			if (!was || was.frame !== over.id || was.index !== drop.flowIndex) ed.slot = { frame: over.id, index: drop.flowIndex, w: d.bounds.width, h: d.bounds.height };
		} else {
			d.layoutDrop = null;
			ed.slot = null;
		}
		// Its first place is only a start: coming back later, it goes where it is brought in.
		if (d.home && d.home.frame !== over?.id) d.home = null;
		// Leaving a flow, or on the way into another frame, layers are drawn above what they pass over.
		const parents = d.ids.map((id) => ed.doc.get(ed.doc.must(id).parent));
		const out = parents.some((p) => p?.type !== "group" && (p?.type === "page" ? !!over : p?.id !== over?.id));
		ed.motion.lift(d.layoutDrop || out ? d.ids : []);
		// Auto layout decides where layers land, so they follow the pointer freely until then.
		if (ed.snapStep && !d.layoutDrop) {
			delta.x = ed.snapValue(d.bounds.x + delta.x) - d.bounds.x;
			delta.y = ed.snapValue(d.bounds.y + delta.y) - d.bounds.y;
		}
		const moved = { ...d.bounds, x: d.bounds.x + delta.x, y: d.bounds.y + delta.y };
		const snap = d.layoutDrop ? { dx: 0, dy: 0, guides: [], measures: [] } : this.snap(moved, d.targets, e, e.shiftKey && delta.x === 0 ? [] : undefined, e.shiftKey && delta.y === 0 ? [] : undefined, true);
		delta.x += snap.dx;
		delta.y += snap.dy;
		ed.guides = snap.guides;
		ed.measures = snap.measures;
		const move = () => ed.transact("Move", (t) => ed.moveBy(t, d.ids, delta, d.starts));
		if (was === ed.slot) move();
		else this.withGlide([was?.frame, ed.slot?.frame, ...parents.map((p) => p?.id)], move);
	}

	/** The auto-layout frame the dragged layers flow in, and their place among the rest; null when they don't share one. */
	private homeOf(ids: string[]): { frame: string; index: number } | null {
		const { doc } = this.editor;
		const first = doc.must(ids[0]);
		const frame = doc.get(first.parent);
		if (!hasLayout(frame) || ids.some((id) => doc.must(id).parent !== frame.id || doc.must(id).absolute)) return null;
		const flow = frame.children.filter((id) => ids.includes(id) || (doc.must(id).visible && !doc.must(id).absolute));
		return { frame: frame.id, index: Math.max(0, flow.findIndex((id) => ids.includes(id))) };
	}

	/**
	 * The frame dragged layers would land in. Among the layers of an auto
	 * layout, a neighbouring frame takes them in only when they fit inside it
	 * and are held over its middle; otherwise they are being put in another
	 * order. Instances take their layers from their component, so nothing
	 * lands in one.
	 */
	private dropFrame(d: Extract<Drag, { kind: "move" }>, world: Point, held: Rect): DNode | null {
		const { doc } = this.editor;
		// An area stays on the page, with what is in it.
		if (d.ids.some((id) => isArea(doc.must(id)))) return null;
		// Flow pieces stay on the page, over the screen they were let go on.
		if (d.ids.every((id) => doc.must(id).kit)) return null;
		let over = this.editor.frameAt(world, new Set(d.ids));
		const inst = over ? instanceRootOf(doc, over.id) : null;
		if (inst) {
			over = doc.get(inst.parent) ?? null;
			while (over && over.type === "group") over = doc.get(over.parent) ?? null;
			if (over?.type !== "frame") over = null;
		}
		const home = doc.get(this.editor.slot?.frame ?? d.home?.frame);
		if (!over || !hasLayout(home) || over.id === home.id || !doc.isAncestor(home.id, over.id)) return over;
		const beside = [over, ...doc.ancestors(over.id)].find((n) => n.parent === home.id);
		if (!beside) return over;
		const b = doc.worldBounds(beside.id);
		const fits = held.width < b.width * 0.95 && held.height < b.height * 0.95;
		const along = home.layout.direction === "horizontal" ? (world.x - b.x) / b.width : (world.y - b.y) / b.height;
		return fits && along > 0.25 && along < 0.75 ? over : (home);
	}

	/** Runs an edit, then eases what auto layout moved in these frames from where it was drawn to its new place. */
	private withGlide(frames: (string | undefined)[], edit: () => void): void {
		const { doc, motion } = this.editor;
		const roots = new Set(frames.map((f) => (f ? layoutRoot(doc, f)?.id : undefined)).filter((r): r is string => !!r));
		const before = motion.places(doc, [...roots].flatMap((r) => doc.descendants(r).map((n) => n.id)));
		edit();
		motion.follow(doc, before);
	}

	/** Runs the edit that drops dragged layers, easing them from where they were held into the place they get. */
	private landing(ids: string[], drop: string | null, edit: () => void): void {
		const { doc, motion } = this.editor;
		const held = ids.filter((id) => doc.get(id)).map((id) => ({ id, m: doc.worldMatrix(id) }));
		this.withGlide([this.editor.slot?.frame, drop ?? undefined, ...ids.map((id) => doc.get(id)?.parent ?? undefined)], edit);
		for (const { id, m } of held) {
			const n = doc.get(id);
			if (!n?.parent) continue;
			const from = doc.toLocal(n.parent, { x: m[4], y: m[5] });
			motion.glide(id, { x: from.x - n.x, y: from.y - n.y });
		}
		motion.land();
		this.editor.emit("overlay");
	}

	private dragResize(d: Extract<Drag, { kind: "resize" }>, world: Point, e: PointerEvent): void {
		const ed = this.editor;
		const { hx, hy } = d.handle;
		const alt = e.altKey;
		// Scaling keeps proportions.
		const scaling = !!this.scaleFrom;
		const kept = !scaling && (d.single ? [d.single] : (d.multi?.items ?? [])).some((it) => keepsAspect(ed.doc.must(it.id)));
		const shift = e.shiftKey || scaling || kept;
		const fit = (w0: number, h0: number, dl: Point) => {
			let W = hx !== 0 ? w0 + hx * dl.x * (alt ? 2 : 1) : w0;
			let H = hy !== 0 ? h0 + hy * dl.y * (alt ? 2 : 1) : h0;
			if (shift && w0 > 0 && h0 > 0) {
				if (hx !== 0 && hy !== 0) {
					const s = Math.max(W / w0, H / h0);
					W = w0 * s;
					H = h0 * s;
				} else if (hx !== 0) H = (h0 * W) / w0;
				else if (hy !== 0) W = (w0 * H) / h0;
			}
			return { W: Math.max(1, W), H: Math.max(1, H) };
		};
		const anchor = (size0: number, size: number, h: number) => (alt || h === 0 ? (size0 - size) / 2 : h < 0 ? size0 - size : 0);

		ed.transact("Resize", (tx) => {
			if (d.single) {
				const { id, s, world: m, aligned } = d.single;
				const dl = applyVector(invert(m), { x: world.x - d.start.x, y: world.y - d.start.y });
				let { W, H } = fit(s.w, s.h, dl);
				if (kept) {
					// Only the side that is dragged lands on the grid: rounding both would bend the proportions.
					const across = hx !== 0;
					const to = across ? W : H;
					const k = scaleKeepingAspect(s.w, s.h, (aligned && ed.snapStep ? Math.max(ed.snapStep, ed.snapValue(to)) : to) / (across ? s.w : s.h));
					W = s.w * k;
					H = s.h * k;
				} else if (aligned && ed.snapStep) {
					W = Math.max(ed.snapStep, ed.snapValue(W));
					H = Math.max(ed.snapStep, ed.snapValue(H));
				}
				let left = anchor(s.w, W, hx);
				let top = anchor(s.h, H, hy);
				if (aligned && !shift && !alt) {
					const r = { x: m[4] + left, y: m[5] + top, width: W, height: H };
					const snap = this.snap(r, d.targets, e, hx < 0 ? ["min"] : hx > 0 ? ["max"] : [], hy < 0 ? ["min"] : hy > 0 ? ["max"] : []);
					if (hx > 0) W += snap.dx;
					if (hx < 0) W -= snap.dx;
					if (hy > 0) H += snap.dy;
					if (hy < 0) H -= snap.dy;
					W = Math.max(1, W);
					H = Math.max(1, H);
					left = anchor(s.w, W, hx);
					top = anchor(s.h, H, hy);
					ed.guides = snap.guides;
				}
				const n = ed.doc.must(id);
				const origin = applyVector(ed.doc.localMatrix({ ...n, x: 0, y: 0 }), { x: left, y: top });
				const patch: Partial<DNode> = { x: s.x + origin.x, y: s.y + origin.y, width: W, height: H };
				if (n.type === "text" && !scaling) patch.textResize = hy !== 0 ? "fixed" : d.single.textResize === "fixed" ? "fixed" : "height";
				tx.update(id, patch);
				if (scaling) this.scaleContents(tx, [id], W / s.w);
				if (n.type === "group" && !scaling) this.scaleChildren(tx, id, W / s.w, H / s.h, d.starts);
				if (!scaling) ed.fitText(tx, id);
				ed.refitGroups(tx, [id]);
			} else if (d.multi) {
				const { box, items } = d.multi;
				const dl = { x: world.x - d.start.x, y: world.y - d.start.y };
				const { W, H } = fit(box.width, box.height, dl);
				const nb = { x: box.x + anchor(box.width, W, hx), y: box.y + anchor(box.height, H, hy), width: W, height: H };
				const sx = W / box.width;
				const sy = H / box.height;
				for (const it of items) {
					const n = ed.doc.must(it.id);
					if (scaling) {
						tx.update(it.id, { width: Math.max(0.01, it.s.w * sx), height: n.type === "line" ? 0 : Math.max(0.01, it.s.h * sx) });
						this.scaleContents(tx, [it.id], sx);
						const c0 = { x: it.wb.x, y: it.wb.y };
						ed.placeAt(tx, it.id, { x: nb.x + (c0.x - box.x) * sx, y: nb.y + (c0.y - box.y) * sy });
					} else if (it.aligned) {
						tx.update(it.id, { width: Math.max(1, it.s.w * sx), height: n.type === "line" ? 0 : Math.max(1, it.s.h * sy), x: it.s.x, y: it.s.y });
						if (n.type === "text") tx.update(it.id, { textResize: hy !== 0 ? "fixed" : "height" });
						if (n.type === "group") this.scaleChildren(tx, it.id, sx, sy, d.starts);
						ed.fitText(tx, it.id);
						ed.placeAt(tx, it.id, { x: nb.x + (it.wb.x - box.x) * sx, y: nb.y + (it.wb.y - box.y) * sy });
					} else {
						const c0 = { x: it.wb.x + it.wb.width / 2, y: it.wb.y + it.wb.height / 2 };
						const c1 = { x: nb.x + (c0.x - box.x) * sx, y: nb.y + (c0.y - box.y) * sy };
						ed.moveBy(tx, [it.id], { x: c1.x - c0.x, y: c1.y - c0.y }, new Map([[it.id, { x: it.s.x, y: it.s.y }]]));
					}
				}
				ed.refitGroups(tx, items.map((i) => i.id));
			}
		});
	}

	/**
	 * The scale tool: the layers' own styles and everything inside them take
	 * the factor, from how they were when the drag began.
	 */
	private scaleContents(tx: Parameters<Editor["moveBy"]>[0], ids: string[], k: number): void {
		const from = this.scaleFrom;
		if (!from) return;
		for (const id of ids) {
			const o = from.get(id);
			if (o) tx.update(id, scaledStyle(o, k));
		}
		for (const o of descendants((id) => from.get(id), ids)) {
			tx.update(o.id, { ...scaledStyle(o, k), x: o.x * k, y: o.y * k, width: Math.max(0.01, o.width * k), height: o.type === "line" ? 0 : Math.max(0.01, o.height * k) });
		}
	}

	/** Scales a group's contents with it, through nested groups. */
	private scaleChildren(tx: Parameters<Editor["moveBy"]>[0], groupId: string, sx: number, sy: number, starts: Map<string, Size>): void {
		const g = this.editor.doc.must(groupId);
		for (const c of g.children) {
			const s = starts.get(c);
			if (!s) continue;
			const n = this.editor.doc.must(c);
			tx.update(c, { x: s.x * sx, y: s.y * sy, width: Math.max(1, s.w * sx), height: n.type === "line" ? 0 : Math.max(1, s.h * sy) });
			if (n.type === "text" && n.textResize === "width") tx.update(c, { textResize: "height" });
			if (n.type === "group") this.scaleChildren(tx, c, sx, sy, starts);
		}
	}

	private dragRotate(d: Extract<Drag, { kind: "rotate" }>, world: Point, e: PointerEvent): void {
		const ed = this.editor;
		const angle = (Math.atan2(world.y - d.center.y, world.x - d.center.x) * 180) / Math.PI;
		let delta = angle - d.startAngle;
		if (e.shiftKey) {
			const base = d.items[0]?.rot ?? 0;
			delta = Math.round((base + delta) / 15) * 15 - base;
		}
		ed.transact("Rotate", (tx) => {
			for (const it of d.items) ed.rotateAround(tx, it.id, d.center, delta, it.world);
			ed.refitGroups(tx, d.items.map((i) => i.id));
		});
	}

	/** Puts a line between two world points. */
	private placeLine(id: string, a: Point, b: Point): void {
		const ed = this.editor;
		ed.transact("Line", (tx) => {
			const n = ed.doc.must(id);
			const pm = ed.doc.worldMatrix(n.parent as string);
			const origin = apply(invert(pm), a);
			const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI - matrixRotation(pm);
			tx.update(id, { x: origin.x, y: origin.y, width: Math.hypot(b.x - a.x, b.y - a.y), height: 0, rotation: Math.round(deg * 100) / 100 });
			ed.refitGroups(tx, [id]);
		});
	}

	private constrainLine(from: Point, to: Point, e: MouseEvent): Point {
		let p = to;
		if (e.shiftKey) {
			const len = Math.hypot(to.x - from.x, to.y - from.y);
			const step = Math.PI / 4;
			const a = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
			p = { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
		}
		if (this.editor.snapStep) p = { x: this.editor.snapValue(p.x), y: this.editor.snapValue(p.y) };
		return p;
	}

	private dragLineEnd(d: Extract<Drag, { kind: "line-end" }>, world: Point, e: PointerEvent): void {
		const p = this.constrainLine(d.fixed, world, e);
		if (d.end === 1) this.placeLine(d.id, d.fixed, p);
		else this.placeLine(d.id, p, d.fixed);
	}

	private dragCreate(d: Extract<Drag, { kind: "create" }>, world: Point, screen: Point, e: PointerEvent): void {
		const ed = this.editor;
		if (!d.id) {
			if (Math.hypot(screen.x - d.startScreen.x, screen.y - d.startScreen.y) < 3) return;
			d.id = this.insertNew(d.tool, d.start, { x: 1, y: 1 });
			ed.activeDrag = "create";
		}
		const id = d.id;
		if (d.type === "line") {
			const start = ed.snapStep ? { x: ed.snapValue(d.start.x), y: ed.snapValue(d.start.y) } : d.start;
			this.placeLine(id, start, this.constrainLine(start, world, e));
			return;
		}
		let a = d.start;
		let b = world;
		if (e.shiftKey || d.tool === "note") {
			const s = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
			b = { x: a.x + Math.sign(b.x - a.x || 1) * s, y: a.y + Math.sign(b.y - a.y || 1) * s };
		}
		if (e.altKey) a = { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
		let r = rectFromPoints(a, b);
		if (ed.snapStep) {
			const x = ed.snapValue(r.x);
			const y = ed.snapValue(r.y);
			r = { x, y, width: Math.max(1, ed.snapValue(r.x + r.width) - x), height: Math.max(1, ed.snapValue(r.y + r.height) - y) };
		}
		ed.transact("Create", (tx) => {
			const patch: Partial<DNode> = { width: Math.max(1, r.width), height: Math.max(1, r.height) };
			if (d.type === "text") patch.textResize = "height";
			if (d.tool === "note") patch.minHeight = patch.height;
			tx.update(id, patch);
			ed.placeAt(tx, id, { x: r.x, y: r.y });
			ed.fitText(tx, id);
		});
	}

	/** Starts a gesture and adds a new layer for a drawing tool at a world point. */
	private insertNew(tool: Tool, at: Point, size: Point): string {
		const ed = this.editor;
		const type = toolLayerType(tool) ?? "rect";
		const tx = ed.begin(`Create ${tool === "note" || tool === "area" ? tool : type}`);
		const parent = (tool === "area" ? null : ed.frameAt(at)) ?? ed.page;
		const node = makeNode(type, { width: size.x, height: size.y });
		if (type === "text") node.fills = [{ type: "solid", color: ed.textColorFor(parent.id), opacity: 1, visible: true }];
		// Lines and arrows take the colour that stands out against what they are drawn on, as text does.
		if (type === "line") node.strokes = [{ color: ed.textColorFor(parent.id), opacity: 1, width: 1, visible: true }];
		if (type === "icon") node.fills = [{ type: "solid", color: ed.textColorFor(parent.id), opacity: 1, visible: true }];
		if (tool === "frame" && parent.type === "page") node.name = ed.nextName("Frame");
		if (tool === "area") Object.assign(node, areaProps(), { name: ed.nextName("Area") });
		if (tool === "star") Object.assign(node, { name: "Star", pointCount: 5, innerRadius: 0.4 });
		if (tool === "arrow") Object.assign(node, { name: "Arrow", lineEnd: "arrow" });
		if (tool === "note") {
			// A sticky note: a square card, signed at the bottom, that grows when its text needs more room.
			const side = Math.max(size.x, 80);
			Object.assign(node, {
				name: ed.nextName("Note"),
				width: side,
				height: side,
				minHeight: side,
				fills: [{ type: "solid", color: NOTE_COLOR, opacity: 1, visible: true }],
				cornerRadius: 2,
				clipsContent: false,
				layout: { direction: "vertical", gap: 16, padding: { top: 20, right: 20, bottom: 18, left: 20 }, justify: "space-between", align: "start" },
				sizing: { h: "fixed", v: "hug" },
				effects: [{ type: "drop-shadow", x: 0, y: 8, blur: 24, color: "#000000", opacity: 0.22, visible: true }],
			});
		}
		tx.insert(node, parent.id, tool === "area" ? 0 : undefined);
		if (tool === "note") {
			const text = makeNode("text", { name: "Text", textResize: "height", sizing: { h: "fill", v: "hug" } });
			text.fills = [{ type: "solid", color: NOTE_INK, opacity: 1, visible: true }];
			if (text.textStyle) text.textStyle = { ...text.textStyle, fontSize: 16, lineHeight: 24 };
			tx.insert(text, node.id);
			const author = ed.noteAuthor?.().trim();
			if (author) {
				const by = makeNode("text", { name: "Author", text: author, textResize: "height", sizing: { h: "fill", v: "hug" } });
				by.fills = [{ type: "solid", color: NOTE_INK, opacity: 0.7, visible: true }];
				if (by.textStyle) by.textStyle = { ...by.textStyle, fontSize: 12, lineHeight: 16 };
				tx.insert(by, node.id);
			}
		}
		const p = ed.snapStep ? { x: ed.snapValue(at.x), y: ed.snapValue(at.y) } : at;
		ed.placeAt(tx, node.id, p);
		ed.selection = [node.id];
		ed.emit("selection");
		return node.id;
	}

	private onUp(e: PointerEvent): void {
		const ed = this.editor;
		const d = this.drag;
		this.drag = null;
		ed.activeDrag = null;
		if (!d && (this.flow.up() || this.proto.up())) {
			if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
			this.updateCursor();
			return;
		}
		if (!d && (this.crop.up() || this.gradient.up())) {
			if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
			return;
		}
		if (!d && this.pen.up()) {
			if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
			return;
		}
		if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
		if (!d) return;
		const world = this.world(e);

		switch (d.kind) {
			case "pan":
				break;
			case "marquee":
				ed.marquee = null;
				ed.emit("overlay");
				break;
			case "move":
				if (d.active && d.layoutDrop) {
					const drop = d.layoutDrop;
					this.landing(d.ids, drop.frame, () => {
						ed.transact("Move", (tx) => {
							const oldParents = d.ids.map((id) => ed.doc.must(id).parent as string);
							// Keep the dragged layers in their on-screen order.
							const frame = ed.doc.must(drop.frame);
							const horizontal = frame.layout?.direction === "horizontal";
							const ordered = [...d.ids].sort((a, b) => {
								const ba = ed.doc.worldBounds(a);
								const bb = ed.doc.worldBounds(b);
								return horizontal ? ba.x - bb.x : ba.y - bb.y;
							});
							let index = drop.index;
							for (const id of ordered) {
								if (id === drop.frame || ed.doc.isAncestor(id, drop.frame) || ed.doc.must(id).kit) continue;
								tx.reparent(id, drop.frame, index);
								index = ed.doc.must(drop.frame).children.indexOf(id) + 1;
							}
							ed.refitGroups(tx, oldParents);
						});
						ed.commit();
					});
				} else if (d.active) {
					const drop = this.dropFrame(d, world, unionRects(d.ids.map((id) => ed.doc.worldBounds(id))) as Rect);
					this.landing(d.ids, null, () => {
						ed.transact("Move", (tx) => {
							const oldParents: string[] = [];
							for (const id of d.ids) {
								const n = ed.doc.must(id);
								const parent = ed.doc.must(n.parent as string);
								if (parent.type === "group") continue;
								const target = n.kit ? ed.pageId : (drop?.id ?? ed.pageId);
								if (target !== n.parent && !ed.doc.isAncestor(id, target)) {
									oldParents.push(n.parent as string);
									tx.reparent(id, target);
								}
							}
							ed.refitGroups(tx, [...d.ids, ...oldParents]);
						});
						ed.commit();
					});
				} else if (d.clickTarget && d.wasSelected && (ed.selection.length > 1 || d.insideSelection) && !e.shiftKey) {
					ed.select([d.clickTarget]);
				}
				break;
			case "swap": {
				const swap = ed.swapDrag?.over;
				ed.swapDrag = null;
				if (swap) ed.swapPositions();
				break;
			}
			case "resize":
			case "rotate":
			case "line-end":
				ed.commit();
				break;
			case "create": {
				let id = d.id;
				if (!id) {
					// A click without a drag makes a default-sized layer.
					const size = d.type === "text" ? { x: 1, y: 1 } : d.type === "line" ? { x: 100, y: 0 } : d.tool === "note" ? { x: 240, y: 240 } : d.tool === "area" ? { x: 800, y: 600 } : d.type === "icon" ? { x: 24, y: 24 } : { x: 100, y: 100 };
					id = this.insertNew(d.tool, d.start, size);
					if (d.type === "text") ed.transact("Create", (tx) => ed.fitText(tx, id as string));
				}
				ed.setTool("move");
				const note = d.tool === "note" ? ed.doc.get(id)?.children[0] : undefined;
				if (note) {
					// Type into a new note straight away; an empty one is taken back out.
					ed.transact("Create", (tx) => ed.fitText(tx, note));
					this.text.start(note, true, true, "Type anything");
				} else if (d.type === "text") {
					this.text.start(id, true);
				} else {
					ed.commit();
				}
				break;
			}
		}
		ed.guides = [];
		ed.measures = [];
		this.updateCursor();
		ed.emit("overlay");
	}

	private cancelDrag(): void {
		this.flow.cancel();
		this.gradient.cancel();
		const d = this.drag;
		this.drag = null;
		this.editor.activeDrag = null;
		this.editor.swapDrag = null;
		this.editor.marquee = null;
		if (d && d.kind !== "pan" && d.kind !== "marquee") this.editor.cancel();
		this.editor.emit("overlay");
	}

	/** Forgets a drag in progress without undoing it, so undo can take its change back as one step. */
	releaseDrag(): void {
		if (!this.drag) return;
		this.editor.motion.clear();
		this.drag = null;
		this.editor.activeDrag = null;
		this.editor.swapDrag = null;
		this.editor.marquee = null;
		this.editor.emit("overlay");
	}

	/** Escape during a drag puts everything back. */
	abortDrag(): boolean {
		if (this.flow.cancel()) return true;
		if (!this.drag) return false;
		this.cancelDrag();
		return true;
	}

	// ------------------------------------------------------------ other input

	private onWheel(e: WheelEvent): void {
		e.preventDefault();
		const ed = this.editor;
		const screen = this.screenPoint(e);
		let dx = e.deltaX;
		let dy = e.deltaY;
		if (e.deltaMode === 1) {
			dx *= 16;
			dy *= 16;
		}
		if (e.ctrlKey || e.metaKey) {
			// Pinch gestures arrive as ctrl+wheel with small deltas.
			const factor = Math.exp(-Math.max(-50, Math.min(50, dy)) * 0.01);
			ed.zoomAt(screen, ed.camera.zoom * factor);
		} else {
			if (e.shiftKey && dx === 0) {
				dx = dy;
				dy = 0;
			}
			ed.setCamera({ zoom: ed.camera.zoom, x: ed.camera.x - dx, y: ed.camera.y - dy });
		}
		if (!this.drag) this.updateHover(screen, ed.screenToWorld(screen), e as unknown as PointerEvent);
	}

	private onDoubleClick(e: MouseEvent): void {
		const ed = this.editor;
		const screen = this.screenPoint(e);
		if (this.pen.doubleClick(ed.screenToWorld(screen))) return;
		if (!selects(ed.tool)) return;
		if (ed.frameMarkAt(screen)) return;
		if (this.flow.doubleClick(screen)) return this.updateCursor(screen);
		const label = ed.labelAt(screen);
		if (label) {
			if (ed.allowEdit()) this.host.renameLabel?.(label);
			return;
		}
		const path = ed.hitPath(ed.screenToWorld(screen));
		if (!ed.canEdit) {
			// Going deeper still works where layers can't be changed; editing their contents doesn't.
			const next = ed.inspectMode ? null : ed.drillTarget(path);
			if (next) ed.select([next.id]);
			return;
		}
		if (path[0]?.kit && !e.metaKey) return this.typeInPiece(path, e);
		const single = ed.selectedNodes().length === 1 ? ed.selectedNodes()[0] : null;
		// Double-clicking an image crops it.
		if (single && imageFillOf(single) && path.some((n) => n.id === single.id)) {
			this.crop.start(single.id);
			return;
		}
		if (single && (single.type === "path" || canEditAsPath(single)) && path.some((n) => n.id === single.id)) {
			this.pen.edit(single.id);
			return;
		}
		if (single?.type === "text" && path.some((n) => n.id === single.id)) {
			this.text.start(single.id, false, false);
			return;
		}
		const drill = ed.drillTarget(path);
		if (drill) {
			ed.select([drill.id]);
			if (drill.type === "text" && path[path.length - 1].id === drill.id) this.text.start(drill.id, false, false);
			return;
		}
		const target = ed.resolveTarget(path, false);
		if (target?.type === "text") this.text.start(target.id, false, false);
	}

	/** Double-clicking a flow piece types into it; a connector gets a label to type. */
	private typeInPiece(path: DNode[], e: MouseEvent): void {
		const ed = this.editor;
		e.preventDefault();
		const top = path[0];
		const join = top.join ? top.id : top.kit?.kind === "label" ? top.kit.for : null;
		if (join) return this.typeLabel(join);
		const id = wordsToType(ed, top, path);
		if (!id || this.host.editElsewhere?.(id)) return;
		this.text.start(id, false, false);
	}

	/** Types a connector's label, adding one if it has none. */
	typeLabel(connector: string): void {
		const ed = this.editor;
		const label = labelOf(ed.doc, connector);
		let id = label && partOf(ed.doc, label.id, "label")?.id;
		const fresh = !id;
		if (!id) {
			// One undo step with the typing; left as it is, or emptied, it goes again.
			const tx = ed.begin("Add a label");
			id = setLabel(ed, tx, connector, "Label");
			ed.changed();
		}
		if (id) this.text.start(id, fresh);
	}

	private onContextMenu(e: MouseEvent): void {
		e.preventDefault();
		const ed = this.editor;
		const screen = this.screenPoint(e);
		const label = ed.labelAt(screen);
		const target = label ? ed.doc.must(label) : ed.resolveTarget(ed.hitPath(ed.screenToWorld(screen)), e.metaKey);
		if (target && !ed.selection.includes(target.id)) ed.select([target.id]);
		if (!target && !ed.selection.length) ed.select([]);
		this.host.contextMenu?.(e);
	}

	/** Redraws after zoom or theme changes. */
	refresh(): void {
		this.renderer.schedule();
		this.text.layout();
	}
}
