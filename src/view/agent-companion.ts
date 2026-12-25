/*
 * The agent companion: a small pixel character that shows on the canvas
 * while an agent works on the design, walks to the layers it is reading or
 * changing, and says what it is doing in a speech bubble. It dozes when the
 * agent goes quiet and leaves after a while. Purely visual: it takes no
 * pointer events and never changes the design.
 *
 * The character and its animations come from the Terminus plugin by the
 * same author, MIT licensed.
 */

/** How long a click's hop lasts; matches the CSS animation. */
const CLICK_MS = 520;
/** How long an expression shows. */
const EXPRESSION_MS = 1800;
/** How long it keeps typing or reading after the action. */
const BUSY_MS = 1400;
/** Matches the glide in CSS. */
const GLIDE_MS = 650;
/** Room the speech bubble needs on its right before it flips to the left. */
const BUBBLE_ROOM = 360;
/** Between the pointer and the bubble's far side, on either side. */
const BUBBLE_GAP = 66;
/** Narrower than this the bubble says too little: it's clipped instead. */
const BUBBLE_MIN = 140;
/** How long the bubble stays after a step; quiet this long and it dozes; this much longer and it leaves. */
const SAY_MS = 3500;
const DOZE_MS = 9000;
const LEAVE_MS = 120000;

export type Mood = "clicking" | "typing" | "reading";

/** Faces and effects for moments beyond the actions themselves. */
export type Expression = "hello" | "love" | "wow" | "cool" | "alarm" | "cross" | "sad";

/*
 * Pixel art, one string per row: o outline, w highlight, l body, d deep
 * (the body colours are tints of the agent's colour), e ink (eyes,
 * mouth), p blush, r red, y yellow, t blue, g green, a grey, . nothing.
 * Arms and legs come in frames, swapped by CSS to make it walk.
 */
const CURSOR = [
  "ooooooo.",
  "owwwwwwo",
  "owlllldo",
  "owlldddo",
  "owldooo.",
  "owldo...",
  "odddo...",
  ".ooo....",
];

const BODY = [
  ".....l..........",
  "......o.........",
  "....oooooo......",
  "...owwowwwo.....",
  "..ollloolllo....",
  ".owllddddllwo...",
  ".olwwwwwwwwlo...",
  ".odlllllllldo...",
  ".odlllllllldo...",
  ".odlllllllldo...",
  ".odlllllllldo...",
  ".odlllllllldo...",
  "..oddddddddo....",
  "...oooooooo.....",
];

/** Rows 14-16, below the body: standing, then mid-step. */
const LEGS = [
  ["....o....o......", "....o....o......", "...oo....oo....."],
  ["....o....o......", "...o......o.....", "..oo......oo...."],
];

/** Beside the body: as drawn, swung down, and both up for cheering. */
const ARMS = [
  ["................", "................", "................", "................", "................", "................", "................", "..............o.", "o............o..", "................", "................", "................", "................", "................"],
  ["................", "................", "................", "................", "................", "................", "................", "................", ".............o..", "o.............o.", "................", "................", "................", "................"],
  ["................", "................", "................", "................", "................", "..............o.", "o............o..", "o............o..", "................", "................", "................", "................", "................", "................"],
];

/** Faces, drawn over body rows 8-10. "plain" shows when no other one does. */
const FACES: Record<string, string[]> = {
  plain: ["................", "....e....e......", "...pp....pp....."],
  happy: ["....e....e......", "...e.e..e.e.....", "...pp....pp....."],
  wow: ["....e....e......", "....e....e......", "...p..ee..p....."],
  cool: ["..eeeeeeeeee....", "...ewe..eee.....", "...pp....pp....."],
  cross: [".....e..e.......", "....e....e......", "...pp....pp....."],
  sad: ["...e......e.....", "....e....e......", "....t....t......"],
  sleepy: ["................", "...ee....ee.....", "...pp....pp....."],
};

