import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";
import { ViewerInput } from "../src/engine/viewer-input";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

/** Enough of a canvas for the viewer: listeners and a bounding box at the origin. */
class StubCanvas {
	handlers = new Map<string, ((e: unknown) => void)[]>();
	addEventListener(type: string, fn: (e: unknown) => void) {
		this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
	}
	removeEventListener() {}
	setPointerCapture() {}
	getBoundingClientRect() {
		return { left: 0, top: 0, width: 800, height: 600 };
	}
	fire(type: string, e: Record<string, unknown>) {
		for (const fn of this.handlers.get(type) ?? []) fn({ preventDefault() {}, button: 0, ...e });
	}
}

function setup() {
	const ed = new Editor(emptyFile(), measurer);
	ed.viewport = { width: 800, height: 600 };
	const r = applyAgentOps(ed, [
		{ op: "create", type: "frame", ref: "f", props: { name: "Screen", x: 0, y: 0, width: 400, height: 300, fill: "#ffffff" } },
		{ op: "create", type: "rect", parent: "$f", props: { name: "Card", x: 20, y: 20, width: 100, height: 100, fill: "#cccccc", link: "[[Notes/Card spec]]" } },
		{ op: "create", type: "frame", ref: "g", props: { name: "Other", x: 1000, y: 0, width: 400, height: 300, fill: "#ffffff" } },
	]);
	ed.setCamera({ x: 0, y: 0, zoom: 1 });
	const canvas = new StubCanvas();
	const opened: string[] = [];
	const input = new ViewerInput(canvas as unknown as HTMLCanvasElement, ed, { openLink: (l) => opened.push(l) });
	return { ed, canvas, opened, input, frame: r.created.f };
}

const at = (id: number, x: number, y: number, t: number) => ({ pointerId: id, clientX: x, clientY: y, timeStamp: t });

describe("viewer input", () => {
	it("pans with one finger", () => {
		const { ed, canvas } = setup();
		canvas.fire("pointerdown", at(1, 500, 500, 0));
		canvas.fire("pointermove", at(1, 540, 470, 16));
		canvas.fire("pointermove", at(1, 600, 450, 32));
		// The finger rests before lifting, so there is no flick.
		canvas.fire("pointerup", at(1, 600, 450, 400));
		expect(ed.camera).toEqual({ x: 100, y: -50, zoom: 1 });
	});

	it("pinches to zoom around the fingers", () => {
		const { ed, canvas } = setup();
		canvas.fire("pointerdown", at(1, 300, 300, 0));
		canvas.fire("pointerdown", at(2, 400, 300, 0));
		canvas.fire("pointermove", at(2, 500, 300, 16));
		// The fingers moved apart to twice the distance: zoom 2 around (350, 300), then follow the midpoint to (400, 300).
		expect(ed.camera.zoom).toBeCloseTo(2);
		const world = ed.screenToWorld({ x: 400, y: 300 });
		expect(world.x).toBeCloseTo(350);
		expect(world.y).toBeCloseTo(300);
		canvas.fire("pointerup", at(2, 500, 300, 400));
		canvas.fire("pointerup", at(1, 300, 300, 400));
	});

	it("opens a linked layer's link on tap", () => {
		const { canvas, opened } = setup();
		canvas.fire("pointerdown", at(1, 60, 60, 0));
		canvas.fire("pointerup", at(1, 61, 60, 100));
		canvas.fire("pointerdown", at(1, 300, 250, 2000));
		canvas.fire("pointerup", at(1, 300, 250, 2100));
		expect(opened).toEqual(["[[Notes/Card spec]]"]);
	});

	it("double tap zooms to the frame, then out to everything", () => {
		const { ed, canvas } = setup();
		const tap = (t: number) => {
			canvas.fire("pointerdown", at(1, 300, 250, t));
			canvas.fire("pointerup", at(1, 300, 250, t + 50));
		};
		tap(0);
		tap(150);
		// The 400 × 300 frame fills the 800 × 600 view, less 24 px of padding.
		expect(ed.camera.zoom).toBeCloseTo((600 - 48) / 300);
		const z = ed.camera.zoom;
		const s = ed.worldToScreen({ x: 200, y: 150 });
		canvas.fire("pointerdown", at(1, s.x, s.y, 1000));
		canvas.fire("pointerup", at(1, s.x, s.y, 1050));
		canvas.fire("pointerdown", at(1, s.x, s.y, 1150));
		canvas.fire("pointerup", at(1, s.x, s.y, 1200));
		expect(ed.camera.zoom).toBeLessThan(z);
	});
});
