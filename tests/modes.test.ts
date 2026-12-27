import { describe, expect, it, vi } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor, type EditorMode } from "../src/engine/editor";
import { cssOf, spacing } from "../src/engine/inspect";
import type { Interaction } from "../src/engine/interaction";
import { handleKeyDown, type KeyHost } from "../src/engine/keys";
import { addInteraction, ProtoEditor } from "../src/engine/proto-edit";
import { interactionsOf, prototypeIssues, triggerLabel } from "../src/engine/prototype";
import type { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

function setup(mode: EditorMode = "design") {
	const ed = new Editor(emptyFile(), measurer);
	const frame = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 }, { name: "Home" });
	const card = ed.createNode("frame", { x: 20, y: 20, width: 100, height: 100 }, { name: "Card" }, frame.id);
	const rect = ed.createNode("rect", { x: 30, y: 30, width: 20, height: 20 }, { name: "Dot" }, card.id);
	ed.select([rect.id]);
	ed.panelMode = mode;
	ed.inspectMode = mode === "inspect";
	const blocked = vi.fn();
	ed.on("blocked", blocked);
	const host = { copy: vi.fn(), paste: vi.fn(async () => {}), setModeAt: vi.fn(), endPlacing: vi.fn() } satisfies KeyHost;
	const pointer = { updateCursor() {}, abortDrag: () => false, releaseDrag() {}, pen: { key: () => false, finish() {} }, crop: { active: false }, proto: new ProtoEditor(ed) } as unknown as Interaction;
	const press = (key: string, code: string, mods: Partial<KeyboardEvent> = {}) =>
		handleKeyDown({ key, code, target: null, altKey: false, shiftKey: false, metaKey: false, ctrlKey: false, ...mods } as KeyboardEvent, ed, pointer, host);
	return { ed, frame, card, rect, blocked, host, press };
}

describe("modes", () => {
	it("picks a colour for the selection with control and I, only where layers can change", () => {
		const pickColor = vi.fn();
		const design = setup("design");
		Object.assign(design.host, { pickColor });
		expect(design.press("i", "KeyI", { ctrlKey: true })).toBe(true);
		expect(pickColor).toHaveBeenCalledTimes(1);
		expect(design.ed.tool).toBe("move");
		const review = setup("agent");
		Object.assign(review.host, { pickColor });
		review.press("i", "KeyI", { ctrlKey: true });
		expect(pickColor).toHaveBeenCalledTimes(1);
	});

	it("switches mode with option and a digit, in every mode", () => {
		for (const mode of ["design", "prototype", "agent", "inspect"] as const) {
			const { host, press } = setup(mode);
			expect(press("¡", "Digit1", { altKey: true })).toBe(true);
			press("¢", "Digit4", { altKey: true });
			expect(host.setModeAt.mock.calls).toEqual([[0], [3]]);
		}
	});

	it("keeps layers as they are outside Design, and says so", () => {
		for (const mode of ["prototype", "agent", "inspect"] as const) {
			const { ed, rect, blocked, host, press } = setup(mode);
			const before = JSON.stringify(ed.doc.toFile());
			press("Backspace", "Backspace");
			press("ArrowLeft", "ArrowLeft");
			press("d", "KeyD", { metaKey: true });
			press("v", "KeyV", { metaKey: true });
			press("å", "KeyA", { altKey: true });
			press("r", "KeyR");
			expect(JSON.stringify(ed.doc.toFile())).toBe(before);
			expect(ed.tool).toBe("move");
			expect(host.paste).not.toHaveBeenCalled();
			expect(blocked).toHaveBeenCalledTimes(6);
			// Looking around and copying still work.
			press("c", "KeyC", { metaKey: true });
			expect(host.copy).toHaveBeenCalledTimes(1);
			press("h", "KeyH");
			expect(ed.tool).toBe("hand");
			expect(ed.selection).toEqual([rect.id]);
		}
	});

	it("edits in Design as before", () => {
		const { ed, rect, blocked, press } = setup();
		press("Backspace", "Backspace");
		expect(ed.doc.get(rect.id)).toBeUndefined();
		expect(blocked).not.toHaveBeenCalled();
	});

	it("undoes links in Prototype, and nothing in Dev", () => {
		const { ed, rect, press } = setup("prototype");
		addInteraction(ed, rect.id);
		expect(interactionsOf(ed.doc.get(rect.id))).toHaveLength(1);
		ed.panelMode = "inspect";
		press("z", "KeyZ", { metaKey: true });
		expect(interactionsOf(ed.doc.get(rect.id))).toHaveLength(1);
		ed.panelMode = "prototype";
		press("z", "KeyZ", { metaKey: true });
		expect(interactionsOf(ed.doc.get(rect.id))).toHaveLength(0);
	});

	it("deletes a picked link in Prototype but not the layer", () => {
		const { ed, rect, press } = setup("prototype");
		addInteraction(ed, rect.id);
		press("Backspace", "Backspace");
		expect(ed.doc.get(rect.id)).toBeDefined();
		expect(interactionsOf(ed.doc.get(rect.id))).toHaveLength(0);
	});

	it("picks the deepest layer in Dev, and its holder with ⌘", () => {
		const { ed, card, rect } = setup("inspect");
		ed.select([]);
		const path = ed.hitPath({ x: 35, y: 35 });
		expect(ed.resolveTarget(path, false)?.id).toBe(rect.id);
		expect(ed.resolveTarget(path, true)?.id).toBe(card.id);
	});
});

