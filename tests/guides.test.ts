import { describe, expect, it } from "vitest";
import { GUIDE_TOPICS, topicList, topicText } from "../src/mcp/guides";

describe("agent design guides", () => {
	it("has a title and real content for every topic, and lists them all", () => {
		for (const [id, t] of Object.entries(GUIDE_TOPICS)) {
			expect(t.title.length).toBeGreaterThan(3);
			expect(topicText(id)?.length).toBeGreaterThan(400);
			expect(topicList()).toContain(`- ${id}: ${t.title}`);
		}
		expect(Object.keys(GUIDE_TOPICS)).toEqual(expect.arrayContaining(["principles", "mobile", "web", "dashboard", "components", "review"]));
	});
});
