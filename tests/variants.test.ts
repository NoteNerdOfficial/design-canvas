import { describe, expect, it } from "vitest";
import { parseVariant, variantProperties, variantsClash } from "../src/engine/components";
import { Doc, emptyFile, makeNode } from "../src/engine/document";
import { Editor, type Place } from "../src/engine/editor";
import { applyUpdates, libraryUpdates, linkLibrary, placeFromLibrary } from "../src/engine/libraries";
import type { DNode, DesignFile } from "../src/engine/types";
import { overVariantButton, variantButton } from "../src/engine/variant-button";

const measurer = { measure: (t: string) => t.length * 10 };
const copy = (f: DesignFile): DesignFile => JSON.parse(JSON.stringify(f)) as DesignFile;

function setup(names = ["Button"]) {
	const ed = new Editor(emptyFile(), measurer);
	const mains = names.map((name, i) => {
		const m = makeNode("frame", { name, x: 100 + i * 300, y: 100, width: 120, height: 40, isComponent: true });
		ed.transact("make", (tx) => {
			tx.insert(m, ed.pageId);
			tx.insert(makeNode("text", { name: "Label", text: "Go", width: 20, height: 20 }), m.id);
		});
		return m.id;
	});
	const setOf = (id: string) => ed.doc.must(ed.doc.must(id).parent as string);
	const names2 = (setId: string) => ed.doc.must(setId).children.map((id) => ed.doc.must(id).name);
	return { ed, mains, setOf, names: names2 };
}

describe("adding a variant", () => {
	it("puts a component on its own in a set with its copy, where it was, as one step to undo", () => {
		const { ed, mains, setOf, names } = setup();
		const inst = ed.createInstanceOf(mains[0], { x: 0, y: 900 }, true) as DNode;
		const before = JSON.stringify(ed.doc.toFile());
		ed.select([mains[0]]);
		ed.addVariant(mains[0]);
		const set = setOf(mains[0]);
		expect([set.isComponentSet, set.name, names(set.id)]).toEqual([true, "Button", ["Property 1=Default", "Property 1=Variant 2"]]);
		expect(ed.doc.worldBounds(mains[0])).toMatchObject({ x: 100, y: 100 });
		expect(ed.selection).toEqual([set.children[1]]);
		expect([ed.doc.must(inst.id).instanceOf, ed.doc.must(inst.id).name]).toEqual([mains[0], "Button"]);
		const variant = set.children[1];
		ed.setVariant(inst.id, "Property 1", "Variant 2");
		expect(ed.doc.must(inst.id).instanceOf).toBe(variant);
		ed.undo();
		ed.undo();
		expect(JSON.stringify(ed.doc.toFile())).toBe(before);
	});
	it("grows the way that is free of what is beside it", () => {
		const { ed, mains, setOf } = setup();
		ed.transact("near", (tx) => tx.insert(makeNode("rect", { x: 100, y: 180 }), ed.pageId));
		ed.addVariant(mains[0]);
		expect(setOf(mains[0]).layout?.direction).toBe("horizontal");
		const free = setup();
		free.ed.addVariant(free.mains[0]);
		expect(free.setOf(free.mains[0]).layout?.direction).toBe("vertical");
	});
	it("copies the variant it is asked for, and the last one for a set", () => {
		const { ed, mains, setOf, names } = setup();
		ed.addVariant(mains[0]);
		const set = setOf(mains[0]).id;
		ed.setVariantValue(ed.selection[0], "Property 1", "Small");
		ed.addVariantProperty(set);
		ed.setVariantValue(ed.doc.must(set).children[1], "Property 2", "Hover");
		ed.addVariant(set);
		ed.addVariant(mains[0]);
		expect(names(set)).toEqual(["Property 1=Default, Property 2=Default", "Property 1=Small, Property 2=Hover", "Property 1=Variant 2, Property 2=Hover", "Property 1=Variant 3, Property 2=Default"]);
	});
	it("calls an instance of a variant after its set", () => {
		const { ed, mains } = setup();
		ed.addVariant(mains[0]);
		expect(ed.createInstanceOf(ed.selection[0], { x: 0, y: 900 }, true)?.name).toBe("Button");
	});
	it("has a button under the selected component or its set, in Design only", () => {
		const { ed, mains } = setup();
		ed.select([mains[0]]);
		const p = variantButton(ed) as { x: number; y: number };
		expect(p).toBeTruthy();
		expect([overVariantButton(ed, p), overVariantButton(ed, { x: p.x + 30, y: p.y })]).toEqual([true, false]);
		ed.select([ed.doc.must(mains[0]).children[0]]);
		expect(variantButton(ed)).toBeNull();
	});
});

