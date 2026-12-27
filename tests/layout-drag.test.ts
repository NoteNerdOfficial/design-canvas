import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { type LayoutFrame, defaultLayout, shiftTarget } from "../src/engine/layout";
import { LayoutMotion } from "../src/engine/layout-motion";

const measurer = { measure: (t: string) => t.length * 8 };

/** A column of 40-high rows with a gap of 10, and the first row held. */
function column(gap = 10, sizes = [40, 40, 40]) {
	const ed = new Editor(emptyFile(), measurer);
	const frame = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 400 }, { layout: { ...defaultLayout(), gap, padding: { top: 0, right: 0, bottom: 0, left: 0 } } });
	const rows = sizes.map((height, i) => ed.createNode("rect", { x: 0, y: i * 60, width: 100, height }, {}, frame.id).id);
	const held = rows[0];
	const drag = (dy: number) => {
		const box = { x: 0, y: dy, width: 100, height: sizes[0] };
		const spot = shiftTarget(ed.doc, ed.doc.must(frame.id) as LayoutFrame, box, new Set([held]), ed.slot?.index ?? 0);
		ed.slot = { frame: frame.id, index: spot.flowIndex, w: 100, h: sizes[0] };
		ed.transact("Move", (tx) => tx.update(held, { y: dy }));
		return spot.flowIndex;
	};
	ed.begin("Move");
	ed.floating = new Set([held]);
	return { ed, frame, rows, drag };
}

describe("dragging in auto layout", () => {
	it("keeps the layer's place open, so nothing moves when a drag starts", () => {
		const { ed, rows, drag } = column();
		const before = rows.map((id) => ed.doc.must(id).y);
		expect(drag(0)).toBe(0);
		expect(rows.map((id) => ed.doc.must(id).y)).toEqual(before);
		expect(ed.slot?.at).toEqual({ x: 0, y: 0, width: 100, height: 40 });
	});

	it("trades places once the leading edge passes a neighbour's middle", () => {
		const { ed, rows, drag } = column();
		// The next row's middle is at 70, and the held row's bottom edge at 40 + dy.
		expect(drag(29)).toBe(0);
		expect(drag(31)).toBe(1);
		expect(ed.doc.must(rows[1]).y).toBe(0);
		expect(ed.doc.must(rows[2]).y).toBe(100);
	});

	it("doesn't flicker when the pointer trembles where places are traded, whatever the sizes", () => {
		for (const sizes of [[40, 40, 40], [20, 120, 30], [120, 20, 30]]) {
			for (const gap of [0, 4, 24]) {
				const { drag } = column(gap, sizes);
				const seen: number[] = [];
				let dy = 0;
				while (drag(dy) === 0) dy++;
				for (let i = 0; i < 20; i++) seen.push(drag(dy + (i % 2 ? 0.5 : 0)));
				expect(new Set(seen).size, `${sizes} gap ${gap}`).toBe(1);
			}
		}
	});

	it("moves to a grid cell its middle is over, and stays there", () => {
		const ed = new Editor(emptyFile(), measurer);
		const frame = ed.createNode("frame", { x: 0, y: 0, width: 110, height: 200 }, { layout: { ...defaultLayout("grid"), columns: 2, gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 } } });
		const cells = [0, 1, 2, 3].map(() => ed.createNode("rect", { x: 0, y: 0, width: 50, height: 50 }, {}, frame.id).id);
		ed.begin("Move");
		ed.floating = new Set([cells[0]]);
		const over = (x: number, y: number) => {
			const spot = shiftTarget(ed.doc, ed.doc.must(frame.id) as LayoutFrame, { x, y, width: 50, height: 50 }, ed.floating, ed.slot?.index ?? 0);
			ed.slot = { frame: frame.id, index: spot.flowIndex, w: 50, h: 50 };
			ed.transact("Move", (tx) => tx.update(cells[0], { x, y }));
			return spot.flowIndex;
		};
		const height = ed.doc.must(cells[2]).y;
		expect(over(0, 0)).toBe(0);
		expect(over(0, height)).toBe(2);
		expect(over(1, height)).toBe(2);
		expect(over(0, 0)).toBe(0);
	});
});

describe("easing layers into place", () => {
	it("draws a moved layer from where it was, and ends where the document has it", () => {
		let now = 0;
		const ed = new Editor(emptyFile(), measurer);
		const m = new LayoutMotion(() => now);
		const a = ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 }).id;
		const to = (y: number) => {
			const before = m.places(ed.doc, [a]);
			ed.transact("Move", (tx) => tx.update(a, { y }));
			m.follow(ed.doc, before);
		};
		const drawn = () => ed.doc.must(a).y + (m.offset(a)?.y ?? 0);
		to(100);
		expect(ed.doc.must(a).y).toBe(100);
		expect(drawn()).toBe(0);
		now = 60;
		const mid = drawn();
		expect(mid).toBeGreaterThan(0);
		expect(mid).toBeLessThan(100);
		// Sent back half way, it carries on from where it is drawn.
		to(0);
		expect(drawn()).toBeCloseTo(mid);
		now = 1000;
		m.step();
		expect(m.active).toBe(false);
		expect(drawn()).toBe(0);
	});

	it("goes straight there when less motion is asked for", () => {
		const m = new LayoutMotion(() => 0, () => true);
		m.glide("a", { x: 50, y: 0 });
		expect(m.active).toBe(false);
	});

	it("keeps dropped layers on top until they have landed", () => {
		let now = 0;
		const m = new LayoutMotion(() => now);
		m.lift(["a"]);
		expect(m.step()).toEqual(["a"]);
		m.glide("a", { x: 20, y: 0 });
		m.land();
		expect(m.step()).toEqual([]);
		expect([...m.lifted]).toEqual(["a"]);
		now = 500;
		expect(m.step()).toEqual(["a"]);
		expect(m.lifted.size).toBe(0);
	});
});
