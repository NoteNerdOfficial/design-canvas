import { describe, expect, it } from "vitest";
import { makeNode } from "../src/engine/document";
import { descendants, scaledStyle } from "../src/engine/scale";

describe("scale tool", () => {
	it("scales strokes, corners, effects, text and layout spacing", () => {
		const f = makeNode("frame", {
			cornerRadius: 12,
			cornerRadii: [4, 8, 12, 16],
			strokes: [{ color: "#000000", opacity: 1, width: 2, visible: true }],
			effects: [
				{ type: "drop-shadow", color: "#000000", opacity: 0.1, x: 0, y: 4, blur: 16, visible: true },
				{ type: "layer-blur", radius: 6, visible: true },
			],
		});
		f.layout = { direction: "vertical", gap: 8, padding: { top: 16, right: 24, bottom: 16, left: 24 }, justify: "start", align: "start" };
		const p = scaledStyle(f, 0.5);
		expect(p.cornerRadius).toBe(6);
		expect(p.cornerRadii).toEqual([2, 4, 6, 8]);
		expect(p.strokes?.[0].width).toBe(1);
		expect(p.effects).toEqual([
			{ type: "drop-shadow", color: "#000000", opacity: 0.1, x: 0, y: 2, blur: 8, visible: true },
			{ type: "layer-blur", radius: 3, visible: true },
		]);
		expect(p.layout?.gap).toBe(4);
		expect(p.layout?.padding).toEqual({ top: 8, right: 12, bottom: 8, left: 12 });
		const t = makeNode("text", { text: "Hi" });
		t.textStyle = { fontFamily: "Inter", fontSize: 20, fontWeight: 600, lineHeight: 28, letterSpacing: -0.4, align: "left" };
		expect(scaledStyle(t, 2).textStyle).toMatchObject({ fontSize: 40, lineHeight: 56, letterSpacing: -0.8 });
		// Nothing to scale leaves nothing to change.
		expect(scaledStyle(makeNode("rect", {}), 3)).toEqual({});
	});

	it("lists every layer inside, parents first", () => {
		const a = makeNode("frame", {});
		const b = makeNode("group", { parent: a.id });
		const c = makeNode("rect", { parent: b.id });
		a.children = [b.id];
		b.children = [c.id];
		const all = new Map([a, b, c].map((n) => [n.id, n]));
		expect(descendants((id) => all.get(id), [a.id]).map((n) => n.id)).toEqual([b.id, c.id]);
	});
});
