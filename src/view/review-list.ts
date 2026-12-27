import { IdleBuddy } from "./idle-buddy";
import { emptyState } from "./empty-state";
import { glide } from "./glide";
import { App, Component, Notice, TFile, setIcon, setTooltip } from "obsidian";
import { deleteComment } from "../comments";
import type { AgentRequest } from "../engine/agent-requests";
import { plainWords, unsigned } from "../engine/comment-text";
import type { Editor } from "../engine/editor";
import { type ReviewTab, type Standing, inTab, reviewOrder } from "../engine/review";
import type { NoteRef } from "../notes-context";
import type { AgentRequests } from "./agent-requests";
import { type CommentsLayer, avatar } from "./comments-layer";
import { layerIcon } from "./layers";
import { PopMenu } from "./popover";
import { renderWords } from "./reply-text";

export interface ReviewListHost {
	comments(): CommentsLayer | null;
	requests(): AgentRequests | null;
	/** Who comments are signed as, and whether that name came from Git rather than being set here. */
	author(): { name: string; fromGit: boolean };
	setAuthor(name: string): Promise<void>;
	tab(): ReviewTab;
	setTab(tab: ReviewTab): void;
	/** Whether the pins of what is listed are hidden on the canvas. */
	pinsHidden(): boolean;
	showPins(): void;
	hidePanel(): void;
	/** Whether clicking a layer leaves a comment or a request now. */
	commenting(): boolean;
	startCommenting(): void;
	/** Whether the agents' characters show. */
	companion(): boolean;
	/** The menu for a comment's note. */
	noteMenu(ref: NoteRef, e: MouseEvent): void;
}

/** A thread in the list: a comment, or a request written and not sent. */
interface Item {
	id: string;
	n: number;
	standing: Standing;
	at: number;
	/** An agent is in it, so it belongs under Agents. */
	agents: boolean;
	ref?: NoteRef;
	draft?: AgentRequest;
}

/** How much of an agent's answer the list shows at first; the style sheet has the same. */
const ANSWER_HEIGHT = 160;

const TABS: [ReviewTab, string][] = [["agents", "Agents"], ["people", "People"], ["all", "All"]];

/**
 * Review's panel: every thread on the design in one list, whoever it is
 * with, what needs you first. Tabs narrow it to agents or people; what is
 * resolved is a view of its own.
 */
export class ReviewList {
	/** Showing what is resolved instead of what is open. */
	resolved = false;
	private root: HTMLElement | null = null;
	private editingName = false;
	private frame = 0;
	/** Answers already drawn, so drawing the list again doesn't flicker. */
	private readonly answers = new Map<string, { text: string; el: HTMLElement; owner: Component }>();
	/** Waits where there is nothing with agents. */
	private readonly buddy = new IdleBuddy();
	/** Long answers opened out. */
	private readonly whole = new Set<string>();

	constructor(
		private readonly app: App,
		private readonly editor: Editor,
		private readonly host: ReviewListHost,
	) {}

	dispose(): void {
		window.cancelAnimationFrame(this.frame);
		this.buddy.stop();
		for (const a of this.answers.values()) a.owner.unload();
		this.answers.clear();
	}

	render(el: HTMLElement): void {
		this.root = el;
		el.addClass("dc-review", "dc-co-panel");
		this.draw();
	}

	/** Draws the list again on the next frame, when it is showing. */
	refresh(): void {
		if (this.frame || !this.root?.isConnected) return;
		this.frame = window.requestAnimationFrame(() => {
			this.frame = 0;
			// A name being typed isn't thrown away because a comment came in.
			if (!this.editingName) this.draw();
		});
	}

	setResolved(on: boolean): void {
		this.resolved = on;
		this.host.comments()?.setShowResolved(on);
		this.draw();
	}

	private items(): Item[] {
		const c = this.host.comments();
		const r = this.host.requests();
		if (!c) return [];
		const out: Item[] = c.all.map((ref, i) => {
			const waiting = r?.drafts().find((d) => d.onComment === ref.path);
			return { id: ref.path, n: i + 1, standing: c.standing(ref), at: waiting?.created ?? c.lastAt(ref), agents: !!ref.forAgent || !!ref.agent || !!waiting, ref };
		});
		// One written on a comment shows as that comment, not sent.
		for (const draft of r?.drafts() ?? []) if (!draft.onComment || !c.all.some((x) => x.path === draft.onComment)) out.push({ id: draft.id, n: r?.numberOf(draft) ?? 0, standing: "ready", at: draft.created, agents: true, draft });
		return out;
	}

