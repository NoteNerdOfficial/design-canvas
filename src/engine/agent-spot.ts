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
