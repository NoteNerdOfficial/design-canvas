import type { Editor } from "../engine/editor";

/**
 * The transparent layer over the canvas while clicks leave comments or
 * requests still lets the canvas be moved around: scrolling, zooming,
 * dragging with Space or the middle button, and right-clicking.
 */
export function passThrough(surface: HTMLElement, canvas: HTMLElement, editor: Editor): void {
	surface.addEventListener(
		"wheel",
		(e) => {
			canvas.dispatchEvent(new WheelEvent("wheel", e));
			e.preventDefault();
		},
		{ passive: false },
	);
	surface.addEventListener("contextmenu", (e) => {
		e.preventDefault();
		canvas.dispatchEvent(new MouseEvent("contextmenu", e));
	});
	// In the capture phase, so a drag that pans never also leaves a pin.
	surface.addEventListener(
		"pointerdown",
		(down) => {
			if (down.button !== 1 && !(down.button === 0 && editor.spacePan)) return;
			down.preventDefault();
			down.stopImmediatePropagation();
			const from = { ...editor.camera };
			surface.setPointerCapture(down.pointerId);
			const move = (e: PointerEvent) => editor.setCamera({ zoom: from.zoom, x: from.x + e.clientX - down.clientX, y: from.y + e.clientY - down.clientY });
			const up = () => {
				surface.removeEventListener("pointermove", move);
				surface.removeEventListener("pointerup", up);
				surface.removeEventListener("pointercancel", up);
			};
			surface.addEventListener("pointermove", move);
			surface.addEventListener("pointerup", up);
			surface.addEventListener("pointercancel", up);
		},
		{ capture: true },
	);
}
