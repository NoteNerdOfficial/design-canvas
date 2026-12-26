import type { CodeFormat, CodeResult } from "../engine/code";
import type { DNode } from "../engine/types";

/**
 * What an agent gets to build one frame in a codebase: how to go about it,
 * the frame's size, the components and images it uses, the notes behind it,
 * and the generated code to work from.
 */
export function handoffText(o: { design: string; node: DNode; code: CodeResult; format: CodeFormat; notes: string; imagePath: (vaultPath: string) => string | null; shotScale: number }): string {
	const { node: n, code } = o;
	const lines: string[] = [
		`# Handoff: "${n.name}" (${Math.round(n.width)} × ${Math.round(n.height)}) from ${o.design}`,
		"",
		`The picture above is the frame at ${Math.round(o.shotScale * 100) / 100}x: that is what to match.`,
		"",
		"## How to build it",
		"- Build it in the codebase's own stack and conventions: its framework, styling approach, folder layout and naming. The reference code below shows structure and values; adapt it, don't paste it in whole.",
		"- Reuse what the codebase already has: if it has a button, card or layout component, use it instead of the reference's version.",
		"- Map the design's tokens (the CSS custom properties in the reference) to the codebase's theme or tokens. Add a token only where the codebase has none for it.",
		"- Use the copy as written. It comes from the notes below; keep to the decisions in them.",
		"- Auto layout became flexbox and grid in the reference; keep layouts flexible rather than fixing widths that were only sizes in the design.",
		"- When it's built, run it if you can and compare it with the picture. Fix what differs.",
		"",
	];
	if (code.components.length) {
		lines.push("## Components it uses", "Each is written once in the reference. Match them to the codebase's components where they exist, or add them.");
		for (const c of code.components) {
			const variants = Object.entries(c.variants).map(([k, v]) => `${k}: ${v.map((x) => JSON.stringify(x)).join(" | ")}`);
			const props = [...variants, ...c.props.map((p) => `${p} (text)`)];
			lines.push(`- ${c.name}${props.length ? `: ${props.join("; ")}` : ""}`);
		}
		lines.push("");
	}
	if (code.assets.length) {
		lines.push("## Images", "Copy them into the codebase's assets; the reference links them by vault path.");
		for (const a of code.assets) {
			const disk = o.imagePath(a);
			lines.push(`- ${a}${disk ? ` (on disk: ${disk})` : ""}`);
		}
		lines.push("");
	}
	lines.push("## The notes behind it", o.notes.trim() || "No notes are linked to this frame.", "");
	const lang = o.format === "jsx" ? "jsx" : "html";
	lines.push(`## Reference code (${o.format === "jsx" ? "JSX" : "HTML"} and CSS, generated from the design)`, "```" + lang, code.markup.trimEnd(), "```", "```css", code.css.trimEnd(), "```");
	return lines.join("\n");
}

/** Which look wins where the design and the codebase differ. */
export type CodeMatch = "codebase" | "design";

/** What the agent does where the design and the codebase differ, for each choice. */
const MATCH_RULES: Record<CodeMatch, string[]> = {
	codebase: [
		"3. Build the frame in the codebase, in its own conventions, reusing its components and tokens.",
		"   Where the design and the codebase differ, the codebase wins: use its components and tokens as they are (a button looks like the codebase's button, even if the design draws it in another colour or shape). Take the structure, content, layout and spacing from the design. Don't change existing components or tokens to match the design.",
	],
	design: [
		"3. Build the frame in the codebase's conventions (its framework, file layout and way of writing styles), but make it look exactly like the design.",
		"   Where the design and the codebase differ, the design wins: match its colours, type, sizes, radii and spacing. Reuse a codebase component when it can be styled to match (with a variant or props); otherwise add new styles or a new variant. Don't change how existing components look elsewhere in the app.",
	],
};

/** The message for an agent building a frame in a codebase: its first, or (existing) one sent to a session already running. */
export function codeBrief(o: { design: string; frameId: string; frameName: string; folder: string; extra?: string; match?: CodeMatch; existing?: boolean }): string {
	const match = o.match ?? "codebase";
	const lines = [
		...(o.existing ? ["From Design Canvas in Obsidian. This needs the design-canvas MCP tools; if you don't have them, say so and stop.", ""] : []),
		`Build the frame "${o.frameName}" from the design ${o.design} in the codebase at ${o.folder}. The design is in Obsidian; read it through the design-canvas tools.`,
		"",
		`1. Look around the codebase first: its framework, how it styles things, its components and its theme or tokens.`,
		`2. Read the guide tool's topic "code", then call get_handoff with file "${o.design}" and id "${o.frameId}". It returns a picture of the frame, the notes behind it, its components and images, and reference code.`,
		...MATCH_RULES[match],
		"4. Run it if you can and compare it with the picture; fix what differs" + (match === "codebase" ? ", apart from the differences the codebase's own look accounts for." : "."),
	];
	if (o.extra?.trim()) lines.push("", `The user adds (where this differs from the above, follow it): ${o.extra.trim()}`);
	lines.push("", match === "codebase"
		? "When you're done, say in a few lines which files you added or changed, and list where your build looks different from the design because it uses the codebase's components or tokens."
		: "When you're done, say in a few lines which files you added or changed, any styles or variants you added, and anything in the design you couldn't match.");
	return lines.join("\n");
}
