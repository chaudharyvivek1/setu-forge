/**
 * Integer literal spelling for the text targets (JS, TypeScript, Python).
 *
 * Setu's grammar allows a decimal integer with leading zeros (`007`). JavaScript and Python
 * do not: `007` is a legacy octal literal, which is a syntax error in a strict-mode module,
 * and Python rejects it outright. Every target therefore emits the canonical spelling of the
 * value rather than the source text: leading zeros are dropped from a decimal literal, and
 * the `0x` / `0b` / `0o` prefixes (which all three targets accept) are left alone.
 */
export function canonicalIntLiteral(text: string): string {
  const t = text.replace(/_/g, "");
  if (t.length < 2) return text;
  if (t.startsWith("0x") || t.startsWith("0X") || t.startsWith("0b") || t.startsWith("0B")) return text;
  if (t.startsWith("0o") || t.startsWith("0O")) return text;
  // A decimal literal: drop the leading zeros (keeping one digit).
  const stripped = t.replace(/^0+(?=\d)/, "");
  return stripped === t ? text : stripped;
}
