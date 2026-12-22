import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { connections, Flow, flowFrames, hotspotAt, hotspots, topFrameOf } from "../src/engine/prototype";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

function setup() {
	const ed = new Editor(emptyFile(), measurer);
	const home = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 }, { name: "Home" });
	const cart = ed.createNode("frame", { x: 200, y: 0, width: 100, height: 100 }, { name: "Cart" });
	const done = ed.createNode("frame", { x: 0, y: 300, width: 100, height: 100 }, { name: "Done" });
	const button = ed.createNode("frame", { x: 10, y: 10, width: 60, height: 30 }, { name: "Button", interaction: { action: "navigate", target: cart.id, transition: "slide" } }, home.id);
	const label = ed.createNode("text", { x: 15, y: 15, width: 30, height: 20 }, { text: "Go" }, button.id);
	const back = ed.createNode("rect", { x: 210, y: 10, width: 20, height: 20 }, { interaction: { action: "back" } }, cart.id);
	return { ed, home, cart, done, button, label, back };
}

describe("prototypes", () => {
	it("reads frames row by row", () => {
		const { ed, home, cart, done } = setup();
		expect(flowFrames(ed.doc, ed.pageId)).toEqual([home.id, cart.id, done.id]);
	});

	it("finds what a click acts on, through the layers inside it", () => {
		const { ed, home, button, label } = setup();
		expect(hotspotAt(ed.doc, home.id, { x: 20, y: 20 })?.id).toBe(button.id);
		expect(topFrameOf(ed.doc, label.id)).toBe(home.id);
		expect(hotspotAt(ed.doc, home.id, { x: 90, y: 90 })).toBeNull();
		expect(hotspots(ed.doc, home.id).map((n) => n.id)).toEqual([button.id]);
	});

	it("goes forward and retraces the way back", () => {
		const { ed, home, cart, button, back } = setup();
		const flow = new Flow(ed.doc, home.id);
		expect(flow.follow(ed.doc.must(button.id).interaction!)).toEqual({ frame: cart.id, transition: "slide", back: false });
		expect(flow.follow(ed.doc.must(back.id).interaction!)).toEqual({ frame: home.id, transition: "dissolve", back: true });
		expect(flow.follow({ action: "back" })).toBeNull();
		expect(flow.follow({ action: "open", target: "Spec" })).toEqual({ open: "Spec" });
	});

	it("lists links between frames and drops ones whose frame is gone", () => {
		const { ed, cart, button } = setup();
		expect(connections(ed.doc, ed.pageId)).toEqual([{ from: button.id, to: cart.id }]);
		ed.select([cart.id]);
		ed.deleteSelection();
		expect(connections(ed.doc, ed.pageId)).toEqual([]);
	});
});

import { applyAgentOps } from "../src/engine/agent";

describe("agents and prototypes", () => {
	it("links a layer to a frame by name and reads it back", () => {
		const { ed, home, cart } = setup();
		const r = applyAgentOps(ed, [{ op: "create", type: "rect", parent: home.id, ref: "b", props: { x: 0, y: 60, width: 40, height: 20, interaction: { action: "navigate", target: "cart", transition: "push" } } }]);
		expect(ed.doc.must(r.created.b).interaction).toEqual({ action: "navigate", target: cart.id, transition: "push" });
		expect(() => applyAgentOps(ed, [{ op: "update", id: r.created.b, props: { interaction: { action: "navigate", target: "Nowhere" } } }])).toThrow(/no frame Nowhere/);
	});
});
