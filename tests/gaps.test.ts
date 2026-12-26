import { describe, expect, it } from "vitest";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";

function setup(boxes: [number, number, number, number][]) {
	const ed = new Editor(emptyFile(), { measure: (t: string) => t.length * 10 });
	const ids = boxes.map(([x, y, width, height]) => {
		const n = makeNode("rect", { x, y, width, height });
		ed.transact("make", (tx) => tx.insert(n, ed.pageId));
		return n.id;
	});
	ed.select(ids);
	return { ed, at: () => ids.map((id) => [ed.doc.must(id).x, ed.doc.must(id).y]) };
}

describe("spacing between selected layers", () => {
	it("moves a row apart from its first layer, as one step to undo", () => {
		const { ed, at } = setup([[200, 5, 50, 40], [0, 0, 100, 50], [300, 0, 20, 50]]);
		expect(ed.selectionGaps()).toEqual({ x: null });
		ed.setSelectionGap("x", 40);
		expect(at()).toEqual([[140, 5], [0, 0], [230, 0]]);
		expect(ed.selectionGaps()).toEqual({ x: 40 });
		ed.undo();
		expect(at()).toEqual([[200, 5], [0, 0], [300, 0]]);
	});

	it("goes down a column, and stays the same way round when layers overlap", () => {
		const { ed, at } = setup([[0, 0, 100, 50], [0, 60, 100, 50]]);
		expect(ed.selectionGaps()).toEqual({ y: 10 });
		ed.setSelectionGap("y", -10);
		expect(at()[1]).toEqual([0, 40]);
		expect(ed.selectionGaps()).toEqual({ y: -10 });
	});

	it("keeps the columns and rows of a grid together", () => {
		const { ed, at } = setup([[0, 0, 100, 50], [120, 0, 80, 50], [0, 70, 90, 50], [120, 70, 100, 50]]);
		expect(ed.selectionGaps()).toEqual({ x: 20, y: 20 });
		ed.setSelectionGap("x", 40);
		expect(at()).toEqual([[0, 0], [140, 0], [0, 70], [140, 70]]);
	});

	it("is not offered for layers that auto layout places, or for one", () => {
		const { ed } = setup([[0, 0, 100, 50], [120, 0, 80, 50]]);
		ed.addAutoLayout();
		expect(ed.selectionGaps()).toEqual({});
		ed.select(ed.selectedNodes()[0].children);
		expect(ed.selectionGaps()).toEqual({});
	});
});
