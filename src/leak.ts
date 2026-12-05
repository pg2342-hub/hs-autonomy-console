/**
 * The ruling's own text holds CBP's answer, so the operator only ever sees the product name,
 * the physical description and the origin. This module rejects any case whose description
 * still carries classification language or a tariff number.
 */
const NUMBER = /\b\d{4}(\.\d{2}){1,3}\b|\b\d{8,10}\b/;
const WORDS = /\b(htsus?|hts|tariff|heading|subheading|classif\w*|chapter\s+\d+|gri\b|general rules? of interpretation|explanatory notes?|duty rate|ruling)\b/i;

export function leakReason(text: string, expert: string): string | null {
  if (NUMBER.test(text)) return "contains a tariff-style number";
  const m = text.match(WORDS);
  if (m) return `contains classification language ("${m[0]}")`;
  const digits = expert.replace(/\D/g, "");
  if (text.replace(/\D/g, "").includes(digits.slice(0, 6))) return "contains the expert code digits";
  return null;
}
