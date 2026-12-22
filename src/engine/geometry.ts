export interface Point {
	x: number;
	y: number;
}

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Affine matrix [a, b, c, d, e, f], as in DOMMatrix / canvas setTransform. */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
	return [
		m[0] * n[0] + m[2] * n[1],
		m[1] * n[0] + m[3] * n[1],
		m[0] * n[2] + m[2] * n[3],
		m[1] * n[2] + m[3] * n[3],
		m[0] * n[4] + m[2] * n[5] + m[4],
		m[1] * n[4] + m[3] * n[5] + m[5],
	];
}

export function invert(m: Matrix): Matrix {
	const det = m[0] * m[3] - m[1] * m[2];
	if (Math.abs(det) < 1e-12) return [...IDENTITY];
	const id = 1 / det;
	return [
		m[3] * id,
		-m[1] * id,
		-m[2] * id,
		m[0] * id,
		(m[2] * m[5] - m[3] * m[4]) * id,
		(m[1] * m[4] - m[0] * m[5]) * id,
	];
}

export function apply(m: Matrix, p: Point): Point {
	return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** Applies only the linear part (for vectors such as deltas). */
export function applyVector(m: Matrix, v: Point): Point {
	return { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
}

export function translateRotate(x: number, y: number, deg: number): Matrix {
	if (deg === 0) return [1, 0, 0, 1, x, y];
	const r = (deg * Math.PI) / 180;
	const cos = Math.cos(r);
	const sin = Math.sin(r);
	return [cos, sin, -sin, cos, x, y];
}

/** Rotation in degrees of a matrix without skew or scale. */
export function matrixRotation(m: Matrix): number {
	return normalizeAngle((Math.atan2(m[1], m[0]) * 180) / Math.PI);
}

export function normalizeAngle(deg: number): number {
	let a = deg % 360;
	if (a > 180) a -= 360;
	if (a <= -180) a += 360;
	return Math.abs(a) < 1e-9 ? 0 : a;
}

export function isAxisAligned(m: Matrix): boolean {
	return Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && m[0] > 0 && m[3] > 0;
}

export function rectCorners(r: Rect): Point[] {
	return [
		{ x: r.x, y: r.y },
		{ x: r.x + r.width, y: r.y },
		{ x: r.x + r.width, y: r.y + r.height },
		{ x: r.x, y: r.y + r.height },
	];
}

export function boundsOfPoints(points: Point[]): Rect {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of points) {
		if (p.x < minX) minX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.x > maxX) maxX = p.x;
		if (p.y > maxY) maxY = p.y;
	}
	if (minX === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
	return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionRects(rects: Rect[]): Rect | null {
	if (rects.length === 0) return null;
	return boundsOfPoints(rects.flatMap(rectCorners));
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
	return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

export function rectContainsRect(outer: Rect, inner: Rect): boolean {
	return (
		inner.x >= outer.x &&
		inner.y >= outer.y &&
		inner.x + inner.width <= outer.x + outer.width &&
		inner.y + inner.height <= outer.y + outer.height
	);
}

export function rectFromPoints(a: Point, b: Point): Rect {
	return {
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		width: Math.abs(a.x - b.x),
		height: Math.abs(a.y - b.y),
	};
}

export function round(v: number, step = 1): number {
	return Math.round(v / step) * step;
}

/** Rounds to 2 decimals for display and storage of computed values. */
export function tidy(v: number): number {
	return Math.round(v * 100) / 100;
}
