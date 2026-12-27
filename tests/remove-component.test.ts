import { describe, expect, it } from "vitest";
import { type AgentOp, applyAgentOps } from "../src/engine/agent";
import { scopeRefusal } from "../src/engine/agent-scope";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";

const measurer = { measure: (t: string) => t.length * 8 };

/** A button component, a card component holding one, an instance of each on the page, and a frame of its own. */
function setup() {
	const ed = new Editor(emptyFile(), measurer);
	const run = (...ops: AgentOp[]) => applyAgentOps(ed, ops).created;
	const ids = run(
		{ op: "create", type: "frame", ref: "button", props: { name: "Button", width: 80, height: 30 } },
		{ op: "create", type: "text", ref: "label", parent: "$button", props: { name: "Label", text: "Go" } },
		{ op: "create_component", id: "$button" },
		{ op: "create", type: "frame", ref: "card", props: { name: "Card", x: 200, width: 200, height: 200 } },
		{ op: "create_instance", main: "$button", parent: "$card", x: 10, y: 10, ref: "inCard" },
		{ op: "create_component", id: "$card" },
		{ op: "create_instance", main: "$card", x: 500, y: 0, ref: "card2" },
		{ op: "create_instance", main: "$button", x: 0, y: 100, ref: "button2" },
	);
	const n = (id: string) => ed.doc.must(id);
	return { ed, run, ids, n };
}

describe("detach_instance", () => {
	it("turns an instance into plain layers that keep their look and stop following", () => {
		const { run, ids, n } = setup();
		run({ op: "detach_instance", id: ids.button2 });
		expect(n(ids.button2).instanceOf).toBeUndefined();
		const label = n(n(ids.button2).children[0]);
		run({ op: "update", id: ids.label, props: { text: "Stop" } });
		expect(n(label.id).text).toBe("Go");
		run({ op: "delete", id: label.id });
		expect(n(ids.button2).children).toEqual([]);
	});

	it("says what to detach when given something else", () => {
		const { run, ids, n } = setup();
		expect(() => run({ op: "detach_instance", id: ids.card })).toThrow(/not an instance/);
		expect(() => run({ op: "detach_instance", id: n(ids.card2).children[0] })).toThrow(new RegExp(ids.card2));
	});
});

describe("remove_component", () => {
	it("makes it a frame and its instances plain, also inside another component", () => {
		const { ed, run, ids, n } = setup();
		const mirrored = n(ids.card2).children[0];
		run({ op: "remove_component", id: ids.button });
		expect(n(ids.button).isComponent).toBeUndefined();
		for (const id of [ids.button2, ids.inCard, mirrored]) expect(n(id).instanceOf, id).toBeUndefined();
		// The card is still a component, and its instance still follows it, button included.
		run({ op: "update", id: n(ids.inCard).children[0], props: { text: "Buy" } });
		expect(n(n(mirrored).children[0]).text).toBe("Buy");
		expect(n(ids.card2).children).toEqual([mirrored]);
		ed.undo();
		ed.undo();
		expect(n(ids.button).isComponent).toBe(true);
		expect(n(ids.button2).instanceOf).toBe(ids.button);
	});

	it("takes a whole set, and sends a variant to its set", () => {
		const { ed, run, ids, n } = setup();
		ed.select([ids.button]);
		ed.addVariant(ids.button);
		const set = n(ids.button).parent as string;
		expect(n(set).isComponentSet).toBe(true);
		expect(() => run({ op: "remove_component", id: ids.button })).toThrow(new RegExp(set));
		run({ op: "remove_component", id: set });
		expect(n(set).isComponentSet).toBeUndefined();
		expect(n(set).children.some((c) => n(c).isComponent)).toBe(false);
		expect(n(ids.button2).instanceOf).toBeUndefined();
	});

	it("refuses an instance and, for an agent kept to its frame, a component used outside it", () => {
		const { ed, run, ids } = setup();
		expect(() => run({ op: "remove_component", id: ids.button2 })).toThrow(/detach_instance/);
		expect(scopeRefusal(ed.doc, [{ op: "remove_component", id: ids.button }], [ids.button])).toMatch(/instance/);
		expect(scopeRefusal(ed.doc, [{ op: "detach_instance", id: ids.button2 }], [ids.button2])).toBeNull();
	});

	it("is there for people too", () => {
		const { ed, ids, n } = setup();
		ed.select([ids.card]);
		expect(ed.removeComponents()).toBe(1);
		expect(n(ids.card2).instanceOf).toBeUndefined();
		// The button in it was an instance of its own there, and follows the button no more once detached.
		expect(n(ids.inCard).instanceOf).toBe(ids.button);
	});
});
