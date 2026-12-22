import { describe, expect, it } from "vitest";
import { applyAgentOps } from "../src/engine/agent";
import { DESIGN_SYSTEMS, designSystemCollection, findDesignSystem, isDark } from "../src/engine/design-systems";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";
import { collections, resolveVariable } from "../src/engine/variables";
import { topicText } from "../src/mcp/guides";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };
const HEX = /^#[0-9a-f]{6}$/;

describe("ready-made design systems", () => {
	it("ships many systems, each with the core colour roles in every mode", () => {
		expect(DESIGN_SYSTEMS.length).toBeGreaterThan(60);
		const ids = new Set<string>();
		for (const s of DESIGN_SYSTEMS) {
			expect(ids.has(s.id)).toBe(false);
			ids.add(s.id);
			for (const role of ["background", "foreground", "primary", "primary-foreground", "border", "muted-foreground"]) {
				const vals = s.colors[role];
				expect(vals, `${s.id} ${role}`).toBeDefined();
				expect(vals.length).toBe(s.dark ? 2 : 1);
				for (const v of vals) expect(v).toMatch(HEX);
			}
			for (const r of ["radius-sm", "radius-md", "radius-lg", "radius-xl"]) expect(s.numbers[r]).toBeGreaterThanOrEqual(0);
		}
	});

	it("names a single mode after its ground and gives dual systems Light and Dark", () => {
		const dual = DESIGN_SYSTEMS.find((s) => s.dark)!;
		expect(designSystemCollection(dual).modes.map((m) => m.name)).toEqual(["Light", "Dark"]);
		const darkOnly = DESIGN_SYSTEMS.find((s) => !s.dark && isDark(s))!;
		expect(designSystemCollection(darkOnly).modes.map((m) => m.name)).toEqual(["Dark"]);
	});

	it("replaces an empty starter collection, and refreshes in place when added again", () => {
		const ed = new Editor(emptyFile(), measurer);
		ed.addVariable("color", "temp");
		ed.editVariables("clear", (cols) => (cols[0].variables = []));
		const sys = findDesignSystem("Atelier")!;
		const id = ed.addDesignSystem(sys);
		expect(collections(ed.doc).map((c) => c.name)).toEqual(["Atelier"]);

		const rect = makeNode("rect", { name: "Button" });
		ed.transact("add", (tx) => tx.insert(rect, ed.pageId));
		const primary = collections(ed.doc)[0].variables.find((v) => v.name === "primary")!;
		ed.transact("bind", (tx) => tx.mutate(rect.id, (n) => (n.bindings = { "fills.0.color": primary.id })));
		ed.editVariables("change", (cols) => (cols[0].variables.find((v) => v.name === "primary")!.values[cols[0].modes[0].id] = "#123456"));

		expect(ed.addDesignSystem(sys)).toBe(id);
		const after = collections(ed.doc);
		expect(after.length).toBe(1);
		expect(after[0].variables.length).toBe(Object.keys(sys.colors).length + Object.keys(sys.numbers).length);
		expect(resolveVariable(ed.doc, rect.id, primary.id)).toBe(sys.colors.primary[0]);
	});

	it("lets an agent add a system and bind to it by name", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "add_design_system", name: "atelier" },
			{ op: "create", type: "rect", ref: "b", props: { name: "Button" } },
			{ op: "bind", id: "$b", path: "fills.0.color", variable: "Atelier/primary" },
		] as never);
		const b = ed.doc.must(r.created.b);
		expect((b.fills[0] as { color: string }).color).toBe(findDesignSystem("Atelier")!.colors.primary[0]);
		expect(() => applyAgentOps(ed, [{ op: "add_design_system", name: "nope" }] as never)).toThrow(/no design system/);
	});

	it("lists every system in the agent guide", () => {
		const text = topicText("design-systems")!;
		for (const s of DESIGN_SYSTEMS) expect(text).toContain(`- ${s.name}:`);
	});
});
