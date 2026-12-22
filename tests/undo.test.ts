import { describe, expect, it } from "vitest";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

function setup() {
	const ed = new Editor(emptyFile(), measurer);
	const r = makeNode("rect", { name: "Box", x: 10 });
	ed.transact("Add", (tx) => tx.insert(r, ed.pageId));
	return { ed, id: r.id };
}

describe("undo", () => {
	it("takes back an edit left open by a drag that never ended", () => {
		const { ed, id } = setup();
		const tx = ed.begin("Move");
		tx.update(id, { x: 200 });
		// No commit: the release was lost.
		ed.undo();
		expect(ed.doc.must(id).x).toBe(10);
		ed.redo();
		expect(ed.doc.must(id).x).toBe(200);
		ed.undo();
		ed.undo();
		expect(ed.doc.get(id)).toBeUndefined();
	});

	it("still undoes ordinary steps one at a time", () => {
		const { ed, id } = setup();
		ed.updateNodes([id], (n) => (n.x = 50), undefined, "A");
		ed.updateNodes([id], (n) => (n.x = 90), undefined, "B");
		ed.undo();
		expect(ed.doc.must(id).x).toBe(50);
		ed.undo();
		expect(ed.doc.must(id).x).toBe(10);
	});
});
