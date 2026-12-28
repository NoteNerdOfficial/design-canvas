import { STATUSES, statusLook } from "./flow";
import { type KitToken, type Look, type Part, FILL_HUG, HAND_FONT, HUG, box, label, pad, paint, picture, row, shape, stack, tile, words } from "./kit-parts";
import { pathBox } from "./shapes";
import type { AutoLayout, BlockArt, DNode, KitKind, KitPiece, KitTone, PathPoint, TextStyle } from "./types";

/** Everything in the flow kit: flow shapes, wireframe screens and parts, and annotations. */

export type PieceGroup = "flow" | "wireframe" | "annotate";

/** Annotate: cards, statuses, markers, gestures. Wireframe: whole screens, blocks for early ideas, detailed parts. */
export type PieceSet = "cards" | "statuses" | "markers" | "gestures" | "screens" | "simple" | "parts";

export interface PieceDef {
	id: string;
	name: string;
	group: PieceGroup;
	/** What it is for, shown when hovering it. */
	about: string;
	/** Words it can be found by, besides its name. */
	also?: string;
	/** Which list it is in, within its group. */
	set?: PieceSet;
	/** One of a set that has its own pieces to pick from: known to agents, not listed. */
	hidden?: boolean;
	build(text?: string): Part;
}

export const kit = (kind: KitKind, more: Partial<KitPiece> = {}): { kit: KitPiece } => ({ kit: { kind, ...more } });

export const TONES: Record<KitTone, { fill: KitToken; stroke: KitToken; ink: KitToken }> = {
	outline: { fill: "ground", stroke: "line", ink: "ink" },
	tint: { fill: "tint", stroke: "connector", ink: "ink" },
	solid: { fill: "accent", stroke: "accent", ink: "on-accent" },
};

const flowShape = (kind: "start" | "step", text: string, tone: KitTone): Part => {
	const t = TONES[tone];
	return box({ name: kind === "start" ? "Start" : "Step", ...kit(kind, { tone }), width: kind === "start" ? 140 : 180, height: kind === "start" ? 48 : 72, minHeight: kind === "start" ? 48 : 72, cornerRadius: kind === "start" ? 24 : 12, layout: stack({ padding: pad(12, 16), justify: "center", align: "center" }), sizing: { h: "fixed", v: "hug" } }, { fill: t.fill, stroke: t.stroke, weight: 1.5 }, [label(text, t.ink)]);
};

const card = (kind: KitKind, name: string, look: Look, kids: Part[], width = 240): Part => box({ name, ...kit(kind), width, height: 80, cornerRadius: 12, layout: stack({ gap: 8, padding: pad(14) }), sizing: { h: "fixed", v: "hug" } }, look, kids);

const statusPiece = (status: string): Part => {
	const look = statusLook(status);
	return box({ name: "Status", ...kit("status"), height: 36, layout: row({ gap: 8, padding: { top: 5, right: 12, bottom: 5, left: 5 } }), sizing: HUG }, { fill: "ground", stroke: "hairline", corners: "radius-tile" }, [
		tile("Status icon", look.icon, look.color, look.ink, 26, { kitPart: "status-tile", cornerRadius: 7 }),
		words(status, "ink", { fontSize: 13, fontWeight: 600, lineHeight: 18 }, { name: "Status", kitPart: "status", sizing: HUG, textResize: "width" }),
	]);
};

/** Signs to put on a layer: a name, an icon, its colour, and whether it is round. */
export const MARKERS: [name: string, icon: string, color: string, round?: boolean][] = [
	["Good", "check", "#4c8a63", true],
	["Careful", "triangle-alert", "#b86a2c", true],
	["Problem", "x", "#c9434f", true],
	["Like", "thumbs-up", "#3366e0"],
	["Email", "mail", "#7150e5"],
	["Notification", "bell", "#7150e5"],
	["Look", "eye", "#7150e5"],
	["Edit", "pencil", "#7150e5"],
	["Time", "clock", "#7150e5"],
	["Favourite", "star", "#7150e5"],
	["Love", "heart", "#7150e5"],
	["New", "plus", "#7150e5"],
	["Idea", "lightbulb", "#b86a2c"],
	["Locked", "lock", "#4b5160"],
	["Link", "link", "#3366e0"],
	["Data", "database", "#4b5160"],
	["Key point", "flag", "#c9434f"],
	["Person", "user", "#4b5160"],
];

export const GESTURES: [name: string, icon: string][] = [
	["Tap", "pointer"],
	["Swipe", "move-horizontal"],
	["Scroll", "move-vertical"],
	["Long press", "circle-dot-dashed"],
	["Pinch", "minimize-2"],
	["Type", "keyboard"],
	["Double tap", "mouse-pointer-click"],
	["Drag", "grab"],
	["Hover", "mouse-pointer-2"],
	["Zoom", "maximize-2"],
	["Rotate", "rotate-cw"],
	["Shake", "vibrate"],
];

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, "-");

const markerPiece = ([name, icon, color, round]: (typeof MARKERS)[number]): Part => tile(name, icon, color, "#ffffff", 32, { ...kit("marker"), cornerRadius: round ? 16 : 9 });

const gesturePiece = (name: string, icon: string): Part => {
	const p = box({ name: "Gesture", ...kit("gesture"), height: 36, cornerRadius: 10, layout: row({ gap: 7, padding: pad(9) }), sizing: HUG }, {}, [picture(icon, "ground", 18), words(name, "ground", { fontSize: 13, fontWeight: 600, lineHeight: 18 }, { name: "Label", kitPart: "label", sizing: HUG, textResize: "width", visible: false })]);
	p.props.fills = [{ ...paint(), color: "#3366e0" }];
	// White on blue in every look.
	for (const k of p.kids) k.bind = {};
	return p;
};

const wire = (name: string, props: Partial<DNode>, look: Look, kids: Part[] = []) => box({ name, width: 350, height: 48, sizing: { h: "fill", v: props.layout ? "hug" : "fixed" }, ...props }, look, kids);
const bar = (width: number, height: number, token: KitToken, props: Partial<DNode> = {}) => shape("rect", { name: "Line", width, height, cornerRadius: height / 2, ...props }, { fill: token });
const wireText = (text: string, style: Partial<TextStyle> = {}, props: Partial<DNode> = {}) => words(text, "wire-ink", style, props);

/**
 * Blocks: early ideas in chunky shapes, with no words to read. Text is one
 * block per word, a picture is a small scene, and people have faces.
 */
const RIM: Look = { fill: "block-ground", stroke: "block-edge", weight: 10 };
const FIXED = { h: "fixed", v: "fixed" } as const;
const WIDE = { h: "fill", v: "fixed" } as const;
const word = (width: number, height: number, color: KitToken): Part => shape("rect", { name: "Word", width, height }, { fill: color, corners: "radius-word" });

/** What words say by hand when a piece has nothing better, a line each. */
const FILLER = ["Something short that", "says what this is", "and why it matters", "to you"];

