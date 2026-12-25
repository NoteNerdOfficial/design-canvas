import { App, Notice, Platform, Scope, TFile, setIcon, setTooltip } from "obsidian";
import type { Editor } from "../engine/editor";
import { apply, invert, unionRects } from "../engine/geometry";
import { type AgentRequest, type Attachment, type PromptItem, type RequestPart, type RequestTarget, cleanParts, fromWords, modelOf, requestText, requestsPrompt, startsAgent, toWords } from "../engine/agent-requests";
import { makeComment, markForAgent, readComment, replyToComment } from "../comments";
import { TEAM_MODELS } from "../mcp/team-brief";
import type { NoteRef } from "../notes-context";
import type { RunningAgent } from "../terminus-sessions";
import { draggable, frameSides, placeBeside, titleBar } from "./ask-box";
import { audienceSwitch, drawPin } from "./comments-layer";
import { Composer, type LayerPicker, type Skill } from "./composer";
import { chip } from "./layer-chip";
import { type DropdownOption, dropdown } from "./popover";

/** What the requests need from the design view and the plugin. */
export interface AgentRequestsHost {
	file(): TFile | null;
	load(): AgentRequest[];
	save(list: AgentRequest[]): void;
	target(): RequestTarget;
	setTarget(t: RequestTarget): void;
	/** The ask box adds to the list instead of sending. */
	listOnly(): boolean;
	setListOnly(on: boolean): void;
	author(): string;
	/** Why a new agent can't be started in Terminus, or null when it can. */
	terminusProblem(): { action: string; why: string } | null;
	fixTerminus(): void;
	/** Starts a new agent, on a model or (empty) Claude Code's default. */
	startAgent(file: TFile, prompt: string, model: string): Promise<void>;
	/** Shows the requests in Review's panel. */
	openTab(): void;
	/** Opens the box for a comment instead, with the words already written. */
	commentInstead(layerId: string, at: { x: number; y: number }, parts: RequestPart[], attachments: Attachment[]): void;
	/** Closes an open comment, to make room for the box. */
	closeComment(): void;
	/** A new request was just written. */
	added(): void;
	/** Claude sessions running in Terminus now; empty when Terminus can't list them. */
	runningAgents(): RunningAgent[];
	/** Sends a message to a running session; false when it has ended. */
	sendToAgent(id: string, text: string): Promise<boolean>;
	/** Skills the user's agents can use; empty where they can't be read (mobile). */
	skills(): Promise<Skill[]>;
	/** A vault path's full path on disk, on desktop. */
	fullPath(path: string): string | undefined;
	/** How many comments the design has: requests are numbered on from them, as each becomes one when sent. */
	commentCount(): number;
}

