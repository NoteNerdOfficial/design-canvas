import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { findTarget, targetName } from "../src/engine/find-target";

describe("what a name after # shows", () => {
	const ed = new Editor(emptyFile(), { measure: (t: string, s: { fontSize: number }) => t.length * s.fontSize * 0.5 });
	const first = ed.pageId;
	const home = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 }, { name: "Home" });
	const inner = ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 }, { name: "Checkout" }, home.id);
	const deep = ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 }, { name: "Logo" }, home.id);
	ed.addPage();
	const second = ed.pageId;
	const name = (id: string, to: string) => ed.updateNodes([id], (n) => (n.name = to));
	name(second, "Checkout");

	it("finds pages, frames and layers inside", () => {
		expect(second).not.toBe(first);
		expect(findTarget(ed.doc, "#home")).toEqual({ layer: home.id });
		expect(findTarget(ed.doc, "#Logo")).toEqual({ layer: deep.id });
		expect(findTarget(ed.doc, `#${inner.id}`)).toEqual({ layer: inner.id });
		expect(findTarget(ed.doc, "#Nowhere")).toBeNull();
	});

	it("takes a page over a layer inside a frame, and a frame over a page", () => {
		expect(findTarget(ed.doc, "#checkout")).toEqual({ page: second });
		name(second, "Home");
		expect(findTarget(ed.doc, "#Home")).toEqual({ layer: home.id });
	});

	it("tells pages from frames, and frames of one name apart, by their page", () => {
		const d = new Editor(emptyFile(), { measure: () => 10 });
		// Apart, as a frame drawn over another goes inside it.
		let x = 0;
		const box = () => ({ x: (x += 200), y: 0, width: 100, height: 100 });
		const call = (id: string, to: string) => d.updateNodes([id], (n) => (n.name = to));
		const one = d.pageId;
		const a = d.createNode("frame", box(), { name: "Home" }).id;
		const slash = d.createNode("frame", box(), { name: "Checkout/Button" }).id;
		d.addPage();
		const two = d.pageId;
		const b = d.createNode("frame", box(), { name: "Home" }).id;
		const same = d.createNode("frame", box(), { name: "Checkout" }).id;
		const odd = d.createNode("frame", box(), { name: "50% [draft]" }).id;
		call(one, "Browse");
		call(two, "Checkout");
		expect(findTarget(d.doc, "#Home")).toEqual({ layer: a });
		expect(findTarget(d.doc, "#Checkout/Home")).toEqual({ layer: b });
		expect(findTarget(d.doc, "#checkout%2Fhome")).toEqual({ layer: b });
		expect(findTarget(d.doc, "#Browse/Home")).toEqual({ layer: a });
		expect(findTarget(d.doc, "#Checkout")).toEqual({ layer: same });
		expect(findTarget(d.doc, "#Checkout/")).toEqual({ page: two });
		expect(findTarget(d.doc, "#Checkout/Button")).toEqual({ layer: slash });
		expect(findTarget(d.doc, "#Checkout/Nope")).toBeNull();
		expect([a, b, same, odd].map((id) => targetName(d.doc, id))).toEqual(["Home", "Checkout/Home", "Checkout", odd]);
		for (const id of [a, b, slash, same, odd]) expect(findTarget(d.doc, targetName(d.doc, id))).toEqual({ layer: id });
	});
});
