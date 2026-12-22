import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

describe("copy names", () => {
	it("numbers copies of top-level frames and keeps names inside frames", () => {
		const ed = new Editor(emptyFile(), measurer);
		const home = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 });
		ed.rename(home.id, "Home");
		const card = ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, {}, home.id);
		ed.rename(card.id, "Card");
		ed.select([home.id]);
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Home 2");
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Home 3");
		// The copy's children keep their names.
		expect(ed.doc.must(ed.selectedNodes()[0].children[0]).name).toBe("Card");
		ed.select([card.id]);
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Card");
		// Names with special characters still count up.
		ed.rename(home.id, "Sign in (v1)");
		ed.select([home.id]);
		ed.duplicateSelection();
		expect(ed.selectedNodes()[0].name).toBe("Sign in (v1) 2");
	});
});

describe("placing instances", () => {
	it("never puts an instance inside its own component or another instance", async () => {
		const { applyAgentOps } = await import("../src/engine/agent");
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "page", props: { name: "Page", width: 800, height: 600 } },
			{ op: "create", type: "frame", ref: "card", parent: "$page", props: { name: "Card", x: 100, y: 100, width: 300, height: 200 } },
			{ op: "create", type: "rect", parent: "$card", props: { name: "Body", x: 10, y: 10, width: 50, height: 50 } },
			{ op: "create_component", id: "$card" },
		]);
		const inside = ed.createInstanceOf(r.created.card, { x: 150, y: 150 });
		expect(inside?.parent).toBe(r.created.page);
		const again = ed.createInstanceOf(r.created.card, { x: (inside?.x ?? 0) + 5, y: (inside?.y ?? 0) + 5 });
		expect(again?.parent).toBe(r.created.page);
	});
});
