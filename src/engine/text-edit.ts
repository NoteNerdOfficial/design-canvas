import { Editor } from "./editor";
import { pieceOf } from "./flow";
import { apply, matrixRotation } from "./geometry";
import { fontString, layoutNodeText, lineHeightOf, textTop } from "./text";
import { axesCss, featureCss } from "./text-options";

/**
 * Edits a text layer in place with a textarea laid exactly over it. The
 * whole edit, including a layer just created for it, is one undo step.
 */
export class TextEditOverlay {
	private el: HTMLTextAreaElement | null = null;
	private id: string | null = null;
	private created = false;
	private offCamera: (() => void) | null = null;

	constructor(private readonly container: HTMLElement, private readonly editor: Editor) {}

	get active(): boolean {
		return this.el !== null;
	}

	/** Starts editing. Pass created when the layer was made by this same gesture. */
	start(id: string, created = false, selectAll = true, hint = ""): void {
		this.finish();
		const n = this.editor.doc.get(id);
		if (!n || n.type !== "text") return;
		this.id = id;
		this.created = created;
		if (!(created && this.editor.inGesture)) this.editor.begin("Edit text");
		this.editor.editingTextId = id;
		this.editor.select([id]);

		const el = document.createElement("textarea");
		el.className = "dc-text-editor";
		el.spellcheck = false;
		el.value = n.text ?? "";
		el.placeholder = hint;
		el.addEventListener("input", () => this.onInput());
		el.addEventListener("keydown", (e) => this.onKey(e));
		el.addEventListener("blur", () => this.finish());
		// Keep canvas shortcuts and drags from seeing events meant for the text.
		for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "keyup", "copy", "paste", "cut"]) {
			el.addEventListener(type, (e) => e.stopPropagation());
		}
		this.container.appendChild(el);
		this.el = el;
		this.offCamera = this.editor.on("camera", () => this.layout());
		this.layout();
		el.focus();
		if (selectAll) el.select();
		else el.setSelectionRange(el.value.length, el.value.length);
		this.editor.emit("overlay");
	}

	private onKey(e: KeyboardEvent): void {
		e.stopPropagation();
		if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
			e.preventDefault();
			this.finish();
		}
	}

	private onInput(): void {
		const id = this.id;
		const el = this.el;
		if (!id || !el) return;
		this.editor.transact("Edit text", (tx) => {
			tx.update(id, { text: el.value });
			this.editor.fitText(tx, id);
			this.editor.refitGroups(tx, [id]);
		});
		this.layout();
	}

	/** Places the textarea over the layer at the current zoom. */
	layout(): void {
		const el = this.el;
		const n = this.editor.doc.get(this.id);
		if (!el || !n || !n.textStyle) return;
		const z = this.editor.camera.zoom;
		const m = this.editor.doc.worldMatrix(n.id);
		const tl = this.editor.worldToScreen(apply(m, { x: 0, y: 0 }));
		const s = n.textStyle;
		const fill = n.fills.find((f) => f.visible && f.type === "solid");
		el.style.font = fontString(s, z);
		el.style.lineHeight = `${lineHeightOf(s) * z}px`;
		el.style.letterSpacing = `${s.letterSpacing * z}px`;
		el.style.textAlign = s.align;
		el.style.fontVariantCaps = s.case === "small-caps" ? "small-caps" : "normal";
		el.style.textTransform = s.case === "upper" ? "uppercase" : s.case === "lower" ? "lowercase" : s.case === "title" ? "capitalize" : "none";
		el.style.textDecoration = s.decoration === "underline" ? "underline" : s.decoration ? "line-through" : "none";
		el.style.fontFeatureSettings = featureCss(s) || "normal";
		el.style.fontVariationSettings = axesCss(s) || "normal";
		el.style.textIndent = s.list ? "0" : `${(s.paragraphIndent ?? 0) * z}px`;
		// Lists are typed without their bullets, in the place the words will be.
		el.style.paddingLeft = s.list ? `${s.fontSize * 1.5 * z}px` : "0";
		const laid = s.valign ? layoutNodeText(n, this.editor.measurer) : null;
		el.style.paddingTop = laid ? `${textTop(n, laid) * z}px` : "0";
		el.style.color = fill && fill.type === "solid" ? fill.color : "#000000";
		el.style.whiteSpace = n.textResize === "width" ? "pre" : "pre-wrap";
		// A little extra width keeps the caret visible at the end of a line.
		el.style.width = `${n.width * z + (n.textResize === "width" ? 4 : 0)}px`;
		el.style.height = `${Math.max(n.height, lineHeightOf(s)) * z}px`;
		el.style.transform = `translate(${tl.x}px, ${tl.y}px) rotate(${matrixRotation(m)}deg)`;
	}

	/** Ends editing; an empty layer is removed, or never created at all. */
	finish(): void {
		const el = this.el;
		const id = this.id;
		if (!el || !id) return;
		this.el = null;
		this.id = null;
		this.offCamera?.();
		this.offCamera = null;
		el.remove();
		this.editor.editingTextId = null;
		const n = this.editor.doc.get(id);
		const empty = !n || (n.text ?? "").trim() === "";
		if (empty) {
			const piece = this.created ? null : pieceOf(this.editor.doc, id);
			if (this.created) this.editor.cancel();
			else if (piece) {
				// A piece keeps its place for words; a connector's label goes with them.
				if (piece.kit?.kind === "label") this.editor.transact("Delete", (tx) => tx.remove(piece.id));
				this.editor.commit();
			}
			else {
				this.editor.transact("Delete", (tx) => {
					const parent = n?.parent;
					tx.remove(id);
					if (parent) this.editor.refitGroups(tx, [parent]);
				});
				this.editor.commit();
			}
			this.editor.select([]);
		} else {
			if (n && ((n.name === "Text" || this.created) && !n.kitPart)) {
				// Name new text layers after their content, as people expect.
				const name = (n.text ?? "").split("\n")[0].slice(0, 40).trim() || "Text";
				this.editor.transact("Edit text", (tx) => tx.update(id, { name }));
			}
			this.editor.commit();
		}
		// Back to the piece the words are in, ready for its next step.
		const whole = pieceOf(this.editor.doc, id);
		if (whole) this.editor.select([whole.kit?.kind === "label" && whole.kit.for ? whole.kit.for : whole.id]);
		this.editor.emit("overlay");
	}
}