/** Effects around the companion, [rows, left, top] in sprite pixels. */
const EFFECTS: Record<string, [string[], number, number][]> = {
  zzz: [[["eee", "..e", ".e.", "e..", "eee"], 14, -5]],
  love: [[[".r.r.", "rrrrr", "rwrrr", ".rrr.", "..r.."], 14, -6]],
  alarm: [[["r.r.r", "r.r.r", "r.r.r", ".....", "r.r.r"], 14, -6]],
  cross: [
    [[".r.r.", "rr.rr", ".....", "rr.rr", ".r.r."], 13, -5],
    [["aa.", "..a", ".a.", "a..", ".aa"], 4, -7],
  ],
  wow: [
    [["y"], -3, 2], [["t"], 18, 1], [["p"], -2, 9], [["g"], 18, 8],
    [["t"], 1, -3], [["y"], 14, -3], [["g"], 5, -6], [["p"], 11, -5],
  ],
  sad: [[["t", "t"], 4, 11], [["t", "t"], 12, 11]],
  hello: [[["y.y", ".y.", "y.y"], 15, -4]],
};

/** The sprite's drawing area, in its own pixels: room around the 16 x 17
 *  companion for effects. Matches the buddy's size and offset in CSS. */
const VIEW = { left: -5, top: -7, width: 26, height: 24 };

/** Draws pixel rows into an SVG group, one rect per run of a colour. */
function drawPixels(group: SVGElement, rows: string[], top = 0, left = 0): void {
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const c = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === c) end++;
      if (c !== ".") {
        const attr = { x: String(left + x), y: String(top + y), width: String(end - x), height: "1" };
        group.createSvg("rect", { cls: `px-${c}`, attr });
      }
      x = end;
    }
  });
}

/** The character itself, with every face and effect; classes on the .dc-agent around it pick which show. */
function drawBuddy(parent: HTMLElement): void {
	const svg = parent.createSvg("svg", {
		attr: { viewBox: `${VIEW.left} ${VIEW.top} ${VIEW.width} ${VIEW.height}`, "shape-rendering": "crispEdges", "aria-hidden": "true" },
	});
	const sprite = svg.createSvg("g", { cls: "buddy-sprite" });
	drawPixels(sprite.createSvg("g", { cls: "buddy-body" }), BODY);
	for (const [face, rows] of Object.entries(FACES)) drawPixels(sprite.createSvg("g", { cls: ["buddy-face", `buddy-face-${face}`] }), rows, 8);
	LEGS.forEach((rows, i) => drawPixels(sprite.createSvg("g", { cls: ["buddy-legs", `buddy-frame-${i}`] }), rows, BODY.length));
	ARMS.forEach((rows, i) => drawPixels(sprite.createSvg("g", { cls: ["buddy-arms", i < 2 ? `buddy-frame-${i}` : "buddy-arms-up"] }), rows, 0));
	for (const [fx, parts] of Object.entries(EFFECTS)) {
		const group = svg.createSvg("g", { cls: ["buddy-fx", `buddy-fx-${fx}`] });
		parts.forEach(([rows, left, top], i) => drawPixels(group.createSvg("g", { cls: `buddy-fx-part-${i}` }), rows, top, left));
	}
}

/** The character on its own, awake with nothing to do. It watches the pointer, so it looks at the layer about to be asked about. */
export function idleBuddy(parent: HTMLElement): void {
	const el = parent.createDiv({ cls: ["dc-agent", "is-inline"], attr: { "aria-hidden": "true" } });
	drawBuddy(el);
	const doc = parent.doc;
	const look = (e: PointerEvent) => {
		if (!el.isConnected) return doc.removeEventListener("pointermove", look);
		const r = el.getBoundingClientRect();
		const dx = e.clientX - (r.left + r.width / 2);
		const dy = e.clientY - (r.top + r.height / 2);
		// A pixel each way at most: eyes, not a wandering face.
		const step = (d: number, near: number) => (Math.abs(d) < near ? 0 : Math.sign(d));
		el.setCssProps({ "--dc-look-x": String(step(dx, 24)), "--dc-look-y": String(step(dy, 40)) });
	};
	doc.addEventListener("pointermove", look, { passive: true });
}

export interface AgentActivity {
	/** What it is doing, such as "Creating" or "Reading". */
	doing: string;
	/** What it is doing it to, such as a layer's name. */
	target: string;
	mood?: Mood | null;
	/** Where on the stage, in CSS pixels; null stays put. */
	point?: { x: number; y: number } | null;
	expression?: Expression;
}

export class AgentCompanion {
	private readonly el: HTMLElement;
	private readonly nameEl: HTMLElement;
	private readonly doingEl: HTMLElement;
	private readonly targetEl: HTMLElement;
	private readonly bubble: HTMLElement;
	private readonly ripples: HTMLElement;
	private at: { x: number; y: number } | null = null;
	private moodTimer = 0;
	private glideTimer = 0;
	private expressionTimer = 0;
	private restTimer = 0;
	private hoverTimer = 0;
	private leaveTimer = 0;
	private expression: Expression | null = null;