/** Lines of text, each a list of word lengths, and what they say by hand. */
function sentence(name: string, height: number, color: KitToken, lines: number[][], text = FILLER.slice(0, lines.length).join("\n")): Part {
	const art: BlockArt = { kind: "words", text, lines, height, color };
	return box({ name, art, layout: stack({ gap: Math.round(height * 0.7) }), sizing: HUG }, {}, drawArt(art, 0, 0));
}
const say = (lines: number[][], text?: string): Part => sentence("Text", 10, "block-word", lines, text);
/** A few words on one line. */
export const tag = (text: string, height: number, color: KitToken, widths: number[]): Part => sentence("Label", height, color, [widths], text);
/** A name with something smaller under it. */
const named = (a: number[], b: number[], name: string, about: string): Part => box({ name: "Words", layout: stack({ gap: 9 }), sizing: FILL_HUG }, {}, [sentence("Name", 13, "block-ink", [a], name), say([b], about)]);
const block = (name: string, layout: AutoLayout, kids: Part[], width = 334): Part => box({ name, width, height: 60, layout, sizing: FILL_HUG }, {}, kids);

/** Two eyes and a smile, for something this wide. */
const smile = (size: number): Part[] => [
	...[0.3, 0.59].map((x) => shape("ellipse", { name: "Eye", x: size * x, y: size * 0.36, width: size * 0.11, height: size * 0.13 }, { fill: "block-ink" })),
	shape("rect", { name: "Smile", x: size * 0.36, y: size * 0.58, width: size * 0.28, height: size * 0.15, cornerRadii: [1, 1, size * 0.14, size * 0.14] }, { fill: "block-ink" }),
];
const PERSON: BlockArt = { kind: "person" };
const person = (size: number, color: KitToken): Part => box({ name: "Person", art: PERSON, width: size, height: size, cornerRadius: size / 2, clipsContent: true, sizing: FIXED }, { fill: color }, drawArt(PERSON, size, size));

type Scene = NonNullable<BlockArt["scene"]>;
const SCENES: Record<Scene, { sky: KitToken; sun: KitToken; back: KitToken; front: KitToken; at: number; size: number }> = {
	day: { sky: "block-rim", sun: "block-sun", back: "block-fresh", front: "block-hill", at: 0.68, size: 0.24 },
	dusk: { sky: "block-warm", sun: "block-sun", back: "block-hill", front: "block-ink", at: 0.4, size: 0.42 },
	night: { sky: "block-ink", sun: "block-ground", back: "block-hill", front: "block-fresh", at: 0.2, size: 0.18 },
};

/** Where a picture goes. As shapes it is a sun over two hills, which spread as it gets wider. */
function scene(kind: Scene, width: number, height: number, props: Partial<DNode> = {}): Part {
	const art: BlockArt = { kind: "picture", scene: kind };
	return box({ name: "Picture", art, width, height, clipsContent: true, sizing: FIXED, ...props }, { fill: SCENES[kind].sky, corners: "radius-block" }, drawArt(art, width, height));
}

function hills(kind: Scene, width: number, height: number): Part[] {
	const { sun, back, front, at, size } = SCENES[kind];
	const d = Math.min(width, height) * size;
	const hill = (name: string, color: KitToken, x: number, y: number, w: number) => shape("ellipse", { name, x: width * x, y: height * y, width: width * w, height: height * 0.9, constraints: { h: "scale", v: "bottom" } }, { fill: color });
	return [
		shape("ellipse", { name: kind === "night" ? "Moon" : "Sun", x: width * at, y: height * (kind === "dusk" ? 0.26 : 0.16), width: d, height: d, constraints: { h: at > 0.5 ? "right" : at < 0.3 ? "left" : "center", v: "top" } }, { fill: sun }),
		hill("Far hill", back, 0.32, 0.56, 0.95),
		hill("Near hill", front, -0.25, 0.68, 0.95),
	];
}

/** Handwriting about as big as blocks of a height. */
function handwriting(text: string, color: KitToken, height: number): Part {
	const fontSize = Math.round(height * 1.35 + 7);
	return words(text, color, { fontFamily: HAND_FONT, fontSize, lineHeight: Math.round(fontSize * 1.2) }, { name: "Handwriting", sizing: HUG, textResize: "width" });
}

/** Works out what blocks from before there was handwriting stand for. */
export function guessArt(n: DNode, kids: DNode[], fill: string | undefined, wordsIn: (id: string) => { widths: number[]; height: number; color: string } | null): BlockArt | null {
	if (n.art) return null;
	if (n.name === "Person" && kids.some((k) => k.name === "Eye")) return PERSON;
	if (n.name === "Bar" && kids.some((k) => k.name === "Eye")) return { kind: "key", face: 46 };
	if (n.name === "Picture" && kids.some((k) => k.name === "Near hill")) return { kind: "picture", scene: fill === "block-ink" ? "night" : fill === "block-warm" ? "dusk" : "day" };
	if (n.name === "Space" && kids[0]?.name === "Face") return { kind: "key", text: "space", face: 40 };
	if (/^\d$/.test(n.name) && kids[0]?.name.startsWith("Number ")) return { kind: "key", text: n.name, digit: true };
	if (/^[A-Z]$/.test(n.name) && !kids.length) return { kind: "key", text: n.name.toLowerCase() };
	if (!kids.length || !kids.every((k) => /^Line \d+$/.test(k.name))) return null;
	const lines = kids.map((k) => wordsIn(k.id));
	const first = lines[0];
	if (!first || lines.some((l) => !l)) return null;
	const text = n.name === "Name" ? "A name" : first.height >= 13 ? ["A short title", "for this part", "of the page"].slice(0, lines.length).join("\n") : FILLER.slice(0, lines.length).join("\n");
	return { kind: "words", text, lines: lines.map((l) => l?.widths ?? []), height: first.height, color: first.color };
}

/** The names of layers a style draws, so changing style leaves anything else in a block alone. */
export const ART_LAYERS = /^(Line \d+|Word|Handwriting|Eye|Smile|Face|Head|Shoulders|Sun|Moon|Far hill|Near hill|Image|Number \d)$/;

/** What a block's words, picture, person or key is made of, in something this big: as shapes, or by hand. */
export function drawArt(art: BlockArt, width: number, height: number): Part[] {
	if (art.kind === "words") {
		const color = (art.color ?? "block-word") as KitToken;
		const h = art.height ?? 10;
		if (art.hand) return [handwriting(art.text ?? "", color, h)];
		return (art.lines ?? []).map((widths, i) => box({ name: `Line ${i + 1}`, layout: row({ gap: Math.max(4, Math.round(h * 0.45)) }), sizing: HUG }, {}, widths.map((w) => word(w, h, color))));
	}
	if (art.kind === "person") {
		if (!art.hand) return smile(width);
		return [shape("ellipse", { name: "Head", x: width * 0.32, y: height * 0.2, width: width * 0.36, height: height * 0.36 }, { fill: "block-main" }), shape("ellipse", { name: "Shoulders", x: width * 0.14, y: height * 0.64, width: width * 0.72, height: height * 0.7 }, { fill: "block-main" })];
	}
	if (art.kind === "picture") {
		if (!art.hand) return hills(art.scene ?? "day", width, height);
		const size = Math.round(Math.min(64, Math.max(24, Math.min(width, height) * 0.28)));
		const icon = picture("image", art.scene === "night" ? "block-ground" : "block-ink", size);
		Object.assign(icon.props, { name: "Image", x: (width - size) / 2, y: (height - size) / 2, constraints: { h: "center", v: "center" } });
		return [icon];
	}
	if (art.hand) return art.text ? [handwriting(art.text, "block-ink", art.text.length > 1 ? 9 : 13)] : [];
	if (art.digit) return [digit(Number(art.text))];
	return art.face ? [box({ name: "Face", width: art.face, height: art.face, sizing: FIXED }, {}, smile(art.face))] : [];
}

