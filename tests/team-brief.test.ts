import { describe, expect, it } from "vitest";
import { TEAM_MODELS, modelArgs, noteBrief, teamBrief, type TeamMember } from "../src/mcp/team-brief";

const members: TeamMember[] = [
	{ name: "Variation 1", frameId: "f1", frameName: "Home · Variation 1" },
	{ name: "Variation 2", frameId: "f2", frameName: "Home · Variation 2" },
];

describe("briefs for several agents", () => {
	it("gives each variation its own frame and direction", () => {
		const a = teamBrief({ mode: "variations", file: "Designs/Home.design", brief: "Make it feel premium", member: members[0], index: 0, members });
		const b = teamBrief({ mode: "variations", file: "Designs/Home.design", brief: "Make it feel premium", member: members[1], index: 1, members });
		expect(a).toContain('Your frame is "Home · Variation 1" (id f1)');
		expect(a).toContain('"Home · Variation 2"; leave those alone');
		expect(a).toContain("variation 1 of 2");
		expect(b).toContain("bolder");
		expect(a).toContain("The brief: Make it feel premium");
		expect(a).toContain('Pass file: "Designs/Home.design"');
	});

	it("asks split work to stay consistent", () => {
		const s = teamBrief({ mode: "split", file: "a.design", brief: "", member: members[0], index: 0, members });
		expect(s).toContain("split by frame");
		expect(s).toContain("Improve this design.");
	});
});

describe("variation directions", () => {
	it("uses the direction picked for a variation", () => {
		const s = teamBrief({ mode: "variations", file: "a.design", brief: "x", member: members[0], index: 0, members, lean: 3 });
		expect(s).toContain("Simplify");
	});
});

describe("agent model", () => {
	it("starts on a picked model, or leaves Claude Code's default", () => {
		expect(modelArgs("sonnet")).toEqual(["--model", "sonnet"]);
		expect(modelArgs("claude-opus-5-6[1m]")).toEqual(["--model", "claude-opus-5-6[1m]"]);
		expect(modelArgs("")).toEqual([]);
		expect(modelArgs(undefined)).toEqual([]);
		expect(modelArgs("opus; rm -rf ~")).toEqual([]);
	});

	it("offers the default first", () => {
		expect(TEAM_MODELS[0].value).toBe("");
	});
});

describe("noteBrief", () => {
	it("points the agent at the note, its links and the new design", () => {
		const t = noteBrief({ note: "Projects/Checkout.md", file: "Projects/Checkout.design", links: ["Research/Interviews", "Brand"], extra: "Mobile first." });
		expect(t).toContain('read_note ("Projects/Checkout.md")');
		expect(t).toContain('"Research/Interviews", "Brand"');
		expect(t).toContain('file: "Projects/Checkout.design"');
		expect(t).toContain("The user adds: Mobile first.");
		expect(noteBrief({ note: "A.md", file: "A.design", links: [] })).not.toContain("notes it links to");
	});
});
