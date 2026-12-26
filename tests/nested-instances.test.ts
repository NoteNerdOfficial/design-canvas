import { describe, expect, it } from "vitest";
import { componentProperties, sameInVariants, variantProperties } from "../src/engine/components";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import type { DNode } from "../src/engine/types";

const measurer = { measure: (t: string) => t.length * 10 };

/** Two icons, and a button holding the first one with a label beside it. */
function setup() {
	const ed = new Editor(emptyFile(), measurer);
	const main = (name: string, x: number, width: number): string => {
		const n = makeNode("frame", { name, x, y: 0, width, height: 40, isComponent: true });
		ed.transact("make", (tx) => tx.insert(n, ed.pageId));
		return n.id;
	};
	const icon = (name: string, x: number, color: string) => {
		const id = main(name, x, 20);
		ed.transact("draw", (tx) => {
			tx.insert(makeNode("rect", { name: "Shape", width: 20, height: 20, fills: [{ type: "solid", color, opacity: 1, visible: true }] }), id);
			tx.insert(makeNode("text", { name: "Mark", text: name, width: 20, height: 10 }), id);
		});
		return id;
	};
	const star = icon("Star", 0, "#ff0000");
	const sun = icon("Sun", 100, "#00ff00");
	const button = main("Button", 300, 200);
	ed.transact("label", (tx) => tx.insert(makeNode("text", { name: "Label", text: "Buy", x: 60, width: 60, height: 20 }), button));
	ed.createInstanceOf(star, { x: 310, y: 10 });
	const inside = (root: string) => ed.doc.descendants(root).find((n) => !!n.instanceOf) as DNode;
	const place = () => {
		ed.createInstanceOf(button, { x: 1000, y: 1000 }, true);
		return ed.selection[0];
	};
	const colour = (root: string) => {
		const f = ed.doc.descendants(inside(root).id).find((n) => n.name === "Shape")?.fills[0];
		return f?.type === "solid" ? f.color : null;
	};
	const touchMain = () => {
		ed.select([button]);
		ed.updateNodes([button], (n) => (n.opacity = n.opacity === 1 ? 0.5 : 1));
	};
	return { ed, star, sun, button, inside, place, colour, touchMain };
}

describe("instances inside instances", () => {
	it("stay hidden or moved when the main component changes", () => {
		const { ed, inside, place, touchMain } = setup();
		const a = place();
		const id = inside(a).id;
		ed.select([id]);
		ed.setVisible([id], false);
		touchMain();
		expect(ed.doc.must(id).visible).toBe(false);
	});

	it("can be swapped in one instance, which keeps it", () => {
		const { ed, star, sun, button, inside, place, colour, touchMain } = setup();
		const a = place();
		const b = place();
		const at = { x: inside(a).x, y: inside(a).y };
		expect(ed.swapNested([inside(a).id], sun)).toBe(true);
		touchMain();
		expect([colour(a), colour(b), colour(button)]).toEqual(["#00ff00", "#ff0000", "#ff0000"]);
		expect({ x: inside(a).x, y: inside(a).y }).toEqual(at);
		// Changes to the icon it was swapped to come through.
		const shape = ed.doc.descendants(sun).find((n) => n.name === "Shape") as DNode;
		ed.select([shape.id]);
		ed.updateNodes([shape.id], (n) => (n.fills = [{ type: "solid", color: "#0000ff", opacity: 1, visible: true }]));
		expect([colour(a), colour(b)]).toEqual(["#0000ff", "#ff0000"]);
		ed.select([a]);
		ed.resetSelection();
		expect([inside(a).instanceOf, colour(a)]).toEqual([star, "#ff0000"]);
	});

	it("follow a swap in the main component, except where swapped themselves", () => {
		const { ed, star, sun, button, inside, place, colour } = setup();
		const a = place();
		ed.swapNested([inside(button).id], sun);
		expect([colour(button), colour(a)]).toEqual(["#00ff00", "#00ff00"]);
		ed.swapNested([inside(a).id], star);
		ed.undo();
		ed.redo();
		expect([colour(button), colour(a)]).toEqual(["#00ff00", "#ff0000"]);
	});

	it("take a swap to the main component with the other changes", () => {
		const { ed, sun, button, inside, place, colour } = setup();
		const a = place();
		const b = place();
		ed.swapNested([inside(a).id], sun);
		ed.select([a]);
		expect(ed.pushToMain()).toBe(true);
		expect([a, b, button].map(colour)).toEqual(["#00ff00", "#00ff00", "#00ff00"]);
		expect(inside(a).overrides).toBeUndefined();
	});

	it("can't hold the component they are in", () => {
		const { ed, button, inside, place } = setup();
		const a = place();
		expect(ed.swapNested([inside(button).id], button)).toBe(false);
		expect(ed.swapNested([inside(a).id], button)).toBe(false);
	});
});

describe("properties that swap an instance", () => {
	it("are listed, set per instance, and survive changing the default", () => {
		const { ed, star, sun, button, inside, place, colour } = setup();
		ed.expose([inside(button).id], "swap", "Icon");
		const a = place();
		const prop = () => componentProperties(ed.doc, a).find((p) => p.kind === "swap");
		expect(prop()).toMatchObject({ name: "Icon", kind: "swap" });
		ed.setProperty(prop() as never, sun);
		expect(colour(a)).toBe("#00ff00");
		expect(prop()?.name).toBe("Icon");
		ed.setProperty(componentProperties(ed.doc, button)[0], sun);
		expect(componentProperties(ed.doc, button)[0].name).toBe("Icon");
		ed.setProperty(componentProperties(ed.doc, button)[0], star);
		expect([colour(button), colour(a)]).toEqual(["#ff0000", "#00ff00"]);
	});
});

describe("component sets", () => {
	it("keep the description, find a layer in every variant and rename a value everywhere", () => {
		const { ed, button } = setup();
		ed.describe(button, { description: "For the **main** action", docs: "Buttons" });
		ed.addVariant(button);
		const set = ed.doc.must(ed.doc.must(button).parent as string);
		expect([set.description, set.docs, ed.doc.must(button).description]).toEqual(["For the **main** action", "Buttons", undefined]);
		const label = ed.doc.descendants(button).find((n) => n.name === "Label") as DNode;
		expect(sameInVariants(ed.doc, label.id)).toHaveLength(2);
		expect(ed.renameVariantValue(set.id, "Property 1", "Default", "Small")).toBe(true);
		expect(variantProperties(ed.doc, set.id).get("Property 1")).toContain("Small");
		ed.createInstanceOf(button, { x: 2000, y: 0 }, true);
		expect(ed.selectedNodes()[0].description).toBeUndefined();
	});
});
