/** Whether a released version is later than the installed one. Anything that isn't plain numbers, such as a test version, never is. */
export function isNewer(released: string, installed: string): boolean {
	const parts = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : null);
	const a = parts(released);
	const b = parts(installed);
	if (!a || !b) return false;
	const i = a.findIndex((n, k) => n !== b[k]);
	return i >= 0 && a[i] > b[i];
}
