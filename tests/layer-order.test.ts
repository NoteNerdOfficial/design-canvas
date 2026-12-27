import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { defaultLayout, listedChildren } from "../src/engine/layout";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

function frameWithThree(auto: boolean): { ed: Editor; frame: string; ids: string[] } {
	const ed = new Editor(emptyFile(), measurer);
	const frame = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 300 }).id;
	const ids = [0, 1, 2].map((i) => ed.createNode("rect", { x: 10, y: 10 + i * 60, width: 50, height: 50 }).id);
	ed.moveInTree(ids, frame, 0);
	if (auto) ed.transact("Layout", (tx) => tx.update(frame, { layout: defaultLayout() }));
	return { ed, frame, ids };
}

describe("order of the layers panel", () => {
	it("lists the front layer first in a plain frame", () => {
		const { ed, frame, ids } = frameWithThree(false);
		expect(listedChildren(ed.doc.must(frame))).toEqual([...ids].reverse());
		expect(ed.doc.must(frame).children).toEqual(ids);
	});

	it("lists auto layout in the order it flows", () => {
		const { ed, frame, ids } = frameWithThree(true);
		expect(listedChildren(ed.doc.must(frame))).toEqual(ids);
	});

	it("steps through siblings in the listed order", () => {
		for (const auto of [false, true]) {
			const { ed, frame } = frameWithThree(auto);
			const listed = listedChildren(ed.doc.must(frame));
			ed.select([listed[0]]);
			ed.selectSibling(1);
			expect(ed.selection).toEqual([listed[1]]);
			ed.selectSibling(-1);
			ed.selectSibling(-1);
			expect(ed.selection).toEqual([listed[2]]);
		}
	});
});
