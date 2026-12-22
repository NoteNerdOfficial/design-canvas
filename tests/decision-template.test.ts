import { describe, expect, it } from "vitest";
import { DEFAULT_DECISION_TEMPLATE, fillDecisionTemplate } from "../src/engine/decision-template";

const vars = (frame: string | null) => ({ frame, design: "Checkout", target: `Shop/Checkout.design${frame ? `#${frame}` : ""}`, formatDate: (p: string) => (p === "YYYY-MM-DD" ? "2026-12-22" : `[${p}]`) });

describe("decision templates", () => {
	it("fills the built-in template", () => {
		const t = fillDecisionTemplate(DEFAULT_DECISION_TEMPLATE, vars("Cart"));
		expect(t).toContain('design: "[[Shop/Checkout.design#Cart]]"');
		expect(t).toContain("date: 2026-12-22");
		expect(t).not.toContain("{{");
	});

	it("fills every placeholder, and leaves others alone", () => {
		const t = fillDecisionTemplate("# {{title}}\n{{frame}} in {{design}}, {{ date:dddd }} <% tp.date.now() %> {{unknown}}", vars(null));
		expect(t).toBe("# Checkout decision\nCheckout in Checkout, [dddd] <% tp.date.now() %> {{unknown}}");
	});
});
