import { App, FileSystemAdapter, Modal, Notice, TFile, normalizePath, setIcon } from "obsidian";
import type { CodeMatch } from "./mcp/handoff";
import { dropdown } from "./view/popover";
import type { AgentIdentity } from "./mcp/protocol";
import { MAX_TEAM, TEAM_COLORS, TEAM_MODELS, type TeamMember, type TeamMode, VARIATION_LEANS, modelArgs, noteBrief, teamBrief } from "./mcp/team-brief";
import { availablePath } from "./view/notes";
import type { Editor } from "./engine/editor";
import type { OpenGroup } from "./engine/agent-place";
import { listGroups, listSessions } from "./terminus-sessions";
import { type AgentPlaces, targetMenu, terminusTargets } from "./view/send-targets";
import { type RequestTarget, modelOf } from "./engine/agent-requests";
import { FramePreview, agentDialog, dialogSubject } from "./view/agent-dialog";

/**
 * Several agents on one design at once, started in Terminus: each gets its
 * own token, a colour, a terminal and the frames it may change.
 */

/** An agent started for a job, as saved in settings so its token keeps working across restarts for a while. */
export interface StoredAgent extends AgentIdentity {
	token: string;
	/** Its terminal's id in Terminus, to bring it forward. */
	terminal: string | null;
	created: number;
}

/** Agents' tokens stop working after this long. */
export const AGENT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

interface TerminusApi {
	version: number;
	startAgents(spec: {
		/** An open group by its id is taken from version 5 on. */
		group: { name: string; note?: string } | { id: string };
		/** cwd is taken from version 3 on. */
		agents: { name: string; prompt: string; args?: string[]; color?: string; cwd?: string }[];
	}): Promise<{ groupId: string; terminals: { name: string; id: string }[] }>;
	/** From version 5: the groups open now. */
	listGroups?(): OpenGroup[];
	showTerminal?(id: string): Promise<boolean>;
	/** From version 4: the Claude sessions running now, and a way to message one. */
	listAgents?(): { id: string; name: string; group: string | null; status: string; cwd: string | null }[];
	sendToAgent?(id: string, text: string, options?: { show?: boolean }): Promise<boolean>;
}

/** Terminus's API, when it's installed, turned on and new enough to start agents. */
export function terminusApi(app: App): TerminusApi | null {
	const plugins = (app as unknown as { plugins?: { getPlugin(id: string): { api?: unknown } | null } }).plugins;
	const api = plugins?.getPlugin("terminus")?.api as TerminusApi | undefined;
	return api && api.version >= 2 && typeof api.startAgents === "function" ? api : null;
}

/** Why Terminus can't start agents yet, or "ready". */
export type TerminusState = "missing" | "off" | "old" | "ready";

export function terminusState(app: App): TerminusState {
	if (terminusApi(app)) return "ready";
	const plugins = (app as unknown as { plugins?: { manifests?: Record<string, unknown>; enabledPlugins?: Set<string> } }).plugins;
	if (!plugins?.manifests?.["terminus"]) return "missing";
	if (!plugins.enabledPlugins?.has("terminus")) return "off";
	return "old";
}

/** What to say, and the action that gets Terminus ready. */
export const TERMINUS_FIX: Record<Exclude<TerminusState, "ready">, { action: string; why: string }> = {
	missing: { action: "Install Terminus", why: "Terminus isn't installed." },
	off: { action: "Turn on Terminus", why: "Terminus is turned off." },
	old: { action: "Update Terminus", why: "This version of Terminus can't start agents." },
};

/**
 * Gets Terminus ready: turns it on when it's installed but off, otherwise
 * opens its page in the community plugin browser to install or update it.
 */
export async function fixTerminus(app: App, state: TerminusState): Promise<void> {
	if (state === "off") {
		const plugins = (app as unknown as { plugins?: { enablePluginAndSave?(id: string): Promise<boolean> } }).plugins;
		if (await plugins?.enablePluginAndSave?.("terminus")) return;
	}
	window.open("obsidian://show-plugin?id=terminus");
}

/**
 * Calls back once Terminus becomes ready while a dialog is open, as after
 * installing it. Returns the function that stops watching.
 */
