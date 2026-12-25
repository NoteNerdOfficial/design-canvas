import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { swapHandleAt, swapHandles } from "../src/engine/swap";
import type { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

function setup() {
	const ed = new Editor(emptyFile(), measurer);
	const home = ed.createNode("frame", { x: 0, y: 0, width: 400, height: 400 }, { name: "Home" });
	const box = (name: string, x: number, y: number, w: number, h: number, parent = home.id) => ed.createNode("rect", { x, y, width: w, height: h }, { name }, parent);
	const at = (id: string) => {
		const b = ed.doc.worldBounds(id);
		return [b.x, b.y];
	};
	const swap = (...ids: string[]) => {
		ed.select(ids);
		ed.swapPositions();
	};
	return { ed, home, box, at, swap };
}

describe("swapping two layers", () => {
	it("keeps the space and gap of two side by side, and their lined-up tops", () => {
		const { ed, box, at, swap } = setup();
		const a = box("A", 20, 50, 40, 40);
		const b = box("B", 80, 50, 100, 80);
		swap(a.id, b.id);
		expect([at(a.id), at(b.id)]).toEqual([[140, 50], [20, 50]]);
		swap(a.id, b.id);
		expect([at(a.id), at(b.id)]).toEqual([[20, 50], [80, 50]]);
		ed.undo();
		expect(at(a.id)).toEqual([140, 50]);
	});

	it("keeps lined-up centres, and swaps both ways when apart diagonally", () => {
		const { box, at, swap } = setup();
		const a = box("A", 20, 40, 40, 20);
		const b = box("B", 80, 30, 40, 40);
		swap(a.id, b.id);
		expect([at(a.id), at(b.id)]).toEqual([[80, 40], [20, 30]]);
		const c = box("C", 0, 200, 50, 50);
		const d = box("D", 200, 300, 50, 50);
		swap(c.id, d.id);
		expect([at(c.id), at(d.id)]).toEqual([[200, 300], [0, 200]]);
	});

	it("trades order in auto layout", () => {
		const { ed, home, box, swap } = setup();
		const [a, b, c] = [box("A", 0, 0, 40, 40), box("B", 0, 60, 40, 40), box("C", 0, 120, 40, 40)];
		ed.select([home.id]);
		ed.addAutoLayout();
		swap(a.id, c.id);
		expect(ed.doc.must(home.id).children).toEqual([c.id, b.id, a.id]);
		expect(ed.doc.worldBounds(c.id).y).toBeLessThan(ed.doc.worldBounds(b.id).y);
	});

	it("trades frames when they are in different ones", () => {
		const { ed, home, box, at, swap } = setup();
		const other = ed.createNode("frame", { x: 500, y: 0, width: 400, height: 400 }, { name: "Other" });
		const a = box("A", 20, 20, 40, 40);
		const b = box("B", 600, 100, 80, 60, other.id);
		swap(a.id, b.id);
		expect([ed.doc.must(a.id).parent, ed.doc.must(b.id).parent]).toEqual([other.id, home.id]);
		expect([at(a.id), at(b.id)]).toEqual([[600, 100], [20, 20]]);
	});

	it("trades a slot in auto layout for a place on the page", () => {
		const { ed, home, box, at, swap } = setup();
		const [a, b] = [box("A", 0, 0, 40, 40), box("B", 0, 60, 40, 40)];
		ed.select([home.id]);
		ed.addAutoLayout();
		const free = ed.createNode("rect", { x: 700, y: 50, width: 30, height: 30 }, { name: "Free" }, ed.pageId);
		swap(b.id, free.id);
		expect(ed.doc.must(home.id).children).toEqual([a.id, free.id]);
		expect(ed.doc.must(b.id).parent).toBe(ed.pageId);
		expect(at(b.id)).toEqual([700, 50]);
	});

	it("puts a dot in the middle of each, when there is room and layers can change", () => {
		const { ed, box } = setup();
		const [a, b] = [box("A", 0, 0, 40, 40), box("B", 100, 0, 60, 40)];
		expect(swapHandles(ed)).toEqual([]);
		ed.select([a.id, b.id]);
		const z = ed.camera.zoom;
		const mid = ed.worldToScreen({ x: 130, y: 20 });
		expect(swapHandleAt(ed, { x: mid.x + 4, y: mid.y })).toMatchObject({ id: b.id, other: a.id });
		expect(swapHandleAt(ed, { x: mid.x + 20, y: mid.y })).toBeNull();
		ed.setCamera({ ...ed.camera, zoom: z / 4 });
		expect(swapHandles(ed)).toEqual([]);
		ed.setCamera({ ...ed.camera, zoom: z });
		ed.panelMode = "inspect";
		expect(swapHandles(ed)).toEqual([]);
	});

	it("needs exactly two, neither locked", () => {
		const { ed, box } = setup();
		const [a, b, c] = [box("A", 0, 0, 40, 40), box("B", 60, 0, 40, 40), box("C", 120, 0, 40, 40)];
		ed.select([a.id]);
		expect(ed.swapPair()).toBeNull();
		ed.select([a.id, b.id, c.id]);
		expect(ed.swapPair()).toBeNull();
		ed.setLocked([b.id], true);
		ed.select([a.id, b.id]);
		expect(ed.swapPair()).toBeNull();
	});
});
