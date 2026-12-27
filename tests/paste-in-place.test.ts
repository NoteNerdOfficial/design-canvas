import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { defaultLayout } from "../src/engine/layout";
import { importFolderFor } from "../src/engine/capture-files";

const measurer = { measure: (t: string) => t.length * 8 };

function two(size = { width: 300, height: 600 }) {
	const ed = new Editor(emptyFile(), measurer);
	const a = ed.createNode("frame", { x: 100, y: 50, width: 300, height: 600 }).id;
	const b = ed.createNode("frame", { x: 900, y: -200, ...size }).id;
	const one = ed.createNode("rect", { x: 20, y: 30, width: 40, height: 40 }, {}, a).id;
	const other = ed.createNode("rect", { x: 200, y: 500, width: 50, height: 60 }, {}, a).id;
	const at = (id: string) => [ed.doc.must(id).x, ed.doc.must(id).y];
	const paste = (ids: string[], into: string[]) => {
		ed.select(ids);
		const text = ed.copySelection()!;
		ed.select(into);
		ed.paste(text);
		return [...ed.selection];
	};
	// createNode takes world places; these are the frame's own.
	ed.transact("place", (tx) => {
		tx.update(one, { x: 20, y: 30 });
		tx.update(other, { x: 200, y: 500 });
	});
	return { ed, a, b, one, other, at, paste };
}

describe("pasting into another frame", () => {
	it("puts one layer or several where they were in the first", () => {
		const { ed, b, one, other, at, paste } = two();
		const [copy] = paste([one], [b]);
		expect(ed.doc.must(copy).parent).toBe(b);
		expect(at(copy)).toEqual([20, 30]);
		expect(paste([one, other], [b]).map(at)).toEqual([[20, 30], [200, 500]]);
	});

	it("counts from the frame, not the group a layer was in, and keeps its angle", () => {
		const { ed, b, one, other, at, paste } = two();
		ed.select([one, other]);
		ed.groupSelection();
		ed.transact("turn", (tx) => tx.update(one, { rotation: 30 }));
		const world = ed.doc.toLocal(ed.doc.ancestors(one).find((n) => n.type === "frame")!.id, { x: ed.doc.worldMatrix(one)[4], y: ed.doc.worldMatrix(one)[5] });
		const [copy] = paste([one], [b]);
		expect(at(copy)[0]).toBeCloseTo(world.x);
		expect(at(copy)[1]).toBeCloseTo(world.y);
		expect(ed.doc.must(copy).rotation).toBe(30);
	});

	it("keeps the place even when a layer hangs over the edge, but not when nothing would show", () => {
		const { ed, b, one, other, at, paste } = two({ width: 220, height: 520 });
		expect(at(paste([other], [b])[0])).toEqual([200, 500]);
		ed.transact("shrink", (tx) => tx.update(b, { width: 100, height: 100 }));
		expect(at(paste([other], [b])[0])).toEqual([25, 20]);
		// Several keep their arrangement as they move to the middle.
		ed.transact("move", (tx) => tx.update(one, { x: 180, y: 500 }));
		const [p, q] = paste([one, other], [b]).map(at);
		expect([q[0] - p[0], q[1] - p[1]]).toEqual([20, 0]);
	});

	it("pastes beside the copied layer while it is still selected", () => {
		const { ed, a, one, at, paste } = two();
		const [copy] = paste([one], [one]);
		expect(ed.doc.must(copy).parent).toBe(a);
		expect(at(copy)).toEqual([20, 30]);
		const [frame] = paste([a], [a]);
		expect(ed.doc.must(frame).parent).toBe(ed.pageId);
	});

	it("lets auto layout place what is pasted, and keeps the world place on the page", () => {
		const { ed, b, one, at, paste } = two();
		ed.transact("layout", (tx) => tx.update(b, { layout: defaultLayout() }));
		expect(at(paste([one], [b])[0])).toEqual([10, 10]);
		const [copy] = paste([one], []);
		expect(ed.doc.must(copy).parent).toBe(ed.pageId);
		expect(at(copy)).toEqual([120, 80]);
	});

	it("never pastes into an instance", () => {
		const { ed, b, one, other, paste } = two();
		ed.select([b]);
		ed.createComponent();
		const inst = ed.createInstanceOf(b, { x: 2000, y: 0 }, true)!;
		const [copy] = paste([one, other], [inst.id]);
		expect(ed.doc.must(copy).parent).toBe(ed.pageId);
	});
});

describe("painting the selection one colour", () => {
	const color = "#12ab34";
	const make = () => {
		const ed = new Editor(emptyFile(), measurer);
		const add = (type: Parameters<Editor["createNode"]>[0], props = {}) => ed.createNode(type, { x: 0, y: 0, width: 50, height: 50 }, props).id;
		return { ed, add, n: (id: string) => ed.doc.must(id) };
	};
	const solid = { type: "solid" as const, color: "#ffffff", opacity: 0.5, visible: true };
	const stroke = { color: "#000000", opacity: 1, width: 3, visible: true };

	it("changes the top fill, a line's stroke, and an outline's stroke", () => {
		const { ed, add, n } = make();
		const rect = add("rect", { fills: [solid, { ...solid, color: "#111111" }, { ...solid, visible: false }], strokes: [stroke] });
		const line = add("line", { strokes: [stroke] });
		const ring = add("ellipse", { fills: [], strokes: [stroke] });
		ed.select([rect, line, ring]);
		expect(ed.paintSelection(color)).toBe(3);
		expect(n(rect).fills.map((f) => (f as { color: string }).color)).toEqual(["#ffffff", color, "#ffffff"]);
		expect(n(rect).fills[1].opacity).toBe(0.5);
		expect(n(rect).strokes[0].color).toBe("#000000");
		expect(n(line).strokes[0]).toMatchObject({ color, width: 3 });
		expect(n(ring).strokes[0].color).toBe(color);
		ed.undo();
		expect(n(line).strokes[0].color).toBe("#000000");
	});

	it("reaches into groups, lets go of tokens, and leaves pictures and locked layers", () => {
		const { ed, add, n } = make();
		const bound = add("rect", { fills: [solid], bindings: { "fills.0.color": "gone", opacity: "x" } });
		const picture = add("rect", { fills: [{ type: "image", path: "a.png", mode: "fill", opacity: 1, visible: true }] });
		ed.select([bound, picture]);
		ed.groupSelection();
		expect(ed.paintSelection(color)).toBe(1);
		expect(n(bound).bindings).toEqual({ opacity: "x" });
		expect(n(picture).fills[0].type).toBe("image");
		const locked = add("rect", { fills: [solid], locked: true });
		ed.select([locked]);
		expect(ed.paintSelection(color)).toBe(0);
	});
});

describe("the import folder", () => {
	it("is one for each design, beside it, unless set otherwise", () => {
		expect(importFolderFor("", "Designs/App.design")).toBe("Designs/assets/App");
		expect(importFolderFor("/Files/{{design}}", "Designs/App.design")).toBe("Files/App");
		expect(() => importFolderFor("../../x", "Designs/App.design")).toThrow(/import folder/);
	});
});
