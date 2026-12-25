import { App, Modal, setIcon } from "obsidian";
import type { Doc } from "../engine/document";
import { drawThumbnail } from "../engine/export";
import type { TextMeasurer } from "../engine/text";
import type { VaultImages } from "./images";

/** Overwrite what is there now, or leave it and add the earlier one as well. */
export type RestoreHow = "replace" | "copy";

/** Layers of a version to draw. */
export interface RestorePicture {
	doc: Doc;
	ids: string[];
}

/** One thing that can be brought back: a layer, the frame it is in, or the whole design. */
export interface RestoreChoice {
	key: "layer" | "frame" | "design";
	name: string;
	/** When it is from, such as "4 Dec, 14:05". */
	when: string;
	then: RestorePicture;
	/** How it is now, or null when it is gone. */
	now: RestorePicture | null;
	/** Nothing about it is different now. */
	same: boolean;
	/** Replacing it loses work that nothing can bring back. */
	loses: boolean;
	/** What becomes of the current one when it is replaced. */
	replaceNote: string;
	copyNote: string;
	run: (how: RestoreHow) => Promise<void>;
}

const WHAT = { layer: "Only this layer", frame: "Only this frame", design: "Whole design" } as const;
const ICON = { layer: "square", frame: "frame", design: "file" } as const;

/**
 * Asks what to bring back from an earlier version and whether it takes the
 * place of what is there now, with a picture of both that says what happens
 * to each.
 */
export class RestoreModal extends Modal {
	private what: RestoreChoice;
	/** Picked by hand; until then it follows what is being restored. */
	private picked: RestoreHow | null = null;
	private busy = false;

	constructor(
		app: App,
		private readonly choices: RestoreChoice[],
		private readonly measurer: TextMeasurer,
		private readonly images: VaultImages,
	) {
		super(app);
		this.what = choices[0];
	}

	private get how(): RestoreHow {
		if (!this.what.now) return "replace";
		return this.picked ?? (this.what.loses ? "copy" : "replace");
	}

	onOpen(): void {
		this.modalEl.addClass("dc-build-modal", "dc-restore-modal");
		this.setTitle("Restore an earlier version");
		setIcon(createSpan({ cls: "dc-ask-title-icon" }, (el) => this.titleEl.prepend(el)), "history");
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private render(focus?: string): void {
		const { contentEl, what, how } = this;
		contentEl.empty();
		contentEl.addClass("dc-build");

		// Both versions, and what happens to each.
		const pics = contentEl.createDiv({ cls: "dc-restore-pics" });
		const pic = (p: RestorePicture | null, title: string, fate: string, tone: string) => {
			const fig = pics.createEl("figure", { cls: `dc-restore-pic is-${tone}` });
			const frame = fig.createDiv({ cls: "dc-restore-canvas" });
			if (p?.ids.length) {
				const canvas = frame.createEl("canvas", { attr: { "aria-hidden": "true" } });
				const dpr = Math.max(1, window.devicePixelRatio || 1);
				canvas.width = Math.round(208 * dpr);
				canvas.height = Math.round(132 * dpr);
				drawThumbnail(canvas, p.doc, p.ids, this.measurer, this.images, 10 * dpr);
			} else frame.createSpan({ cls: "dc-restore-none", text: p ? "Empty" : "Not in the design" });
			const cap = fig.createEl("figcaption");
			cap.createSpan({ cls: "dc-restore-when", text: title });
			cap.createSpan({ cls: "dc-restore-fate", text: fate });
		};
		const replaced = !!what.now && how === "replace" && !what.same;
		pic(what.now, "Now", what.now ? (replaced ? "Replaced" : "Stays") : "Gone", replaced ? "out" : "in");
		setIcon(pics.createSpan({ cls: "dc-restore-between", attr: { "aria-hidden": "true" } }), how === "copy" ? "plus" : "arrow-left");
		pic(what.then, what.when, what.same ? "The same" : how === "copy" ? "Added" : "Comes back", "in");

		if (this.choices.length > 1)
			this.radios(
				contentEl,
				"What to restore",
				"dc-restore-what",
				this.choices.map((c) => ({ value: c.key, label: WHAT[c.key], desc: c.name, icon: ICON[c.key] })),
				what.key,
				(v) => (this.what = this.choices.find((c) => c.key === v) ?? what),
			);

		if (what.same) contentEl.createDiv({ cls: "dc-restore-note", text: `${what.name} is the same now, so there is nothing to restore.` });
		else if (!what.now) contentEl.createDiv({ cls: "dc-restore-note", text: `${what.name} isn't in the design now. It goes back where it was, and nothing is replaced.` });
		else {
			this.radios(
				contentEl,
				"What happens to the current one",
				"dc-restore-how",
				[
					{ value: "replace", label: "Replace it", desc: what.replaceNote },
					{ value: "copy", label: "Keep both", desc: what.copyNote },
				],
				how,
				(v) => (this.picked = v as RestoreHow),
			);
			if (what.loses && how === "replace") {
				const warn = contentEl.createDiv({ cls: "dc-restore-note is-warning", attr: { role: "status" } });
				setIcon(warn.createSpan(), "triangle-alert");
				warn.createSpan({ text: "Changes you haven't committed will be lost, and undo can't bring them back." });
			}
		}

		const foot = contentEl.createDiv({ cls: "dc-restore-foot" });
		foot.createEl("button", { cls: "dc-co-pill", text: "Cancel" }).addEventListener("click", () => this.close());
		const go = foot.createEl("button", { cls: "dc-co-pill is-main", text: !what.now ? "Bring it back" : how === "copy" ? "Keep both" : "Replace current" });
		go.disabled = what.same || this.busy;
		go.addEventListener("click", () => {
			if (this.busy) return;
			this.busy = true;
			go.disabled = true;
			void what.run(how).finally(() => this.close());
		});
		if (focus) contentEl.querySelector<HTMLElement>(focus)?.focus();
		else window.setTimeout(() => (go.disabled ? foot.querySelector("button") : go)?.focus(), 0);
	}

	/** A question answered by picking one of a few cards. */
	private radios(parent: HTMLElement, legend: string, name: string, options: { value: string; label: string; desc: string; icon?: string }[], value: string, pick: (v: string) => void): void {
		const set = parent.createEl("fieldset", { cls: `dc-build-field dc-build-match ${name}` });
		set.createEl("legend", { cls: "dc-build-label", text: legend });
		const row = set.createDiv({ cls: "dc-build-choices" });
		for (const o of options) {
			const card = row.createEl("label", { cls: "dc-build-choice" });
			card.toggleClass("is-on", o.value === value);
			const radio = card.createEl("input", { type: "radio", attr: { name, value: o.value } });
			radio.checked = o.value === value;
			const text = card.createDiv({ cls: "dc-build-choice-text" });
			text.createDiv({ cls: "dc-build-choice-label", text: o.label });
			const desc = text.createDiv({ cls: "dc-build-choice-desc" });
			if (o.icon) setIcon(desc.createSpan({ cls: "dc-restore-icon" }), o.icon);
			desc.createSpan({ text: o.desc });
			radio.addEventListener("change", () => {
				if (!radio.checked) return;
				pick(o.value);
				this.render(`input[name="${name}"][value="${o.value}"]`);
			});
		}
	}
}
