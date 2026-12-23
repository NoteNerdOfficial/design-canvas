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

/** The first message for an agent building a frame in a codebase. */
export function codeBrief(o: { design: string; frameId: string; frameName: string; folder: string; extra?: string }): string {
	const lines = [
		`Build the frame "${o.frameName}" from the design ${o.design} in the codebase at ${o.folder}. The design is in Obsidian; read it through the design-canvas tools.`,
		"",
		`1. Look around the codebase first: its framework, how it styles things, its components and its theme or tokens.`,
		`2. Read the guide tool's topic "code", then call get_handoff with file "${o.design}" and id "${o.frameId}". It returns a picture of the frame, the notes behind it, its components and images, and reference code.`,
		"3. Build the frame in the codebase, in its own conventions, reusing its components and tokens.",
		"4. Run it if you can and compare it with the picture; fix what differs.",
	];
	if (o.extra?.trim()) lines.push("", `The user adds: ${o.extra.trim()}`);
	lines.push("", "When you're done, say in a few lines which files you added or changed, and anything in the design you couldn't match.");
	return lines.join("\n");
}
