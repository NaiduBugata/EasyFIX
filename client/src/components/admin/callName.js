/** The part of a name used in a greeting: the first full name, or the last one when the first is too long. Initials are skipped. */
export function callName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter((x) => x.replace(/\./g, "").length > 2);
  if (!parts.length) return String(name || "").trim();
  const last = parts[parts.length - 1];
  return parts[0].length > 14 && last.length < parts[0].length ? last : parts[0];
}
