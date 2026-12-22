import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { matchOptions, matchingLayers } from "../src/engine/matching";
import { readingOrder, renameAll } from "../src/engine/rename";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };
const solid = (color: string) => [{ type: "solid" as const, color, opacity: 1, visible: true }];

describe("select matching", () => {
	it("finds layers with the same fill, inside frames too", () => {
		const ed = new Editor(emptyFile(), measurer);
		const f = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 300 }, { fills: solid("#ffffff") });
		const a = ed.createNode("rect", { x: 10, y: 10, width: 10, height: 10 }, { fills: solid("#FF0000") }, f.id);
		const b = ed.createNode("ellipse", { x: 400, y: 10, width: 10, height: 10 }, { fills: solid("#ff0000") });
		ed.createNode("rect", { x: 30, y: 10, width: 10, height: 10 }, { fills: solid("#00ff00") }, f.id);
		expect(matchingLayers(ed.doc, ed.pageId, a.id, "fill").sort()).toEqual([a.id, b.id].sort());
		expect(matchingLayers(ed.doc, ed.pageId, a.id, "type")).toHaveLength(2);
		expect(matchOptions(ed.doc.must(a.id))).toEqual(["fill", "type", "name"]);
	});
});

describe("batch rename", () => {
	it("numbers, keeps names and finds and replaces", () => {
		expect(renameAll(["a", "b", "c"], { pattern: "Card $n" })).toEqual(["Card 1", "Card 2", "Card 3"]);
		expect(renameAll(Array(10).fill("x"), { pattern: "Item $0n", start: 1 })[0]).toBe("Item 01");
		expect(renameAll(["Rectangle 1", "rectangle 2"], { find: "rectangle", replace: "Tile" })).toEqual(["Tile 1", "Tile 2"]);
		expect(renameAll(["Hero"], { pattern: "$name / Dark" })).toEqual(["Hero / Dark"]);
		expect(renameAll(["Keep"], { find: "Keep", replace: "" })).toEqual(["Keep"]);
	});
	it("orders rows top to bottom, then left to right", () => {
		const items = [{ id: "c", x: 0, y: 100, height: 40 }, { id: "b", x: 100, y: 5, height: 40 }, { id: "a", x: 0, y: 0, height: 40 }];
		expect(readingOrder(items).map((i) => i.id)).toEqual(["a", "b", "c"]);
	});
});

describe("paste to replace", () => {
	it("puts the copy where each selected layer was, in its place in the parent", () => {
		const ed = new Editor(emptyFile(), measurer);
		const f = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 300 });
		const a = ed.createNode("rect", { x: 10, y: 10, width: 40, height: 40 }, { name: "Old A" }, f.id);
		ed.createNode("rect", { x: 100, y: 10, width: 40, height: 40 }, { name: "Top" }, f.id);
		const icon = ed.createNode("ellipse", { x: 500, y: 500, width: 20, height: 20 }, { name: "Dot" });
		ed.select([icon.id]);
		const clip = ed.copySelection()!;
		ed.select([a.id]);
		expect(ed.pasteReplace(clip)).toBe(true);
		const frame = ed.doc.must(f.id);
		const placed = ed.doc.must(frame.children[0]);
		expect(placed.name).toBe("Dot");
		expect([placed.x, placed.y]).toEqual([20, 20]);
		expect(ed.doc.get(a.id)).toBeUndefined();
		expect(ed.selection).toEqual([placed.id]);
	});
});
