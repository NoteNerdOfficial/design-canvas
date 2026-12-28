import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportBounds } from "../src/engine/export";
import { FrameCache } from "../src/engine/frame-cache";
import { inkBounds } from "../src/engine/ink";
import type { DNode, Stroke } from "../src/engine/types";

const stroke = (over: Partial<Stroke>): Stroke => ({ color: "#000000", opacity: 1, width: 20, visible: true, align: "outside", ...over });

/** A 200 by 200 frame whose child fills it, with a stroke on the child. */
function setup(s: Partial<Stroke>, frame: Partial<DNode> = {}) {
	const ed = new Editor(emptyFile(), { measure: () => 10 });
	const f = ed.createNode("frame", { x: 100, y: 100, width: 200, height: 200 }, { clipsContent: false, ...frame });
	const c = ed.createNode("rect", { x: 100, y: 100, width: 200, height: 200 }, { strokes: [stroke(s)] }, f.id);
	return { ed, f, c };
}
const past = (r: { x: number; width: number }) => [100 - r.x, r.x + r.width - 300];

describe("how far a layer's ink reaches", () => {
	it("counts strokes on layers inside a frame that doesn't clip", () => {
		const reach = (s: Partial<Stroke>, frame?: Partial<DNode>) => {
			const { ed, f } = setup(s, frame);
			return past(inkBounds(ed.doc, f.id));
		};
		expect(reach({})).toEqual([20, 20]);
		expect(reach({ align: "center" })).toEqual([10, 10]);
		expect(reach({ align: "inside" })).toEqual([0, 0]);
		expect(reach({ visible: false })).toEqual([0, 0]);
		expect(reach({}, { clipsContent: true })).toEqual([0, 0]);
		// The frame's own stroke is drawn past its edge whether it clips or not.
		expect(reach({ align: "inside" }, { clipsContent: true, strokes: [stroke({})] })).toEqual([20, 20]);
	});

	it("gives the canvas's picture of a frame, and exports, room for them", () => {
		const { ed, f } = setup({});
		expect(past(exportBounds(ed.doc, [f.id]))).toEqual([20, 20]);
		const [left, right] = past(new FrameCache().bounds(ed.doc, ed.doc.must(f.id)));
		expect(left).toBeGreaterThanOrEqual(20);
		expect(right).toBeGreaterThanOrEqual(20);
	});

	it("leaves out strokes a mask cuts away", () => {
		const { ed, f, c } = setup({});
		const mask = ed.createNode("rect", { x: 100, y: 100, width: 50, height: 50 }, { isMask: true }, f.id);
		ed.transact("order", (tx) => tx.update(f.id, { children: [mask.id, c.id] }));
		expect(past(inkBounds(ed.doc, f.id))).toEqual([0, 0]);
	});

	it("reaches to the tip of a sharp corner", () => {
		const ed = new Editor(emptyFile(), { measure: () => 10 });
		// Equal sides, so a corner sticks out twice as far as the stroke is wide.
		const t = ed.createNode("polygon", { x: 0, y: 0, width: 200, height: 173.205 }, { pointCount: 3, strokes: [stroke({ join: "miter" })] });
		expect(inkBounds(ed.doc, t.id).y).toBeCloseTo(-40, 0);
		ed.updateNodes([t.id], (n) => (n.strokes[0].join = "round"));
		expect(inkBounds(ed.doc, t.id).y).toBeCloseTo(-20, 0);
	});
});
