import { setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { topFrameOf } from "../engine/prototype";

/**
 * Where the boxes for requests, comments and threads sit over the canvas:
 * beside their pin, clear of the frame it is in when there is room, or
 * wherever they were dragged to.
 */

/** Room kept at the top and bottom for the mode switch and the toolbar. */
const BAR = 64;

/** How far right a box can go: the right panel covers the canvas's edge. */
export function rightLimit(stage: HTMLElement): number {
	return stage.clientWidth - 8 - (parseFloat(getComputedStyle(stage).getPropertyValue("--dc-inset-right")) || 0);
}

/** Edges on screen, in the stage's own coordinates. */
export interface Sides {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** The sides on screen of the top-level frame a layer is in, which a box for writing keeps clear of. */
export function frameSides(editor: Editor, layerId: string | undefined): Sides | undefined {
	const frame = layerId && editor.doc.get(layerId) ? (topFrameOf(editor.doc, layerId) ?? layerId) : null;
	if (!frame) return undefined;
	const b = editor.doc.worldBounds(frame);
	const from = editor.worldToScreen({ x: b.x, y: b.y });
	const to = editor.worldToScreen({ x: b.x + b.width, y: b.y + b.height });
	return { left: from.x, right: to.x, top: from.y, bottom: to.y };
}

/**
 * Puts a box beside a pin, on its right when there is room. Comments and
 * requests share it, so switching between them doesn't move the box. With
 * `clear`, it goes past one of those sides where it fits (right, left,
 * below, then above), so what is between them can still be clicked.
 */
export function placeBeside(stage: HTMLElement, pop: HTMLElement, at: { x: number; y: number }, clear?: Sides): void {
	const h = pop.offsetHeight;
	const w = pop.offsetWidth;
	const lowest = Math.max(8, stage.clientHeight - h - 8);
	if (pop.dataset.moved !== undefined) {
		// Left where it was dragged, unless it has grown past the bottom.
		if (pop.offsetTop > lowest) pop.setCssStyles({ top: `${Math.round(lowest)}px` });
		return;
	}
	const right = rightLimit(stage);
	const left = 8 + (parseFloat(getComputedStyle(stage).getPropertyValue("--dc-inset-left")) || 0);
	let x = at.x + 28 + w <= right ? at.x + 28 : Math.max(8, at.x - 12 - w);
	let y = Math.max(8, Math.min(at.y - 24, lowest));
	if (clear) {
		const after = Math.max(at.x + 28, clear.right + 16);
		const before = Math.min(at.x - 12, clear.left - 16) - w;
		if (after + w <= right) x = after;
		else if (before >= left) x = before;
		else if (left + w <= right) {
			// The toolbar and the mode switch take the bottom and the top.
			const below = clear.bottom + 16;
			const above = clear.top - 32 - h;
			const fits = below + h <= stage.clientHeight - BAR ? below : above >= BAR ? above : null;
			if (fits !== null) {
				y = fits;
				x = Math.max(left, Math.min(at.x - w / 2, right - w));
			}
		}
	}
	pop.setCssStyles({ left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
}

/** The bar across the top of a box: what the box is, then its buttons. */
export function titleBar(pop: HTMLElement, icon: string, title: string, of = ""): HTMLElement {
	const bar = pop.createDiv({ cls: "dc-ask-title" });
	setIcon(bar.createSpan({ cls: "dc-ask-title-icon" }), icon);
	const name = bar.createDiv({ cls: "dc-ask-title-text", text: title, attr: { role: "heading", "aria-level": "2" } });
	if (of) name.createSpan({ cls: "dc-ask-title-of", text: of });
	return bar;
}

/** Lets a box be dragged by its edges and its head, to get at what is under it. */
export function draggable(stage: HTMLElement, pop: HTMLElement): void {
	pop.createDiv({ cls: "dc-ask-grip", attr: { "aria-hidden": "true" } });
	pop.addEventListener("pointerdown", (down) => {
		if (down.button !== 0 || (down.target as HTMLElement).closest("button, input, a, .dc-mention, .dc-ask-field, .dc-co-thread, .dc-co-unsent")) return;
		down.preventDefault();
		const from = { x: pop.offsetLeft - down.clientX, y: pop.offsetTop - down.clientY };
		pop.setPointerCapture(down.pointerId);
		const move = (e: PointerEvent) => {
			pop.dataset.moved = "";
			const x = Math.max(8, Math.min(from.x + e.clientX, stage.clientWidth - pop.offsetWidth - 8));
			const y = Math.max(8, Math.min(from.y + e.clientY, stage.clientHeight - pop.offsetHeight - 8));
			pop.setCssStyles({ left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
		};
		const up = () => {
			pop.removeEventListener("pointermove", move);
			pop.removeEventListener("pointerup", up);
			pop.removeEventListener("pointercancel", up);
		};
		pop.addEventListener("pointermove", move);
		pop.addEventListener("pointerup", up);
		pop.addEventListener("pointercancel", up);
	});
}
