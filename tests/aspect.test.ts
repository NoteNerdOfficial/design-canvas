import { describe, expect, it } from "vitest";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import type { DNode } from "../src/engine/types";

function setup(width: number, height: number, type: DNode["type"] = "rect") {
	const ed = new Editor(emptyFile(), { measure: (t: string) => t.length * 10 });
	const n = makeNode(type, { width, height, ...(type === "text" ? { text: "Words" } : {}) });
	ed.transact("make", (tx) => tx.insert(n, ed.pageId));
	ed.select([n.id]);
	const size = () => [ed.doc.must(n.id).width, ed.doc.must(n.id).height];
	return { ed, id: n.id, size };
}

describe("locked proportions", () => {
	it("change the other side with the one that is typed", () => {
		const { ed, id, size } = setup(200, 100);
		ed.setAspectLock([id], true);
		ed.resizeTo([id], 300, null);
		expect(size()).toEqual([300, 150]);
		ed.resizeTo([id], null, 50);
		expect(size()).toEqual([100, 50]);
		// Both given is a size of its own.
		ed.resizeTo([id], 80, 80);
		expect(size()).toEqual([80, 80]);
	});

	it("survive going down to a tiny size and back", () => {
		const { ed, id, size } = setup(400, 10);
		ed.setAspectLock([id], true);
		ed.resizeTo([id], 1, null);
		expect(size()).toEqual([40, 1]);
		ed.resizeTo([id], 400, null);
		expect(size()).toEqual([400, 10]);
	});

	it("are let go of again, and don't apply to text", () => {
		const { ed, id, size } = setup(200, 100);
		ed.setAspectLock([id], true);
		ed.setAspectLock([id], false);
		expect(ed.doc.must(id).lockAspect).toBeUndefined();
		ed.resizeTo([id], 300, null);
		expect(size()).toEqual([300, 100]);
		const text = setup(200, 100, "text");
		text.ed.setAspectLock([text.id], true);
		expect(text.ed.doc.must(text.id).lockAspect).toBeUndefined();
	});
});
