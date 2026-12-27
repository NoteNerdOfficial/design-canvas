/**
 * Which group in Terminus a new agent opens in: a tab in one that is open,
 * or a new one. Kept apart from the model it runs on, which is chosen for
 * every design at once.
 */

/** A group open in Terminus. */
export interface OpenGroup {
	id: string;
	name: string;
	/** The vault path of the file it is about. */
	note: string | null;
	/** Whether it is the one selected there. */
	active: boolean;
	/** How many Claude sessions run in it. */
	agents: number;
}

/** What was chosen for a design; until something is, its own group when it has one open. */
export type AgentPlace = "new" | `group:${string}`;

/** The group about a design: the selected one if several are, else the latest. */
export function groupOfDesign(design: string, groups: OpenGroup[]): OpenGroup | null {
	const own = groups.filter((g) => g.note === design);
	return own.find((g) => g.active) ?? own[own.length - 1] ?? null;
}

/** The group a new agent on a design opens in, or null for a new one. A chosen group that has closed no longer counts. */
export function groupFor(design: string, chosen: AgentPlace | undefined, groups: OpenGroup[]): OpenGroup | null {
	if (chosen === "new") return null;
	return groups.find((g) => `group:${g.id}` === chosen) ?? groupOfDesign(design, groups);
}

/** The groups worth a row of their own (the current one and the design's), and the rest. A single other group gets its own row too. */
export function groupRows(design: string, current: OpenGroup | null, groups: OpenGroup[]): { near: OpenGroup[]; others: OpenGroup[] } {
	const own = groupOfDesign(design, groups);
	const near = groups.filter((g) => g.id === own?.id || g.id === current?.id);
	const others = groups.filter((g) => !near.includes(g));
	return others.length === 1 ? { near: [...near, ...others], others: [] } : { near, others };
}