function newId(): string {
	const b = new Uint8Array(6);
	window.crypto.getRandomValues(b);
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * Requests for an agent on one design view: the box beside the selection
 * that writes them, review mode that pins them where you click, the pins of
 * those not sent yet, and sending them. Review lists them with the comments.
 */
export class AgentRequests {
	/** Pins for agent requests are hidden on the canvas. */
	pinsHidden = false;
	/** Called when the list, where it is sent or the box changes. */
	onChange: () => void = () => {};
	private readonly pinsEl: HTMLElement;
	private pop: HTMLElement | null = null;
	private popCleanup: (() => void)[] = [];
	private box: Composer | null = null;
	/** What the open box writes: a new request, or one already in the list. */
	private draft: { about: string[]; pin?: AgentRequest["pin"]; id?: string; onComment?: string } | null = null;
	/** What the box's send button and ⌘↵ do: send, copy or add to the list. */
	private sendNow: (() => void) | null = null;
	private frame = 0;
	sending = false;
	private readonly off: (() => void)[] = [];

	constructor(
		private readonly stage: HTMLElement,
		canvas: HTMLElement,
		private readonly app: App,
		private readonly editor: Editor,
		private readonly picker: LayerPicker,
		private readonly host: AgentRequestsHost,
	) {
		this.pinsEl = createDiv({ cls: "dc-ask-pins" });
		// Above the layers that take clicks, so a pin still opens while something is being written.
		(stage.querySelector(".dc-comment-pins") ?? canvas).insertAdjacentElement("afterend", this.pinsEl);
		for (const ev of ["camera", "doc", "page"] as const) this.off.push(editor.on(ev, () => this.schedule()));
		this.schedule();
	}

	dispose(): void {
		for (const f of this.off) f();
		if (this.frame) window.cancelAnimationFrame(this.frame);
		this.closePop(false);
		this.pinsEl.remove();
	}

	// ---------------------------------------------------------- the list

	list(): AgentRequest[] {
		return this.host.load();
	}

	drafts(): AgentRequest[] {
		return this.list().filter((r) => !r.sent);
	}

	private save(list: AgentRequest[]): void {
		// Once sent, a request is its comment; nothing more is kept here.
		this.host.save(list.filter((r) => !r.sent));
		this.changed();
	}

	private changed(): void {
		this.schedule();
		this.onChange();
	}

	/** Opens the box for a request about the layer under a mouse event, pinned there. */
	askAt(e: MouseEvent): void {
		const hit = this.picker.layerAt(e);
		if (!hit) return void new Notice("Click on a layer to ask an agent about it.");
		const n = hit.node;
		const local = apply(invert(this.editor.doc.worldMatrix(n.id)), hit.world);
		this.compose([n.id], { layer: n.id, x: n.width ? local.x / n.width : 0.5, y: n.height ? local.y / n.height : 0.5 });
	}

	/** Opens the box pinned to a layer, with words already written. */
	askOn(layer: string, at: { x: number; y: number }, parts: RequestPart[], attachments: Attachment[]): void {
		this.compose([layer], { layer, ...at }, undefined, { parts, attachments });
		// It takes over from the comment box, so it doesn't arrive again.
		this.pop?.addClass("is-swapped");
	}

	/** The request waiting on a comment, if there is one. */
	private on(path: string): AgentRequest | undefined {
		return this.drafts().find((r) => r.onComment === path);
	}

	unsent(path: string): boolean {
		return !!this.on(path);
	}

	/** Opens the box to hand a comment to an agent, starting from what it says. */
	handOver(ref: NoteRef, text: string): void {
		const old = this.on(ref.path);
		if (old) return this.edit(old.id);
		if (ref.layerId) this.compose([ref.layerId], { layer: ref.layerId, ...(ref.at ?? { x: 1, y: 0 }) }, undefined, fromWords(text), ref.path);
	}

	/** Adds what was just said on an agent's thread to the list, to send. */
	followUp(ref: NoteRef, parts: RequestPart[], attachments: Attachment[]): void {
		const old = this.on(ref.path);
		if (old) {
			const all = [...(old.attachments ?? []), ...attachments];
			return this.save(this.list().map((r) => (r === old ? { ...r, parts: cleanParts([...r.parts, "\n", ...parts]), attachments: all.length ? all : undefined } : r)));
		}
		const layer = ref.layerId;
		if (!layer) return;
		this.save([...this.list(), { id: newId(), page: this.pageOf(layer) ?? this.editor.pageId, about: [layer], parts, attachments: attachments.length ? attachments : undefined, pin: { layer, ...(ref.at ?? { x: 1, y: 0 }) }, created: Date.now(), onComment: ref.path, said: true }]);
	}

	sendOn(path: string, to?: RequestTarget): void {
		const r = this.on(path);
		if (r) void this.send([r], to);
	}

	/**
	 * Where a reply on an agent's thread goes, chosen as in the box for a new
	 * request. It starts on the session that has been answering there while
	 * that is still running. Returns what is chosen; null keeps it in the list.
	 */
	pickTarget(parent: HTMLElement, path: string, answeredBy: string | undefined, list: boolean, changed: (label: string, to: RequestTarget | null) => void): () => RequestTarget | null {
		const LIST = "list" as RequestTarget;
		const running = this.host.runningAgents();
		const sentTo = this.list().filter((r) => r.comment === path && r.via?.startsWith("agent:")).map((r) => r.via);
		const same = running.find((a) => `agent:${a.id}` === sentTo[sentTo.length - 1]) ?? running.filter((a) => a.name === answeredBy).pop();
		let chosen: RequestTarget = list && this.host.listOnly() ? LIST : same ? `agent:${same.id}` : this.target();
		const label = () => (chosen === LIST ? "Keeps it in Review to send later" : this.targetLabel(chosen).replace(/^./, (c) => c.toUpperCase()));
		dropdown<RequestTarget>(
			parent,
			() => [...(list ? [{ value: LIST, label: "Don't send, add to list", short: "Send later", icon: "list-plus", hint: "Send later" }] : []), ...this.targetOptions()],
			(v) => {
				chosen = v;
				if (list) this.host.setListOnly(v === LIST);
				if (v !== LIST) this.host.setTarget(v);
				changed(label(), v === LIST ? null : v);
				this.onChange();
			},
			{ title: "Send to", cls: "dc-ask-target" },
		).set(chosen);
		changed(label(), chosen === LIST ? null : chosen);
		return () => (chosen === LIST ? null : chosen);
	}

	/** Shows or hides the agent pins on the canvas: those waiting and those sent. */
	setPinsHidden(hidden: boolean): void {
		this.pinsHidden = hidden;
		this.pinsEl.toggleClass("is-hidden", hidden);
	}

	/** A waiting request's number: the one its comment will have if they are sent now, in order. */
	numberOf(r: AgentRequest): number {
		return this.host.commentCount() + this.drafts().filter((x) => !x.onComment).findIndex((x) => x.id === r.id) + 1;
	}

	/** Draws the pins again, after the comments they are numbered on from change. */
	renumber(): void {
		this.schedule();
	}

	// ---------------------------------------------------------- pins

	private schedule(): void {
		if (this.frame) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			this.draw();
		});
	}

	private pageOf(id: string): string | null {
		let n = this.editor.doc.get(id);
		while (n?.parent) n = this.editor.doc.get(n.parent);
		return n?.id ?? null;
	}

	/** Where a request's pin sits on screen: its point, else the top-right corner of what it's about. */
	private pinPoint(r: { about: string[]; pin?: AgentRequest["pin"] }): { x: number; y: number } | null {
		const ed = this.editor;
		if (r.pin && ed.doc.get(r.pin.layer)) {
			if (this.pageOf(r.pin.layer) !== ed.pageId) return null;
			const n = ed.doc.must(r.pin.layer);
			return ed.worldToScreen(apply(ed.doc.worldMatrix(n.id), { x: r.pin.x * n.width, y: r.pin.y * n.height }));
		}
		const ids = r.about.filter((id) => ed.doc.get(id) && this.pageOf(id) === ed.pageId);
		const b = unionRects(ids.map((id) => ed.doc.worldBounds(id)));
		return b ? ed.worldToScreen({ x: b.x + b.width, y: b.y }) : null;
	}

	private draw(): void {
		this.pinsEl.empty();
		for (const r of this.drafts()) {
			// On a comment, that comment's pin says it isn't sent.
			if (r.id === this.draft?.id || r.onComment) continue;
			const at = this.pinPoint(r);
			if (at) drawPin(this.pinsEl, { n: this.numberOf(r), standing: "ready", agent: true, label: `Request for an agent ${this.numberOf(r)}, not sent: ${this.textOf(r)}`, at, open: () => this.edit(r.id) });
		}
		// The open box's own pin.
		if (this.draft && !this.draft.onComment && this.draft.pin) {
			const at = this.pinPoint(this.draft);
			if (at) drawPin(this.pinsEl, { n: 0, standing: "ready", agent: true, label: "", at }).addClass("is-ghost");
		}
		if (this.pop && this.draft) this.placePop();
	}

	// ---------------------------------------------------------- the box

	/** Opens the box for a new request about the selection. */
	ask(): void {
		const ids = this.editor.topSelection();
		if (!ids.length) return void new Notice("Select the layers the request is about.");
		this.compose(ids);
	}

	/** What a request says, as plain text. */
	textOf(r: AgentRequest): string {
		return requestText(r.parts, this.nameOf) || "See attached";
	}

	/** Opens the box for a request already in the list. */
	edit(id: string): void {
		const r = this.list().find((x) => x.id === id && !x.sent);
		if (!r) return;
		if (r.page !== this.editor.pageId && this.editor.doc.get(r.page)) this.editor.showPage(r.page, false);
		this.compose(r.about, r.pin, r);
	}

	private compose(about: string[], pin?: AgentRequest["pin"], existing?: AgentRequest, words: { parts: RequestPart[]; attachments: Attachment[] } = { parts: [], attachments: [] }, onComment = existing?.onComment): void {
		this.closePop(true);
		this.host.closeComment();
		const ed = this.editor;
		this.draft = { about, pin, id: existing?.id, onComment };
		const pop = this.stage.createDiv({ cls: "dc-ask-pop", attr: { role: "dialog", "aria-label": "Ask an agent" } });
		pop.addEventListener("pointerdown", (e) => e.stopPropagation());
		pop.addEventListener("keydown", (e) => e.stopPropagation());
		this.pop = pop;
		draggable(this.stage, pop);

		let bar: HTMLElement;
		if (pin && !existing && !onComment) {
			bar = pop.createDiv({ cls: "dc-ask-title" });
			audienceSwitch(bar, true, () => {
				const parts = this.box?.parts() ?? [];
				const attachments = this.box?.attachments ?? [];
				this.closePop(false);
				this.host.commentInstead(pin.layer, { x: pin.x, y: pin.y }, parts, attachments);
			});
		} else bar = titleBar(pop, "sparkles", existing && !onComment ? `Request ${this.numberOf(existing)}` : "Ask an agent");
		const head = pop.createDiv({ cls: "dc-ask-head" });
		head.createSpan({ cls: "dc-ask-about-label", text: "About" });
		const chips = head.createDiv({ cls: "dc-ask-about" });
		for (const id of about) chip(chips, ed.doc.get(id), id);
		if (existing) {
			const del = bar.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": onComment ? "Don't send this" : "Delete this request" } });
			setIcon(del, "trash-2");
			del.addEventListener("click", () => {
				this.closePop(false);
				this.remove(existing.id);
			});
		}
		const close = bar.createEl("button", { cls: "dc-ask-icon-btn clickable-icon", attr: { "aria-label": "Close" } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.closePop(true));

		const field = pop.createDiv({ cls: "dc-ask-field" });
		const skills = Platform.isDesktopApp;
		const box = new Composer(
			field,
			{ app: this.app, editor: ed, file: () => this.host.file() },
			{
				placeholder: skills ? "What should change?  @ layer  / skill" : "What should change?  @ layer",
				label: "Request",
				onEnter: () => this.commit(),
				skills: skills ? () => this.host.skills() : undefined,
				resized: () => this.placePop(),
			},
		);
		this.box = box;
		box.set(existing?.parts ?? words.parts, existing?.attachments ?? words.attachments);

		const tools = field.createDiv({ cls: "dc-ask-bar" });
		box.plus(tools);
		const now = createEl("button", { cls: "dc-ask-send" });
		const LIST = "list" as RequestTarget;
		const target = dropdown<RequestTarget>(
			tools,
			() => [{ value: LIST, label: "Don't send, add to list", short: "Send later", icon: "list-plus", hint: "Send later" }, ...this.targetOptions()],
			(v) => {
				this.host.setListOnly(v === LIST);
				if (v !== LIST) this.host.setTarget(v);
				drawNow();
				this.onChange();
			},
			{ title: "Send now to", cls: "dc-ask-target" },
		);
		tools.createDiv({ cls: "dc-ask-grow" });
		const add = tools.createEl("button", { cls: "dc-ask-add", text: existing ? "Save" : "Add to list" });
		setTooltip(add, existing ? "Save (↵)" : "Add to the list in Review to send later (↵)");
		add.addEventListener("click", () => this.commit());
		tools.appendChild(now);
		const drawNow = () => {
			const listOnly = this.host.listOnly();
			target.set(listOnly ? LIST : this.target());
			add.toggleClass("is-hidden", listOnly);
			const copy = this.target() === "copy";
			now.empty();
			setIcon(now, listOnly ? (existing ? "check" : "list-plus") : copy ? "copy" : "arrow-up");
			const label = listOnly ? (existing ? "Save" : "Add to list") : copy ? "Copy as a prompt" : "Send now";
			now.setAttr("aria-label", label);
			setTooltip(now, listOnly ? `${label} (↵)` : `${copy ? "Copy just this one" : "Send just this one"} (⌘↵): ${this.targetLabel()}`);
		};
		drawNow();
		this.sendNow = () => {
			if (this.host.listOnly()) return this.commit();
			const r = this.take();
			if (r) void this.send([r]);
		};
		now.addEventListener("click", () => this.sendNow?.());

		// The app's hotkeys catch ⌘↩ and Escape before a text box does; a scope of our own takes them first.
		const scope = new Scope(this.app.scope);
		scope.register(["Mod"], "Enter", () => {
			this.sendNow?.();
			return false;
		});
		scope.register([], "Escape", () => {
			if (!box.box.closeList()) this.closePop(true);
			return false;
		});
		this.app.keymap.pushScope(scope);
		// A press outside the box, the canvas and the Layers list closes it, keeping what was written.
		const away = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			if (pop.contains(t) || this.picker.owns(t) || this.pinsEl.contains(t) || t.closest?.(".dc-layer, .dc-pop, .dc-agent-handle, .modal-container")) return;
			this.closePop(true);
		};
		window.setTimeout(() => activeDocument.addEventListener("pointerdown", away, true), 0);
		this.popCleanup.push(() => {
			activeDocument.removeEventListener("pointerdown", away, true);
			this.app.keymap.popScope(scope);
		});

		this.picker.use(box, () => this.closePop(false));
		this.placePop();
		this.schedule();
		box.box.focus();
		this.onChange();
	}

	/** Beside its pin or what the request is about, clear of the frame that is in when there is room. */
	private placePop(): void {
		const pop = this.pop;
		const d = this.draft;
		if (!pop || !d) return;
		const at = this.pinPoint(d);
		// About a selection rather than a point, the agent button is beside it: a little further along, and level with it.
		if (at) placeBeside(this.stage, pop, d.pin ? at : { x: at.x + 16, y: at.y + 24 }, frameSides(this.editor, d.pin?.layer ?? d.about[0]));
	}

	/** The open box's request, closing the box; null when it's empty, or when a file is still being attached (unless it is closing anyway). */
	private take(closing = false): AgentRequest | null {
		const d = this.draft;
		const parts = this.box?.parts() ?? [];
		if (this.box?.busy && !closing) {
			new Notice("Still attaching a file. Try again in a moment.");
			return null;
		}
		if (!d || !this.box || this.box.isEmpty()) {
			new Notice("Write what should change first.");
			this.box?.box.focus(false);
			return null;
		}
		const list = this.list();
		const old = d.id ? list.find((r) => r.id === d.id) : undefined;
		const attachments = this.box.attachments.length ? this.box.attachments : undefined;
		// Changed since it was said on the thread: the new words go there too when it is sent.
		const said = old?.said && JSON.stringify([old.parts, old.attachments]) === JSON.stringify([parts, attachments]) ? true : undefined;
		const r: AgentRequest = old ? { ...old, parts, attachments, said } : { id: newId(), page: this.editor.pageId, about: d.about, parts, attachments, pin: d.pin, created: Date.now(), onComment: d.onComment };
		this.save(old ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r]);
		this.closePop(false);
		if (!old) this.host.added();
		return r;
	}

	/** Adds the request to the list (or saves the one being edited). */
	private commit(): void {
		const isNew = !this.draft?.id;
		if (!this.take() || !isNew) return;
		const n = this.drafts().length;
		if (this.editor.panelMode !== "agent") new Notice(`Added to Review: ${n} waiting to be sent.`);
	}

	/** Closes the box; with keep, what was written stays in the list. */
	closePop(keep: boolean): void {
		if (keep && this.pop && this.box && this.draft && !this.box.isEmpty()) {
			this.take(true);
			return;
		}
		for (const f of this.popCleanup) f();
		this.popCleanup = [];
		this.pop?.remove();
		this.pop = null;
		this.sendNow = null;
		this.picker.release(this.box);
		this.box = null;
		this.draft = null;
		this.schedule();
		this.onChange();
	}

	// ---------------------------------------------------------- where requests go

	/**
	 * Where requests can go, in groups: a new agent in Terminus on each model,
	 * each Claude session open there, whichever group it is in, and a copied prompt.
	 */
	private targetOptions(): DropdownOption<RequestTarget>[] {
		const running = this.host.runningAgents();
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
			{ value: "copy", label: "Copy prompt for any agent", icon: "copy", sep: true },
		];
	}

	/** The chosen target; a session that has ended falls back to a new agent. */
	private target(): RequestTarget {
		const t = this.host.target();
		if (t.startsWith("agent:") && !this.host.runningAgents().some((a) => `agent:${a.id}` === t)) return "terminus";
		return t;
	}

	private targetLabel(t: RequestTarget = this.target()): string {
		if (t === "copy") return "copies it as a prompt";
		if (startsAgent(t)) {
			const model = TEAM_MODELS.find((m) => m.value && m.value === modelOf(t));
			return `starts a new agent in Terminus${model ? ` on ${model.label}` : ""}`;
		}
		const a = this.host.runningAgents().find((x) => `agent:${x.id}` === t);
		return `sends it to ${a?.name ?? "the session"}${a?.group ? ` (${a.group})` : ""} in Terminus`;
	}

	clearDrafts(): void {
		this.save([]);
	}

	remove(id: string): void {
		this.save(this.list().filter((r) => r.id !== id));
	}

	// ---------------------------------------------------------- sending

	private nameOf = (id: string): string | undefined => this.editor.doc.get(id)?.name;

	async sendDrafts(): Promise<void> {
		if (this.pop) this.closePop(true);
		await this.send(this.drafts());
	}

	/**
	 * Pins each request as a comment, then starts an agent on them in
	 * Terminus or copies the prompt. The comments are what the agent answers.
	 */
	async send(reqs: AgentRequest[], via: RequestTarget = this.target()): Promise<void> {
		const file = this.host.file();
		if (!file || !reqs.length || this.sending) return;
		const agent = via.startsWith("agent:") ? this.host.runningAgents().find((a) => `agent:${a.id}` === via) : undefined;
		if (via.startsWith("agent:") && !agent) {
			new Notice("That session isn't running any more. Choose where to send them.");
			this.host.openTab();
			return;
		}
		const problem = startsAgent(via) ? this.host.terminusProblem() : null;
		if (problem) {
			new Notice(`${problem.why} They are kept in Review.`);
			this.host.openTab();
			return;
		}
		this.sending = true;
		this.onChange();
		const ed = this.editor;
		// Which comment each became, so trying again after a failure doesn't pin a second one.
		const pinned = new Map<string, string>();
		try {
			const items: PromptItem[] = [];
			const done: AgentRequest[] = [];
			for (const r of reqs) {
				const about = r.about.filter((id) => ed.doc.get(id));
				const layer = r.pin && ed.doc.get(r.pin.layer) ? r.pin.layer : about[0];
				const also = about.length > 1 ? ` (also about ${about.slice(1).map((id) => `"${ed.doc.must(id).name}"`).join(", ")})` : "";
				const files = (r.attachments ?? []).flatMap((a) => (a.kind === "file" ? [a.path] : []));
				const skills = (r.attachments ?? []).flatMap((a) => (a.kind === "skill" ? [a.name] : []));
				// The comment shows what was attached: images and notes embedded, skills named.
				const words = toWords([...(r.parts.length ? r.parts : ["See attached"]), also], r.attachments ?? [], this.nameOf);
				const on = r.onComment ? this.app.vault.getFileByPath(r.onComment) : null;
				let comment: string | undefined;
				if (on) {
					// On a comment that is there already: what is new is said as a reply.
					const said = await readComment(this.app, on);
					const flat = (t: string) => t.trim().replace(/\s+/g, " ");
					const before = [said.text, ...said.replies.map((x) => x.text)].map(flat);
					// Follow-ups gathered line by line are each in the thread already.
					const isSaid = before.includes(flat(words)) || words.split("\n").every((l) => !l.trim() || before.includes(flat(l)));
					if (!r.said && !isSaid) await replyToComment(this.app, on, words, this.host.author() || undefined);
					await markForAgent(this.app, on);
					comment = on.path;
				} else if (layer) {
					const at = r.pin && r.pin.layer === layer ? { x: r.pin.x, y: r.pin.y } : { x: 1, y: 0 };
					const note = await makeComment(this.app, file, ed.doc, layer, at, words, { author: this.host.author() || undefined, forAgent: true });
					comment = note.path;
				}
				if (comment) pinned.set(r.id, comment);
				items.push({ earlier: !!on, about: about.map((id) => ({ id, name: ed.doc.must(id).name })), text: requestText(r.parts, this.nameOf, true) || "See the attachments.", files: files.map((path) => ({ path, full: this.host.fullPath(path) })), skills, comment });
				done.push({ ...r, sent: Date.now(), via, comment });
			}
			const prompt = requestsPrompt({ file: file.path, page: reqs.every((r) => r.page === ed.pageId) ? ed.page.name : undefined, items, existing: !!agent });
			const what = reqs.length === 1 ? "the request" : `${reqs.length} requests`;
			if (agent) {
				if (!(await this.host.sendToAgent(agent.id, prompt))) throw new Error(`${agent.name} isn't running any more`);
				new Notice(`Sent ${what} to ${agent.name} in Terminus. It picks ${reqs.length === 1 ? "it" : "them"} up as soon as it's free.`);
			} else if (via === "copy") {
				await navigator.clipboard.writeText(prompt);
				new Notice(`Copied ${reqs.length === 1 ? "the request" : `${reqs.length} requests`} as a prompt. Each is pinned as a comment for the agent to answer.`);
			} else {
				await this.host.startAgent(file, prompt, modelOf(via));
				new Notice(`Started an agent in Terminus on ${reqs.length === 1 ? "the request" : `${reqs.length} requests`}.`);
			}
			const byId = new Map(done.map((r) => [r.id, r]));
			this.save(this.list().map((r) => byId.get(r.id) ?? r).concat(done.filter((r) => !this.list().some((x) => x.id === r.id))));
		} catch (err) {
			new Notice(`Couldn't send: ${err instanceof Error ? err.message : String(err)}`);
			this.save(this.list().map((r) => ({ ...r, onComment: pinned.get(r.id) ?? r.onComment })));
		} finally {
			this.sending = false;
			this.changed();
		}
	}

	// ---------------------------------------------------------- the bar that sends them

	/** Where to send what is waiting, and the button that does. Drawn at the foot of Review's list. */
	renderSend(parent: HTMLElement): void {
		const drafts = this.drafts();
		if (!drafts.length) return;
		const foot = parent.createDiv({ cls: "dc-agent-foot" });
		foot.createDiv({ cls: "dc-agent-foot-note", text: `${drafts.length} not sent` });
		const row = foot.createDiv({ cls: "dc-agent-foot-row" });
		const chosen = this.target();
		dropdown<RequestTarget>(
			row,
			() => this.targetOptions(),
			(v) => {
				this.host.setTarget(v);
				this.onChange();
			},
			{ title: "Send to", cls: "dc-agent-target" },
		).set(chosen);
		const problem = startsAgent(chosen) ? this.host.terminusProblem() : null;
		const go = row.createEl("button", { cls: "mod-cta dc-agent-send" });
		if (problem) {
			go.setText(problem.action);
			setTooltip(go, problem.why);
			go.addEventListener("click", () => this.host.fixTerminus());
			return;
		}
		setIcon(go.createSpan({ cls: "dc-ask-btn-icon" }), chosen === "copy" ? "copy" : "send");
		go.createSpan({ text: `${chosen === "copy" ? "Copy" : "Send"} ${drafts.length}` });
		setTooltip(go, this.sendLabel());
		go.disabled = this.sending;
		go.addEventListener("click", () => void this.sendDrafts());
	}

	sendLabel(): string {
		return this.targetLabel().replace(/^./, (c) => c.toUpperCase());
	}
}
