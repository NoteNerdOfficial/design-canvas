import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { blendFrame, connections, distanceToCurve, easingCss, easingFn, EASINGS, Flow, flowFrames, hotspotAt, hotspots, interactionsOf, linkCurve, matchLayers, reverseDirection, topFrameOf, transitionOf } from "../src/engine/prototype";
import { Doc, clone } from "../src/engine/document";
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

	it("goes forward and retraces the way back with the transition that came", () => {
		const { ed, home, cart, done } = setup();
		const flow = new Flow(ed.doc, home.id);
		const push = { type: "push" as const, direction: "left" as const, easing: "gentle" as const, duration: 400 };
		expect(flow.go(cart.id, push)).toBe(true);
		expect(flow.go(cart.id, push)).toBe(false);
		flow.jump(done.id);
		expect(flow.back()?.frame).toBe(cart.id);
		expect(flow.back()).toEqual({ frame: home.id, transition: push });
		expect(flow.back()).toBeNull();
		flow.go(cart.id, push);
		flow.reset(home.id);
		expect(flow.canGoBack).toBe(false);
	});

	it("reads old one-word transitions and fills in the rest", () => {
		expect(transitionOf({ action: "navigate", transition: "slide" })).toEqual({ type: "move-in", direction: "left", easing: "ease-out", duration: 300 });
		expect(transitionOf({ action: "back" }).type).toBe("dissolve");
		expect(transitionOf({ action: "navigate", transition: { type: "smart", easing: "bouncy" } })).toMatchObject({ type: "smart", easing: "bouncy", duration: 300 });
		expect(reverseDirection("up")).toBe("down");
	});

	it("keeps an old single interaction as the first of a list", () => {
		const { ed, button, cart } = setup();
		expect(interactionsOf(ed.doc.must(button.id))).toEqual([{ action: "navigate", target: cart.id, transition: "slide" }]);
	});

	it("has easings that start at 0 and settle at 1, with springs overshooting", () => {
		for (const e of EASINGS) {
			const f = easingFn(e.easing);
			expect(f(0)).toBeCloseTo(0, 2);
			expect(f(1)).toBeCloseTo(1, 2);
			expect(easingCss(e.easing)).toMatch(/^(linear|ease|cubic-bezier|linear\()/);
		}
		const bouncy = easingFn("bouncy");
		expect(Math.max(...Array.from({ length: 50 }, (_, i) => bouncy(i / 49)))).toBeGreaterThan(1);
	});

	it("draws a link curve that the pointer can find", () => {
		const c = linkCurve({ x: 0, y: 0, width: 50, height: 20 }, { x: 200, y: 100, width: 80, height: 80 });
		expect(c.start.x).toBe(50);
		expect(c.end.x).toBe(200);
		expect(distanceToCurve(c, c.start)).toBeLessThan(1);
		expect(distanceToCurve(c, { x: 125, y: -200 })).toBeGreaterThan(50);
	});

	it("pairs layers by name across screens and blends between them", () => {
		const { ed, home, cart } = setup();
		const a = ed.createNode("rect", { x: 10, y: 60, width: 20, height: 20 }, { name: "Dot", fills: [{ type: "solid", color: "#000000", opacity: 1, visible: true }] }, home.id);
		const b = ed.createNode("rect", { x: 260, y: 60, width: 40, height: 20 }, { name: "Dot", fills: [{ type: "solid", color: "#ffffff", opacity: 1, visible: true }] }, cart.id);
		const m = matchLayers(ed.doc, home.id, cart.id);
		expect(m.get(b.id)).toBe(a.id);
		const copy = new Doc(clone(ed.doc.toFile()));
		blendFrame(ed.doc, copy, cart.id, m, 0.5);
		const mid = copy.must(b.id);
		expect(mid.width).toBe(30);
		expect(mid.x).toBe((ed.doc.must(a.id).x + ed.doc.must(b.id).x) / 2);
		expect(mid.fills[0]).toMatchObject({ color: "#808080" });
	});

	it("lists links between frames and drops ones whose frame is gone", () => {
		const { ed, cart, button } = setup();
		expect(connections(ed.doc, ed.pageId)).toEqual([{ from: button.id, to: cart.id, index: 0, action: "navigate" }]);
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
		expect(interactionsOf(ed.doc.must(r.created.b))).toEqual([{ action: "navigate", target: cart.id, transition: { type: "push" } }]);
		expect(() => applyAgentOps(ed, [{ op: "update", id: r.created.b, props: { interaction: { action: "navigate", target: "Nowhere" } } }])).toThrow(/no frame Nowhere/);
	});

	it("builds a whole prototype: triggers, overlays, scrolling and flows", () => {
		const { ed, home, cart, done } = setup();
		applyAgentOps(ed, [
			{ op: "update", id: home.id, props: { protoScroll: "vertical", interactions: [{ trigger: "key", key: "ArrowRight", action: "navigate", target: "Cart", transition: { type: "smart", easing: "gentle", duration: 500 } }] } },
			{ op: "create", type: "rect", parent: home.id, ref: "menu", props: { x: 0, y: 0, width: 20, height: 20, scrollFixed: true, interactions: [{ trigger: "hover", action: "overlay", target: "Done", overlay: { position: "top-right", background: "#00000040" } }, { trigger: "delay", delay: 1500, action: "back" }] } },
			{ op: "update", id: ed.pageId, props: { flows: [{ frame: "Home", name: "Checkout" }], protoBackground: "#101010" } },
		]);
		const h = ed.doc.must(home.id);
		expect(h.protoScroll).toBe("vertical");
		expect(interactionsOf(h)[0]).toMatchObject({ trigger: "key", key: "ArrowRight", target: cart.id, transition: { type: "smart", easing: "gentle", duration: 500 } });
		const menu = ed.doc.must(h.children[h.children.length - 1]);
		expect(menu.scrollFixed).toBe(true);
		expect(interactionsOf(menu)).toEqual([
			{ trigger: "hover", action: "overlay", target: done.id, overlay: { position: "top-right", background: "#00000040" } },
			{ trigger: "delay", delay: 1500, action: "back" },
		]);
		expect(ed.page.flows).toEqual([{ frame: home.id, name: "Checkout" }]);
		expect(ed.page.protoBackground).toBe("#101010");
		expect(() => applyAgentOps(ed, [{ op: "update", id: home.id, props: { interactions: [{ trigger: "wink" as never, action: "back" }] } }])).toThrow(/trigger/);
		expect(() => applyAgentOps(ed, [{ op: "update", id: home.id, props: { interactions: [{ action: "navigate", target: "Cart", transition: { type: "warp" as never } }] } }])).toThrow(/transition.type/);
	});
});
