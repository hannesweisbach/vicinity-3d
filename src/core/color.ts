/** Colours as `ModelDoc` stores them: `#rrggbb` in sRGB, from three numbers between 0 and 1. */
export function srgbToHex(channels: readonly number[]): string {
	const digits = [0, 1, 2].map((i) => Math.round(Math.min(1, Math.max(0, channels[i] ?? 0)) * 255));
	return `#${digits.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

/** The same for linear light, which glTF uses. */
export function linearToHex(channels: readonly number[]): string {
	return srgbToHex(channels.map((value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)));
}
