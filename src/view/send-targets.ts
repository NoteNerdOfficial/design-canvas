import { type AgentPlace, type OpenGroup, groupRows } from "../engine/agent-place";
import { type RequestTarget, modelOf, startsAgent } from "../engine/agent-requests";
import { TEAM_MODELS } from "../mcp/team-brief";
import type { RunningAgent } from "../terminus-sessions";
import type { DropdownMenu, DropdownOption, PopMenu } from "./popover";

/** Where new agents on one design open in Terminus, and the model they start on. */
export interface AgentPlaces {
	/** The design's vault path. */
	design: string;
	/** The groups open now; empty when Terminus can't add to one. */
	groups: OpenGroup[];
	/** The one a new agent opens in, or null for a new group. */
	current: OpenGroup | null;
	/** The model picked last, kept while a running session is chosen. */
	model: string;
	set(place: AgentPlace): void;
}

const targetOn = (model: string): RequestTarget => (model ? `terminus:${model}` : "terminus");

/** Where work can go in Terminus: a new agent on each model, then each Claude session open there, whichever group it is in. */
export function terminusTargets(running: RunningAgent[]): DropdownOption<RequestTarget>[] {
	return [
		...TEAM_MODELS.map(
			(m): DropdownOption<RequestTarget> => ({
				value: targetOn(m.value),
				label: m.value ? m.label : "Default model",
				short: m.value ? `New agent · ${m.label}` : "New agent",
				icon: "square-terminal",
			}),
		),
		...running.map((a): DropdownOption<RequestTarget> => ({ value: `agent:${a.id}`, label: a.name, icon: "bot", hint: [a.group, a.status].filter(Boolean).join(" · ") })),
	];
}

const agentsIn = (g: OpenGroup) => (g.agents ? `${g.agents} agent${g.agents === 1 ? "" : "s"}` : "");

/**
 * The menu of where work goes. A new agent takes two choices that don't
 * depend on each other, the group it opens in and its model, so the groups
 * are rows and the models one row of buttons that leaves the menu open.
 * Running sessions and anything else follow in sections of their own.
 */
export function targetMenu(places: () => AgentPlaces): DropdownMenu<RequestTarget> {
	return (menu, { options, current, choose, next }) => {
		const p = places();
		let fresh = !!current && startsAgent(current);
		let model = fresh && current ? modelOf(current) : p.model;
		const row = (m: PopMenu, title: string, icon: string, checked: boolean, hint: string, place: AgentPlace) =>
			m.addItem((i) =>
				i
					.setTitle(title)
					.setIcon(icon)
					.setHint(hint)
					.setChecked(checked)
					.onClick(() => {
						p.set(place);
						choose(targetOn(model));
					}),
			);
		const option = (o: DropdownOption<RequestTarget>) =>
			menu.addItem((i) => {
				i.setTitle(o.label).setChecked(o.value === current).onClick(() => choose(o.value));
				if (o.icon) i.setIcon(o.icon);
				if (o.hint) i.setHint(o.hint);
			});
		const sessions = options.filter((o) => o.value.startsWith("agent:"));
		const first = options.findIndex((o) => startsAgent(o.value));
		const rest = options.filter((o) => !startsAgent(o.value) && !sessions.includes(o));

		menu.setCheckAtEnd().addClass("dc-pop-plain-icons").addClass("dc-pop-targets");
		for (const o of rest) if (options.indexOf(o) < first) option(o);
		menu.addSeparator().addHeading("New agent in Terminus");
		const { near, others } = groupRows(p.design, p.current, p.groups);
		for (const g of near) row(menu, `Tab in “${g.name}”`, "square-terminal", fresh && g.id === p.current?.id, agentsIn(g), `group:${g.id}`);
		if (others.length)
			menu.addItem((i) =>
				i
					.setTitle("Tab in another group…")
					.setIcon("panels-top-left")
					.onClick(() =>
						next((m) => {
							m.setCheckAtEnd().addClass("dc-pop-plain-icons").addClass("dc-pop-targets").addHeading("Open a tab in");
							for (const g of others) row(m, g.name, "square-terminal", false, agentsIn(g), `group:${g.id}`);
						}),
					),
			);
		row(menu, "Start a new group", "plus", fresh && !p.current, "", "new");
		menu.addChoices("Model", TEAM_MODELS, model, (v) => {
			model = v;
			choose(targetOn(v));
			// From a session or a copied prompt this is a change of plan, which closes the menu; otherwise the group can still be picked.
			const stay = fresh;
			fresh = true;
			return stay;
		});
		if (sessions.length) {
			menu.addSeparator().addHeading("Send to a running agent");
			for (const o of sessions) option(o);
		}
		const after = rest.filter((o) => options.indexOf(o) > first);
		if (after.length) menu.addSeparator();
		for (const o of after) option(o);
	};
}

/** The open session a target names, while it is still running. */
export function sessionOf(t: RequestTarget, running: RunningAgent[]): RunningAgent | undefined {
	return running.find((a) => `agent:${a.id}` === t);
}

/** What sending to a target does, to follow "Send now:" or start a sentence. A new agent's group is named when it joins one. */
export function targetLabel(t: RequestTarget, running: RunningAgent[], group: OpenGroup | null = null): string {
	if (t === "copy") return "copies it as a prompt";
	if (startsAgent(t)) {
		const model = TEAM_MODELS.find((m) => m.value && m.value === modelOf(t));
		return `starts a new agent in Terminus${model ? ` on ${model.label}` : ""}${group ? `, in a tab of “${group.name}”` : ""}`;
	}
	const a = sessionOf(t, running);
	return `sends it to ${a?.name ?? "the session"}${a?.group ? ` (${a.group})` : ""} in Terminus`;
}