	private draw(): void {
		const el = this.root;
		if (!el?.isConnected) return;
		// The panel scrolls, not the list, and emptying it would send it back to the top.
		const scroller = el.closest<HTMLElement>(".dc-float-body");
		const scroll = scroller?.scrollTop ?? 0;
		const focused = el.contains(activeDocument.activeElement) ? (activeDocument.activeElement as HTMLElement).dataset.key : undefined;
		el.empty();
		const all = this.items();
		const done = all.filter((i) => i.standing === "done");
		const pool = this.resolved ? done : all.filter((i) => i.standing !== "done");
		this.head(el, all, done);
		const tab = this.host.tab();
		const seg = el.createDiv({ cls: "dc-review-bar" }).createDiv({ cls: "dc-co-filter", attr: { role: "tablist", "aria-label": "Show" } });
		for (const [key, label] of TABS) {
			const n = pool.filter((i) => inTab(key, i.agents)).length;
			const b = seg.createEl("button", { cls: "dc-co-filter-opt", attr: { role: "tab", "aria-selected": String(tab === key), "data-key": `tab-${key}` } });
			b.createSpan({ text: label });
			if (n) b.createSpan({ cls: "dc-co-filter-n", text: String(n) });
			b.toggleClass("is-active", tab === key);
			b.addEventListener("click", () => this.host.setTab(key));
		}
		glide(seg, "review-tabs")();
		const body = el.createDiv({ cls: "dc-review-body" });
		if (this.editingName) this.nameField(body);
		if (this.host.pinsHidden()) {
			const note = body.createDiv({ cls: "dc-co-hidden-note" });
			setIcon(note.createSpan({ cls: "dc-co-hidden-icon" }), "eye-off");
			note.createSpan({ text: "Hidden on the canvas" });
			note.createEl("button", { cls: "dc-co-hidden-show", text: "Show" }).addEventListener("click", () => this.host.showPins());
		}
		const shown = reviewOrder(pool.filter((i) => inTab(tab, i.agents)));
		if (shown.length) {
			const list = body.createDiv({ cls: "dc-co-list" });
			for (const i of shown) this.row(list, i);
		} else this.empty(body, tab);
		if (!this.resolved && tab !== "people") this.host.requests()?.renderSend(el.createDiv({ cls: "dc-agent-tab" }));
		if (scroller) scroller.scrollTop = scroll;
		if (focused) el.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
	}

