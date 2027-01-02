/** Colours as `ModelDoc` stores them: `#rrggbb` in sRGB, from three numbers between 0 and 1. */
export function srgbToHex(channels: readonly number[]): string {
	const digits = [0, 1, 2].map((i) => Math.round(Math.min(1, Math.max(0, channels[i] ?? 0)) * 255));
	return `#${digits.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}
