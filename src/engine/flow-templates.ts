import type { Transaction } from "./document";
import type { Editor } from "./editor";
import { connect, putPiece } from "./flow-kit";
import { putSheet } from "./flow-sheets";
import type { Point } from "./geometry";
import type { DNode } from "./types";

/** Ready-made flows, wireframes and handoffs to start from. */

export type TemplateGroup = "flows" | "wireframes" | "handoff";

export const TEMPLATE_GROUPS: { id: TemplateGroup; title: string }[] = [
	{ id: "flows", title: "Flows" },
	{ id: "wireframes", title: "Wireframes" },
	{ id: "handoff", title: "Handoff" },
];

export interface FlowTemplate {
	id: string;
	name: string;
	about: string;
	group: TemplateGroup;
	/** Draws it with its top-left corner at a point; gives the pieces to show. */
	draw(ed: Editor, tx: Transaction, at: Point): string[];
}

type Parts = [id: string, text?: string][];

/** A screen with parts in it. */
function wireScreen(ed: Editor, tx: Transaction, piece: string, name: string, at: Point, parts: Parts, size: { width?: number; height?: number } = {}): DNode {
	const screen = putPiece(ed, tx, piece, { at, text: name, ...size });
	const into = ed.doc.descendants(screen.id).find((n) => n.kitPart === "content")?.id ?? screen.id;
	for (const [id, text] of parts) putPiece(ed, tx, id, { at, parent: into, text });
	return screen;
}

const wirePhone = (ed: Editor, tx: Transaction, name: string, at: Point, parts: Parts) => wireScreen(ed, tx, "phone-status", name, at, parts);

type Step = [key: string, piece: string, x: number, y: number, text: string];
type Way = [from: string, to: string, label?: string, dashed?: boolean];

/** A template that is only steps and the ways between them. */
const flow = (id: string, name: string, about: string, steps: Step[], ways: Way[]): FlowTemplate => ({
	id,
	name,
	about,
	group: "flows",
	draw(ed, tx, at) {
		const made = new Map(steps.map(([key, piece, x, y, text]) => [key, putPiece(ed, tx, piece, { at: { x: at.x + x, y: at.y + y }, text }).id]));
		for (const [from, to, label, dashed] of ways) connect(ed, tx, made.get(from) as string, made.get(to) as string, { label, dashed });
		return [...made.values()];
	},
});