describe("Dev facts", () => {
	it("measures the space between two layers, beside or inside each other", () => {
		const { ed, frame, card, rect } = setup();
		const other = ed.createNode("rect", { x: 150, y: 30, width: 20, height: 20 }, {}, frame.id);
		expect(spacing(ed.doc, card.id, other.id)).toEqual([{ label: "Across", value: "30px" }]);
		expect(spacing(ed.doc, card.id, rect.id).map((r) => `${r.label} ${r.value}`).sort()).toEqual(["Bottom 70px", "Left 10px", "Right 70px", "Top 10px"]);
	});

	it("names each layer's CSS when there are several", () => {
		const { ed, card, rect } = setup();
		expect(cssOf(ed.doc, [rect.id])).not.toContain("/*");
		const both = cssOf(ed.doc, [card.id, rect.id]);
		expect(both).toContain("/* Card */");
		expect(both).toContain("/* Dot */");
	});
});

describe("prototype checks", () => {
	const build = () => {
		const ed = new Editor(emptyFile(), measurer);
		const screen = (name: string, x: number) => ed.createNode("frame", { x, y: 0, width: 100, height: 100 }, { name });
		const [home, cart, lost] = [screen("Home", 0), screen("Cart", 200), screen("Lost", 400)];
		const button = ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, { name: "Button" }, home.id);
		return { ed, home, cart, lost, button };
	};

	it("says nothing until the page has links", () => {
		const { ed } = build();
		expect(prototypeIssues(ed.doc, ed.pageId)).toEqual([]);
	});

	it("finds unreachable screens, dead ends and missing targets", () => {
		const { ed, cart, lost, button } = build();
		ed.updateNodes([button.id], (n) => (n.interactions = [{ action: "navigate", target: cart.id }, { action: "navigate", target: "gone", trigger: "hover" }]));
		expect(prototypeIssues(ed.doc, ed.pageId).map((i) => [i.kind, i.id])).toEqual([["missing", button.id], ["dead-end", cart.id], ["unreachable", lost.id]]);
		ed.updateNodes([ed.pageId], (p) => (p.flows = [{ frame: lost.id, name: "Other" }]));
		expect(prototypeIssues(ed.doc, ed.pageId).filter((i) => i.kind === "unreachable").map((i) => i.name)).toEqual(["Home", "Cart"]);
	});

	it("lets an overlay have no way out", () => {
		const { ed, cart, button } = build();
		ed.updateNodes([button.id], (n) => (n.interactions = [{ action: "overlay", target: cart.id }]));
		expect(prototypeIssues(ed.doc, ed.pageId).some((i) => i.id === cart.id)).toBe(false);
	});

	it("names triggers for the arrows", () => {
		expect(triggerLabel({ action: "back" })).toBe("Click");
		expect(triggerLabel({ action: "back", trigger: "delay", delay: 1200 })).toBe("After 1200 ms");
	});
});
