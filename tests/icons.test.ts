import { afterEach, describe, expect, it } from "vitest";
import { iconDrawing, iconFit, iconSvgBody, parseIconSvg, setIconProvider } from "../src/engine/icons";
import { makeNode } from "../src/engine/document";
import { applyAgentOps } from "../src/engine/agent";
import { Editor } from "../src/engine/editor";
import { emptyFile } from "../src/engine/document";

const HEART = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><circle cx="12" cy="12" r="3"/><rect x="2" y="2" width="4" height="4" rx="1"/><line x1="0" y1="0" x2="4" y2="4"/><polyline points="1 1 2 2 3 1"/></svg>`;

afterEach(() => setIconProvider(null));

describe("icons", () => {
	it("reads a stroked icon's shapes", () => {
		const d = parseIconSvg(HEART);
		expect(d.box).toEqual([0, 0, 24, 24]);
		expect(d.strokeWidth).toBe(2);
		expect(d.shapes).toHaveLength(5);
		expect(d.shapes.every((s) => s.stroked && !s.filled)).toBe(true);
		expect(d.shapes[1].d).toMatch(/^M9 12A3 3/);
		expect(d.shapes[3].d).toBe("M0 0L4 4");
		expect(d.shapes[4].d).toBe("M1 1L2 2L3 1");
	});

	it("fills shapes in an icon without fill or stroke settings", () => {
		const d = parseIconSvg(`<svg viewBox="0 0 100 100"><path d="M0 0h10v10z"/></svg>`);
		expect(d.shapes[0]).toMatchObject({ filled: true, stroked: false });
	});

	it("fits the drawing in the box, centred", () => {
		const d = parseIconSvg(HEART);
		expect(iconFit(d, 48, 24)).toEqual({ scale: 1, x: 12, y: 0 });
	});

	it("asks the provider once per icon", () => {
		let calls = 0;
		setIconProvider((set, name) => {
			calls++;
			return set === "lucide" && name === "heart" ? HEART : null;
		});
		expect(iconDrawing("lucide", "heart")).not.toBeNull();
		expect(iconDrawing("lucide", "heart")).not.toBeNull();
		expect(iconDrawing("lucide", "nope")).toBeNull();
		expect(calls).toBe(2);
	});

	it("exports in the layer's colour", () => {
		setIconProvider(() => HEART);
		const n = makeNode("icon", { width: 48, height: 48 });
		const svg = iconSvgBody(n, "#ff0000");
		expect(svg).toContain('stroke="#ff0000"');
		expect(svg).toContain("scale(2)");
	});

	it("lets agents add an icon", () => {
		const ed = new Editor(emptyFile(), { measure: (t, s) => t.length * s.fontSize * 0.5 });
		const r = applyAgentOps(ed, [{ op: "create", type: "icon", ref: "i", props: { icon: "star", width: 32, height: 32, fill: "#123456" } }]);
		const n = ed.doc.must(r.created.i);
		expect(n).toMatchObject({ type: "icon", icon: "star", iconSet: "lucide", width: 32 });
		expect(() => applyAgentOps(ed, [{ op: "update", id: n.id, props: { icon: "" } }])).toThrow(/icon name/);
	});
});

describe("icon stroke settings", () => {
	it("takes stroke settings from groups and shapes", () => {
		const d = parseIconSvg(`<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-linecap="square" stroke-width="1.5"><path d="M0 0L4 4"/><path stroke-width="3" d="M1 1L2 2"/></g></svg>`);
		expect(d.strokeWidth).toBe(1.5);
		expect(d.linecap).toBe("square");
		expect(d.shapes.map((s) => [s.stroked, s.filled, s.width])).toEqual([[true, false, 1.5], [true, false, 3]]);
	});
});