/** How long each word is as a shape, from what was written by hand. */
export const wordLengths = (text: string, height: number): number[][] => text.split("\n").map((line) => line.split(/\s+/).filter(Boolean).map((w) => Math.round((w.length + 0.6) * height * 0.62)));

/** A coloured square with an icon. */
const sticker = (icon: string, color: KitToken, size = 56): Part => box({ name: "Sticker", width: size, height: size, cornerRadius: Math.round(size * 0.32), layout: row({ justify: "center" }), sizing: FIXED }, { fill: color }, [picture(icon, "block-ink", Math.round(size * 0.46))]);
const pill = (width: number, height: number, text: string, widths: number[], props: Partial<DNode> = {}): Part => box({ name: "Button", width, height, layout: row({ gap: 7, justify: "center" }), sizing: FIXED, ...props }, { fill: "block-main", corners: "radius-word" }, [tag(text, 12, "block-ground", widths), picture("arrow-right", "block-ground", 20)]);
const toggle = (on: boolean): Part => box({ name: "Switch", width: 56, height: 32, layout: row({ justify: on ? "end" : "start", padding: pad(4) }), sizing: FIXED }, { fill: on ? "block-main" : "block-rim", corners: "radius-word" }, [shape("rect", { name: "Knob", width: 24, height: 24 }, { fill: "block-ground", corners: "radius-word" })]);
const settingRow = (on: boolean, a: number[], b: number[], name: string, about: string): Part => block("Toggle", row({ gap: 14, padding: pad(6, 0) }), [named(a, b, name, about), toggle(on)]);
const listRow = (who: Part): Part => block("Row", row({ gap: 14, padding: pad(12) }), [who, named([74, 40], [52, 30, 44], "Sam Rivers", "See you at noon"), picture("chevron-right", "block-main", 22)]);

/** Keys along the bottom of a screen, in rows that share its width. */
const keyboard = (name: string, look: Look, rows: Part[][], gap: number, sides: number[] = []): Part =>
	box({ name, kitPart: "dock-bottom", absolute: true, width: 390, height: 280, layout: stack({ gap: gap + 4, padding: { top: 12, right: 6, bottom: 34, left: 6 } }), sizing: { h: "fixed", v: "hug" } }, look, rows.map((keys, i) => box({ name: `Row ${i + 1}`, layout: row({ gap, padding: pad(0, sides[i] ?? 0) }), sizing: FILL_HUG }, {}, keys)));
const LETTERS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];
const key = (name: string, inside: Part | null, fill: KitToken, height: number, cornerRadius: number, width = 0): Part => box({ name, width: width || 32, height, cornerRadius, layout: row({ justify: "center" }), sizing: width ? FIXED : WIDE }, { fill }, inside ? [inside] : []);
const typed = (text: string, color: KitToken, size: number) => words(text, color, { fontSize: size, lineHeight: Math.round(size * 1.3) }, { name: "Key", sizing: HUG, textResize: "width" });

/** A keyboard with its letters or numbers on it. */
function plainKeyboard(kind: "letters" | "numbers"): Part {
	const k = (t: string, width = 0) => key(t, typed(t, "wire-ink", t.length > 1 ? 14 : 20), "wire-ground", 44, 6, width);
	const sign = (name: string, icon: string, width = 0) => key(name, picture(icon, "wire-ink", 20), "wire-line", 44, 6, width);
	if (kind === "numbers") return keyboard("Number keyboard", { fill: "wire-fill" }, [["1", "2", "3"].map((t) => k(t)), ["4", "5", "6"].map((t) => k(t)), ["7", "8", "9"].map((t) => k(t)), [k("."), k("0"), sign("Delete", "delete")]], 6);
	const [a, b, c] = LETTERS.map((r) => [...r].map((t) => k(t)));
	return keyboard("Keyboard", { fill: "wire-fill" }, [a, b, [sign("Shift", "arrow-big-up", 44), ...c, sign("Delete", "delete", 44)], [key("Numbers", typed("123", "wire-ink", 14), "wire-line", 44, 6, 88), k("space"), key("Return", typed("return", "wire-ground", 14), "wire-strong", 44, 6, 88)]], 6, [0, 18]);
}

/** The numbers as pen strokes, in points on a 10 by 14 grid; one with a third value is a corner. */
const DIGITS: number[][][] = [
	[[5, 0], [1, 7], [5, 14], [9, 7], [5, 0]],
	[[2, 3, 1], [6, 0, 1], [6, 14, 1]],
	[[1, 3.6], [4.8, 0], [8.8, 3.8], [6.2, 8.2], [1, 14, 1], [9.2, 14, 1]],
	[[1.4, 1.8], [5, 0], [8.4, 3.4], [4.4, 6.6, 1], [9, 10.2], [5, 14], [1, 12]],
	[[7, 14, 1], [7, 0, 1], [1, 9.6, 1], [10, 9.6, 1]],
	[[8.6, 0, 1], [2.2, 0, 1], [1.6, 6.4, 1], [5.4, 5.2], [9.2, 9.4], [5.2, 14], [1, 12.2]],
	[[7.6, 0], [2.6, 4.6], [1, 9.8], [5, 14], [9, 9.8], [5.2, 6], [1.2, 9.2]],
	[[1, 0, 1], [9, 0, 1], [4, 14, 1]],
	[[5, 6.6], [1.8, 3.2], [5, 0], [8.2, 3.2], [5, 6.6], [0.9, 10.4], [5, 14], [9.1, 10.4], [5, 6.6]],
	[[8.8, 4.4], [5, 0], [1, 4.2], [4.8, 8], [8.8, 4.4], [8.4, 9.6], [6.4, 14]],
];

/** A number drawn with a thick round pen, so it needs no font. */
function digit(d: number): Part {
	const at = DIGITS[d].map(([x, y, corner]) => ({ x: x * 1.35, y: y * 1.35, corner: !!corner }));
	const last = at.length - 1;
	const loop = at[0].x === at[last].x && at[0].y === at[last].y;
	const points = at.map(({ x, y, corner }, i): PathPoint => {
		const before = at[i - 1] ?? (loop ? at[last - 1] : at[i]);
		const after = at[i + 1] ?? (loop ? at[1] : at[i]);
		if (corner) return { x, y };
		const [dx, dy] = [(after.x - before.x) / 5, (after.y - before.y) / 5];
		return { x, y, in: { x: -dx, y: -dy }, out: { x: dx, y: dy } };
	});
	const b = pathBox(points, false);
	const p = shape("path", { name: `Number ${d}`, closed: false, points: points.map((q) => ({ ...q, x: q.x - b.x, y: q.y - b.y })), width: b.width, height: b.height }, { stroke: "block-ink", weight: 3.5 });
	Object.assign(p.props.strokes?.[0] ?? {}, { align: "center", cap: "round", join: "round" });
	return p;
}

const asKey = (p: Part): Part => ({ ...p, props: { ...p.props, kitPart: "key" } });

/** A key each style draws its own way. */
function drawnKey(art: BlockArt, fill: KitToken, height: number, cornerRadius: number): Part {
	const p = key((art.text ?? "").toUpperCase(), null, fill, height, cornerRadius);
	p.props.art = art;
	p.kids = drawArt(art, 32, height);
	return asKey(p);
}

