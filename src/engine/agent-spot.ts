import type { Point, Rect } from "./geometry";

/** How far in from the corner of its work an agent's character stands, and the room it needs at the edges of the view for itself and the toolbar, on screen. */
const IN = 24;
const ROOM = { left: 24, top: 24, right: 60, bottom: 140 };

/**
 * Where on the canvas an agent's character stands for the layers it works on:
 * by their top-left corner. When only another part of them is in view it
 * stands there instead, unless it is on them already. It never leaves its
 * work to stay in view: that is the user's to move.
 */
export function agentSpot(work: Rect, view: Rect, zoom: number, now: Point | null): Point {
	const inset = (size: number) => Math.min(IN / zoom, size / 2);
	const corner = { x: work.x + inset(work.width), y: work.y + inset(work.height) };
	const free = { left: view.x + ROOM.left / zoom, top: view.y + ROOM.top / zoom, right: view.x + view.width - ROOM.right / zoom, bottom: view.y + view.height - ROOM.bottom / zoom };
	const seen = work.x < free.right && work.x + work.width > free.left && work.y < free.bottom && work.y + work.height > free.top;
	const inView = (p: Point) => p.x >= free.left && p.x <= free.right && p.y >= free.top && p.y <= free.bottom;
	if (!seen || inView(corner)) return corner;
	if (now && now.x >= work.x && now.x <= work.x + work.width && now.y >= work.y && now.y <= work.y + work.height) return now;
	return { x: Math.min(free.right, Math.max(free.left, corner.x)), y: Math.min(free.bottom, Math.max(free.top, corner.y)) };
}

/** What a character takes up from the point it stands at, on screen: less of it than this in view counts as out of sight. */
const BODY = 60;
/** What markers keep clear of at the edges of the view, on screen: the modes above, the toolbar below. */
const EDGE = { left: 12, top: 60, right: 12, bottom: 84 };

/**
 * Where a marker for a character out of sight goes, by its middle: at the
 * edge of the view in the character's direction, given as an angle in
 * degrees. None while the character is in view. All on screen.
 */
export function awaySpot(view: Rect, at: Point, size: { width: number; height: number }): (Point & { angle: number }) | null {
	if (at.x < view.x + view.width && at.x + BODY > view.x && at.y < view.y + view.height && at.y + BODY > view.y) return null;
	const left = view.x + EDGE.left + size.width / 2;
	const top = view.y + EDGE.top + size.height / 2;
	const halfWidth = Math.max(0, view.x + view.width - EDGE.right - size.width / 2 - left) / 2;
	const halfHeight = Math.max(0, view.y + view.height - EDGE.bottom - size.height / 2 - top) / 2;
	const middle = { x: left + halfWidth, y: top + halfHeight };
	const [dx, dy] = [at.x - middle.x, at.y - middle.y];
	const k = Math.min(1, dx ? halfWidth / Math.abs(dx) : 1, dy ? halfHeight / Math.abs(dy) : 1);
	return { x: middle.x + dx * k, y: middle.y + dy * k, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
}