export function whenTerminusReady(app: App, ready: () => void): () => void {
	if (terminusApi(app)) return () => {};
	const timer = window.setInterval(() => {
		if (!terminusApi(app)) return;
		window.clearInterval(timer);
		ready();
	}, 1500);
	return () => window.clearInterval(timer);
}

/** What the plugin offers the dialog. */
export interface TeamHost {
	readonly app: App;
	readonly manifestDir: string;
	serverUrl(): string;
	/** Turns the agent server on if it's off; resolves to whether it's running. */
	ensureServer(): Promise<boolean>;
	addAgents(agents: StoredAgent[]): Promise<void>;
	/** Every agent started, with the terminal it runs in. */
	agents(): StoredAgent[];
	/** Where new agents on a design open. */
	places(design: string): AgentPlaces;
	/** The model picked last time, as a Claude Code alias; empty for Claude Code's default. */
	readonly model: string;
	setModel(model: string): Promise<void>;
	/** Creates an empty design at a vault path, without opening it. */
	createDesign(path: string): Promise<TFile>;
	/** The codebase folder used last to build a frame in code, as a full path. */
	readonly codeFolder: string;
	setCodeFolder(folder: string): Promise<void>;
	/** Which look won last time a frame was built in code. */
	readonly codeMatch: CodeMatch;
	setCodeMatch(match: CodeMatch): Promise<void>;
}

