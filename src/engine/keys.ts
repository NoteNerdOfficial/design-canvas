import { Editor, Tool } from "./editor";
import { Interaction } from "./interaction";

export interface KeyHost {
	copy(text: string): void;
	/** Pastes whatever the clipboard holds: layers, an image or text. */
	paste(): Promise<void>;
	/** Swaps the selection for what was copied. */
	pasteReplace?(): Promise<void>;
	/** Takes the selected layer's look: fills, strokes, effects, text style. */
	copyProperties?(): void;
	/** Gives the look last taken to every selected layer. */
	pasteProperties?(): void;
	/** Picks a colour from the screen for the selected layers. */
	pickColor?(): void;
	exportSelection?(format: "png" | "svg"): void;
	placeImage?(): void;
	togglePanels?(): void;
	/** Hides or shows the character that follows what an agent does. */
	toggleAgent?(): void;
	/** Shows or hides the layout grid, or with snap, turns snapping to it on or off. */
	toggleGrid?(snap: boolean): void;
	find?(): void;
	/** Shows or hides the page map. */
	toggleMinimap?(): void;
	/** Shows every prototype link on the page, or only the selection's. */
	toggleLinks?(): void;
	/** Switches the right panel to prototyping and back. */
	togglePrototype?(): void;
	/** Switches to a mode by its place in the mode switch: Design, Review, Flow, Prototype, Dev. */
	setModeAt?(index: number): void;
	/** Shows or hides the comment pins on the canvas. */
	toggleCommentPins?(): void;
	/** Ends commenting or leaving requests, when a tool is picked instead. */
	endPlacing?(): void;
	/** Turns comment mode on or off; with on false, says whether it was on. */
	commentMode?(on?: boolean): boolean;
}

const TOOL_KEYS: Record<string, Tool> = {
	v: "move",
	k: "scale",
	h: "hand",
	f: "frame",
	a: "frame",
	r: "rect",
	o: "ellipse",
	l: "line",
	t: "text",
	n: "note",
	p: "pen",
	i: "icon",
};

/** Whether a key press would change layers, for the modes that don't allow it. */
function changesLayers(e: KeyboardEvent, editor: Editor, key: string): boolean {
	const code = e.code;
	const some = editor.selection.length > 0;
	if (e.metaKey || e.ctrlKey) {
		if (key === "z" || key === "y") return !editor.canLink;
		if (key === "x" || key === "v" || key === "d" || code === "KeyG") return true;
		// With Option held, a Mac types another letter, so the key itself is read.
		if (code === "KeyV") return e.altKey;
		if (code === "KeyR" || code === "KeyH" || code === "KeyL") return e.shiftKey;
		if (code === "KeyK") return e.shiftKey || e.altKey;
		if (code === "KeyB") return e.altKey;
		if (code === "KeyM") return e.ctrlKey && e.metaKey;
		if (code === "KeyI") return e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
		return code === "BracketRight" || code === "BracketLeft";
	}
	if (e.altKey) return some && ["KeyA", "KeyD", "KeyW", "KeyS", "KeyH", "KeyV", "KeyX"].includes(code);
	if (key === "Delete" || key === "Backspace") return some && !(editor.protoLink && editor.canLink);
	if (key.startsWith("Arrow")) return some;
	if (key === "Enter") return editor.selection.length === 1 && editor.doc.get(editor.selection[0])?.type === "text";
	if (e.shiftKey) return ["KeyA", "KeyH", "KeyV", "KeyL", "KeyS"].includes(code);
	return key in TOOL_KEYS && key !== "v" && key !== "h";
}

function isTyping(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el || !el.tagName) return false;
	return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
}

/**
 * Canvas keyboard shortcuts. Returns true when the key was used, so the
 * caller can stop it reaching the rest of the app.
 */
