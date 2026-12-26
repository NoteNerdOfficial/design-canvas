import { type RequestTarget, modelOf, startsAgent } from "../engine/agent-requests";
import { TEAM_MODELS } from "../mcp/team-brief";
import type { RunningAgent } from "../terminus-sessions";
import type { DropdownOption } from "./popover";

/** Where work can go in Terminus, in groups: a new agent on each model, then each Claude session open there, whichever group it is in. */
export function terminusTargets(running: RunningAgent[]): DropdownOption<RequestTarget>[] {
	return [
		...TEAM_MODELS.map((m, i): DropdownOption<RequestTarget> => ({
			value: m.value ? `terminus:${m.value}` : "terminus",
			label: m.value ? m.label : "Default model",
			short: m.value ? `New agent · ${m.label}` : "New agent",
			icon: "square-terminal",
			sep: i === 0,
			heading: i === 0 ? "New agent in Terminus" : undefined,
		})),
		...running.map((a, i): DropdownOption<RequestTarget> => ({ value: `agent:${a.id}`, label: a.name, icon: "bot", hint: [a.group, a.status].filter(Boolean).join(" · "), sep: i === 0, heading: i === 0 ? "Open in Terminus" : undefined })),
	];
}

/** The open session a target names, while it is still running. */
export function sessionOf(t: RequestTarget, running: RunningAgent[]): RunningAgent | undefined {
	return running.find((a) => `agent:${a.id}` === t);
}

/** What sending to a target does, to follow "Send now:" or start a sentence. */
export function targetLabel(t: RequestTarget, running: RunningAgent[]): string {
	if (t === "copy") return "copies it as a prompt";
	if (startsAgent(t)) {
		const model = TEAM_MODELS.find((m) => m.value && m.value === modelOf(t));
		return `starts a new agent in Terminus${model ? ` on ${model.label}` : ""}`;
	}
	const a = sessionOf(t, running);
	return `sends it to ${a?.name ?? "the session"}${a?.group ? ` (${a.group})` : ""} in Terminus`;
}