function randomId(): string {
	const b = new Uint8Array(6);
	window.crypto.getRandomValues(b);
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
	const b = new Uint8Array(16);
	window.crypto.getRandomValues(b);
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The frames a job can use: the selected top-level frames (or components) of the page. */
export function teamFrames(ed: Editor): string[] {
	return ed.topSelection().filter((id) => {
		const n = ed.doc.get(id);
		return !!n && (n.type === "frame" || n.isComponent === true) && !n.kit && n.parent === ed.pageId;
	});
}

/** Copies a frame for each variation, side by side to its right. Returns the copies. */
function makeVariationFrames(ed: Editor, frameId: string, count: number): string[] {
	const src = ed.doc.must(frameId);
	const copies: string[] = [];
	ed.transact("Make frames for variations", (tx) => {
		for (let k = 1; k <= count; k++) {
			const [copy] = ed.duplicate(tx, [frameId], { x: (src.width + 80) * k, y: 0 });
			tx.update(copy, { name: `${src.name} · Variation ${k}` });
			copies.push(copy);
		}
	});
	ed.select(copies);
	return copies;
}

/** Agent colours for a job, those no agent still running on the design or in the group has first, so tabs and characters can be told apart. */
function colorsFor(host: TeamHost, design: string, group: string | null): typeof TEAM_COLORS {
	const running = new Map(listSessions(host.app).map((s) => [s.id, s]));
	const used = new Set<string>();
	// Terminus numbers terminals afresh each time it starts: an id is the last agent's that had it.
	const latest = new Map(host.agents().map((a) => [a.terminal ?? a.id, a]));
	for (const a of latest.values()) {
		const s = a.terminal ? running.get(a.terminal) : undefined;
		// One started a moment ago may not be listed yet.
		const starting = !s && Date.now() - a.created < 60_000;
		if (((s || starting) && a.file === design) || (!!group && s?.groupId === group)) used.add(a.color);
	}
	return [...TEAM_COLORS.filter((c) => !used.has(c.value)), ...TEAM_COLORS.filter((c) => used.has(c.value))];
}

/** The button choosing where a dialog's new agents open and their model, in the menu work is sent from everywhere else. */
function agentPicker(parent: HTMLElement, app: App, o: { design: string; many: boolean; model: string; group: string | null; changed: (model: string, group: string | null) => void }): void {
	let group = o.group;
	const places = (): AgentPlaces => {
		const groups = listGroups(app);
		return { design: o.design, groups, current: groups.find((g) => g.id === group) ?? null, model: o.model, set: (place) => (group = place === "new" ? null : place.slice("group:".length)) };
	};
	const options = terminusTargets([]).map((t) => (o.many ? { ...t, short: t.short?.replace("New agent", "New agents") } : t));
	const pick = dropdown<RequestTarget>(parent, options, (v) => o.changed(modelOf(v), group), { title: "Model, and where in Terminus they open", cls: "dc-ask-target", menu: targetMenu(places) });
	pick.set(o.model ? `terminus:${o.model}` : "terminus");
}

/** A picture of a dialog's subject when it isn't a frame. */
const iconPicture = (icon: string) => (thumb: HTMLElement) => {
	thumb.addClass("is-icon");
	setIcon(thumb, icon);
};

/** Says where a dialog's agents run: a new group, or tabs in one that is open. */
function whereText(app: App, group: string | null): string {
	const g = group ? listGroups(app).find((x) => x.id === group) : undefined;
	return g ? `in “${g.name}” in Terminus` : "in a new Terminus group";
}

/**
 * Starts agents in Terminus on one design, each with its own token kept to
 * its frames (or, with no frames, to the whole design), its colour and a
 * configuration file only it is started with. They open in a group that is
 * open already, or in a new one with the name given; with places, in the
 * one chosen for the design, which later agents on it then join.
 */
export async function launchAgents(host: TeamHost, file: TFile, group: string, specs: { name: string; frames: string[]; prompt: string; args?: string[]; cwd?: string }[], o: { model?: string; group?: string | null; places?: AgentPlaces } = {}): Promise<{ groupId: string; terminals: { name: string; id: string }[] }> {
	const api = terminusApi(host.app);
	if (!api) throw new Error("Terminus isn't installed, turned on, or new enough.");
	const adapter = host.app.vault.adapter;
	if (!(adapter instanceof FileSystemAdapter)) throw new Error("Starting agents needs the desktop app.");
	const dir = normalizePath(`${host.manifestDir}/agents`);
	if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
	// A group that has closed since it was chosen gives way to a new one.
	const chosen = o.places ? o.places.current?.id : o.group;
	const into = listGroups(host.app).find((g) => g.id === chosen)?.id ?? null;
	const colors = colorsFor(host, file.path, into);
	const agents: StoredAgent[] = [];
	const launches = [];
	for (const [i, sp] of specs.entries()) {
		const color = colors[i % colors.length];
		const agent: StoredAgent = { id: randomId(), name: sp.name, color: color.value, file: file.path, frames: sp.frames, token: randomToken(), terminal: null, created: Date.now() };
		const config = { mcpServers: { "design-canvas": { type: "http", url: host.serverUrl(), headers: { Authorization: `Bearer ${agent.token}` } } } };
		const rel = `${dir}/${agent.id}.json`;
		await adapter.write(rel, JSON.stringify(config, null, 2));
		agents.push(agent);
		launches.push({ name: sp.name, color: color.name, prompt: sp.prompt, args: [...modelArgs(o.model), "--mcp-config", adapter.getFullPath(rel), "--allowedTools", "mcp__design-canvas", ...(sp.args ?? [])], ...(sp.cwd ? { cwd: sp.cwd } : {}) });
	}
	await host.addAgents(agents);
	const res = await api.startAgents({ group: into ? { id: into } : { name: group, note: file.path }, agents: launches });
	if (o.places && listGroups(host.app).length) o.places.set(`group:${res.groupId}`);
	for (const [i, t] of res.terminals.entries()) if (agents[i]) agents[i].terminal = t.id;
	await host.addAgents([]);
	return res;
}

export async function startTeam(host: TeamHost, ed: Editor, file: TFile, o: { mode: TeamMode; count: number; brief: string; frames: string[]; leans?: number[]; model?: string; group?: string | null }): Promise<void> {
	const api = terminusApi(host.app);
	if (!api) throw new Error("Terminus isn't installed, turned on, or new enough.");
	if (!(await host.ensureServer())) throw new Error("The agent server couldn't start. Check its port in settings.");
	const adapter = host.app.vault.adapter;
	if (!(adapter instanceof FileSystemAdapter)) throw new Error("Starting agents needs the desktop app.");

	const frameIds = o.mode === "variations" ? makeVariationFrames(ed, o.frames[0], o.count) : o.frames.slice(0, MAX_TEAM);
	const members: TeamMember[] = frameIds.map((id, i) => ({
		name: o.mode === "variations" ? `Variation ${i + 1}` : ed.doc.must(id).name,
		frameId: id,
		frameName: ed.doc.must(id).name,
	}));
	const what = o.mode === "variations" ? "variations" : "split";
	const res = await launchAgents(
		host,
		file,
		`${file.basename} ${what}`,
		members.map((m, i) => ({
			name: m.name,
			frames: [m.frameId],
			prompt: teamBrief({ mode: o.mode, file: file.path, brief: o.brief, member: m, index: i, members, lean: o.mode === "variations" ? o.leans?.[i] : undefined }),
		})),
		{ model: o.model, group: o.group },
	);
	new Notice(`Started ${res.terminals.length} agent${res.terminals.length === 1 ? "" : "s"} in Terminus.`);
}

export class TeamModal extends Modal {
	private mode: TeamMode;
	private count = 3;
	private brief = "";
	/** The direction picked for each variation, by index into VARIATION_LEANS. */
	private leans: number[] = Array.from({ length: MAX_TEAM }, (_, i) => i % (VARIATION_LEANS.length - 1));
	private starting = false;
	private model: string;
	/** The open group they go in, or null for a new one. */
	private group: string | null = null;
	private readonly preview: FramePreview;

	constructor(
		private readonly host: TeamHost,
		private readonly ed: Editor,
		private readonly file: TFile,
	) {
		super(host.app);
		this.model = TEAM_MODELS.some((m) => m.value === host.model) ? host.model : "";
		this.mode = teamFrames(ed).length > 1 ? "split" : "variations";
		this.preview = new FramePreview(ed);
	}

	onOpen(): void {
		agentDialog(this, "Send to agents", "bot");
		this.render();
		// After the dialog has given its own first control the focus.
		window.setTimeout(() => this.contentEl.querySelector<HTMLElement>("#dc-team-brief")?.focus(), 0);
	}

	/** Draws the dialog again, keeping the keyboard on the control that was used. */
	private refresh(control: string): void {
		this.render();
		this.contentEl.querySelector<HTMLElement>(control)?.focus();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("dc-build");
		const frames = teamFrames(this.ed);
		const api = terminusApi(this.app);
		if (!api || !frames.length) return this.renderBlocked(!api ? "terminus" : "frames");

		// What they'll work on.
		const first = this.ed.doc.must(frames[0]);
		const split = this.mode === "split" && frames.length > 1;
		const names = frames.map((id) => this.ed.doc.must(id).name);
		dialogSubject(
			contentEl,
			split ? names.join(", ") : first.name,
			split ? `${frames.length} frames · ${this.file.basename}` : `${Math.round(first.width)} × ${Math.round(first.height)} · ${this.file.basename}`,
			(thumb) => this.preview.show(thumb, first.id),
		);

		// The kind of work: two choices side by side.
		const kind = contentEl.createEl("fieldset", { cls: "dc-build-field dc-build-match" });
		kind.createEl("legend", { cls: "dc-build-label", text: "Kind of work" });
		const choices = kind.createDiv({ cls: "dc-build-choices" });
		const choice = (mode: TeamMode, label: string, desc: string, disabled: boolean) => {
			const el = choices.createEl("label", { cls: "dc-build-choice" });
			const radio = el.createEl("input", { type: "radio", attr: { name: "dc-team-mode", value: mode } });
			radio.checked = this.mode === mode;
			radio.disabled = disabled;
			el.toggleClass("is-on", radio.checked);
			el.toggleClass("is-disabled", disabled);
			const text = el.createDiv({ cls: "dc-build-choice-text" });
			text.createDiv({ cls: "dc-build-choice-label", text: label });
			text.createDiv({ cls: "dc-build-choice-desc", text: desc });
			radio.addEventListener("change", () => {
				if (!radio.checked) return;
				this.mode = mode;
				this.refresh(`input[value="${mode}"]`);
			});
		};
		choice("variations", "Variations", frames.length > 1 ? `Copies of “${first.name}”, each in its own direction.` : "Copies beside this frame, each in its own direction.", false);
		choice("split", "Split the work", frames.length < 2 ? "Select two or more frames to split them between agents." : "Each frame goes to its own agent, kept consistent.", frames.length < 2);

		// The agents, one row each, in the colours their characters and terminals will have.
		const team = contentEl.createDiv({ cls: "dc-build-field" });
		const agentsHead = team.createDiv({ cls: "dc-build-label dc-team-head" });
		agentsHead.createSpan({ text: "Agents" });
		const n = this.mode === "variations" ? this.count : Math.min(frames.length, MAX_TEAM);
		if (this.mode === "variations") {
			const stepper = agentsHead.createDiv({ cls: "dc-team-stepper" });
			const step = (d: number, icon: string, label: string, disabled: boolean) => {
				const b = stepper.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
				setIcon(b, icon);
				b.disabled = disabled;
				b.addEventListener("click", () => {
					this.count = Math.max(2, Math.min(MAX_TEAM, this.count + d));
					this.refresh(`[aria-label="${label}"]:not(:disabled), .dc-team-stepper button:not(:disabled)`);
				});
			};
			step(-1, "minus", "Fewer agents", this.count <= 2);
			stepper.createSpan({ cls: "dc-team-count", text: String(this.count) });
			step(1, "plus", "More agents", this.count >= MAX_TEAM);
		} else agentsHead.createSpan({ cls: "dc-team-count", text: String(n) });
		const rows = team.createDiv({ cls: "dc-team-agents" });
		const colors = colorsFor(this.host, this.file.path, this.group);
		for (let i = 0; i < n; i++) {
			const row = rows.createDiv({ cls: "dc-team-agent" });
			const dot = row.createSpan({ cls: "dc-team-dot" });
			dot.style.setProperty("--dc-team-color", colors[i % colors.length].value);
			if (this.mode === "variations") {
				row.createSpan({ cls: "dc-team-agent-name", text: `Variation ${i + 1}` });
				const d = dropdown<string>(
					row,
					VARIATION_LEANS.map((l, k) => ({ value: String(k), label: l.label })),
					(v) => (this.leans[i] = Number(v)),
					{ title: `Direction for variation ${i + 1}`, cls: "dc-team-lean" },
				);
				d.set(String(this.leans[i]));
			} else {
				row.createSpan({ cls: "dc-team-agent-name", text: this.ed.doc.must(frames[i]).name });
				row.createSpan({ cls: "dc-team-agent-note", text: `Agent ${i + 1}` });
			}
		}

		// The brief, in the well requests are written in, with where the agents open in its bar.
		const field = contentEl.createDiv({ cls: "dc-build-field" });
		field.createEl("label", { cls: "dc-build-label", text: "Brief", attr: { for: "dc-team-brief" } });
		const well = field.createDiv({ cls: "dc-ask-field" });
		const briefEl = well.createEl("textarea", {
			cls: "dc-build-extra",
			attr: { id: "dc-team-brief", rows: "3", "aria-describedby": "dc-team-where", placeholder: this.mode === "variations" ? "What should the variations explore? For example: a calmer, more premium sign-up." : "What should each agent do with its frame? For example: apply the new brand colours." },
		});
		briefEl.value = this.brief;
		briefEl.addEventListener("input", () => (this.brief = briefEl.value));
		const bar = well.createDiv({ cls: "dc-ask-bar" });
		agentPicker(bar, this.app, {
			design: this.file.path,
			many: n > 1,
			model: this.model,
			group: this.group,
			changed: (model, group) => {
				if (model !== this.model) void this.host.setModel(model);
				this.model = model;
				this.group = group;
				this.refresh(".dc-ask-target");
			},
		});
		bar.createDiv({ cls: "dc-ask-grow" });
		const go = bar.createEl("button", { cls: "dc-co-pill is-main", text: this.starting ? "Starting…" : `Start ${n} agent${n === 1 ? "" : "s"}` });
		go.disabled = this.starting || (this.mode === "split" && frames.length < 2);
		field.createDiv({ cls: "dc-build-hint", attr: { id: "dc-team-where" }, text: `${n === 1 ? "It opens" : "They open"} ${whereText(this.app, this.group)}. Design tools run without asking; anything else asks in the agent inbox.` });
		const start = async () => {
			if (go.disabled) return;
			this.starting = true;
			go.disabled = true;
			go.setText("Starting…");
			try {
				await startTeam(this.host, this.ed, this.file, { mode: this.mode, count: this.count, brief: this.brief, frames, leans: this.leans, model: this.model, group: this.group });
				this.close();
			} catch (err) {
				new Notice(`Couldn't start the agents: ${err instanceof Error ? err.message : String(err)}`);
				this.starting = false;
				this.render();
			}
		};
		go.addEventListener("click", () => void start());
		briefEl.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				void start();
			}
		});
	}

	/** Why nothing can start yet, and what to do about it. */
	private renderBlocked(why: "terminus" | "frames"): void {
		if (why === "terminus") {
			renderTerminusNeeded(this.app, this.contentEl, "Agents run as Claude Code sessions in Terminus, the terminal for Obsidian.", () => this.close());
			this.stopWatching();
			this.stopWatching = whenTerminusReady(this.app, () => this.render());
			return;
		}
		const box = this.contentEl.createDiv({ cls: "dc-team-blocked" });
		setIcon(box.createDiv({ cls: "dc-team-blocked-icon" }), "frame");
		box.createDiv({ cls: "dc-team-blocked-title", text: "Select a frame first" });
		box.createDiv({ cls: "dc-team-blocked-text", text: "Agents work on frames: select one to make variations of it, or several to split them between agents." });
		this.contentEl.createDiv({ cls: "dc-team-actions" }).createEl("button", { cls: "dc-co-pill", text: "Close" }).addEventListener("click", () => this.close());
	}

	private stopWatching: () => void = () => {};

	onClose(): void {
		this.preview.clear();
		this.stopWatching();
		this.contentEl.empty();
	}
}