export function handleKeyDown(e: KeyboardEvent, editor: Editor, interaction: Interaction, host: KeyHost): boolean {
	// A missed space release would leave every click panning; any other key ends it.
	if (editor.spacePan && e.key !== " ") {
		editor.spacePan = false;
		interaction.updateCursor();
	}
	if (isTyping(e.target) || editor.editingTextId) return false;
	const mod = e.metaKey || e.ctrlKey;
	const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
	const code = e.code;

	if (key === " " && !mod) {
		if (!editor.spacePan) {
			editor.spacePan = true;
			interaction.updateCursor();
		}
		return true;
	}

	if (!editor.canEdit && changesLayers(e, editor, key)) {
		editor.allowEdit();
		return true;
	}

	if (mod) {
		// Undo and redo act on whole paths, so a path in progress is finished first.
		if (key === "z" || key === "y") {
			interaction.pen.finish();
			interaction.releaseDrag();
		}
		// With nowhere to go back to in the design, the key is left to the app, which goes back a file.
		if (code === "ArrowLeft" && e.altKey && !e.shiftKey && editor.lastPlace) return run(() => void editor.goBack());
		if (key === "z" && !e.shiftKey) return run(() => editor.undo());
		if ((key === "z" && e.shiftKey) || key === "y") return run(() => editor.redo());
		if (code === "KeyC" && e.altKey && !e.shiftKey && host.copyProperties) return run(() => host.copyProperties?.());
		if (code === "KeyV" && e.altKey && !e.shiftKey && host.pasteProperties) return run(() => host.pasteProperties?.());
		if (key === "c" && !e.shiftKey && !e.altKey) {
			const text = editor.copySelection();
			if (text) host.copy(text);
			return true;
		}
		if (key === "x") {
			const text = editor.copySelection();
			if (text) {
				host.copy(text);
				editor.deleteSelection();
			}
			return true;
		}
		if (code === "KeyR" && e.shiftKey && host.pasteReplace) {
			void host.pasteReplace();
			return true;
		}
		if (key === "v") {
			void host.paste();
			return true;
		}
		if (code === "KeyK" && e.shiftKey && host.placeImage) return run(() => host.placeImage?.());
		if (key === "d") return run(() => editor.duplicateSelection());
		if (key === "a") return run(() => editor.selectAll());
		if (code === "KeyG" && e.altKey) return run(() => editor.frameSelection());
		if (code === "KeyM" && e.ctrlKey && e.metaKey) return run(() => void editor.maskSelection());
		if (code === "KeyI" && e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && host.pickColor) return run(() => host.pickColor?.());
		if (code === "KeyK" && e.altKey && !e.shiftKey) return run(() => editor.createComponent());
		if (code === "KeyB" && e.altKey) return run(() => editor.detachSelection());
		if (code === "KeyG" && e.shiftKey) return run(() => editor.ungroupSelection());
		if (code === "KeyG") return run(() => editor.groupSelection());
		if (code === "BracketRight") return run(() => editor.reorder(e.altKey ? "front" : "forward"));
		if (code === "BracketLeft") return run(() => editor.reorder(e.altKey ? "back" : "backward"));
		if (key === "=" || key === "+") return run(() => editor.zoomStep(1));
		if (key === "-") return run(() => editor.zoomStep(-1));
		if (key === "0") return run(() => editor.zoomAt(editor.visibleCenter(), 1));
		if (code === "KeyH" && e.shiftKey) {
			const nodes = editor.selectedNodes();
			return run(() => editor.setVisible(editor.selection, !nodes.every((n) => n.visible)));
		}
		if (code === "KeyL" && e.shiftKey) {
			const nodes = editor.selectedNodes();
			return run(() => editor.setLocked(editor.selection, !nodes.every((n) => n.locked)));
		}
		if (key === "f" && !e.shiftKey && host.find) return run(() => host.find?.());
		if (code === "Quote" && host.toggleGrid) return run(() => host.toggleGrid?.(e.shiftKey));
		if (code === "Backslash" && e.shiftKey && host.toggleAgent) return run(() => host.toggleAgent?.());
		if (code === "Backslash" && host.togglePanels) return run(() => host.togglePanels?.());
		if (code === "KeyE" && e.shiftKey && host.exportSelection) return run(() => host.exportSelection?.("png"));
		return false;
	}

	if (e.altKey) {
		if (!e.shiftKey && /^Digit[1-5]$/.test(code) && host.setModeAt) return run(() => host.setModeAt?.(Number(code.slice(5)) - 1));
		const align: Record<string, Parameters<Editor["align"]>[0]> = {
			KeyA: "left",
			KeyD: "right",
			KeyW: "top",
			KeyS: "bottom",
			KeyH: "hcenter",
			KeyV: "vcenter",
		};
		if (align[code]) return run(() => editor.align(align[code]));
		if (code === "KeyX" && !e.shiftKey && editor.swapPair()) return run(() => editor.swapPositions());
		return false;
	}

	if (e.shiftKey) {
		if (code === "Digit1") return run(() => editor.zoomToFit());
		if (code === "Digit2") return run(() => editor.zoomToSelection());
		if (code === "Digit0") return run(() => editor.zoomAt(editor.visibleCenter(), 1));
	}

	if (!mod && interaction.pen.key(key)) return true;
	// With a gradient open, Delete is for the colour stop picked on the canvas, never the layer.
	if (editor.gradientEdit && !mod && (key === "Delete" || key === "Backspace")) return run(() => interaction.gradient.removeStop());
	if (interaction.crop.active && (key === "Escape" || key === "Enter")) return run(() => interaction.crop.finish());
	if (key === "Escape" && host.commentMode?.(false)) return true;
	if (editor.protoLink && editor.canLink && !mod && (key === "Delete" || key === "Backspace")) {
		const { from, index } = editor.protoLink;
		return run(() => interaction.proto.remove(from, index));
	}
	if (editor.protoLink && key === "Escape") {
		editor.protoLink = null;
		editor.emit("overlay");
		return true;
	}
	if (code === "KeyE" && e.shiftKey && !mod && !e.altKey && host.togglePrototype) return run(() => host.togglePrototype?.());
	if (code === "KeyP" && e.shiftKey && !mod && !e.altKey && host.toggleLinks) return run(() => host.toggleLinks?.());
	if (code === "KeyC" && !mod && e.shiftKey && !e.altKey && host.toggleCommentPins) return run(() => host.toggleCommentPins?.());
	if (code === "KeyC" && !mod && !e.shiftKey && !e.altKey && host.commentMode) return run(() => host.commentMode?.(true));

	switch (key) {
		case "Escape":
			if (interaction.abortDrag()) return true;
			if (editor.tool !== "move") return run(() => editor.setTool("move"));
			if (editor.selection.some((id) => editor.doc.get(id)?.parent !== editor.pageId)) return run(() => editor.selectParent());
			if (editor.selection.length) return run(() => editor.select([]));
			return false;
		case "Enter": {
			const nodes = editor.selectedNodes();
			if (nodes.length === 1 && nodes[0].type === "text") return run(() => interaction.text.start(nodes[0].id));
			return run(() => editor.selectChildren());
		}
		case "Delete":
		case "Backspace":
			return run(() => editor.deleteSelection());
		case "Tab":
			return run(() => editor.selectSibling(e.shiftKey ? -1 : 1));
		case "ArrowLeft":
			return run(() => editor.nudge(e.shiftKey ? -10 : -1, 0));
		case "ArrowRight":
			return run(() => editor.nudge(e.shiftKey ? 10 : 1, 0));
		case "ArrowUp":
			return run(() => editor.nudge(0, e.shiftKey ? -10 : -1));
		case "ArrowDown":
			return run(() => editor.nudge(0, e.shiftKey ? 10 : 1));
	}

	if (code === "KeyA" && e.shiftKey && !mod && !e.altKey) return run(() => editor.addAutoLayout());
	if (code === "KeyH" && e.shiftKey && !mod && !e.altKey) return run(() => editor.flipSelection("x"));
	if (code === "KeyV" && e.shiftKey && !mod && !e.altKey) return run(() => editor.flipSelection("y"));
	if (code === "KeyM" && e.shiftKey && !mod && !e.altKey && host.toggleMinimap) return run(() => host.toggleMinimap?.());
	if (code === "KeyL" && e.shiftKey && !mod && !e.altKey) return run(() => editor.setTool("arrow"));
	if (code === "KeyS" && e.shiftKey && !mod && !e.altKey) {
		host.endPlacing?.();
		return run(() => editor.setTool("area"));
	}
	if (!e.shiftKey && TOOL_KEYS[key]) {
		host.endPlacing?.();
		return run(() => editor.setTool(TOOL_KEYS[key]));
	}
	return false;
}

export function handleKeyUp(e: KeyboardEvent, editor: Editor, interaction: Interaction): boolean {
	if (e.key === "Alt") {
		interaction.setAlt(false);
		return true;
	}
	if (e.key === " " && editor.spacePan) {
		editor.spacePan = false;
		interaction.updateCursor();
		return true;
	}
	return false;
}

function run(fn: () => void): true {
	fn();
	return true;
}