	private iconButton(parent: HTMLElement, icon: string, label: string, run: (e: MouseEvent) => void, cls = ""): HTMLElement {
		const b = parent.createEl("button", { cls: `clickable-icon dc-co-icon ${cls}`, attr: { "aria-label": label } });
		setIcon(b, icon);
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			run(e);
		});
		return b;
	}

	private head(el: HTMLElement, all: Item[], done: Item[]): void {
		const head = el.createDiv({ cls: "dc-review-head" });
		if (this.resolved) this.iconButton(head, "chevron-left", "Back to what is open", () => this.setResolved(false));
		head.createSpan({ cls: "dc-review-title", text: this.resolved ? "Resolved" : "Review" });
		if (!this.resolved && done.length) {
			const b = head.createEl("button", { cls: "dc-review-resolved", text: `${done.length} resolved`, attr: { "data-key": "resolved" } });
			b.addEventListener("click", () => this.setResolved(true));
		}
		const more = this.iconButton(head, "more-horizontal", "More", () => {
			const menu = new PopMenu();
			const { name, fromGit } = this.host.author();
			menu.addItem((i) =>
				i
					.setTitle(name ? `Commenting as ${name}` : "Add your name")
					.setDescription(name ? `${fromGit ? "From your Git settings. " : ""}Click to change it` : "Signs your comments and replies")
					.setIcon("user")
					.onClick(() => {
						this.editingName = true;
						this.draw();
					}),
			);
			const drafts = this.host.requests()?.drafts().length ?? 0;
			if (drafts) menu.addItem((i) => i.setTitle(`Remove what isn't sent (${drafts})`).setIcon("eraser").onClick(() => this.host.requests()?.clearDrafts()));
			const old = done.filter((x) => x.ref?.forAgent);
			if (old.length) menu.addItem((i) => i.setTitle(`Move resolved requests to the trash (${old.length})`).setIcon("trash-2").onClick(() => void this.trash(old)));
			menu.showAt(more, "below");
		});
		this.iconButton(head, "panel-right-close", "Hide this panel", () => this.host.hidePanel());
	}

	private async trash(items: Item[]): Promise<void> {
		let n = 0;
		for (const i of items) {
			const f = i.ref ? this.app.vault.getAbstractFileByPath(i.ref.path) : null;
			if (!(f instanceof TFile)) continue;
			await deleteComment(this.app, f);
			n++;
		}
		new Notice(`Moved ${n} resolved request${n === 1 ? "" : "s"} to the trash.`);
	}

	/** Who comments are signed as. Designs are often shared, so a name tells others who wrote what. */
	private nameField(parent: HTMLElement): void {
		const { name, fromGit } = this.host.author();
		const box = parent.createDiv({ cls: "dc-co-me is-editing" });
		const input = box.createEl("input", { cls: "dc-co-me-input", attr: { type: "text", placeholder: "Your name", "aria-label": "Your name for comments", spellcheck: "false" } });
		input.value = name;
		const close = () => {
			this.editingName = false;
			this.draw();
		};
		const save = async () => {
			const v = input.value.trim();
			if (v !== name || !fromGit) await this.host.setAuthor(v);
			close();
		};
		box.createEl("button", { cls: "dc-co-me-save mod-cta", text: "Save" }).addEventListener("click", () => void save());
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") void save();
			else if (e.key === "Escape") close();
		});
		window.setTimeout(() => input.select());
	}

	private empty(parent: HTMLElement, tab: ReviewTab): void {
		if (this.resolved) return void emptyState(parent, { art: "comment", text: "Nothing resolved here yet." });
		const ask = tab === "agents";
		const ready = this.host.commenting();
		emptyState(parent, {
			// The character waits for something to do, where agents are.
			art: tab !== "people" && this.host.companion() ? (el) => this.buddy.show(el) : "comment",
			title: ask ? "Nothing with agents" : tab === "people" ? "No open comments" : "Nothing open",
			text: ask ? "Click a layer to ask for a change." : "Click a layer to comment on it.",
			// Already on, the next click on a layer does it.
			action: ready ? undefined : { icon: "message-circle-plus", label: ask ? "Ask for a change" : "Add a comment", run: () => this.host.startCommenting() },
		});
	}

	/** An agent's answer, formatted. A long one shows its start, and opens out in place from its bar. */
	private answer(parent: HTMLElement, bar: HTMLElement, ref: NoteRef, text: string): void {
		let a = this.answers.get(ref.path);
		if (a?.text !== text) {
			a?.owner.unload();
			a = { text, el: createDiv({ cls: "dc-co-answer" }), owner: new Component() };
			a.owner.load();
			this.answers.set(ref.path, a);
			renderWords(this.app, a.el, text, ref.path, a.owner, this.editor);
		}
		const el = a.el;
		parent.appendChild(el);
		const more = bar.createEl("button", { cls: "dc-co-pill dc-co-answer-more is-hidden", attr: { "data-key": `more-${ref.path}` } });
		const fit = () => {
			const open = this.whole.has(ref.path);
			el.toggleClass("is-open", open);
			// Not worth folding for a line or two.
			const long = el.scrollHeight > ANSWER_HEIGHT + 40;
			el.toggleClass("is-cut", long && !open);
			more.toggleClass("is-hidden", !long);
			more.empty();
			setIcon(more.createSpan({ cls: "dc-co-btn-icon" }), open ? "chevron-up" : "chevron-down");
			more.createSpan({ text: open ? "Less" : "More" });
			setTooltip(more, open ? "Show only the start" : "Show the whole answer");
			more.setAttr("aria-expanded", String(open));
		};
		more.addEventListener("click", (e) => {
			e.stopPropagation();
			if (!this.whole.delete(ref.path)) this.whole.add(ref.path);
			fit();
		});
		// Its height changes as it is drawn, as images load and as the panel is resized.
		const watch = new ResizeObserver(() => (el.isConnected && more.isConnected ? fit() : watch.disconnect()));
		watch.observe(el);
		fit();
	}

	private row(list: HTMLElement, i: Item): void {
		const { ref, draft } = i;
		const c = this.host.comments();
		const r = this.host.requests();
		// Written and not sent yet: what it says is what counts, rather than what was said before.
		const waiting = draft ?? r?.drafts().find((d) => d.onComment === ref?.path);
		const last = ref && !waiting ? c?.last(ref) : null;
		const me = this.host.author().name;
		const who = last?.author ?? (last?.agent ? "Agent" : waiting ? me || "You" : unsigned(me));
		const open = () => (waiting ? r?.edit(waiting.id) : ref && c?.reveal(ref.path));

		const row = list.createDiv({ cls: "dc-co-row", attr: { tabindex: "0", role: "button", "data-standing": i.standing, "data-key": i.id } });
		if (i.standing === "done") row.dataset.resolved = "";
		// Its thread is open on the canvas.
		if (ref && c?.opened === ref.path) row.addClass("is-open");
		// Its pin leads, as on the canvas, then the layer it is on. The pin is the row's only badge.
		const top = row.createDiv({ cls: "dc-co-row-top" });
		top.createSpan({ cls: "dc-co-num", text: String(i.n) });
		const layerId = ref ? ref.layerId : draft?.about.find((id) => this.editor.doc.get(id));
		const node = layerId ? this.editor.doc.get(layerId) : undefined;
		const on = top.createSpan({ cls: "dc-co-on" });
		setIcon(on.createSpan({ cls: "dc-co-on-icon" }), node ? layerIcon(node) : "circle-off");
		on.createSpan({ cls: "dc-co-on-text", text: node?.name ?? "Deleted layer" });
		if (ref?.priority) top.createSpan({ cls: "dc-co-row-pri", text: ref.priority[0].toUpperCase() + ref.priority.slice(1), attr: { "data-level": ref.priority } });
		const when = window.moment(i.at);
		top.createSpan({ cls: "dc-co-time", text: when.isSame(window.moment(), "day") ? when.format("HH:mm") : when.format("D MMM") });

		if (ref && c && last?.agent && i.standing === "yours") {
			const asked = plainWords(c.asked(ref));
			if (asked) row.createDiv({ cls: "dc-co-asked", text: asked });
			// The answer in a well, with what you can do about it in its bar, as in the box for asking.
			row.addClass("has-well");
			const well = row.createDiv({ cls: "dc-co-well" });
			const meta = well.createDiv({ cls: "dc-co-meta" });
			avatar(meta, who, true).addClass("is-agent");
			meta.createSpan({ cls: "dc-co-author", text: who });
			const bar = createDiv({ cls: "dc-ask-bar" });
			this.answer(well, bar, ref, last.text);
			well.appendChild(bar);
			bar.createDiv({ cls: "dc-ask-grow" });
			const act = (icon: string, label: string, main: boolean, run: () => void) => {
				const b = bar.createEl("button", { cls: `dc-co-pill${main ? " is-main" : ""}`, attr: { "data-key": `${label}-${i.id}` } });
				setIcon(b.createSpan({ cls: "dc-co-btn-icon" }), icon);
				b.createSpan({ text: label });
				b.addEventListener("click", (e) => {
					e.stopPropagation();
					run();
				});
			};
			act("check", "Resolve", false, () => void c.resolve(ref.path, true));
			act("reply", "Reply", true, () => c.reveal(ref.path, true));
		} else {
			const said = row.createDiv({ cls: "dc-co-row-text" });
			said.setText(plainWords(last?.text || (waiting && r ? r.textOf(waiting) : ref?.title.replace(/^.*? - /, "")) || ""));
			// Who said it, unless it was you, goes with where it stands: a name in front of the words reads as part of them.
			const name = who === "No name" ? "someone" : who;
			const from = who === (me || "You") ? "" : last?.date ? `${name[0].toUpperCase()}${name.slice(1)} replied` : `From ${name}`;
			const says = { yours: from, ready: "Not sent", waiting: i.agents ? "With an agent" : "Waiting for a reply", done: from }[i.standing];
			if (says) row.createDiv({ cls: "dc-co-standing", text: says });
		}
		if (waiting) this.iconButton(row, "x", ref ? "Don't send this" : "Delete this request", () => r?.remove(waiting.id), "dc-co-row-x");

		row.addEventListener("click", open);
		row.addEventListener("keydown", (e) => {
			if (e.target !== row || (e.key !== "Enter" && e.key !== " ")) return;
			e.preventDefault();
			open();
		});
		if (ref)
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.host.noteMenu(ref, e);
			});
	}
}