/** A keyboard in blocks: bare keys and a cheerful space bar, or big numbers. */
function blockKeyboard(kind: "letters" | "numbers"): Part {
	const panel: Look = { fill: "block-rim" };
	const sign = (name: string, icon: string, fill: KitToken, height: number, width = 0) => asKey(key(name, picture(icon, fill === "block-main" ? "block-ground" : "block-ink", 22), fill, height, 12, width));
	if (kind === "numbers") {
		const n = (t: string) => drawnKey({ kind: "key", text: t, digit: true }, "block-ground", 50, 16);
		return keyboard("Number keyboard", panel, [["1", "2", "3"].map(n), ["4", "5", "6"].map(n), ["7", "8", "9"].map(n), [sign("Delete", "delete", "block-warm", 50), n("0"), sign("Done", "check", "block-main", 50)]], 8, [10, 10, 10, 10]);
	}
	const [a, b, c] = LETTERS.map((r) => [...r].map((t) => drawnKey({ kind: "key", text: t.toLowerCase() }, "block-ground", 42, 10)));
	const space = drawnKey({ kind: "key", text: "space", face: 40 }, "block-sun", 42, 12);
	return keyboard("Keyboard", panel, [a, b, [sign("Shift", "arrow-big-up", "block-fresh", 42, 46), ...c, sign("Delete", "delete", "block-warm", 42, 46)], [sign("Numbers", "hash", "block-ground", 42, 70), space, sign("Return", "arrow-right", "block-main", 42, 70)]], 5, [6, 22, 6, 6]);
}

