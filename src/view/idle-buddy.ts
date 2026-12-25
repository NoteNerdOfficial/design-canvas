import { type Expression, drawBuddy } from "./agent-companion";

type Move = "hop" | "spin" | "wiggle";
interface Reaction {
	say: string;
	face: Expression;
	move?: Move;
}

/** What a click gets, in turn. */
const CLICKS: Reaction[] = [
	{ say: "Hi there!", face: "hello", move: "hop" },
	{ say: "That tickles!", face: "love", move: "wiggle" },
	{ say: "Wheee!", face: "wow", move: "spin" },
	{ say: "Too cool for layers.", face: "cool" },
	{ say: "Got something for me to do?", face: "hello", move: "hop" },
	{ say: "Boop!", face: "love", move: "hop" },
	{ say: "Eep! You found me.", face: "alarm" },
	{ say: "I do buttons. And jokes.", face: "cool", move: "wiggle" },
	{ say: "You're my favourite.", face: "love", move: "spin" },
];
/** Clicked again and again. */
const DIZZY: Reaction = { say: "Okay, okay, I'm dizzy!", face: "cross", move: "spin" };
const WOKEN: Reaction = { say: "Huh? I'm awake!", face: "alarm", move: "hop" };
/** The pointer has been moving around it for this long, in milliseconds. */
const WATCHED: [after: number, r: Reaction][] = [
	[6000, { say: "I see you!", face: "hello", move: "wiggle" }],
	[14000, { say: "I can do this all day.", face: "cool" }],
	[24000, { say: "Left, right, left, right…", face: "wow", move: "wiggle" }],
	[36000, { say: "My eyes need a rest.", face: "sad" }],
];

const SAY_MS = 2600;
const MOVE_MS = 700;
/** Nothing near it for this long and it nods off. */
const NAP_MS = 25000;
/** How close the pointer counts as playing with it, in CSS pixels. */
const NEAR = 260;
/** A pause this long and it starts counting again. */
const PAUSE_MS = 3000;

/**
 * The agent character with nothing to do: it blinks, watches the pointer,
 * says something when clicked or stared at, and nods off when left alone.
 * One is kept for a panel that is drawn again often, so it isn't cut short.
 */
export class IdleBuddy {
	private readonly el: HTMLElement;
	private readonly words: HTMLElement;
	private doc: Document | null = null;
	private turn = 0;
	private clicks: number[] = [];
	private watched = 0;
	private told = 0;
	private lastMove = 0;
	private timers = { say: 0, move: 0, nap: 0, blink: 0 };

	constructor() {
		this.el = createDiv({ cls: ["dc-agent", "is-inline"], attr: { role: "button", tabindex: "0", "aria-label": "Agent character: say hello" } });
		drawBuddy(this.el);
		this.words = this.el.createDiv({ cls: "dc-buddy-words", attr: { "aria-live": "polite" } });
		this.el.addEventListener("click", () => this.poke());
		this.el.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" && e.key !== " ") return;
			e.preventDefault();
			this.poke();
		});
	}

	/** Puts it in a panel, where it stays until that is drawn again. */
	show(parent: HTMLElement): void {
		parent.append(this.el);
		if (this.doc === parent.doc) return;
		this.stop();
		this.doc = parent.doc;
		this.doc.addEventListener("pointermove", this.look, { passive: true });
		this.nap();
		this.blink();
	}

	/** Stops watching; it starts again the next time it is shown. */
	stop(): void {
		this.doc?.removeEventListener("pointermove", this.look);
		this.doc = null;
		for (const t of Object.values(this.timers)) window.clearTimeout(t);
		this.el.removeClass("is-resting", "is-blinking");
		this.quiet();
	}

	private readonly look = (e: PointerEvent): void => {
		if (!this.el.isConnected) return this.stop();
		const r = this.el.getBoundingClientRect();
		if (!r.width) return;
		const dx = e.clientX - (r.left + r.width / 2);
		const dy = e.clientY - (r.top + r.height / 2);
		// A pixel each way at most: eyes, not a wandering face.
		const step = (d: number, near: number) => (Math.abs(d) < near ? 0 : Math.sign(d));
		this.el.setCssProps({ "--dc-look-x": String(step(dx, 24)), "--dc-look-y": String(step(dy, 40)) });
		// Work on the canvas isn't play: only the pointer around the character counts.
		if (Math.hypot(dx, dy) > NEAR) return;
		const now = e.timeStamp;
		const gap = now - this.lastMove;
		this.lastMove = now;
		this.el.removeClass("is-resting");
		this.nap();
		if (gap > PAUSE_MS) this.watched = this.told = 0;
		else this.watched += gap;
		const next = WATCHED[this.told];
		if (!next || this.watched < next[0]) return;
		this.told++;
		this.react(next[1]);
	};

	private poke(): void {
		const now = Date.now();
		this.clicks = [...this.clicks.filter((t) => now - t < 2500), now];
		const asleep = this.el.hasClass("is-resting");
		this.el.removeClass("is-resting");
		this.nap();
		if (asleep) return this.react(WOKEN);
		if (this.clicks.length >= 6) {
			this.clicks = [];
			return this.react(DIZZY);
		}
		this.react(CLICKS[this.turn++ % CLICKS.length]);
	}

	private react(r: Reaction): void {
		this.quiet();
		// Read, so the same face or move plays again from its start.
		void this.el.offsetWidth;
		this.el.addClass(`is-expr-${r.face}`);
		if (r.move) this.el.addClass(`is-${r.move}`);
		this.words.setText(r.say);
		this.words.addClass("is-shown");
		window.clearTimeout(this.timers.say);
		window.clearTimeout(this.timers.move);
		this.timers.move = window.setTimeout(() => this.el.removeClass("is-hop", "is-spin", "is-wiggle"), MOVE_MS);
		this.timers.say = window.setTimeout(() => this.quiet(), SAY_MS);
	}

	/** Back to its plain face, saying nothing. */
	private quiet(): void {
		this.el.removeClasses([...this.el.classList].filter((c) => c.startsWith("is-expr-") || c === "is-hop" || c === "is-spin" || c === "is-wiggle"));
		this.words.removeClass("is-shown");
	}

	private nap(): void {
		window.clearTimeout(this.timers.nap);
		this.timers.nap = window.setTimeout(() => {
			this.quiet();
			this.el.addClass("is-resting");
		}, NAP_MS);
	}

	/** Now and then, not on a beat. */
	private blink(): void {
		this.timers.blink = window.setTimeout(() => {
			if (!this.el.isConnected) return this.stop();
			this.el.addClass("is-blinking");
			window.setTimeout(() => this.el.removeClass("is-blinking"), 130);
			this.blink();
		}, 2200 + Math.random() * 3200);
	}
}
