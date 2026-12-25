import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { swapInstance } from "../src/engine/components";
import { toCode } from "../src/engine/code";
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

	describe("inside an instance", () => {
		function cards() {
			const s = setup();
			const { ed, home, box } = s;
			const main = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 }, { name: "Card" }, home.id);
			const row = ed.createNode("frame", { x: 500, y: 0, width: 800, height: 400 }, { name: "Row" }).id;
			for (const [i, name] of ["Title", "Text", "Price", "Button"].entries()) box(name, 0, i * 45, 120, 40, main.id);
			ed.select([main.id]);
			ed.addAutoLayout();
			ed.select([main.id]);
			ed.createComponent();
			const one = ed.createInstanceOf(main.id, { x: 600, y: 100 })!.id;
			const two = ed.createInstanceOf(main.id, { x: 900, y: 100 })!.id;
			const names = (id: string) => ed.doc.must(id).children.map((c) => ed.doc.must(c).name).join(" ");
			const kid = (id: string, name: string) => ed.doc.must(id).children.find((c) => ed.doc.must(c).name === name) as string;
			return { ...s, main: main.id, row, one, two, names, kid };
		}

		it("trades order in that instance only, and shows the dots", () => {
			const { ed, main, one, two, names, kid } = cards();
			ed.select([kid(one, "Title"), kid(one, "Button")]);
			expect(swapHandles(ed)).toHaveLength(2);
			ed.swapPositions();
			expect(names(one)).toBe("Button Text Price Title");
			expect([names(main), names(two)]).toEqual(["Title Text Price Button", "Title Text Price Button"]);
			expect(ed.doc.worldBounds(kid(one, "Button")).y).toBeLessThan(ed.doc.worldBounds(kid(one, "Text")).y);
			// Kept when the component changes, or the card itself does.
			ed.updateNodes([main], (n) => (n.cornerRadius = 9), "r", "Radius");
			ed.select([one]);
			ed.updateNodes([one], (n) => (n.opacity = 0.5), "o", "Opacity");
			expect(ed.doc.must(one).cornerRadius).toBe(9);
			expect(names(one)).toBe("Button Text Price Title");
			ed.createNode("rect", { x: 0, y: 0, width: 20, height: 20 }, { name: "New" }, main);
			expect(names(one)).toBe("Button New Text Price Title");
			expect(names(two)).toBe("Title Text Price Button New");
			ed.select([one]);
			ed.resetSelection();
			expect(names(one)).toBe("Title Text Price Button New");
		});

		it("forgets the order when swapped back, and undoes", () => {
			const { ed, one, names, kid } = cards();
			const pair = [kid(one, "Title"), kid(one, "Price")];
			ed.select(pair);
			ed.swapPositions();
			expect(ed.doc.must(one).overrides).toContain("children");
			ed.undo();
			expect(names(one)).toBe("Title Text Price Button");
			ed.redo();
			ed.select(pair);
			ed.swapPositions();
			expect(names(one)).toBe("Title Text Price Button");
			expect(ed.doc.must(one).overrides ?? []).not.toContain("children");
		});

		it("keeps the order, by name, when it changes variant", () => {
			const { ed, home, box, main, one, names, kid } = cards();
			const other = ed.createNode("frame", { x: 0, y: 220, width: 200, height: 170 }, { name: "Card 2" }, home.id);
			for (const [i, name] of ["Title", "Badge", "Text", "Button"].entries()) box(name, 0, 220 + i * 42, 120, 40, other.id);
			ed.select([other.id]);
			ed.createComponent();
			ed.select([kid(one, "Title"), kid(one, "Button")]);
			ed.swapPositions();
			ed.transact("Variant", (tx) => swapInstance(tx, one, other.id));
			expect(names(one)).toBe("Button Badge Text Title");
			ed.transact("Variant", (tx) => swapInstance(tx, one, main));
			expect(names(one)).toBe("Button Text Price Title");
			expect(ed.doc.must(one).children.every((c) => ed.doc.must(c).parent === one)).toBe(true);
		});

		it("is written out in React code, so the order isn't lost", () => {
			const { ed, one, two, row, kid } = cards();
			ed.select([kid(one, "Title"), kid(one, "Button")]);
			ed.swapPositions();
			expect([ed.doc.must(one).parent, ed.doc.must(two).parent]).toEqual([row, row]);
			const code = toCode(ed.doc, row, { format: "jsx" }).markup;
			// The other card still uses the component.
			expect(code.match(/<Card /g)).toHaveLength(1);
			const out = code.slice(code.indexOf('data-component="Card"'));
			expect(out).toMatch(/className="button[^"]*"[\s\S]*className="title/);
		});

		it("says why a layer in it can't trade with one outside", () => {
			const { ed, one, box, kid } = cards();
			const out = box("Out", 0, 300, 40, 40);
			ed.select([kid(one, "Title"), out.id]);
			expect(ed.swapPair()).toBeNull();
			expect(ed.swapBlocked()).toMatch(/instance/);
		});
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
