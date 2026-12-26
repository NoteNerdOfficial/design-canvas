import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { componentAssets } from "../src/engine/assets";
import { toCode } from "../src/engine/code";
import { Doc, emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { diffDocs } from "../src/engine/history";
import { applyUpdates, libraryLinks, libraryUpdates, linkLibrary, linkOf, localId, placeFromLibrary, swapFromLibrary, unlinkLibrary } from "../src/engine/libraries";
import { createStyle, renameStyle, sharedStyles, updateStyleFrom } from "../src/engine/styles";
import { copyWithNewIds } from "../src/engine/templates";
import type { DNode, DesignFile } from "../src/engine/types";
import { collections } from "../src/engine/variables";

const measurer = { measure: (t: string) => t.length * 10 };
const copy = (f: DesignFile): DesignFile => JSON.parse(JSON.stringify(f)) as DesignFile;
const solid = (color: string) => [{ type: "solid" as const, color, opacity: 1, visible: true }];

/** A library with a token, a text style, a Button, and a Card with a Button in it. */
function library() {
	const ed = new Editor(emptyFile(), measurer);
	const primary = ed.addVariable("color", "primary");
	const mode = collections(ed.doc)[0].modes[0].id;
	ed.setVariableValue(primary, mode, "#ff0000");
	const main = (name: string, x: number, w: number) => {
		const m = makeNode("frame", { name, x, y: 50, width: w, height: 100, isComponent: true, fills: solid("#ffffff") });
		ed.transact("make", (tx) => {
			tx.insert(m, ed.pageId);
			tx.insert(makeNode("text", { name: "Label", text: `${name} words`, width: 100, height: 20 }), m.id);
		});
		return m.id;
	};
	const button = main("Button", 0, 100);
	const card = main("Card", 500, 300);
	const label = (id: string) => ed.doc.must(id).children[0];
	ed.bindVariable([button], "fills.0.color", primary);
	const style = createStyle(ed, "text", label(button), "Body").id;
	ed.createInstanceOf(button, { x: 520, y: 80 });
	const file = () => new Doc(copy(ed.doc.toFile()));
	const say = (id: string, text: string) => {
		ed.select([id]);
		ed.updateNodes([id], (n) => (n.text = text));
	};
	return { ed, primary, mode, button, card, label, style, file, say };
}

function linked() {
	const lib = library();
	const ed = new Editor(emptyFile(), measurer);
	const link = linkLibrary(ed, "Brand.design", "Brand", lib.file());
	const place = (id: string, x = 0) => (placeFromLibrary(ed, link, lib.file(), id, { x, y: 0 }, true) as DNode).id;
	const layer = (root: string, name: string) => ed.doc.descendants(root).find((n) => n.name === name) as DNode;
	const updates = () => libraryUpdates(ed.doc, link, lib.file());
	const accept = () => applyUpdates(ed, link, lib.file(), updates().map((u) => u.id));
	return { lib, ed, link, place, layer, updates, accept };
}

describe("linking a library", () => {
	it("brings its tokens and styles, and no components until one is used", () => {
		const { lib, ed, link, updates } = linked();
		expect(collections(ed.doc).map((c) => [c.library, c.variables.map((v) => v.name)])).toEqual([[link, ["primary"]]]);
		expect(sharedStyles(ed.doc).map((s) => [s.id, s.library])).toEqual([[localId(link, lib.style), link]]);
		expect(ed.doc.toFile().pages).toHaveLength(1);
		expect(Object.keys(ed.doc.toFile().nodes)).toHaveLength(1);
		expect(updates()).toEqual([]);
		ed.undo();
		expect([libraryLinks(ed.doc), collections(ed.doc), sharedStyles(ed.doc)]).toEqual([[], [], []]);
	});
	it("keeps its tokens and styles from being changed here, and the design's own apart", () => {
		const { lib, ed, link } = linked();
		const token = localId(link, lib.primary);
		ed.setVariableValue(token, localId(link, lib.mode), "#000000");
		ed.renameVariable(token, "x");
		ed.deleteVariable(token);
		renameStyle(ed, localId(link, lib.style), "x");
		expect(collections(ed.doc)[0].variables[0]).toMatchObject({ name: "primary", values: { [localId(link, lib.mode)]: "#ff0000" } });
		expect(sharedStyles(ed.doc)[0].name).toBe("Body");
		ed.addVariable("color", "own");
		expect(collections(ed.doc).map((c) => [!!c.library, c.variables[0].name])).toEqual([[false, "own"], [true, "primary"]]);
		expect(() => applyAgentOps(ed, [{ op: "set_variable", id: token, values: {} }])).toThrow("linked library");
	});
});

describe("library components", () => {
	it("come with the components inside them, off the pages, as one step to undo", () => {
		const { lib, ed, link, place, layer } = linked();
		const inst = place(lib.card);
		expect(ed.doc.must(inst)).toMatchObject({ instanceOf: localId(link, lib.card), name: "Card" });
		expect(layer(inst, "Button").instanceOf).toBe(localId(link, lib.button));
		expect(linkOf(ed.doc, ed.doc.must(inst).instanceOf)?.name).toBe("Brand");
		expect(ed.doc.pages).toHaveLength(1);
		expect(componentAssets(ed.doc)).toEqual([]);
		expect(componentAssets(ed.doc, link).map((c) => c.name)).toEqual(["Button", "Card"]);
		ed.undo();
		expect(ed.doc.nodes.size).toBe(1);
		ed.redo();
		expect(ed.doc.get(inst)).toBeTruthy();
	});
	it("are still there after saving and opening without the library, and in a copy made from it", () => {
		const { lib, ed, link, place, layer } = linked();
		const inst = place(lib.card);
		const again = new Editor(copy(ed.doc.toFile()), measurer);
		again.select([inst]);
		expect(again.doc.toFile()).toEqual(ed.doc.toFile());
		again.goToMain();
		expect(again.selection).toEqual([inst]);
		expect(layer(inst, "Label").text).toBe("Card words");
		const fresh = new Editor(copyWithNewIds(copy(ed.doc.toFile())), measurer);
		expect(fresh.doc.get(inst)).toBeUndefined();
		lib.say(lib.label(lib.card), "New");
		expect(libraryUpdates(fresh.doc, link, lib.file()).map((u) => u.name)).toEqual(["Card"]);
	});
	it("refuse nothing they should allow when swapped inside a component of the design's own", () => {
		const { lib, ed, link, place } = linked();
		const host = makeNode("frame", { name: "Panel", width: 900, height: 900, isComponent: true });
		ed.transact("host", (tx) => tx.insert(host, ed.pageId));
		const inst = place(lib.button);
		ed.transact("in", (tx) => tx.reparent(inst, host.id));
		ed.select([inst]);
		expect(ed.swapRefused(localId(link, lib.card))).toBeNull();
		expect(swapFromLibrary(ed, link, lib.file(), lib.card)).toBe(true);
	});
	it("can be swapped in for another", () => {
		const { lib, ed, link, place } = linked();
		const inst = place(lib.button);
		expect(swapFromLibrary(ed, link, lib.file(), lib.card)).toBe(true);
		expect(ed.doc.must(inst)).toMatchObject({ instanceOf: localId(link, lib.card), name: "Card" });
		ed.undo();
		expect(ed.doc.must(inst).instanceOf).toBe(localId(link, lib.button));
	});
	it("can't be changed by an agent here, and don't count as changes on a page", () => {
		const { lib, ed, link, place } = linked();
		const before = new Doc(copy(ed.doc.toFile()));
		const inst = place(lib.button);
		expect(diffDocs(before, ed.doc).added.filter((id) => id.startsWith(link))).toEqual([]);
		expect(diffDocs(before, ed.doc).added).toContain(inst);
		expect(() => applyAgentOps(ed, [{ op: "update", id: localId(link, lib.button), props: { name: "x" } }])).toThrow("linked library");
		applyAgentOps(ed, [{ op: "create_instance", main: localId(link, lib.button) }]);
	});
});

describe("library updates", () => {
	it("wait to be accepted, then reach every instance, which keep their own changes", () => {
		const { lib, ed, place, layer, updates, accept } = linked();
		const a = place(lib.button);
		const b = place(lib.button, 400);
		ed.select([layer(b, "Label").id]);
		ed.updateNodes([layer(b, "Label").id], (n) => (n.text = "Mine"));
		lib.say(lib.label(lib.button), "Buy");
		expect(updates()).toEqual([expect.objectContaining({ kind: "component", change: "changed", name: "Button", details: ["Label: Resized 100×20 → 30×19.2", 'Label: Text "Button words" → "Buy"'] })]);
		expect(layer(a, "Label").text).toBe("Button words");
		ed.select([a]);
		accept();
		expect([layer(a, "Label").text, layer(b, "Label").text]).toEqual(["Buy", "Mine"]);
		expect(ed.selection).toEqual([a]);
		expect(updates()).toEqual([]);
		ed.undo();
		expect(layer(a, "Label").text).toBe("Button words");
		expect(updates()).toHaveLength(1);
	});
	it("tell a token's new value from a change to the component using it", () => {
		const { lib, ed, place, updates, accept } = linked();
		const a = place(lib.button);
		lib.ed.setVariableValue(lib.primary, lib.mode, "#00ff00");
		expect(updates().map((u) => [u.kind, u.details])).toEqual([["tokens", ["Changed: primary #ff0000 → #00ff00"]]]);
		accept();
		expect(ed.doc.must(a).fills).toEqual(solid("#00ff00"));
		expect(ed.doc.must(a).bindings).toBeTruthy();
	});
	it("list a token's new value once, not again under the component using it", () => {
		const { lib, place, updates } = linked();
		place(lib.button);
		lib.ed.setVariableValue(lib.primary, lib.mode, "#00ff00");
		lib.ed.updateNodes([lib.button], (n) => (n.cornerRadius = 9));
		expect(updates().find((u) => u.kind === "component")?.details).toEqual(["Corner radius 0 → 9"]);
	});
	it("leave out moves in the library and components the design doesn't use", () => {
		const { lib, place, updates } = linked();
		place(lib.button);
		lib.ed.updateNodes([lib.button], (n) => (n.x = 900));
		lib.say(lib.label(lib.card), "Other");
		expect(updates()).toEqual([]);
	});
	it("pass a style on, except to layers changed since", () => {
		const { lib, ed, link, updates, accept } = linked();
		const make = (size?: number) => {
			const n = makeNode("text", { text: "T" });
			ed.transact("t", (tx) => tx.insert(n, ed.pageId));
			const style = sharedStyles(ed.doc)[0];
			ed.updateNodes([n.id], (m) => Object.assign(m, { textStyleId: style.id, textStyle: { ...style.text, ...(size ? { fontSize: size } : {}) } }));
			return n.id;
		};
		const [a, b] = [make(), make(77)];
		const src = lib.label(lib.button);
		lib.ed.updateNodes([src], (n) => (n.textStyle = { ...(n.textStyle as object), fontSize: 30 } as DNode["textStyle"]));
		updateStyleFrom(lib.ed, src, "text");
		expect(updates().map((u) => u.kind)).toEqual(["text"]);
		accept();
		expect([a, b].map((id) => ed.doc.must(id).textStyle?.fontSize)).toEqual([30, 77]);
		expect(sharedStyles(ed.doc)[0].library).toBe(link);
	});
	it("bring new layers, tokens and nested components a component now needs", () => {
		const { lib, ed, link, place, layer, updates } = linked();
		const a = place(lib.card);
		const extra = lib.ed.addVariable("color", "accent");
		lib.ed.setVariableValue(extra, lib.mode, "#0000ff");
		lib.ed.transact("add", (tx) => tx.insert(makeNode("rect", { name: "Bar", x: 5, y: 5, width: 9, height: 9, fills: solid("#0000ff"), bindings: { "fills.0.color": extra } }), lib.card));
		const only = updates().filter((u) => u.kind === "component").map((u) => u.id);
		applyUpdates(ed, link, lib.file(), only);
		expect(layer(a, "Bar")).toMatchObject({ x: 5, y: 5, fills: solid("#0000ff"), bindings: { "fills.0.color": localId(link, extra) } });
		expect(updates()).toEqual([]);
	});
	it("remove layers, and let go of tokens, that the library dropped", () => {
		const { lib, ed, place, layer, updates, accept } = linked();
		const a = place(lib.card);
		const b = place(lib.button, 900);
		lib.ed.select([lib.label(lib.card)]);
		lib.ed.deleteSelection();
		lib.ed.deleteVariable(lib.primary);
		expect(updates().find((u) => u.name === "Card")?.details).toEqual(["1 layer removed"]);
		accept();
		expect(ed.doc.must(a).children.map((c) => ed.doc.must(c).name)).toEqual(["Button"]);
		expect(ed.doc.must(b).fills).toEqual(solid("#ff0000"));
		expect(ed.doc.must(b).bindings).toBeUndefined();
		expect(layer(b, "Label")).toBeTruthy();
	});
	it("say when a component is gone, and keep the copy", () => {
		const { lib, ed, place, layer, updates, accept } = linked();
		const a = place(lib.button);
		lib.ed.select([lib.button]);
		lib.ed.deleteSelection();
		expect(updates().map((u) => [u.name, u.change])).toEqual([["Button", "removed"]]);
		accept();
		expect(updates()).toEqual([]);
		expect(layer(a, "Label").text).toBe("Button words");
		ed.select([a]);
		ed.resetSelection();
		expect(ed.doc.must(a).instanceOf).toBeTruthy();
	});
	it("keep a dropped variant while the design uses it", () => {
		const { lib, ed, link, updates, accept } = linked();
		lib.ed.select([lib.button]);
		lib.ed.addVariant(lib.button);
		const set = lib.ed.doc.must(lib.button).parent as string;
		const second = lib.ed.doc.must(set).children[1];
		const inst = placeFromLibrary(ed, link, lib.file(), second, { x: 0, y: 0 }, true) as DNode;
		lib.ed.select([second]);
		lib.ed.deleteSelection();
		expect(updates()).toHaveLength(1);
		accept();
		expect(ed.doc.get(ed.doc.must(inst.id).instanceOf)?.isComponent).toBe(true);
		expect(updates()).toEqual([]);
	});
});

describe("libraries and the file", () => {
	it("export tokens of one name under names of their own", () => {
		const { lib, ed, link } = linked();
		const own = ed.addVariable("color", "primary");
		const frame = makeNode("frame", { name: "F", width: 50, height: 50, fills: solid("#000000"), bindings: { "fills.0.color": own } });
		ed.transact("f", (tx) => {
			tx.insert(frame, ed.pageId);
			tx.insert(makeNode("rect", { name: "R", width: 9, height: 9, fills: solid("#000000"), bindings: { "fills.0.color": localId(link, lib.primary) } }), frame.id);
		});
		const css = JSON.stringify(toCode(ed.doc, frame.id));
		expect(css).toContain("--primary: #000000");
		expect(css).toContain("--tokens-primary: #ff0000");
	});
	it("work for a design that began as a copy of its library", () => {
		const lib = library();
		const ed = new Editor(copy(lib.ed.doc.toFile()), measurer);
		const link = linkLibrary(ed, "Brand.design", "Brand", lib.file());
		const inst = placeFromLibrary(ed, link, lib.file(), lib.button, { x: 0, y: 900 }, true) as DNode;
		expect(inst.instanceOf).toBe(localId(link, lib.button));
		expect(ed.doc.must(lib.button).isComponent).toBe(true);
		expect(collections(ed.doc)).toHaveLength(2);
	});
	it("keep links and styles when the first page is moved or deleted", () => {
		const { ed } = linked();
		const first = ed.pageId;
		ed.addPage();
		ed.movePage(first, 1);
		expect([libraryLinks(ed.doc).length, sharedStyles(ed.doc).length, collections(ed.doc).length]).toEqual([1, 1, 1]);
		ed.movePage(first, 0);
		ed.deletePage(first);
		expect([libraryLinks(ed.doc).length, sharedStyles(ed.doc).length, collections(ed.doc).length]).toEqual([1, 1, 1]);
	});
	it("unlink: what is used becomes the design's own, the rest goes", () => {
		const { lib, ed, link, place, layer } = linked();
		const a = place(lib.button);
		place(lib.card, 800);
		ed.deleteSelection();
		unlinkLibrary(ed, link);
		expect(libraryLinks(ed.doc)).toEqual([]);
		expect(ed.pages.map((p) => p.name)).toEqual(["Page 1", "Brand components"]);
		expect(componentAssets(ed.doc).map((c) => c.name)).toEqual(["Button"]);
		expect(collections(ed.doc).map((c) => c.library)).toEqual([undefined]);
		ed.select([a]);
		ed.goToMain();
		expect(ed.page.name).toBe("Brand components");
		expect(layer(a, "Label").text).toBe("Button words");
		ed.undo();
		expect(ed.pages).toHaveLength(1);
		expect(libraryLinks(ed.doc)).toHaveLength(1);
	});
	it("unlink leaves nothing behind when nothing was used", () => {
		const { ed, link } = linked();
		const blank = Object.keys(emptyFile().nodes).length;
		unlinkLibrary(ed, link);
		expect(Object.keys(ed.doc.toFile().nodes)).toHaveLength(blank);
		expect([collections(ed.doc), sharedStyles(ed.doc)]).toEqual([[], []]);
	});
});
