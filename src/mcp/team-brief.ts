/**
 * The first message each agent gets when several are started on one
 * design: what the job is, which frame is theirs, and how to work.
 */

export type TeamMode = "variations" | "split";

/** Agent colours: a name Terminus knows for the terminal, and the same colour for the character. */
export const TEAM_COLORS: { name: string; value: string }[] = [
	{ name: "Blue", value: "#086ddd" },
	{ name: "Green", value: "#08b94e" },
	{ name: "Purple", value: "#7852ee" },
	{ name: "Orange", value: "#e8871e" },
	{ name: "Pink", value: "#d53984" },
	{ name: "Cyan", value: "#00bfbc" },
	{ name: "Yellow", value: "#d4b106" },
	{ name: "Red", value: "#e93147" },
];

/** Different directions for variations, so they don't all come out alike. The last leaves it to the agent. */
export const VARIATION_LEANS: { label: string; text: string }[] = [
	{ label: "Refine", text: "Stay close to the current design and refine it: spacing, hierarchy, detail." },
	{ label: "Bolder", text: "Take a bolder visual direction: stronger type, colour and contrast." },
	{ label: "New layout", text: "Rethink the layout: arrange the content in a different structure." },
	{ label: "Simpler", text: "Simplify: keep only what matters and give it room." },
	{ label: "Playful", text: "Make it warmer and more playful." },
	{ label: "Denser", text: "Make it denser and more information-rich, for experienced users." },
	{ label: "Its own call", text: "Choose a direction of your own that differs clearly from the other variations." },
];

export const MAX_TEAM = 6;

export interface TeamMember {
	/** Shown on the terminal and the character, such as "Variation 2". */
	name: string;
	frameId: string;
	frameName: string;
}

export function teamBrief(o: { mode: TeamMode; file: string; brief: string; member: TeamMember; index: number; members: TeamMember[]; lean?: number }): string {
	const others = o.members.filter((m) => m !== o.member).map((m) => `"${m.frameName}"`);
	const lines = [
		`You're ${o.member.name}, one of ${o.members.length} agents working at the same time on the design ${o.file} in Obsidian, through the design-canvas tools.`,
		`Your frame is "${o.member.frameName}" (id ${o.member.frameId}). Change only that frame and what's inside it: the tools refuse anything else, including tokens and other pages. ${others.length ? `The others are working on ${others.join(", ")}; leave those alone.` : ""}`.trim(),
		`Pass file: "${o.file}" to every tool. Start with the guide tool, then get_tree on your frame, and look at it with screenshot before and after you change it.`,
		"",
	];
	if (o.mode === "variations") {
		lines.push(`Your frame is a copy of the original. Make variation ${o.index + 1} of ${o.members.length} of it, as its own take on the brief.`);
		lines.push(`Your direction: ${VARIATION_LEANS[o.lean ?? o.index % (VARIATION_LEANS.length - 1)].text}`);
	} else {
		lines.push(`The work is split by frame: you own "${o.member.frameName}". Keep it consistent with the others: use the design's existing tokens, components and text styles rather than new values.`);
	}
	lines.push("", `The brief: ${o.brief.trim() || "Improve this design."}`, "", "When you're done, say in a few lines what you changed.");
	return lines.join("\n");
}

/** Models offered for agents, as Claude Code's aliases for the latest of each. Empty leaves Claude Code's own default. */
export const TEAM_MODELS: { value: string; label: string }[] = [
	{ value: "", label: "Default" },
	{ value: "fable", label: "Fable" },
	{ value: "opus", label: "Opus" },
	{ value: "sonnet", label: "Sonnet" },
	{ value: "haiku", label: "Haiku" },
];

/** Arguments that start Claude Code on a model, or none for its default. */
export function modelArgs(model: string | undefined): string[] {
	const m = (model ?? "").trim();
	return m && /^[\w.:[\]-]+$/.test(m) ? ["--model", m] : [];
}

/** The first message for an agent designing from a note: the note is the brief. */
export function noteBrief(o: { note: string; file: string; links: string[]; extra?: string }): string {
	const lines = [
		`Design what the note ${o.note} describes, in the new design ${o.file} in Obsidian, through the design-canvas tools. The note is your brief.`,
		"",
		`1. Read the note with read_note ("${o.note}")${o.links.length ? `, then the notes it links to that matter for the design: ${o.links.slice(0, 12).map((l) => `"${l}"`).join(", ")}` : ""}. get_context on the design also lists the notes behind it as the work goes on.`,
		`2. Read the guide tool, then the guide topics for what you're making (mobile, web or dashboard) and "principles".`,
		`3. Design it in ${o.file}: pass file: "${o.file}" to every tool. Use the note's own words for headings, labels and copy, not placeholder text. Give each screen or part its own top-level frame, named as the note names it.`,
		"4. Look at your work with screenshot as you go, and read the guide topic \"review\" before you finish.",
		"",
		"The note already embeds the design, so the user sees it fill in there as you work.",
	];
	if (o.extra?.trim()) lines.push("", `The user adds: ${o.extra.trim()}`);
	lines.push("", "When you're done, say in a few lines what you designed and what in the note you left open.");
	return lines.join("\n");
}
