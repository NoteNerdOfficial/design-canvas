/** Screen sizes to design at, in CSS pixels: the ones most phones, tablets and windows have. */

export type DeviceKind = "phone" | "tablet" | "desktop";

export interface Device {
	id: string;
	name: string;
	kind: DeviceKind;
	width: number;
	height: number;
}

const d = (kind: DeviceKind, id: string, name: string, width: number, height: number): Device => ({ id, name, kind, width, height });

export const DEVICES: Device[] = [
	d("phone", "phone", "Common phone", 390, 844),
	d("phone", "iphone-se", "iPhone SE", 375, 667),
	d("phone", "iphone-16", "iPhone 15 and 16", 393, 852),
	d("phone", "iphone-17", "iPhone 16 Pro and 17", 402, 874),
	d("phone", "iphone-pro-max", "iPhone Pro Max", 440, 956),
	d("phone", "android-small", "Android, small", 360, 800),
	d("phone", "android", "Android, large", 412, 915),
	d("tablet", "tablet", "Common tablet", 768, 1024),
	d("tablet", "ipad-mini", "iPad mini", 744, 1133),
	d("tablet", "ipad", "iPad", 820, 1180),
	d("tablet", "ipad-pro", "iPad Pro 13″", 1024, 1366),
	d("tablet", "android-tablet", "Android tablet", 800, 1280),
	d("desktop", "desktop", "Common laptop", 1280, 800),
	d("desktop", "desktop-small", "Small window", 1024, 768),
	d("desktop", "laptop", "Laptop", 1440, 900),
	d("desktop", "laptop-wide", "Laptop, wide", 1536, 864),
	d("desktop", "monitor", "Full HD monitor", 1920, 1080),
];

export const DEVICE_KINDS: { kind: DeviceKind; label: string }[] = [
	{ kind: "phone", label: "Phone" },
	{ kind: "tablet", label: "Tablet" },
	{ kind: "desktop", label: "Desktop" },
];

/** The size a screen has, either way up, if it is one of these. */
export function deviceOf(width: number, height: number): Device | null {
	const is = (a: number, b: number) => Math.abs(a - b) < 0.5;
	return DEVICES.find((x) => is(x.width, width) && is(x.height, height)) ?? DEVICES.find((x) => is(x.width, height) && is(x.height, width)) ?? null;
}

/** What a screen this big is called: by what it is, or else by its width. */
export function breakpointFor(width: number, height: number): string {
	const kind = deviceOf(width, height)?.kind ?? (width < 600 ? "phone" : width < 1024 ? "tablet" : "desktop");
	return DEVICE_KINDS.find((k) => k.kind === kind)?.label ?? "";
}
