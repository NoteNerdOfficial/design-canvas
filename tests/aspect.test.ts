import { describe, expect, it } from "vitest";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { defaultLayout } from "../src/engine/layout";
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

	it("bring the other side along when a side fills its parent", () => {
		const { ed, id, size } = setup(200, 100);
		const f = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 600 }, { layout: { ...defaultLayout(), direction: "vertical" }, sizing: { h: "fixed", v: "fixed" } });
		ed.transact("in", (tx) => {
			tx.reparent(id, f.id, 0);
			tx.update(id, { lockAspect: true, sizing: { h: "fill", v: "fixed" } });
		});
		// Inside padding of 10.
		expect(size()).toEqual([280, 140]);
		ed.resizeTo([f.id], 500, null);
		expect(size()).toEqual([480, 240]);
		// A typed size is its own from then on.
		ed.resizeTo([id], 150, null);
		expect(size()).toEqual([150, 75]);
	});

	it("hold when constraints stretch a side", () => {
		const { ed, id, size } = setup(200, 100);
		const f = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 300 });
		ed.transact("in", (tx) => {
			tx.reparent(id, f.id, 0);
			tx.update(id, { x: 50, y: 0, lockAspect: true, constraints: { h: "left-right", v: "top" } });
		});
		ed.resizeTo([f.id], 500, null);
		expect(size()).toEqual([400, 200]);
	});
});

describe("a group's typed size", () => {
	const group = () => {
		const { ed, id } = setup(100, 100);
		const b = ed.createNode("rect", { x: 100, y: 0, width: 100, height: 100 });
		ed.select([id, b.id]);
		ed.groupSelection();
		const g = ed.topSelection()[0];
		return { ed, g, b: b.id, size: () => [ed.doc.must(g).width, ed.doc.must(g).height] };
	};

	it("stretches what is inside", () => {
		const { ed, g, b, size } = group();
		ed.resizeTo([g], 400, null);
		expect(size()).toEqual([400, 100]);
		expect(ed.doc.must(b)).toMatchObject({ x: 200, width: 200, height: 100 });
	});

	it("keeps its proportions when they are locked", () => {
		const { ed, g, size } = group();
		ed.setAspectLock([g], true);
		ed.resizeTo([g], 400, null);
		expect(size()).toEqual([400, 200]);
	});
});
