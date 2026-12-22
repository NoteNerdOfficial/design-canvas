/**
 * Decision notes start from a template: a note of the user's own, or the
 * built-in one. Templates use a few placeholders, filled in when the note is made.
 */

/** The built-in template, also written out as a starter for people to change. */
export const DEFAULT_DECISION_TEMPLATE = `---
type: decision
design: "{{designLink}}"
date: {{date}}
status: decided
---

## What we decided



## Why



## What we considered

-
`;

export interface DecisionVars {
	/** The frame the decision is about, or null for the whole design. */
	frame: string | null;
	/** The design's name, without the extension. */
	design: string;
	/** The design's vault path, with the frame as a subpath when there is one. */
	target: string;
	/** Formats a date with a moment-style pattern. */
	formatDate(pattern: string): string;
}

/**
 * Fills a template's placeholders: {{frame}}, {{design}}, {{designLink}},
 * {{title}}, {{date}} and {{date:FORMAT}}. Unknown ones, and other
 * templating plugins' own tags, are left as they are.
 */
export function fillDecisionTemplate(template: string, v: DecisionVars): string {
	const subject = v.frame ?? v.design;
	return template.replace(/{{\s*(\w+)(?::([^}]*))?\s*}}/g, (all, key: string, arg?: string) => {
		switch (key.toLowerCase()) {
			case "frame":
				return subject;
			case "design":
				return v.design;
			case "designlink":
				return `[[${v.target}]]`;
			case "title":
				return `${subject} decision`;
			case "date":
				return v.formatDate(arg?.trim() || "YYYY-MM-DD");
			default:
				return all;
		}
	});
}