describe("variant properties", () => {
	it("are renamed and deleted across the set, and one always stays", () => {
		const { ed, mains, setOf } = setup();
		ed.addVariant(mains[0]);
		const set = setOf(mains[0]).id;
		ed.addVariantProperty(set);
		expect(ed.renameVariantProperty(set, "Property 1", "Size")).toBe(true);
		expect(ed.renameVariantProperty(set, "Property 2", "Size")).toBe(false);
		expect(ed.renameVariantProperty(set, "Property 2", " , ")).toBe(false);
		expect([...variantProperties(ed.doc, set).keys()]).toEqual(["Size", "Property 2"]);
		ed.removeVariantProperty(set, "Property 2");
		ed.removeVariantProperty(set, "Size");
		expect([...variantProperties(ed.doc, set)]).toEqual([["Size", ["Default", "Variant 2"]]]);
	});
	it("keep signs that would split a name out of values, and notice two variants alike", () => {
		const { ed, mains, setOf } = setup();
		ed.addVariant(mains[0]);
		const set = setOf(mains[0]).id;
		const second = ed.selection[0];
		ed.setVariantValue(second, "Property 1", "a=b, c");
		expect(parseVariant(ed.doc.must(second).name)).toEqual({ "Property 1": "a b c" });
		expect(variantsClash(ed.doc, set)).toBe(false);
		ed.setVariantValue(second, "Property 1", "Default");
		expect(variantsClash(ed.doc, set)).toBe(true);
	});
	it("come from names with slashes when components are combined", () => {
		const { ed, mains, setOf, names } = setup(["Button/Small", "Button/Large"]);
		ed.select(mains);
		ed.combineAsVariants();
		expect([setOf(mains[0]).name, names(setOf(mains[0]).id)]).toEqual(["Button", ["Property 1=Small", "Property 1=Large"]]);
		ed.undo();
		expect(ed.doc.must(mains[0]).name).toBe("Button/Small");
	});
});

describe("a library's component that becomes a set", () => {
	it("reaches designs using it, and their instances can then choose a variant", () => {
		const { ed: lib, mains } = setup();
		const file = () => new Doc(copy(lib.doc.toFile()));
		const ed = new Editor(emptyFile(), measurer);
		const link = linkLibrary(ed, "Brand.design", "Brand", file());
		const inst = placeFromLibrary(ed, link, file(), mains[0], { x: 0, y: 0 }, true) as DNode;
		lib.addVariant(mains[0]);
		const updates = libraryUpdates(ed.doc, link, file());
		expect(updates.map((u) => [u.name, u.details])).toEqual([["Button", ["Now a component set with 2 variants to choose from"]]]);
		const before = JSON.stringify(ed.doc.toFile());
		applyUpdates(ed, link, file(), updates.map((u) => u.id));
		expect(libraryUpdates(ed.doc, link, file())).toEqual([]);
		// Every layer is held by exactly the one it names as its parent.
		for (const n of ed.doc.nodes.values()) for (const c of n.children) expect(ed.doc.must(c).parent).toBe(n.id);
		const after = JSON.stringify(ed.doc.toFile());
		ed.undo();
		expect(JSON.stringify(ed.doc.toFile())).toBe(before);
		ed.redo();
		expect(JSON.stringify(ed.doc.toFile())).toBe(after);
		ed.setVariant(inst.id, "Property 1", "Variant 2");
		expect(parseVariant(ed.doc.must(ed.doc.must(inst.id).instanceOf as string).name)).toEqual({ "Property 1": "Variant 2" });
	});
});

describe("going back to another design", () => {
	it("hands the place over once, after the jumps made since", () => {
		const { ed } = setup();
		const left: Place[] = [];
		ed.leave = (to) => left.push(to);
		const from: Place = { page: "elsewhere", camera: { x: 1, y: 2, zoom: 3 }, selection: ["x"], name: "Shop app", away: { path: "Shop app.design" } };
		ed.cameFrom(from);
		expect(ed.lastPlace?.name).toBe("Shop app");
		ed.jump(() => ed.setCamera({ x: 900, y: 0, zoom: 1 }));
		ed.goBack();
		expect(left).toEqual([]);
		ed.goBack();
		expect(left).toEqual([from]);
		expect(ed.goBack()).toBe(false);
	});
	it("shows the place again there, leaving out what is gone", () => {
		const { ed, mains } = setup();
		ed.select(mains);
		ed.setCamera({ x: 5, y: 6, zoom: 2 });
		const place = ed.here();
		ed.addPage();
		ed.showPlace({ ...place, selection: [...mains, "gone"] });
		expect([ed.selection, ed.camera]).toEqual([mains, { x: 5, y: 6, zoom: 2 }]);
		const page = ed.pageId;
		ed.showPlace({ ...place, page: "gone" });
		expect(ed.pageId).toBe(page);
	});
});

describe("auto layout around several frames", () => {
	it("puts frames that have their own in one new frame, and leaves theirs alone", () => {
		const ed = new Editor(emptyFile(), measurer);
		const ids = [0, 1, 2].map((i) => {
			const f = makeNode("frame", { name: `Card ${i}`, x: i * 120, width: 100, height: 80, layout: { direction: "vertical", gap: 7, padding: { top: 1, right: 1, bottom: 1, left: 1 }, justify: "start", align: "start" } });
			ed.transact("make", (tx) => tx.insert(f, ed.pageId));
			return f.id;
		});
		ed.select(ids);
		ed.addAutoLayout();
		const outer = ed.doc.must(ed.selection[0]);
		expect([outer.children, outer.layout?.direction, outer.layout?.gap]).toEqual([ids, "horizontal", 20]);
		expect(ids.map((id) => ed.doc.must(id).layout?.gap)).toEqual([7, 7, 7]);
	});
});
