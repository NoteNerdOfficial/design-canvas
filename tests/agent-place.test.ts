import { describe, expect, it } from "vitest";
import { type OpenGroup, groupFor, groupOfDesign, groupRows } from "../src/engine/agent-place";
import { requestsName } from "../src/engine/agent-requests";

const g = (id: string, note: string | null = null, active = false): OpenGroup => ({ id, name: `Group ${id}`, note, active, agents: 0 });
const home = "Designs/Home.design";

describe("the group a new agent opens in", () => {
	it("is the design's own while it is open, else a new one", () => {
		expect(groupFor(home, undefined, [g("a"), g("b", home)])?.id).toBe("b");
		expect(groupFor(home, undefined, [g("a", "Other.design")])).toBeNull();
		expect(groupFor(home, undefined, [])).toBeNull();
	});

	it("is the selected one of several about the design, else the latest", () => {
		expect(groupOfDesign(home, [g("a", home, true), g("b", home)])?.id).toBe("a");
		expect(groupOfDesign(home, [g("a", home), g("b", home)])?.id).toBe("b");
	});

	it("is what was chosen, until that group closes", () => {
		const groups = [g("a"), g("b", home)];
		expect(groupFor(home, "group:a", groups)?.id).toBe("a");
		expect(groupFor(home, "new", groups)).toBeNull();
		expect(groupFor(home, "group:gone", groups)?.id).toBe("b");
	});

	it("gives rows to the current and the design's group, and to a single other", () => {
		const ids = (r: { near: OpenGroup[]; others: OpenGroup[] }) => [r.near.map((x) => x.id), r.others.map((x) => x.id)];
		const all = [g("a"), g("b", home), g("c"), g("d")];
		expect(ids(groupRows(home, all[2], all))).toEqual([["b", "c"], ["a", "d"]]);
		expect(ids(groupRows(home, all[1], all.slice(0, 2)))).toEqual([["b", "a"], []]);
		expect(ids(groupRows(home, null, []))).toEqual([[], []]);
	});
});

describe("the name of an agent sent requests", () => {
	const nameOf = (id: string) => (id === "1" ? "Hero" : undefined);
	it("is the first one's opening words, and how many more", () => {
		expect(requestsName([["Make ", { layer: "1" }, "\nbigger"]], nameOf)).toBe('Make "Hero" bigger');
		expect(requestsName([["Calmer"], ["Bolder"], ["Shorter"]], nameOf)).toBe("Calmer +2");
		expect(requestsName([[]], nameOf)).toBe("Requests");
	});
	it("is cut at a word", () => {
		expect(requestsName([["Use the brand colours for every button on this page"]], nameOf)).toBe("Use the brand colours for every…");
	});
});
