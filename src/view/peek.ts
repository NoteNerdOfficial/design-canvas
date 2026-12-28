import type { Doc } from "../engine/document";
import { drawThumbnail, exportBounds } from "../engine/export";
import type { ImageSource } from "../engine/images";
import type { ShaderSource } from "../engine/shader";
import type { TextMeasurer } from "../engine/text";
import { fitBackdrop } from "./thumb-contrast";

/** The most room a larger picture takes. */
const PEEK = { width: 320, height: 240 };

/** What layers are drawn with. */
export interface PeekSource {
	doc: Doc;
	ids: string[];
	measurer: TextMeasurer;
	images: ImageSource | null;
	shaders?: ShaderSource | null;
}

/**
 * A larger look at something in the left panel, beside the panel while the
 * pointer rests on it: a component, a type style, a piece of the kit.
 */
export class HoverPeek {
	private el: HTMLElement | null = null;
	private timer = 0;

	constructor(private readonly host: HTMLElement, private readonly place: "beside" | "above" = "beside") {}

	/** Shows a preview while the pointer rests on something, or the keyboard is on it. */
	on(el: HTMLElement, show: () => void): void {
		const win = el.win;
		el.addEventListener("mouseenter", () => {
			win.clearTimeout(this.timer);
			this.timer = win.setTimeout(show, this.el ? 0 : 350);
		});
		el.addEventListener("mouseleave", () => {
			win.clearTimeout(this.timer);
			this.timer = win.setTimeout(() => this.hide(), 80);
		});
		el.addEventListener("focus", () => {
			if (el.matches(":focus-visible")) show();
		});
		el.addEventListener("blur", () => this.hide());
	}

	/** Opens a preview beside the panel, level with what it is of. */
	show(anchor: HTMLElement, build: (peek: HTMLElement) => void, cls = ""): void {
		if (!anchor.isConnected) return;
		this.el?.remove();
		const peek = anchor.doc.body.createDiv({ cls: `dc-asset-peek ${cls}`.trim(), attr: { "aria-hidden": "true" } });
		this.el = peek;
		build(peek);
		// Kept inside the window.
		const panel = (this.host.closest(".dc-float") ?? this.host).getBoundingClientRect();
		const r = anchor.getBoundingClientRect();
		const box = peek.getBoundingClientRect();
		const win = anchor.doc.win;
		if (this.place === "above") {
			const over = this.host.getBoundingClientRect();
			const y = over.top - box.height - 10;
			peek.setCssStyles({ left: `${Math.min(Math.max(8, r.left + r.width / 2 - box.width / 2), win.innerWidth - box.width - 8)}px`, top: `${y > 8 ? y : Math.min(over.bottom + 10, win.innerHeight - box.height - 8)}px` });
			return;
		}
		const room = win.innerWidth - panel.right - 12;
		const left = room >= box.width ? panel.right + 10 : Math.max(8, panel.left - box.width - 10);
		const top = Math.min(Math.max(8, r.top + r.height / 2 - box.height / 2), win.innerHeight - box.height - 8);
		peek.setCssStyles({ left: `${left}px`, top: `${top}px` });
	}

	hide(): void {
		this.host.win.clearTimeout(this.timer);
		this.el?.remove();
		this.el = null;
	}
}

/** Layers drawn as large as the preview has room for, with a name and a detail under them. */
export function peekPicture(peek: HTMLElement, from: PeekSource, name: string, detail?: string): void {
	const b = exportBounds(from.doc, from.ids);
	const scale = Math.min(PEEK.width / Math.max(1, b.width), PEEK.height / Math.max(1, b.height), 2);
	const w = Math.max(120, Math.round(b.width * scale) + 24);
	const h = Math.max(60, Math.round(b.height * scale) + 24);
	const canvas = peek.createEl("canvas", { cls: "dc-asset-peek-canvas" });
	// As wide as the words under it need, with the picture in the middle.
	canvas.setCssStyles({ minWidth: `${w}px`, height: `${h}px` });
	const dpr = window.devicePixelRatio || 1;
	canvas.width = Math.round(w * dpr);
	canvas.height = Math.round(h * dpr);
	drawThumbnail(canvas, from.doc, from.ids, from.measurer, from.images, 12 * dpr, from.shaders ?? null);
	fitBackdrop(canvas);
	const meta = peek.createDiv({ cls: "dc-asset-peek-meta" });
	meta.createSpan({ cls: "dc-asset-peek-name", text: name });
	meta.createSpan({ cls: "dc-asset-peek-size", text: detail ?? `${Math.round(b.width)} × ${Math.round(b.height)}` });
}