/** The notes a note links to, as link text, for the agent to read next. */
function linksOf(app: App, note: TFile): string[] {
	const cache = app.metadataCache.getFileCache(note);
	const out: string[] = [];
	for (const l of [...(cache?.links ?? []), ...(cache?.embeds ?? [])]) {
		const f = app.metadataCache.getFirstLinkpathDest(l.link.split("#")[0], note.path);
		if (f?.extension === "md" && f.path !== note.path && !out.includes(f.path)) out.push(f.path);
	}
	return out;
}

/**
 * Designs a note: makes a design beside it, embeds the design at the end of
 * the note, and starts an agent in Terminus whose brief is the note.
 */
export async function startNoteDesign(host: TeamHost, note: TFile, o: { extra: string; model?: string; group?: string | null }): Promise<TFile> {
	if (!terminusApi(host.app)) throw new Error("Terminus isn't installed, turned on, or new enough.");
	if (!(await host.ensureServer())) throw new Error("The agent server couldn't start. Check its port in settings.");
	const design = await host.createDesign(availablePath(host.app, note.parent?.path ?? "", note.basename));
	await host.app.vault.process(note, (text) => `${text.replace(/\s*$/, "")}\n\n![[${design.path}]]\n`);
	await launchAgents(host, design, `Design ${note.basename}`, [{ name: note.basename, frames: [], prompt: noteBrief({ note: note.path, file: design.path, links: linksOf(host.app, note), extra: o.extra }) }], { model: o.model, group: o.group });
	// The design beside the note, so both fill in as the agent works.
	await host.app.workspace.getLeaf("split", "vertical").openFile(design, { active: false });
	new Notice(`Started an agent in Terminus to design ${note.basename}.`);
	return design;
}

