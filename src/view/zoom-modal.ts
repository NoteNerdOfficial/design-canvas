import { App, Component, Modal } from "obsidian";
import { Doc } from "../engine/document";
import { exportBounds } from "../engine/export";
import { maxZoom } from "../engine/zoom";
import { ZoomSurface, barButton } from "./zoom-surface";

export type DrawDesign = (canvas: HTMLCanvasElement, scale: number, x: number, y: number) => void;

/** A design over the whole window, to zoom and pan with nothing else in the way. */
export class ZoomModal extends Modal {
	private readonly parts = new Component();

	constructor(
		app: App,
		private readonly design: Doc,
		private readonly ids: string[],
		/** Draws the design with its top left at (x, y), in CSS pixels. */
		private readonly drawDesign: DrawDesign,
	) {
		super(app);
	}

	onOpen(): void {
		this.containerEl.addClass("dc-zoom-modal");
		this.modalEl.empty();
		this.modalEl.addClass("dc-zoom");
		const stage = this.modalEl.createDiv({ cls: "dc-zoom-stage" });
		const canvas = stage.createEl("canvas");
		const b = exportBounds(this.design, this.ids);
		const fit = () => Math.max(0.001, Math.min((stage.clientWidth - 64) / b.width, (stage.clientHeight - 64) / b.height, 2));

		const draw = () => {
			const w = stage.clientWidth;
			const h = stage.clientHeight;
			if (!w || !h) return;
			const dpr = stage.win.devicePixelRatio || 1;
			canvas.width = Math.round(w * dpr);
			canvas.height = Math.round(h * dpr);
			canvas.setCssStyles({ width: `${w}px`, height: `${h}px` });
			const f = fit();
			const v = surface.view;
			this.drawDesign(canvas, f * v.s, v.x + ((w - b.width * f) / 2) * v.s, v.y + ((h - b.height * f) / 2) * v.s);
			surface.drawn();
		};
		const surface = this.parts.addChild(new ZoomSurface({ stage, canvas, fullScreen: true, max: () => maxZoom(fit()), draw }));
		this.parts.load();

		const bar = this.modalEl.createDiv({ cls: "dc-embed-tools" });
		barButton(bar, "plus", "Zoom in (+)", () => surface.in());
		barButton(bar, "minus", "Zoom out (-)", () => surface.out());
		barButton(bar, "rotate-ccw", "Reset zoom (0)", () => surface.reset());
		barButton(bar, "x", "Close (Esc)", () => this.close());

		const key = (k: string, run: () => void) => {
			for (const mods of [[], ["Shift" as const]]) this.scope.register(mods, k, () => (run(), false));
		};
		key("+", () => surface.in());
		key("=", () => surface.in());
		key("-", () => surface.out());
		key("_", () => surface.out());
		key("0", () => surface.reset());

		const observer = new ResizeObserver(() => {
			surface.forget();
			draw();
		});
		observer.observe(stage);
		this.parts.register(() => observer.disconnect());
	}

	onClose(): void {
		this.parts.unload();
		this.contentEl.empty();
	}
}
