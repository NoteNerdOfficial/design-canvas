import { describe, expect, it } from "vitest";
import { componentProperties } from "../src/engine/components";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import type { DNode } from "../src/engine/types";

const measurer = { measure: (t: string) => t.length * 10 };

function setup() {
	const ed = new Editor(emptyFile(), measurer);
	const component = (name: string, words: string, x: number): DNode => {
		const main = makeNode("frame", { name, x, y: 0, width: 200, height: 100, isComponent: true });
		ed.transact("make", (tx) => {
			tx.insert(main, ed.pageId);
			tx.insert(makeNode("text", { name: "Label", text: words, width: 100, height: 20 }), main.id);
			tx.insert(makeNode("rect", { name: "Icon", x: 120, width: 20, height: 20 }), main.id);
		});
		return ed.doc.must(main.id);
	};
	const card = component("Card", "Card words", 0);
	const button = component("Button", "Button words", 300);
	const place = (id: string, x = 1000) => {
		ed.createInstanceOf(id, { x, y: 1000 }, true);
		return ed.selection[0];
	};
	const layer = (root: string, name: string) => ed.doc.descendants(root).find((n) => n.name === name) as DNode;
	// Only what is selected counts as edited by hand.
	const say = (id: string, text: string) => {
		ed.select([id]);
		ed.updateNodes([id], (n) => (n.text = text));
	};
	return { ed, card, button, place, layer, say };
}

describe("going back", () => {
	it("returns to the page, view and selection the jump started from", () => {
		const { ed, card, place } = setup();
		const first = ed.pageId;
		ed.addPage();
		const second = ed.pageId;
		const inst = place(card.id);
		ed.setCamera({ x: 12, y: 34, zoom: 0.5 });
		ed.goToMain();
		expect(ed.pageId).toBe(first);
		expect(ed.lastPlace?.name).toBe("Card");
		expect(ed.goBack()).toBe(true);
		expect([ed.pageId, ed.selection, ed.camera]).toEqual([second, [inst], { x: 12, y: 34, zoom: 0.5 }]);
		expect(ed.goBack()).toBe(false);
	});
	it("steps back through several jumps, and records none that went nowhere", () => {
		const { ed } = setup();
		ed.jump(() => ed.setCamera({ x: 500, y: 0, zoom: 1 }));
		ed.jump(() => ed.setCamera({ x: 900, y: 0, zoom: 1 }));
		ed.jump(() => undefined);
		ed.goBack();
		expect(ed.camera.x).toBe(500);
		ed.goBack();
		expect(ed.lastPlace).toBeNull();
	});
	it("passes over places on a deleted page and leaves out deleted layers", () => {
		const { ed, card, place } = setup();
		const inst = place(card.id);
		ed.jump(() => ed.setCamera({ x: 700, y: 0, zoom: 1 }));
		ed.select([inst]);
		ed.deleteSelection();
		ed.goBack();
		expect(ed.selection).toEqual([]);
		ed.addPage();
		const gone = ed.pageId;
		ed.jump(() => ed.showPage(ed.doc.pages[0]));
		ed.deletePage(gone);
		expect(ed.lastPlace).toBeNull();
	});
});

describe("swapping instances", () => {
	it("keeps the place and changed words, and takes the new name", () => {
		const { ed, card, button, place, layer, say } = setup();
		const id = place(card.id);
		const at = [ed.doc.must(id).x, ed.doc.must(id).y];
		say(layer(id, "Label").id, "Mine");
		ed.select([id]);
		expect(ed.swapInstances(button.id)).toBe(true);
		const n = ed.doc.must(id);
		expect([n.instanceOf, n.name, n.x, n.y]).toEqual([button.id, "Button", ...at]);
		expect(layer(id, "Label").text).toBe("Mine");
		ed.undo();
		expect(ed.doc.must(id).instanceOf).toBe(card.id);
	});
	it("refuses to put a component inside itself, directly or further down", () => {
		const { ed, card, button } = setup();
		ed.createInstanceOf(button.id, { x: 10, y: 10 });
		const inner = ed.selection[0];
		expect(ed.doc.must(inner).parent).toBe(card.id);
		expect(ed.swapInstances(card.id)).toBe(false);
		expect(ed.swapRefused(card.id)).toContain("inside itself");
		ed.createInstanceOf(card.id, { x: 310, y: 10 });
		expect(ed.doc.must(ed.selection[0]).parent).not.toBe(button.id);
	});
});

describe("selecting instances", () => {
	it("selects those on this page and counts the rest", () => {
		const { ed, card, place } = setup();
		const a = place(card.id);
		const b = place(card.id, 1400);
		ed.addPage();
		const c = place(card.id);
		expect(ed.selectInstances(card.id)).toBe(2);
		expect(ed.selection).toEqual([c]);
		ed.showPage(ed.doc.pages[0]);
		expect(ed.selectInstances(card.id)).toBe(1);
		expect(ed.selection).toEqual([a, b]);
	});
	it("says when there are none", () => {
		const { ed, button } = setup();
		expect(ed.selectInstances(button.id)).toBeNull();
	});
});

describe("pushing changes to the main component", () => {
	it("moves the changes to the main; others follow except where changed themselves", () => {
		const { ed, card, place, layer, say } = setup();
		const a = place(card.id);
		const b = place(card.id, 1400);
		const c = place(card.id, 1800);
		say(layer(c, "Label").id, "Own");
		say(layer(a, "Label").id, "New");
		ed.select([a]);
		expect(ed.canPush()).toBe(true);
		expect(ed.pushToMain()).toBe(true);
		expect([card.id, a, b, c].map((id) => layer(id, "Label").text)).toEqual(["New", "New", "New", "Own"]);
		expect(ed.canPush()).toBe(false);
		expect(ed.doc.must(card.id).x).toBe(0);
		ed.undo();
		expect(layer(card.id, "Label").text).toBe("Card words");
		expect(layer(a, "Label").text).toBe("New");
	});
});

describe("component properties", () => {
	it("are set on an instance as its own change, and follow the main otherwise", () => {
		const { ed, card, place, layer, say } = setup();
		const id = place(card.id);
		ed.expose([layer(card.id, "Label").id], "text", "Title");
		ed.expose([layer(card.id, "Icon").id], "visible", "Show icon");
		const props = componentProperties(ed.doc, id);
		expect(props.map((p) => [p.name, p.kind])).toEqual([["Title", "text"], ["Show icon", "visible"]]);
		ed.setProperty(props[0], "Hello");
		ed.setProperty(props[1], false);
		expect([layer(id, "Label").text, layer(id, "Icon").visible]).toEqual(["Hello", false]);
		expect(layer(card.id, "Label").text).toBe("Card words");
		say(layer(card.id, "Label").id, "Changed");
		expect(layer(id, "Label").text).toBe("Hello");
		ed.expose([layer(card.id, "Label").id], "text", null);
		expect(componentProperties(ed.doc, id).map((p) => p.name)).toEqual(["Show icon"]);
	});
});
