import { Modal, setIcon } from "obsidian";
import type { Editor } from "../engine/editor";
import { exportPng } from "../engine/export";

/** Gives a dialog about agents the look they share: a title bar with an icon, then what it is about, then wells. */
export function agentDialog(modal: Modal, title: string, icon: string): void {
	modal.modalEl.addClass("dc-build-modal");
	modal.setTitle(title);
	setIcon(createSpan({ cls: "dc-ask-title-icon" }, (el) => modal.titleEl.prepend(el)), icon);
}

/** A small picture of a frame, kept for as long as its dialog is open. */
export class FramePreview {
	private url: string | null = null;
	private id: string | null = null;
	private img: HTMLImageElement | null = null;

	constructor(private readonly ed: Editor) {}

	/** Shows a frame's picture in an element, drawing it when it isn't yet. */
	show(thumb: HTMLElement, id: string): void {
		this.img = thumb.createEl("img", { attr: { alt: "" } });
		if (this.id !== id) {
			this.clear();
			this.id = id;
			void this.load(id);
		}
		if (this.url) this.img.src = this.url;
		else thumb.addClass("is-loading");
	}

	private async load(id: string): Promise<void> {
		const { ed } = this;
		const n = ed.doc.get(id);
		if (!n) return;
		const scale = Math.min(2, 192 / Math.max(1, n.width, n.height));
		try {
			const png = await exportPng(ed.doc, [n.id], ed.measurer, scale, ed.images, "image/png", ed.shaders);
			// Another frame was asked for, or the dialog closed, while this one was drawn.
			if (this.id !== id) return;
			this.url = URL.createObjectURL(new Blob([png], { type: "image/png" }));
			if (!this.img) return;
			this.img.src = this.url;
			this.img.parentElement?.removeClass("is-loading");
		} catch {
			// The dialog works without its picture.
		}
	}

	clear(): void {
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = null;
		this.id = null;
	}
}

/** What a dialog is about: a picture or an icon, its name, and a line under it. */
export function dialogSubject(el: HTMLElement, name: string, meta: string, picture: (thumb: HTMLElement) => void): void {
	const head = el.createDiv({ cls: "dc-build-frame" });
	picture(head.createDiv({ cls: "dc-build-thumb" }));
	const about = head.createDiv({ cls: "dc-build-about" });
	about.createDiv({ cls: "dc-build-name", text: name });
	about.createDiv({ cls: "dc-build-meta", text: meta });
}
