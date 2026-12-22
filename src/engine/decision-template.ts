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

/** What a decision says, when an agent records one: put under the template's matching headings. */
export interface DecisionBody {
	decided: string;
	why?: string;
	considered?: string[];
}

/** Puts each part under the template's heading for it, or in a section of its own at the end. */
export function fillDecisionBody(text: string, body: DecisionBody): string {
	const parts: [RegExp, string, string][] = [
		[/^#{1,6}\s+.*\b(decided|decision)\b.*$/im, "What we decided", body.decided.trim()],
		[/^#{1,6}\s+.*\bwhy\b.*$/im, "Why", body.why?.trim() ?? ""],
		[/^#{1,6}\s+.*\b(considered|options|alternatives)\b.*$/im, "What we considered", (body.considered ?? []).map((c) => `- ${c.trim()}`).join("\n")],
	];
	let out = text;
	for (const [re, title, words] of parts) {
		if (!words) continue;
		const m = re.exec(out);
		if (!m) {
			out = `${out.replace(/\s*$/, "")}\n\n## ${title}\n\n${words}\n`;
			continue;
		}
		const start = m.index + m[0].length;
		const next = out.slice(start).search(/^#{1,6}\s/m);
		const end = next < 0 ? out.length : start + next;
		const under = out.slice(start, end);
		// What the template had under the heading stays, unless it's only blank lines or an empty bullet.
		const kept = /^[\s-]*$/.test(under) ? "" : `${under.trim()}\n\n`;
		out = `${out.slice(0, start)}\n\n${words}\n\n${kept}${out.slice(end)}`;
	}
	return `${out.replace(/\n{3,}/g, "\n\n").replace(/\s*$/, "")}\n`;
}
