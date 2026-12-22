import type { Editor } from "../engine/editor";
import { unionRects, type Rect } from "../engine/geometry";

const W = 200;
const H = 132;

/**
 * A small map of the page in a corner: each top-level layer as a block, the
 * view as a box. Click or drag on it to move the view there.
 */
export class Minimap {
	readonly el: HTMLElement;
	private readonly canvas: HTMLCanvasElement;
	private frame = 0;
	private map: { scale: number; ox: number; oy: number; world: Rect } | null = null;
	private readonly off: (() => void)[] = [];

	constructor(stage: HTMLElement, private readonly editor: Editor) {
		this.el = stage.createDiv({ cls: "dc-minimap is-hidden", attr: { "aria-label": "Page map: click to move the view" } });
		this.canvas = this.el.createEl("canvas");
		const dpr = window.devicePixelRatio || 1;
		this.canvas.width = W * dpr;
		this.canvas.height = H * dpr;
		this.canvas.setCssStyles({ width: `${W}px`, height: `${H}px` });
		for (const ev of ["doc", "camera", "page", "selection"] as const) this.off.push(editor.on(ev, () => this.schedule()));
		let dragging = false;
		const go = (e: PointerEvent) => {
			const m = this.map;
			if (!m) return;
			const r = this.canvas.getBoundingClientRect();
			const wx = m.world.x + (e.clientX - r.left - m.ox) / m.scale;
			const wy = m.world.y + (e.clientY - r.top - m.oy) / m.scale;
			const cam = editor.camera;
			const c = editor.visibleCenter();
			editor.setCamera({ zoom: cam.zoom, x: c.x - wx * cam.zoom, y: c.y - wy * cam.zoom });
		};
		this.canvas.addEventListener("pointerdown", (e) => {
			dragging = true;
			this.canvas.setPointerCapture(e.pointerId);
			go(e);
		});
		this.canvas.addEventListener("pointermove", (e) => dragging && go(e));
		this.canvas.addEventListener("pointerup", () => (dragging = false));
	}

	show(visible: boolean): void {
		this.el.toggleClass("is-hidden", !visible);
		if (visible) this.schedule();
	}

	dispose(): void {
		for (const f of this.off) f();
		if (this.frame) window.cancelAnimationFrame(this.frame);
	}

	private schedule(): void {
		if (this.frame || this.el.hasClass("is-hidden")) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			this.draw();
		});
	}

	private draw(): void {
		const ed = this.editor;
		const ctx = this.canvas.getContext("2d");
		if (!ctx) return;
		const dpr = window.devicePixelRatio || 1;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, W, H);
		const tl = ed.screenToWorld({ x: 0, y: 0 });
		const view: Rect = { x: tl.x, y: tl.y, width: ed.viewport.width / ed.camera.zoom, height: ed.viewport.height / ed.camera.zoom };
		const layers = ed.page.children.map((id) => ({ id, r: ed.doc.worldBounds(id) }));
		const content = unionRects(layers.map((l) => l.r));
		const world = unionRects([view, ...(content ? [content] : [])]) ?? view;
		const pad = 8;
		const scale = Math.min((W - pad * 2) / world.width, (H - pad * 2) / world.height);
		const ox = (W - world.width * scale) / 2;
		const oy = (H - world.height * scale) / 2;
		this.map = { scale, ox, oy, world };
		const at = (r: Rect) => ({ x: ox + (r.x - world.x) * scale, y: oy + (r.y - world.y) * scale, w: Math.max(1, r.width * scale), h: Math.max(1, r.height * scale) });
		const style = getComputedStyle(this.el);
		const muted = style.getPropertyValue("--text-faint").trim() || "#888";
		const accent = style.getPropertyValue("--interactive-accent").trim() || "#7c5cff";
		for (const { id, r } of layers) {
			const n = ed.doc.must(id);
			if (!n.visible) continue;
			const b = at(r);
			const fill = n.fills.find((f) => f.visible && f.type === "solid");
			ctx.globalAlpha = 0.9;
			ctx.fillStyle = fill && fill.type === "solid" ? fill.color : muted;
			ctx.fillRect(b.x, b.y, b.w, b.h);
			ctx.globalAlpha = 1;
			if (ed.selection.includes(id)) {
				ctx.strokeStyle = accent;
				ctx.lineWidth = 1.5;
				ctx.strokeRect(b.x, b.y, b.w, b.h);
			}
		}
		const v = at(view);
		ctx.strokeStyle = accent;
		ctx.lineWidth = 1.5;
		ctx.strokeRect(v.x + 0.5, v.y + 0.5, v.w - 1, v.h - 1);
		ctx.fillStyle = accent;
		ctx.globalAlpha = 0.08;
		ctx.fillRect(v.x, v.y, v.w, v.h);
		ctx.globalAlpha = 1;
	}
}