export const FLOW_TEMPLATES: FlowTemplate[] = [
	flow("user-flow", "User flow", "Start, steps, a choice and two ways on", [
		["start", "start", 0, 120, "Opens the app"],
		["step", "step", 220, 108, "Signs in"],
		["choice", "choice", 480, 84, "First visit?"],
		["yes", "step", 760, 0, "Welcome tour"],
		["no", "step", 760, 216, "Home"],
		["end", "start", 1020, 228, "Done"],
	], [["start", "step"], ["step", "choice"], ["choice", "yes", "Yes"], ["choice", "no", "No"], ["yes", "no", undefined, true], ["no", "end"]]),
	flow("sign-up", "Sign up", "An account, a check by email, and a second try", [
		["start", "start", 0, 144, "Taps Sign up"],
		["form", "page", 220, 104, "Email and password"],
		["valid", "choice", 500, 108, "All valid?"],
		["error", "dialog", 490, 330, "Show what to fix"],
		["mail", "step", 780, 132, "Gets an email"],
		["code", "page", 1040, 104, "Enter the code"],
		["right", "choice", 1320, 108, "Right code?"],
		["again", "step", 1320, 342, "Send a new code"],
		["home", "start", 1600, 144, "Home"],
	], [["start", "form"], ["form", "valid"], ["valid", "mail", "Yes"], ["valid", "error", "No"], ["error", "form", undefined, true], ["mail", "code"], ["code", "right"], ["right", "home", "Yes"], ["right", "again", "No"], ["again", "code", undefined, true]]),
	flow("checkout", "Checkout", "From the basket to paid, and when a card is declined", [
		["start", "start", 0, 144, "Opens the basket"],
		["in", "choice", 220, 108, "Signed in?"],
		["login", "page", 210, 330, "Sign in or guest"],
		["ship", "page", 500, 104, "Delivery"],
		["pay", "page", 780, 104, "Payment"],
		["ok", "choice", 1060, 108, "Card accepted?"],
		["no", "dialog", 1050, 330, "Try another card"],
		["done", "page", 1340, 104, "Order confirmed"],
		["end", "start", 1620, 144, "Gets a receipt"],
	], [["start", "in"], ["in", "ship", "Yes"], ["in", "login", "No"], ["login", "ship"], ["ship", "pay"], ["pay", "ok"], ["ok", "done", "Yes"], ["ok", "no", "No"], ["no", "pay", undefined, true], ["done", "end"]]),
	flow("reset", "Reset a password", "A link by email, and one that ran out", [
		["start", "start", 0, 144, "Forgot password"],
		["mail", "page", 220, 104, "Enter email"],
		["link", "step", 500, 132, "Opens the link"],
		["fresh", "choice", 760, 108, "Still valid?"],
		["old", "dialog", 750, 330, "The link has run out"],
		["new", "page", 1040, 104, "New password"],
		["end", "start", 1320, 144, "Signed in"],
	], [["start", "mail"], ["mail", "link"], ["link", "fresh"], ["fresh", "new", "Yes"], ["fresh", "old", "No"], ["old", "mail", undefined, true], ["new", "end"]]),
	{
		id: "simple-wireframe",
		name: "Block screens",
		about: "An app in four screens, all blocks",
		group: "wireframes",
		draw(ed, tx, at) {
			const put = (i: number, name: string, parts: string[]) => wireScreen(ed, tx, "simple-phone", name, { x: at.x + i * 520, y: at.y }, parts.map((p) => [p]));
			const hello = put(0, "Hello", ["simple-block", "simple-title", "simple-text", "simple-people", "simple-button"]);
			const home = put(1, "Home", ["simple-search", "simple-strip", "simple-progress", "simple-row", "simple-row", "simple-tabs"]);
			const talk = put(2, "Talk", ["simple-people", "simple-chat", "simple-media", "simple-tabs"]);
			const settings = put(3, "Your week", ["simple-title", "simple-chart", "simple-sheet"]);
			const inside = (screen: DNode, name: string) => ed.doc.descendants(screen.id).find((n) => n.name === name)?.id ?? screen.id;
			connect(ed, tx, inside(hello, "Button"), home.id);
			connect(ed, tx, inside(home, "Row"), talk.id);
			connect(ed, tx, inside(talk, "Tab bar"), settings.id);
			return [hello.id, home.id, talk.id, settings.id];
		},
	},
	{
		id: "wireframe",
		name: "Phone app",
		about: "Three connected phone screens to change",
		group: "wireframes",
		draw(ed, tx, at) {
			const a = wirePhone(ed, tx, "List", at, [["navigation", "Places"], ["tabs"], ["list-row", "First place"], ["list-row", "Second place"], ["list-row", "Third place"]]);
			const b = wirePhone(ed, tx, "Details", { x: at.x + 550, y: at.y }, [["navigation", "Details"], ["image"], ["heading", "First place"], ["text"], ["button", "Continue"]]);
			const c = wirePhone(ed, tx, "Form", { x: at.x + 1100, y: at.y }, [["navigation", "Your details"], ["input", "Name"], ["input", "Email"], ["checkbox", "Send me a reminder"], ["button", "Confirm"]]);
			connect(ed, tx, a.id, b.id);
			connect(ed, tx, b.id, c.id);
			return [a.id, b.id, c.id];
		},
	},
	{
		id: "landing",
		name: "Web page",
		about: "A page's opening, features and pictures, in blocks",
		group: "wireframes",
		draw(ed, tx, at) {
			return [wireScreen(ed, tx, "simple-browser", "Landing page", at, [["simple-header"], ["simple-hero"], ["simple-columns"]], { width: 1440, height: 900 }).id];
		},
	},
	{
		id: "dashboard",
		name: "Dashboard",
		about: "A web app with numbers, a chart and a table",
		group: "wireframes",
		draw(ed, tx, at) {
			return [wireScreen(ed, tx, "browser", "Dashboard", at, [["navigation", "Overview"], ["tabs"], ["chart"], ["table"]], { width: 1280, height: 800 }).id];
		},
	},
	{
		id: "responsive",
		name: "Every size",
		about: "The same page on a phone, a tablet and a laptop",
		group: "wireframes",
		draw(ed, tx, at) {
			const parts: Parts = [["simple-title"], ["simple-block"], ["simple-text"], ["simple-button"]];
			return [
				wireScreen(ed, tx, "simple-phone", "Page, phone", at, parts).id,
				wireScreen(ed, tx, "simple-phone", "Page, tablet", { x: at.x + 510, y: at.y }, parts, { width: 768, height: 1024 }).id,
				wireScreen(ed, tx, "simple-browser", "Page, laptop", { x: at.x + 1398, y: at.y }, [["simple-header"], ["simple-hero"]], { width: 1440, height: 900 }).id,
			];
		},
	},
	{
		id: "handoff",
		name: "Annotated screen",
		about: "A screen with notes, a question and its sheet",
		group: "handoff",
		draw(ed, tx, at) {
			const s = wirePhone(ed, tx, "Sign in", at, [["navigation", "Sign in"], ["heading", "Welcome back"], ["input", "Email"], ["input", "Password"], ["button", "Sign in"]]);
			const kids = s.children;
			const side = at.x + 390 + 72;
			const note = putPiece(ed, tx, "numbered", { at: { x: side, y: at.y + 230 }, text: "Fill this in when we know the person's email.", for: kids[2] });
			const ask = putPiece(ed, tx, "question", { at: { x: side, y: at.y + 380 }, text: "What happens after three wrong tries?", for: kids[4] });
			connect(ed, tx, note.id, kids[2], { dashed: true, leader: true });
			connect(ed, tx, ask.id, kids[4], { dashed: true, leader: true });
			const sheet = putSheet(ed, tx, s.id, { status: "In review", state: "Returning guest", sections: { Notes: "The button stays off until both fields are filled in.", Questions: "", "What's changed": "", "Custom parts": "" } });
			return [s.id, note.id, ask.id, sheet.id];
		},
	},
	{
		id: "states",
		name: "Every state",
		about: "One screen full, empty, loading and with an error",
		group: "handoff",
		draw(ed, tx, at) {
			const row: [string, string, Parts][] = [
				["Bookings", "Full", [["navigation", "Bookings"], ["list-row", "Friday dinner"], ["list-row", "Sunday lunch"], ["list-row", "Team breakfast"], ["bottom-bar"]]],
				["Bookings, empty", "Empty", [["navigation", "Bookings"], ["image"], ["heading", "No bookings yet"], ["text", "Tables you book are listed here."], ["button", "Find a table"], ["bottom-bar"]]],
				["Bookings, loading", "Loading", [["navigation", "Bookings"], ["loading"], ["loading"], ["loading"], ["bottom-bar"]]],
				["Bookings, error", "Error", [["navigation", "Bookings"], ["alert", "We couldn't load your bookings."], ["button", "Try again"], ["bottom-bar"]]],
			];
			return row.flatMap(([name, state, parts], i) => {
				const s = wirePhone(ed, tx, name, { x: at.x + i * 480, y: at.y }, parts);
				return [s.id, putSheet(ed, tx, s.id, { state }).id];
			});
		},
	},
	{
		id: "handoff-set",
		name: "Flow with sheets",
		about: "Four connected screens, each with its sheet",
		group: "handoff",
		draw(ed, tx, at) {
			const row: [string, string, string, string, Parts, Record<string, string>][] = [
				["Find a table", "Returning diner", "Approved", "BOOK-12", [["navigation", "Find a table"], ["image"], ["input", "People"], ["input", "Day"], ["button", "See times"]], { Notes: "Fill in the last party size and day.", "What's changed": "The picture is shorter, so the button shows on small phones." }],
				["Pick a time", "Some times full", "In review", "BOOK-13", [["navigation", "Pick a time"], ["tabs"], ["list-row", "18:30"], ["list-row", "19:00"], ["list-row", "20:15"]], { Notes: "Hide full times. If none are left, offer the waiting list.", Questions: "How long do we hold a table?" }],
				["Your details", "Table held", "In progress", "BOOK-14", [["navigation", "Your details"], ["input", "Name"], ["input", "Phone"], ["checkbox", "Remind me by text"], ["button", "Book"]], { Notes: "Phone opens the number keypad.", Questions: "Do we need a phone number for two people?" }],
				["Confirmed", "Booked", "In development", "BOOK-15", [["navigation", "Confirmed"], ["heading", "See you on Friday"], ["text", "We've sent the details to your email."], ["button", "Add to calendar"]], { Notes: "The calendar entry has the address too." }],
			];
			const made = row.map(([name, state, status, ticket, parts, words], i) => {
				const s = wirePhone(ed, tx, name, { x: at.x + i * 540, y: at.y }, parts);
				return { id: s.id, sheet: putSheet(ed, tx, s.id, { state, status, ticket, sections: { Notes: "", Questions: "", "What's changed": "", "Custom parts": "", ...words } }).id };
			});
			made.slice(1).forEach((m, i) => connect(ed, tx, made[i].id, m.id));
			return made.flatMap((m) => [m.id, m.sheet]);
		},
	},
];

/** Draws a template to the right of what is on the page, selects it and shows it. */
export function addTemplate(ed: Editor, id: string): void {
	const t = FLOW_TEMPLATES.find((x) => x.id === id);
	if (!t) return;
	const right = ed.page.children.reduce((m, c) => {
		const b = ed.doc.worldBounds(c);
		return Math.max(m, b.x + b.width);
	}, -Infinity);
	ed.transact(`Add the ${t.name.toLowerCase()} template`, (tx) => {
		ed.selection = t.draw(ed, tx, { x: Number.isFinite(right) ? Math.round(right + 160) : 0, y: 0 });
	});
	ed.zoomToSelection();
	ed.select([]);
}