/** Asks how to design a note: the model, and anything to add to the note's brief. */
export class NoteDesignModal extends Modal {
	private extra = "";
	private model: string;
	/** The open group they go in, or null for a new one. */
	private group: string | null = null;
	private starting = false;

	constructor(
		private readonly host: TeamHost,
		private readonly note: TFile,
	) {
		super(host.app);
		this.model = TEAM_MODELS.some((m) => m.value === host.model) ? host.model : "";
	}

	onOpen(): void {
		agentDialog(this, "Design this note", "file-pen-line");
		this.render();
		window.setTimeout(() => this.contentEl.querySelector<HTMLElement>("#dc-note-extra")?.focus(), 0);
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("dc-build");
		if (!terminusApi(this.app)) {
			renderTerminusNeeded(this.app, contentEl, "The agent runs as a Claude Code session in Terminus, the terminal for Obsidian.", () => this.close());
			this.stopWatching();
			this.stopWatching = whenTerminusReady(this.app, () => this.render());
			return;
		}
		const links = linksOf(this.app, this.note);
		const design = availablePath(this.app, this.note.parent?.path ?? "", this.note.basename);
		dialogSubject(contentEl, this.note.basename, links.length ? `The brief, with ${links.length} linked note${links.length === 1 ? "" : "s"}` : "The brief", iconPicture("file-text"));

		const steps = contentEl.createEl("ol", { cls: "dc-build-steps", attr: { "aria-label": "What happens" } });
		for (const text of [
			`Makes a new design, ${design.split("/").pop()}, beside the note, and embeds it at the note's end`,
			`An agent reads the note${links.length ? " and the notes it links to" : ""}`,
			"It designs what the note describes, in the note's own words",
		])
			steps.createEl("li", { text });

		const field = contentEl.createDiv({ cls: "dc-build-field" });
		const lab = field.createEl("label", { cls: "dc-build-label", attr: { for: "dc-note-extra" } });
		lab.appendText("Instructions");
		lab.createSpan({ cls: "dc-build-optional", text: "Optional" });
		const well = field.createDiv({ cls: "dc-ask-field" });
		const extra = well.createEl("textarea", { cls: "dc-build-extra", attr: { id: "dc-note-extra", rows: "2", "aria-describedby": "dc-note-where", placeholder: "For example: mobile first, in the Cream Editorial style." } });
		extra.value = this.extra;
		extra.addEventListener("input", () => (this.extra = extra.value));
		const bar = well.createDiv({ cls: "dc-ask-bar" });
		const where = field.createDiv({ cls: "dc-build-hint", attr: { id: "dc-note-where" } });
		const showWhere = () => where.setText(`It opens ${whereText(this.app, this.group)}. Design tools and reading notes run without asking; anything else asks in the agent inbox.`);
		showWhere();
		agentPicker(bar, this.app, {
			design,
			many: false,
			model: this.model,
			group: this.group,
			changed: (model, group) => {
				if (model !== this.model) void this.host.setModel(model);
				this.model = model;
				this.group = group;
				showWhere();
			},
		});
		bar.createDiv({ cls: "dc-ask-grow" });
		const go = bar.createEl("button", { cls: "dc-co-pill is-main", text: "Start designing" });
		const start = async () => {
			if (this.starting) return;
			this.starting = true;
			go.disabled = true;
			go.setText("Starting…");
			try {
				await startNoteDesign(this.host, this.note, { extra: this.extra, model: this.model, group: this.group });
				this.close();
			} catch (err) {
				new Notice(`Couldn't start the agent: ${err instanceof Error ? err.message : String(err)}`);
				this.starting = false;
				this.render();
			}
		};
		go.addEventListener("click", () => void start());
		extra.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
				e.preventDefault();
				void start();
			}
		});
	}

	private stopWatching: () => void = () => {};

	onClose(): void {
		this.stopWatching();
		this.contentEl.empty();
	}
}

/** The blocked state of a dialog that needs Terminus: why, and one button that fixes it. */
function renderTerminusNeeded(app: App, contentEl: HTMLElement, what: string, close: () => void): void {
	const state = terminusState(app);
	const fix = TERMINUS_FIX[state === "ready" ? "old" : state];
	const box = contentEl.createDiv({ cls: "dc-team-blocked" });
	setIcon(box.createDiv({ cls: "dc-team-blocked-icon" }), "terminal-square");
	box.createDiv({ cls: "dc-team-blocked-title", text: "Terminus is needed" });
	box.createDiv({ cls: "dc-team-blocked-text", text: `${what} ${fix.why} This dialog carries on by itself once it's ready.` });
	const buttons = contentEl.createDiv({ cls: "dc-team-actions" });
	buttons.createEl("button", { cls: "dc-co-pill", text: "Close" }).addEventListener("click", close);
	buttons.createEl("button", { cls: "dc-co-pill is-main", text: fix.action }).addEventListener("click", () => void fixTerminus(app, state));
}
