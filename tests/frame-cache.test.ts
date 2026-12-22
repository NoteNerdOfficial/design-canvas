import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { FrameCache, zoomStep } from "../src/engine/frame-cache";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

/** A canvas that accepts every drawing call and counts how many were made. */
let made = 0;
class StubCanvas {
	constructor(public width: number, public height: number) {
		made++;
	}
	getContext(): unknown {
		return new Proxy({}, { get: (_, k) => (k === "measureText" ? () => ({ width: 10 }) : () => undefined), set: () => true });
	}
}
(globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = StubCanvas;

function setup() {
	const ed = new Editor(emptyFile(), measurer);
	const frame = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 });
	const kids = [1, 2, 3, 4].map((i) => ed.createNode("rect", { x: i * 10, y: 10, width: 20, height: 20 }, {}, frame.id));
	const cache = new FrameCache();
	const target = { drawImage: () => undefined } as unknown as CanvasRenderingContext2D;
	const draw = () => {
		if (ed.doc.dirty.size) cache.invalidate(ed.doc, ed.doc.dirty);
		ed.doc.dirty.clear();
		return cache.draw(target, ed.doc, ed.doc.must(frame.id), 1, { measurer, scale: 1 }, true);
	};
	return { ed, frame, kids, cache, draw };
}

describe("frame cache", () => {
	it("rounds zoom up to steps a factor of √2 apart", () => {
		expect(zoomStep(1)).toBe(1);
		expect(zoomStep(1.2)).toBeCloseTo(Math.SQRT2);
		expect(zoomStep(0.3)).toBeCloseTo(0.3536, 3);
	});

	it("reuses a frame's bitmap until something inside it changes", () => {
		const { ed, frame, kids, cache, draw } = setup();
		expect(cache.cacheable(ed.doc, ed.doc.must(frame.id))).toBe(true);
		made = 0;
		expect(draw()).toBe("cached");
		draw();
		expect(made).toBe(1);
		// Moving the frame keeps the bitmap.
		ed.transact("move", (tx) => tx.update(frame.id, { x: 500 }));
		draw();
		expect(made).toBe(1);
		// A change to a child, even one that leaves the frame itself as it was, draws it again.
		ed.transact("recolour", (tx) => tx.update(kids[2].id, { fills: [{ type: "solid", color: "#ff0000", opacity: 1, visible: true }] }));
		draw();
		expect(made).toBe(2);
		// Undo counts as a change too.
		ed.undo();
		draw();
		expect(made).toBe(3);
		// So does a change to the frame's own look.
		ed.transact("radius", (tx) => tx.update(frame.id, { cornerRadius: 12 }));
		draw();
		expect(made).toBe(4);
	});
});