	constructor(private readonly stage: HTMLElement, name: string) {
		this.ripples = stage.createDiv({ cls: "dc-agent-ripples" });
		this.el = stage.createDiv({ cls: ["dc-agent", "is-resting"] });
		this.el.hide();

		const arrow = this.el.createSvg("svg", {
			cls: "dc-agent-arrow",
			attr: { viewBox: `0 0 ${CURSOR[0].length} ${CURSOR.length}`, "shape-rendering": "crispEdges", "aria-hidden": "true" },
		});
		drawPixels(arrow, CURSOR);

		const buddy = this.el.createDiv({ cls: "dc-agent-buddy" });
		buddy.setAttr("aria-label", "Agent character");
		buddy.addEventListener("click", (e) => this.menuHandler?.(e));
		buddy.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.menuHandler?.(e);
		});
		drawBuddy(buddy);

		this.bubble = this.el.createDiv({ cls: "dc-agent-bubble" });
		this.nameEl = this.bubble.createSpan({ cls: "dc-agent-name", text: name });
		const line = this.bubble.createSpan({ cls: "dc-agent-line" });
		this.doingEl = line.createSpan({ cls: "dc-agent-doing" });
		this.targetEl = line.createSpan({ cls: "dc-agent-target" });
	}

	private menuHandler: ((e: MouseEvent) => void) | null = null;
	/** Told when it appears on the canvas and when it goes. */
	onShownChange: (shown: boolean) => void = () => {};

	get shown(): boolean {
		return this.el.isShown() && !this.el.hasClass("is-leaving");
	}

	/** Waves off and goes, as after a long quiet; it comes back if the agent works again. */
	leave(): void {
		if (!this.el.isShown()) return;
		window.clearTimeout(this.leaveTimer);
		this.el.addClass("is-leaving");
		this.onShownChange(false);
		window.setTimeout(() => this.el.hasClass("is-leaving") && this.hide(), 400);
	}

	/** What a click on the character does: the view shows a menu. */
	onMenu(fn: (e: MouseEvent) => void): void {
		this.menuHandler = fn;
	}

	setName(name: string): void {
		this.nameEl.setText(name);
	}

	/** Its colour, so several agents can be told apart. */
	setColor(color: string): void {
		this.el.style.setProperty("--dc-agent-accent", color);
		this.ripples.style.setProperty("--dc-agent-accent", color);
	}

	/** Acts out one thing the agent did. */
	show(a: AgentActivity): void {
		this.say(a.doing, a.target);
		const first = !this.at || !this.el.isShown();
		const point = a.point ?? this.at ?? this.entry();
		if (!this.at || point.x !== this.at.x || point.y !== this.at.y) this.glide(point, first);
		this.placeBubble(point);
		const was = this.shown;
		this.el.removeClass("is-resting", "is-hovering", "is-leaving");
		this.el.show();
		if (!was) this.onShownChange(true);
		// The first time it appears, it waves hello.
		if (first) this.express("hello");
		else if (a.expression) this.express(a.expression);

		window.clearTimeout(this.moodTimer);
		this.el.removeClass("is-clicking", "is-typing", "is-reading");
		const mood = a.mood ?? null;
		if (mood) {
			// A click lands when the glide does.
			const delay = mood === "clicking" && this.el.hasClass("is-moving") ? GLIDE_MS * 0.7 : 0;
			window.setTimeout(() => {
				this.pop(this.el, `is-${mood}`);
				if (mood === "clicking" && a.point) this.ripple(a.point);
			}, delay);
			this.moodTimer = window.setTimeout(() => this.el.removeClass(`is-${mood}`), delay + (mood === "clicking" ? CLICK_MS : BUSY_MS));
		}
		this.scheduleRest();
	}

	/** Keeps it over the same spot of the design while the view pans or zooms, without gliding. */
	follow(point: { x: number; y: number } | null): void {
		if (!point || !this.at || !this.el.isShown()) return;
		this.el.addClass("is-tracking");
		this.el.setCssProps({ "--dc-cursor-x": `${point.x}px`, "--dc-cursor-y": `${point.y}px` });
		this.at = point;
		this.placeBubble(point);
		window.requestAnimationFrame(() => this.el.removeClass("is-tracking"));
	}

	/** Pulls a face for a moment: a heart, sunglasses, alarm. */
	express(expression: Expression, say?: { doing: string; target: string }): void {
		if (say) this.say(say.doing, say.target);
		if (!this.at) {
			this.glide(this.entry(), true);
			this.el.show();
		}
		this.el.removeClass("is-resting", "is-hovering", "is-leaving");
		if (this.expression) this.el.removeClass(`is-expr-${this.expression}`);
		this.expression = expression;
		this.pop(this.el, `is-expr-${expression}`);
		window.clearTimeout(this.expressionTimer);
		this.expressionTimer = window.setTimeout(() => {
			this.el.removeClass(`is-expr-${expression}`);
			this.expression = null;
		}, EXPRESSION_MS);
		this.scheduleRest();
	}

	/** Hides it straight away. */
	hide(): void {
		const was = this.el.isShown();
		this.el.hide();
		this.at = null;
		if (was) this.onShownChange(false);
	}

	dispose(): void {
		for (const t of [this.moodTimer, this.glideTimer, this.expressionTimer, this.restTimer, this.hoverTimer, this.leaveTimer]) window.clearTimeout(t);
		this.el.remove();
		this.ripples.remove();
	}

	/** Hovers while busy, dozes once quiet, and leaves after a long quiet. */
	private scheduleRest(): void {
		window.clearTimeout(this.restTimer);
		window.clearTimeout(this.hoverTimer);
		window.clearTimeout(this.leaveTimer);
		// The bubble stays up long enough to read, then it hovers quietly, then dozes.
		this.hoverTimer = window.setTimeout(() => this.el.addClass("is-hovering"), SAY_MS);
		this.restTimer = window.setTimeout(() => {
			this.el.removeClass("is-hovering", "is-clicking", "is-typing", "is-reading", "is-moving");
			this.el.addClass("is-resting");
		}, DOZE_MS);
		this.leaveTimer = window.setTimeout(() => this.leave(), LEAVE_MS);
	}

	/** Where it first appears when its first action has no place: near the top left of the free canvas. */
	private entry(): { x: number; y: number } {
		const left = parseFloat(this.stage.style.getPropertyValue("--dc-inset-left")) || 0;
		return { x: left + 40, y: 40 };
	}

	private placeBubble(point: { x: number; y: number }): void {
		// The bubble goes on whichever side has room, the right unless the left has more.
		const width = this.stage.clientWidth;
		const roomRight = width - point.x;
		const flipped = roomRight < BUBBLE_ROOM && point.x > roomRight;
		this.el.toggleClass("is-flipped", flipped);
		this.el.setCssProps({ "--dc-bubble-room": `${Math.max(BUBBLE_MIN, (flipped ? point.x : roomRight) - BUBBLE_GAP)}px` });
	}

	private say(doing: string, target: string): void {
		this.doingEl.setText(doing);
		this.targetEl.setText(target);
		this.pop(this.bubble, "is-new");
	}

	private glide(to: { x: number; y: number }, jump = false): void {
		const from = this.at ?? to;
		const dx = to.x - from.x;
		// Turns to face the way it's going.
		if (Math.abs(dx) > 4) this.el.toggleClass("is-facing-left", dx < 0);
		if (jump) this.el.addClass("is-tracking");
		this.el.setCssProps({ "--dc-cursor-x": `${to.x}px`, "--dc-cursor-y": `${to.y}px` });
		this.at = { x: to.x, y: to.y };
		if (jump) {
			window.requestAnimationFrame(() => this.el.removeClass("is-tracking"));
			return;
		}
		if (from === to) return;
		this.el.addClass("is-moving");
		window.clearTimeout(this.glideTimer);
		this.glideTimer = window.setTimeout(() => this.el.removeClass("is-moving"), GLIDE_MS);
	}

	private ripple(point: { x: number; y: number }): void {
		const ripple = this.ripples.createDiv({ cls: "dc-agent-ripple" });
		ripple.setCssProps({ "--dc-cursor-x": `${point.x}px`, "--dc-cursor-y": `${point.y}px` });
		window.setTimeout(() => ripple.remove(), 800);
	}

	/** Re-adds a class so its CSS animation plays again. */
	private pop(el: HTMLElement, cls: string): void {
		el.removeClass(cls);
		void el.offsetWidth;
		el.addClass(cls);
	}
}
