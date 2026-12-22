import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { applyAgentOps } from "../src/engine/agent";
import { scopeRefusal } from "../src/engine/agent-scope";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

function twoFrames() {
	const ed = new Editor(emptyFile(), measurer);
	const r = applyAgentOps(ed, [
		{ op: "create", type: "frame", ref: "a", props: { name: "Variation 1", width: 200, height: 200 } },
		{ op: "create", type: "text", parent: "$a", ref: "t", props: { text: "Hi" } },
		{ op: "create", type: "frame", ref: "b", props: { name: "Variation 2", x: 300, width: 200, height: 200 } },
	]);
	return { ed, a: r.created.a, t: r.created.t, b: r.created.b };
}

describe("keeping an agent to its frame", () => {
	it("allows changes inside the frame", () => {
		const { ed, a, t } = twoFrames();
		expect(
			scopeRefusal(ed.doc, [
				{ op: "update", id: a, props: { fill: "#fff" } },
				{ op: "update", id: t, props: { text: "Hello" } },
				{ op: "create", type: "frame", parent: a, ref: "row" },
				{ op: "create", type: "text", parent: "$row" },
				{ op: "delete", id: t },
			], [a]),
		).toBeNull();
	});

	it("refuses changes elsewhere, and to shared tokens", () => {
		const { ed, a, t, b } = twoFrames();
		expect(scopeRefusal(ed.doc, [{ op: "update", id: b, props: { fill: "#000" } }], [a])).toMatch(/outside your frame \(Variation 1\)/);
		expect(scopeRefusal(ed.doc, [{ op: "create", type: "rect" }], [a])).toMatch(/its parent/);
		expect(scopeRefusal(ed.doc, [{ op: "move", id: t, parent: b }], [a])).toMatch(/outside/);
		expect(scopeRefusal(ed.doc, [{ op: "delete", id: a }], [a])).toMatch(/own frame/);
		expect(scopeRefusal(ed.doc, [{ op: "add_variable", type: "color", name: "x" }], [a])).toMatch(/tokens are shared/);
	});
});

describe("agent edits on instances", () => {
	it("keeps an agent's change to an instance's layer as an override", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "btn", props: { name: "Button", width: 80, height: 32 } },
			{ op: "create", type: "text", parent: "$btn", ref: "label", props: { text: "Open" } },
			{ op: "create_component", id: "$btn" },
			{ op: "create_instance", main: "$btn", x: 200, y: 0, ref: "copy" },
		]);
		const inst = ed.doc.must(r.created.copy);
		const label = inst.children[0];
		ed.select([]);
		applyAgentOps(ed, [{ op: "update", id: label, props: { text: "Save" } }]);
		expect(ed.doc.must(label).text).toBe("Save");
		expect(ed.doc.must(label).overrides).toContain("text");
		// The main changing colour still reaches the instance, and the label stays.
		applyAgentOps(ed, [{ op: "update", id: r.created.label, props: { fill: "#ff0000" } }]);
		expect(ed.doc.must(label).text).toBe("Save");
		expect(ed.doc.must(label).fills[0]).toMatchObject({ color: "#ff0000" });
	});
});