const statusBar = (): Part => box({ name: "Status bar", kitPart: "dock-top", absolute: true, width: 390, height: 50, layout: row({ justify: "space-between", padding: { top: 14, right: 26, bottom: 6, left: 34 } }), sizing: { h: "fixed", v: "fixed" } }, {}, [words("9:41", "wire-ink", { fontSize: 16, fontWeight: 600, lineHeight: 20 }, { name: "Time", sizing: HUG, textResize: "width" }), box({ name: "Signal and battery", layout: row({ gap: 6 }), sizing: HUG }, {}, [picture("signal", "wire-ink", 17), picture("wifi", "wire-ink", 17), picture("battery-full", "wire-ink", 24)])]);
const homeBar = (): Part => box({ name: "Home bar", kitPart: "dock-bottom", absolute: true, width: 390, height: 24, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" } }, {}, [bar(136, 5, "wire-ink", { name: "Indicator" })]);
const phone = (name: string, bars: Part[] = []): Part => box({ name, width: 390, height: 844, cornerRadius: 32, clipsContent: true, layout: stack({ gap: 16, padding: { top: 56, right: 20, bottom: 24, left: 20 } }) }, { fill: "wire-ground", stroke: "wire-line", weight: 2 }, bars);
const browser = (name: string, look: Look): Part =>
	box({ name, width: 1280, height: 800, cornerRadius: 12, clipsContent: true, layout: stack({ gap: 0 }) }, look, [
		box({ name: "Browser bar", height: 44, width: 1280, layout: row({ gap: 8, padding: pad(10, 16) }), sizing: { h: "fill", v: "fixed" } }, { fill: "wire-fill" }, [...[0, 1, 2].map(() => shape("ellipse", { name: "Dot", width: 10, height: 10 }, { fill: "wire-line" })), bar(400, 24, "wire-ground", { name: "Address", cornerRadius: 12, sizing: { h: "fill", v: "fixed" } })]),
		box({ name: "Content", kitPart: "content", width: 1280, height: 756, layout: stack({ gap: 24, padding: pad(40) }), sizing: { h: "fill", v: "fill" } }),
	]);

/** The tallest bar of a chart, pleased with itself as shapes. */
const WINNER: BlockArt = { kind: "key", face: 46 };

/** What every block has in common. */
const BLOCK = { group: "wireframe", set: "simple" } as const;

export const PIECES: PieceDef[] = [
	{ id: "start", name: "Start", group: "flow", about: "Where the flow begins or ends", also: "end pill terminal", build: (t) => flowShape("start", t ?? "Start", "solid") },
	{ id: "step", name: "Step", group: "flow", about: "Something a person or the system does", also: "action process box", build: (t) => flowShape("step", t ?? "Step", "outline") },
	{
		id: "choice",
		name: "Choice",
		group: "flow",
		about: "A question the flow splits on",
		also: "decision diamond if branch",
		build: (t) =>
			box({ name: "Choice", ...kit("choice", { tone: "outline" }), width: 180, height: 120, minHeight: 120, layout: stack({ padding: pad(32, 40), justify: "center", align: "center" }), sizing: { h: "fixed", v: "hug" } }, {}, [
				shape("polygon", { name: "Shape", kitPart: "shape", pointCount: 4, width: 180, height: 120, absolute: true }, { fill: "ground", stroke: "line", weight: 1.5 }),
				label(t ?? "Choice?", "ink", { fontSize: 13 }),
			]),
	},
	{
		id: "dialog",
		name: "Dialog",
		group: "flow",
		about: "A dialog or message over a screen",
		also: "modal popup alert",
		build: (t) =>
			box({ name: "Dialog", ...kit("dialog", { tone: "outline" }), width: 200, height: 96, minHeight: 96, cornerRadius: 12, layout: stack({ gap: 10, padding: pad(12, 14) }), sizing: { h: "fixed", v: "hug" } }, { fill: "ground", stroke: "line", weight: 1.5 }, [
				box({ name: "Top", layout: row({ justify: "space-between", gap: 8 }), sizing: FILL_HUG }, {}, [label(t ?? "Dialog", "ink", { align: "left" }), picture("x", "muted", 14)]),
				bar(110, 6, "hairline"),
				bar(70, 6, "hairline"),
			]),
	},
	{
		id: "page",
		name: "Page",
		group: "flow",
		about: "A screen in the flow you haven't drawn yet",
		also: "browser window screen",
		build: (t) =>
			box({ name: "Page", ...kit("page", { tone: "outline" }), width: 200, height: 128, minHeight: 128, cornerRadius: 12, layout: stack({ gap: 12, padding: pad(12, 14) }), sizing: { h: "fixed", v: "hug" } }, { fill: "ground", stroke: "line", weight: 1.5 }, [
				box({ name: "Dots", layout: row({ gap: 5 }), sizing: HUG }, {}, [0, 1, 2].map(() => shape("ellipse", { name: "Dot", width: 7, height: 7 }, { fill: "hairline" }))),
				label(t ?? "Page", "ink", { align: "left", fontWeight: 600 }),
				bar(150, 6, "hairline"),
				bar(120, 6, "hairline"),
			]),
	},
	{
		id: "area",
		name: "Area",
		group: "flow",
		about: "A titled region to put part of a flow in",
		also: "group section lane region",
		build: (t) => box({ name: "Area", ...kit("area"), width: 640, height: 400, cornerRadius: 16, layout: stack({ padding: pad(16, 20) }), sizing: { h: "fixed", v: "fixed" } }, { stroke: "connector", weight: 1.5, dashed: true }, [label(t ?? "Area", "connector", { align: "left", fontWeight: 600 })]),
	},

	{ id: "phone", name: "Phone", group: "wireframe", set: "screens", about: "A phone screen; parts dropped on it stack up", also: "mobile screen frame", build: (t) => phone(t ?? "Phone") },
	{ id: "phone-status", name: "Phone with status bar", group: "wireframe", set: "screens", about: "With the time, signal and battery along the top", also: "mobile screen frame battery clock", build: (t) => phone(t ?? "Phone", [statusBar(), homeBar()]) },
	{ id: "tablet", name: "Tablet", group: "wireframe", set: "screens", about: "A tablet screen", also: "screen frame", build: (t) => box({ name: t ?? "Tablet", width: 768, height: 1024, cornerRadius: 24, clipsContent: true, layout: stack({ gap: 20, padding: pad(40) }) }, { fill: "wire-ground", stroke: "wire-line" }) },
	{ id: "browser", name: "Browser", group: "wireframe", set: "screens", about: "A web page in a browser window", also: "desktop web site screen frame", build: (t) => browser(t ?? "Browser", { fill: "wire-ground", stroke: "wire-line" }) },
	{ id: "simple-phone", name: "Block phone", group: "wireframe", set: "screens", about: "A phone for blocks, to try out early ideas", also: "mobile screen low fidelity lofi simple", build: (t) => box({ name: t ?? "Phone", width: 390, height: 844, cornerRadius: 44, clipsContent: true, layout: stack({ gap: 22, padding: { top: 44, right: 28, bottom: 32, left: 28 } }) }, RIM) },
	{
		id: "simple-browser",
		name: "Block browser",
		group: "wireframe",
		set: "screens",
		about: "A web page for blocks, to try out early ideas",
		also: "desktop web low fidelity lofi simple",
		build: (t) =>
			box({ name: t ?? "Browser", width: 1280, height: 800, cornerRadius: 24, clipsContent: true, layout: stack({ gap: 0 }) }, RIM, [
				box({ name: "Browser bar", height: 52, width: 1280, layout: row({ gap: 8, padding: pad(12, 24) }), sizing: WIDE }, { fill: "block-rim" }, [...(["block-warm", "block-sun", "block-fresh"] as const).map((c) => shape("ellipse", { name: "Dot", width: 14, height: 14 }, { fill: c })), box({ name: "Address", height: 28, layout: row({ gap: 5, padding: pad(0, 14) }), sizing: WIDE }, { fill: "block-ground", corners: "radius-word" }, [word(54, 8, "block-word"), word(30, 8, "block-word")])]),
				box({ name: "Content", kitPart: "content", width: 1280, height: 748, layout: stack({ gap: 32, padding: pad(36, 56) }), sizing: { h: "fill", v: "fill" } }),
			]),
	},

	{ id: "simple-title", name: "Title", ...BLOCK, about: "A headline, one block for each word", also: "heading words", build: () => sentence("Title", 24, "block-ink", [[128, 64, 88], [96, 140]], "A title that says\nwhat this is") },
	{ id: "simple-text", name: "Text", ...BLOCK, about: "A paragraph, one block for each word", also: "copy words paragraph", build: () => say([[48, 26, 66, 38, 54], [30, 74, 44, 22, 58], [62, 36, 28, 70], [40, 56]]) },
	{ id: "simple-block", name: "Picture", ...BLOCK, about: "Where a photo or drawing goes", also: "image photo illustration placeholder block", build: () => scene("day", 334, 220, { sizing: WIDE }) },
	{ id: "simple-button", name: "Button", ...BLOCK, about: "The main thing to press", also: "cta pill action", build: () => pill(334, 58, "Button", [64, 38], { sizing: WIDE }) },
	{ id: "simple-search", name: "Search", ...BLOCK, about: "Somewhere to look things up", also: "field input bar find", build: () => box({ name: "Search", width: 334, height: 54, layout: row({ gap: 12, padding: pad(0, 18) }), sizing: WIDE }, { fill: "block-soft", corners: "radius-word" }, [picture("search", "block-main", 22), tag("Search", 11, "block-word", [58, 34])]) },
	{ id: "simple-row", name: "Row", ...BLOCK, about: "One of a list, with a person or a thing", also: "list item", build: () => listRow(person(48, "block-sun")) },
	{ id: "simple-toggle", name: "Toggle", ...BLOCK, about: "A setting to switch on or off", also: "setting switch", build: () => settingRow(true, [82, 36], [44, 60, 30], "Reminders", "Every day at nine") },
	{ id: "simple-media", name: "Story", ...BLOCK, about: "A small picture with words beside it", also: "article media list picture text", build: () => block("Story", row({ gap: 16 }), [scene("dusk", 112, 112), box({ name: "Words", layout: stack({ gap: 14 }), sizing: FILL_HUG }, {}, [sentence("Title", 15, "block-ink", [[80, 48], [58]], "A walk by\nthe sea"), say([[46, 30, 58], [64, 36]], "Three hours, and\nworth it")])]) },
	{ id: "simple-strip", name: "Carousel", ...BLOCK, about: "Pictures to swipe through", also: "strip stories row gallery", build: () => block("Carousel", row({ gap: 14 }), (["dusk", "day", "night"] as const).map((k) => scene(k, 136, 168))) },
	{ id: "simple-people", name: "People", ...BLOCK, about: "People to swipe through", also: "stories avatars friends carousel", build: () => block("People", row({ gap: 18 }), (["block-warm", "block-sun", "block-fresh", "block-rim", "block-warm"] as const).map((c, i) => box({ name: "Friend", layout: stack({ gap: 10, align: "center" }), sizing: HUG }, {}, [person(62, c), tag(["Ana", "Theo", "Mia", "Sam", "Jo"][i], 9, "block-word", [[40, 52, 34, 46, 38][i]])]))) },
	{ id: "simple-card", name: "Card", ...BLOCK, about: "A picture, who it is from, and a heart", also: "post tile", build: () => box({ name: "Card", width: 334, height: 380, layout: stack({ gap: 16, padding: pad(14) }), sizing: FILL_HUG }, { fill: "block-soft", corners: "radius-block" }, [scene("day", 306, 200, { sizing: WIDE }), box({ name: "Words", layout: stack({ gap: 14, padding: pad(0, 4) }), sizing: FILL_HUG }, {}, [sentence("Title", 17, "block-ink", [[96, 54, 70]], "Sunday by the lake"), say([[52, 34, 66, 40], [38, 60]], "We packed lunch and\nstayed until dark")]), box({ name: "From", layout: row({ gap: 10, padding: pad(0, 4) }), sizing: FILL_HUG }, {}, [person(36, "block-fresh"), box({ name: "Words", layout: stack(), sizing: FILL_HUG }, {}, [tag("Mia Lopez", 10, "block-ink", [44, 28])]), sticker("heart", "block-warm", 40)])]) },
	{ id: "simple-grid", name: "Stickers", ...BLOCK, about: "Six things to choose from", also: "grid icons apps menu categories", build: () => block("Stickers", stack({ gap: 20 }), ([[["music", "block-warm"], ["camera", "block-fresh"], ["map-pin", "block-sun"]], [["gift", "block-rim"], ["star", "block-warm"], ["leaf", "block-fresh"]]] as [string, KitToken][][]).map((r, i) => box({ name: `Row ${i + 1}`, layout: row({ justify: "space-between", padding: pad(0, 10) }), sizing: FILL_HUG }, {}, r.map(([icon, c], j) => box({ name: "Item", layout: stack({ gap: 10, align: "center" }), sizing: HUG }, {}, [sticker(icon, c, 72), tag(["Music", "Photos", "Places", "Gifts", "Saved", "Garden"][i * 3 + j], 9, "block-word", [[44, 58, 38, 52, 40, 48][i * 3 + j]])]))))) },
	{ id: "simple-chat", name: "Chat", ...BLOCK, about: "Two people talking", also: "message bubble conversation comment", build: () => block("Chat", stack({ gap: 12 }), [box({ name: "Theirs", layout: row({ gap: 10, align: "end" }), sizing: FILL_HUG }, {}, [person(40, "block-sun"), box({ name: "Bubble", cornerRadii: [22, 22, 22, 6], layout: stack({ padding: pad(16) }), sizing: HUG }, { fill: "block-soft" }, [say([[46, 30, 62], [54, 38]], "Are you coming\ntonight?")])]), box({ name: "Mine", layout: row({ justify: "end" }), sizing: FILL_HUG }, {}, [box({ name: "Bubble", cornerRadii: [22, 22, 6, 22], layout: stack({ padding: pad(16) }), sizing: HUG }, { fill: "block-main" }, [sentence("Text", 10, "block-ground", [[38, 56, 28]], "On my way!")])])]) },
	{ id: "simple-progress", name: "Progress", ...BLOCK, about: "How far along something is", also: "goal level bar steps", build: () => block("Progress", stack({ gap: 12 }), [sentence("Title", 13, "block-ink", [[70, 42]], "Nearly there"), box({ name: "Track", width: 334, height: 28, layout: row({ gap: 0 }), sizing: WIDE }, { fill: "block-rim", corners: "radius-word" }, [box({ name: "Done", width: 208, height: 28, layout: row({ justify: "end", padding: pad(4) }), sizing: FIXED }, { fill: "block-main", corners: "radius-word" }, [picture("star", "block-sun", 18)])])]) },
	{ id: "simple-chart", name: "Chart", ...BLOCK, about: "Numbers as bars", also: "graph data dashboard bars", build: () => box({ name: "Chart", width: 334, height: 230, layout: row({ align: "end", justify: "space-between", padding: { top: 22, right: 22, bottom: 0, left: 22 } }), sizing: WIDE }, { fill: "block-soft", corners: "radius-block" }, ([[84, "block-rim"], [128, "block-fresh"], [186, "block-sun"], [104, "block-warm"], [148, "block-main"]] as [number, KitToken][]).map(([h, c]) => box({ name: "Bar", width: 46, height: h, cornerRadii: [16, 16, 0, 0], sizing: FIXED, ...(h === 186 ? { art: WINNER } : {}) }, { fill: c }, h === 186 ? drawArt(WINNER, 46, h) : []))) },
	{ id: "simple-tabs", name: "Tab bar", ...BLOCK, about: "Floats at the bottom of a phone", also: "navigation bottom dock menu", build: () => box({ name: "Tab bar", kitPart: "dock-bottom", absolute: true, width: 390, height: 98, layout: row({ padding: { top: 6, right: 28, bottom: 28, left: 28 } }), sizing: FIXED }, {}, [box({ name: "Dock", height: 64, layout: row({ justify: "space-between", padding: pad(8, 10) }), sizing: WIDE }, { fill: "block-ink", corners: "radius-word" }, ["house", "search", "heart", "user"].map((icon, i) => box({ name: i ? "Tab" : "Current tab", width: i ? 48 : 76, height: 48, layout: row({ justify: "center" }), sizing: FIXED }, i ? {} : { fill: "block-sun", corners: "radius-word" }, [picture(icon, i ? "block-rim" : "block-ink", 24)])))]) },
	{ id: "simple-sheet", name: "Sheet", ...BLOCK, about: "Slides over the bottom of a screen", also: "drawer modal panel bottom", build: () => box({ name: "Bottom sheet", kitPart: "dock-bottom", absolute: true, width: 390, height: 360, cornerRadii: [36, 36, 44, 44], layout: stack({ gap: 22, padding: { top: 22, right: 32, bottom: 36, left: 32 }, align: "center" }), sizing: { h: "fixed", v: "hug" } }, { fill: "block-soft", stroke: "block-edge", weight: 10 }, [shape("rect", { name: "Handle", width: 56, height: 7, cornerRadius: 4 }, { fill: "block-rim" }), settingRow(true, [82, 36], [44, 60, 30], "Reminders", "Every day at nine"), settingRow(false, [58, 70], [66, 38], "Quiet hours", "Off for now"), pill(326, 58, "Save", [64, 38], { sizing: WIDE })]) },
	{ id: "simple-keyboard", name: "Letters", ...BLOCK, about: "A keyboard for typing words, at the bottom of a phone", also: "keyboard keys type input", build: () => blockKeyboard("letters") },
	{ id: "simple-numbers", name: "Numbers", ...BLOCK, about: "A number pad for codes and amounts, at the bottom of a phone", also: "keyboard keypad digits pin input", build: () => blockKeyboard("numbers") },
	{ id: "simple-header", name: "Header", ...BLOCK, about: "The top of a web page: logo, links and a button", also: "page navigation website top", build: () => block("Header", row({ gap: 28 }), [person(48, "block-warm"), box({ name: "Links", layout: row({ gap: 28 }), sizing: FILL_HUG }, {}, [62, 84, 54].map((w, i) => tag(["Home", "Prices", "Help"][i], 12, "block-ink", [w]))), pill(132, 48, "Join", [44])], 1160) },
	{ id: "simple-hero", name: "Opening", ...BLOCK, about: "What a web page starts with: a headline and a picture", also: "hero banner website page", build: () => block("Opening", row({ gap: 56 }), [box({ name: "Words", layout: stack({ gap: 28 }), sizing: FILL_HUG }, {}, [sentence("Title", 40, "block-ink", [[210, 110], [130, 240], [180]], "Plan your week\nin five minutes"), say([[70, 40, 96, 54, 80], [48, 88, 62, 36]], "One place for lists, dates and\neverything in between"), pill(190, 58, "Get started", [70, 34])]), scene("day", 540, 340)], 1160) },
	{ id: "simple-columns", name: "Columns", ...BLOCK, about: "Three things side by side on a web page", also: "cards features website three", build: () => block("Columns", row({ gap: 24, align: "start" }), ([["star", "block-sun"], ["heart", "block-warm"], ["leaf", "block-fresh"]] as [string, KitToken][]).map(([icon, c], i) => box({ name: `Column ${i + 1}`, layout: stack({ gap: 18, padding: pad(24) }), sizing: FILL_HUG }, { fill: "block-soft", corners: "radius-block" }, [sticker(icon, c, 60), sentence("Title", 16, "block-ink", [[[92, 56], [64, 88], [110, 40]][i]], ["Easy to start", "Made with care", "Room to grow"][i]), say([[56, 34, 78], [44, 68]], "A line or two that\nsays a bit more")])), 1160) },

	{ id: "heading", name: "Heading", group: "wireframe", set: "parts", about: "A title", also: "title text h1", build: (t) => wireText(t ?? "Heading", { fontSize: 24, fontWeight: 700, lineHeight: 30 }, { name: "Heading", width: 350 }) },
	{ id: "text", name: "Text", group: "wireframe", set: "parts", about: "A paragraph", also: "copy body paragraph", build: (t) => wireText(t ?? "A sentence or two that says what this part is for.", { fontSize: 15 }, { name: "Text", width: 350 }) },
	{ id: "button", name: "Button", group: "wireframe", set: "parts", about: "A main button", also: "cta action", build: (t) => wire("Button", { cornerRadius: 10, layout: row({ justify: "center", padding: pad(14, 20) }) }, { fill: "wire-strong" }, [words(t ?? "Button", "wire-ground", { fontSize: 15, fontWeight: 600, align: "center" }, { name: "Label", sizing: HUG, textResize: "width" })]) },
	{
		id: "input",
		name: "Input",
		group: "wireframe", set: "parts",
		about: "A labelled text field",
		also: "field form",
		build: (t) => wire("Input", { layout: stack({ gap: 6 }) }, {}, [wireText(t ?? "Label", { fontSize: 13, fontWeight: 500 }, { name: "Label" }), box({ name: "Field", height: 46, cornerRadius: 10, layout: row({ padding: pad(12, 14) }), sizing: FILL_HUG }, { fill: "wire-ground", stroke: "wire-line" }, [words("Placeholder", "wire-line", { fontSize: 15 }, { name: "Placeholder" })])]),
	},
	{ id: "checkbox", name: "Checkbox", group: "wireframe", set: "parts", about: "A choice to tick", also: "tick form", build: (t) => wire("Checkbox", { layout: row({ gap: 10 }) }, {}, [box({ name: "Box", width: 20, height: 20, cornerRadius: 5, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" } }, { fill: "wire-strong" }, [picture("check", "wire-ground", 14)]), wireText(t ?? "Option", { fontSize: 15 })]) },
	{ id: "toggle", name: "Toggle", group: "wireframe", set: "parts", about: "A setting to switch on", also: "switch setting form", build: (t) => wire("Toggle", { layout: row({ gap: 10, justify: "space-between" }) }, {}, [wireText(t ?? "Setting", { fontSize: 15 }), box({ name: "Switch", width: 44, height: 26, cornerRadius: 13, layout: row({ justify: "end", padding: pad(3) }), sizing: { h: "fixed", v: "fixed" } }, { fill: "wire-strong" }, [shape("ellipse", { name: "Knob", width: 20, height: 20 }, { fill: "wire-ground" })])]) },
	{ id: "image", name: "Image", group: "wireframe", set: "parts", about: "Where a picture goes", also: "picture photo placeholder", build: () => wire("Image", { height: 180, cornerRadius: 12, layout: row({ justify: "center" }), sizing: { h: "fill", v: "fixed" } }, { fill: "wire-fill" }, [picture("image", "wire-line", 32)]) },
	{ id: "avatar", name: "Avatar", group: "wireframe", set: "parts", about: "A person's picture", also: "profile user person", build: () => box({ name: "Avatar", width: 48, height: 48, cornerRadius: 24, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" } }, { fill: "wire-fill" }, [picture("user", "wire-line", 24)]) },
	{
		id: "list-row",
		name: "List row",
		group: "wireframe", set: "parts",
		about: "One item in a list",
		also: "item cell",
		build: (t) => wire("List row", { layout: row({ gap: 12, padding: pad(10, 0) }) }, {}, [box({ name: "Picture", width: 44, height: 44, cornerRadius: 8, sizing: { h: "fixed", v: "fixed" } }, { fill: "wire-fill" }), box({ name: "Words", layout: stack({ gap: 2 }), sizing: FILL_HUG }, {}, [wireText(t ?? "Title", { fontSize: 15, fontWeight: 600 }), words("Detail", "muted", { fontSize: 13 })]), picture("chevron-right", "wire-line", 18)]),
	},
	{
		id: "card",
		name: "Card",
		group: "wireframe", set: "parts",
		about: "A picture with words under it",
		also: "tile",
		build: (t) => wire("Card", { cornerRadius: 14, clipsContent: true, layout: stack({ gap: 0 }) }, { fill: "wire-ground", stroke: "wire-line" }, [box({ name: "Picture", height: 140, layout: row({ justify: "center" }), sizing: { h: "fill", v: "fixed" } }, { fill: "wire-fill" }, [picture("image", "wire-line", 28)]), box({ name: "Words", layout: stack({ gap: 4, padding: pad(14) }), sizing: FILL_HUG }, {}, [wireText(t ?? "Card title", { fontSize: 16, fontWeight: 600 }), words("A line about it", "muted", { fontSize: 14 })])]),
	},
	{ id: "navigation", name: "Navigation", group: "wireframe", set: "parts", about: "A bar with a title and actions", also: "header top app bar menu", build: (t) => wire("Navigation", { layout: row({ gap: 12, justify: "space-between", padding: pad(10, 0) }) }, {}, [picture("menu", "wire-ink", 22), wireText(t ?? "Title", { fontSize: 16, fontWeight: 600, align: "center" }), picture("search", "wire-ink", 22)]) },
	{ id: "tabs", name: "Tabs", group: "wireframe", set: "parts", about: "A row of tabs, the first one open", also: "tab bar segmented", build: () => wire("Tabs", { cornerRadius: 10, layout: row({ gap: 4, padding: pad(4) }) }, { fill: "wire-fill" }, ["One", "Two", "Three"].map((t, i) => box({ name: t, height: 34, cornerRadius: 8, layout: row({ justify: "center", padding: pad(7, 10) }), sizing: FILL_HUG }, i ? {} : { fill: "wire-ground" }, [wireText(t, { fontSize: 14, fontWeight: i ? 400 : 600 }, { sizing: HUG, textResize: "width" })]))) },
	{
		id: "table",
		name: "Table",
		group: "wireframe", set: "parts",
		about: "Rows and columns",
		also: "grid data",
		build: () =>
			wire("Table", { width: 520, cornerRadius: 10, clipsContent: true, layout: stack({ gap: 0 }) }, { fill: "wire-ground", stroke: "wire-line" }, [0, 1, 2, 3].map((r) => box({ name: r ? `Row ${r}` : "Header", layout: row({ gap: 12, padding: pad(11, 14) }), sizing: FILL_HUG }, r ? {} : { fill: "wire-fill" }, ["Name", "Date", "Amount"].map((c) => (r ? words("Value", "muted", { fontSize: 14 }) : wireText(c, { fontSize: 13, fontWeight: 600 })))))),
	},
	{ id: "search", name: "Search", group: "wireframe", set: "parts", about: "A search field", also: "find field", build: (t) => wire("Search", { cornerRadius: 12, layout: row({ gap: 8, padding: pad(12, 14) }) }, { fill: "wire-fill" }, [picture("search", "muted", 18), words(t ?? "Search", "muted", { fontSize: 15 })]) },
	{ id: "select", name: "Menu", group: "wireframe", set: "parts", about: "A field that opens a list", also: "dropdown select picker form", build: (t) => wire("Menu", { cornerRadius: 10, layout: row({ gap: 8, padding: pad(12, 14) }) }, { fill: "wire-ground", stroke: "wire-line" }, [wireText(t ?? "Choose one", { fontSize: 15 }), picture("chevron-down", "wire-ink", 18)]) },
	{ id: "radio", name: "Radio", group: "wireframe", set: "parts", about: "One choice out of several", also: "option form", build: (t) => wire("Radio button", { layout: row({ gap: 10 }) }, {}, [box({ name: "Ring", width: 20, height: 20, cornerRadius: 10, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" } }, { stroke: "wire-strong", weight: 1.5 }, [shape("ellipse", { name: "Dot", width: 10, height: 10 }, { fill: "wire-strong" })]), wireText(t ?? "Option", { fontSize: 15 })]) },
	{ id: "alert", name: "Alert", group: "wireframe", set: "parts", about: "A message across the screen", also: "banner error message warning", build: (t) => wire("Alert", { cornerRadius: 10, layout: row({ gap: 10, padding: pad(12, 14), align: "start" }) }, { fill: "question" }, [picture("triangle-alert", "question-ink", 18), words(t ?? "Something needs attention", "question-ink", { fontSize: 14 })]) },
	{ id: "bottom-bar", name: "Bottom bar", group: "wireframe", set: "parts", about: "Tabs that stay at the bottom of a phone", also: "tab bar navigation", build: () => box({ name: "Bottom bar", kitPart: "dock-bottom", absolute: true, width: 390, height: 84, layout: row({ justify: "space-between", align: "start", padding: { top: 12, right: 32, bottom: 24, left: 32 } }), sizing: { h: "fixed", v: "fixed" } }, { fill: "wire-ground", stroke: "wire-line", topOnly: true }, [["house", "Home"], ["search", "Search"], ["bell", "Updates"], ["user", "Account"]].map(([icon, name], i) => box({ name, layout: stack({ gap: 3, align: "center" }), sizing: HUG }, {}, [picture(icon, i ? "wire-line" : "wire-strong", 22), words(name, i ? "muted" : "wire-ink", { fontSize: 11, lineHeight: 14, fontWeight: i ? 400 : 600 }, { sizing: HUG, textResize: "width" })]))) },
	{ id: "keyboard", name: "Letters", group: "wireframe", set: "parts", about: "The keyboard for typing words, at the bottom of a phone", also: "keyboard keys type input", build: () => plainKeyboard("letters") },
	{ id: "number-keyboard", name: "Numbers", group: "wireframe", set: "parts", about: "The number pad for codes and amounts, at the bottom of a phone", also: "keyboard keypad digits pin input", build: () => plainKeyboard("numbers") },
	{ id: "loading", name: "Loading", group: "wireframe", set: "parts", about: "A row that is still on its way", also: "skeleton placeholder wait", build: () => wire("Loading", { layout: row({ gap: 12 }) }, {}, [bar(44, 44, "wire-fill", { cornerRadius: 10 }), box({ name: "Lines", layout: stack({ gap: 8 }), sizing: FILL_HUG }, {}, [bar(150, 12, "wire-fill", { cornerRadius: 6 }), bar(96, 12, "wire-fill", { cornerRadius: 6 })])]) },
	{ id: "chart", name: "Chart", group: "wireframe", set: "parts", about: "Numbers as bars", also: "graph data dashboard", build: () => box({ name: "Chart", width: 334, height: 220, cornerRadius: 12, layout: row({ align: "end", justify: "space-between", padding: pad(20) }), sizing: { h: "fill", v: "fixed" } }, { fill: "wire-ground", stroke: "wire-line" }, [90, 140, 110, 170, 60, 130].map((h, i) => bar(28, h, i === 3 ? "wire-strong" : "wire-fill", { name: "Bar", cornerRadius: 4 }))) },
	{ id: "status-bar", name: "Status bar", group: "wireframe", set: "parts", about: "The time, signal and battery at the top of a phone", also: "clock battery wifi", build: () => statusBar() },
	{ id: "home-bar", name: "Home bar", group: "wireframe", set: "parts", about: "The bar at the very bottom of a phone", also: "indicator", build: () => homeBar() },

	{
		id: "numbered",
		name: "Numbered note",
		group: "annotate",
		set: "cards",
		about: "Drop it on a layer to point at it",
		also: "annotation callout",
		build: (t) => {
			const c = card("numbered", "Numbered note", { fill: "ground", stroke: "hairline" }, [box({ name: "Number", width: 24, height: 24, cornerRadius: 12, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" } }, { fill: "accent" }, [words("1", "on-accent", { fontSize: 12, fontWeight: 700, align: "center" }, { name: "Number", kitPart: "number" })]), words(t ?? "What to know about this", "ink", {}, { name: "Words", kitPart: "body" })]);
			c.props.layout = row({ gap: 10, padding: pad(14), align: "start" });
			return c;
		},
	},
	{ id: "note", name: "Note", group: "annotate", set: "cards", about: "A plain note", also: "annotation card text", build: (t) => card("note", "Note", { fill: "ground", stroke: "hairline" }, [words(t ?? "Write a note", "ink", {}, { name: "Words", kitPart: "body" })]) },
	{ id: "question", name: "Question", group: "annotate", set: "cards", about: "Something to settle; open ones are listed before handoff", also: "ask open issue", build: (t) => card("question", "Question", { fill: "question" }, [words("Question", "question-ink", { fontSize: 11, fontWeight: 700 }, { name: "Tag", kitPart: "tag" }), words(t ?? "What needs an answer?", "question-ink", {}, { name: "Words", kitPart: "body" })]) },
	{ id: "marker", name: "Number", group: "annotate", set: "cards", about: "A number that sits on a layer", also: "pin dot badge", build: (t) => box({ name: "Marker", ...kit("marker"), width: 28, height: 28, cornerRadius: 14, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" } }, { fill: "connector" }, [words(t ?? "1", "ground", { fontSize: 13, fontWeight: 700, align: "center" }, { name: "Number", kitPart: "number" })]) },
	{
		id: "spacing",
		name: "Spacing",
		group: "annotate",
		set: "cards",
		about: "Shows a gap and its size; resize it to fit",
		also: "redline measure gap padding",
		build: () => {
			const p = box({ name: "Spacing", ...kit("spacing"), width: 120, height: 16, layout: row({ justify: "center" }), sizing: { h: "fixed", v: "fixed" } }, { fill: "spacing" }, [words("16", "spacing", { fontSize: 11, fontWeight: 700, lineHeight: 14 }, { name: "Size", kitPart: "label", sizing: HUG, textResize: "width" })]);
			p.props.fills = [paint(0.22)];
			return p;
		},
	},
	{ id: "gesture", name: "Gesture", group: "annotate", hidden: true, about: "How someone touches this", build: (t) => gesturePiece(t ?? "Tap", GESTURES.find(([n]) => n === t)?.[1] ?? "pointer") },
	{ id: "status", name: "Status", group: "annotate", hidden: true, about: "How far along something is", build: (t) => statusPiece(t ?? "In progress") },
	...STATUSES.map((s): PieceDef => ({ id: `status-${slug(s.name)}`, name: s.name, group: "annotate", set: "statuses", about: "How far along something is", also: "status tag state progress", build: (t) => statusPiece(t ?? s.name) })),
	...MARKERS.map((m): PieceDef => ({ id: `marker-${slug(m[0])}`, name: m[0], group: "annotate", set: "markers", about: "Drop it on a layer; it moves along", also: "marker sign icon badge", build: () => markerPiece(m) })),
	...GESTURES.map(([name, icon]): PieceDef => ({ id: `gesture-${slug(name)}`, name, group: "annotate", set: "gestures", about: "How someone touches this", also: "gesture touch interaction", build: (t) => gesturePiece(t ?? name, icon) })),
];

export const pieceDef = (id: string): PieceDef | undefined => PIECES.find((p) => p.id === id);

/** Whether a piece is a whole screen. */
export const isScreenPiece = (id: string): boolean => pieceDef(id)?.set === "screens";

/** Whether a kind of piece belongs on the page rather than in a screen. */
export const staysOnPage = (id: string): boolean => pieceDef(id)?.group !== "wireframe" || isScreenPiece(id);
