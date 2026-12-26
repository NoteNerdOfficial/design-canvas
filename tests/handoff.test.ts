import { describe, expect, it } from "vitest";
import { codeBrief, handoffText } from "../src/mcp/handoff";
import { toCode } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { applyAgentOps } from "../src/engine/agent";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

describe("handoff", () => {
	it("gives the agent the way to work, the images on disk, the notes and the reference code", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "f", props: { name: "Profile", width: 390, height: 600, layout: { direction: "vertical", gap: 16, padding: 24 }, sizing: { h: "fixed", v: "fixed" } } },
			{ op: "create", type: "rect", parent: "$f", props: { name: "Avatar", width: 64, height: 64, fills: [{ type: "image", path: "img/me.png", mode: "fill", opacity: 1, visible: true }] } },
		]);
		const id = r.created.f;
		const text = handoffText({
			design: "App.design",
			node: ed.doc.must(id),
			code: toCode(ed.doc, id, { format: "jsx" }),
			format: "jsx",
			notes: "## Brief\nA profile screen.",
			imagePath: (p) => `/disk/${p}`,
			shotScale: 2,
		});
		expect(text).toContain('# Handoff: "Profile" (390 × 600) from App.design');
		expect(text).toContain("codebase's own stack");
		expect(text).toContain("- img/me.png (on disk: /disk/img/me.png)");
		expect(text).toContain("A profile screen.");
		expect(text).toContain("```jsx\nexport function Profile()");
		expect(text).not.toContain("## Components it uses");
	});

	it("briefs the agent with the frame, the folder and the user's words", () => {
		const brief = codeBrief({ design: "App.design", frameId: "abc", frameName: "Profile", folder: "/code/app", extra: "Use our Card." });
		expect(brief).toContain('Build the frame "Profile" from the design App.design in the codebase at /code/app.');
		expect(brief).toContain('get_handoff with file "App.design" and id "abc"');
		expect(brief).toContain("The user adds (where this differs from the above, follow it): Use our Card.");
		expect(brief).toContain("the codebase wins");
	});

	it("tells a session already running where the message is from and what it needs", () => {
		const o = { design: "App.design", frameId: "abc", frameName: "Profile", folder: "/code/app" };
		expect(codeBrief({ ...o, existing: true })).toMatch(/^From Design Canvas in Obsidian\. This needs the design-canvas MCP tools/);
		expect(codeBrief({ ...o, existing: true })).toContain(codeBrief(o));
	});

	it("lets the design win when asked to match it exactly", () => {
		const brief = codeBrief({ design: "App.design", frameId: "abc", frameName: "Profile", folder: "/code/app", match: "design" });
		expect(brief).toContain("the design wins");
		expect(brief).not.toContain("the codebase wins");
		expect(brief).toContain("Don't change how existing components look");
	});
});
