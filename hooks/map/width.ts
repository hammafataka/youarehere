/** Text measured in terminal cells. */

const isWide = (c: number) =>
  (c >= 0x1100 && c <= 0x115f) ||
  (c >= 0x2e80 && c <= 0xa4cf) ||
  (c >= 0xac00 && c <= 0xd7a3) ||
  (c >= 0xf900 && c <= 0xfaff) ||
  (c >= 0xfe30 && c <= 0xfe6f) ||
  (c >= 0xff00 && c <= 0xff60) ||
  (c >= 0xffe0 && c <= 0xffe6) ||
  (c >= 0x1f300 && c <= 0x1faff) ||
  (c >= 0x20000 && c <= 0x3fffd)

const cell = (char: string) =>
  /^[\p{Mn}\p{Me}\p{Cf}]$/u.test(char) ? 0 : isWide(char.codePointAt(0) ?? 0) ? 2 : 1

export const cells = (text: string): number => {
  let sum = 0
  for (const char of text) sum += cell(char)

  return sum
}

/** Cuts to `max` cells, an ellipsis at the cut. */
export const cut = (text: string, max: number): string => {
  if (cells(text) <= max) return text
  let out = ''
  let used = 0
  for (const char of text) {
    if (used + cell(char) > max - 1) break
    out += char
    used += cell(char)
  }

  return max < 1 ? '' : `${out}…`
}

export const pad = (text: string, width: number): string =>
  text + ' '.repeat(Math.max(0, width - cells(text)))
