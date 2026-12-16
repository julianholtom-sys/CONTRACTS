import { extractTextItems } from "./detectFields.js";

/** The parts one insurance submission has to cover, whether they arrive in one file or several. */
export const INSURANCE_PARTS = [
  ["el", "Employers’ Liability", /employers?'?\s+liabilit/i],
  ["pl", "Public Liability", /public\s+liabilit/i],
  ["pi", "Professional Indemnity", /professional\s+indemnity/i],
  ["premium", "Premium receipt", /premium\s+(receipt|paid)|receipt\s+(of|for)\s+premium/i],
];

const emptyParts = () => Object.fromEntries(INSURANCE_PARTS.map(([key]) => [key, false]));

/** Which insurance parts a piece of text actually names. */
export function classifyInsuranceText(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  if (flat.length < 40) return { readable: false, parts: emptyParts() };
  return {
    readable: true,
    parts: Object.fromEntries(INSURANCE_PARTS.map(([key, , pattern]) => [key, pattern.test(flat)])),
  };
}

export async function readInsurancePdf(bytes) {
  try {
    const pages = await extractTextItems(bytes);
    const text = pages.map((page) => page.items.map((item) => item.str).join(" ")).join("\n");
    return classifyInsuranceText(text);
  } catch {
    return classifyInsuranceText("");
  }
}

const joinList = (items) =>
  items.length <= 1 ? items[0] || "" : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

export function partsFound(reading) {
  if (!reading?.readable) return [];
  return INSURANCE_PARTS.filter(([key]) => reading.parts?.[key]).map(([, label]) => label);
}

/** What the files already cover, and the parts still to come. */
export function insuranceStatement(readings) {
  const list = (readings || []).filter(Boolean);
  const included = [];
  const missing = [];
  for (const [key, label] of INSURANCE_PARTS) {
    if (list.some((reading) => reading.parts?.[key])) included.push(label);
    else missing.push(key === "premium" ? "a premium receipt" : label);
  }
  if (!list.length) return { included, missing, complete: false, line: "" };
  const unread = list.filter((reading) => !reading.readable).length;
  const includedText = included.length
    ? `Included: ${joinList(included)}.`
    : "Nothing in these files was recognised as an insurance part.";
  const missingText = missing.length ? `Still needed: ${joinList(missing)}.` : "Nothing else is required.";
  const unreadText = unread
    ? `${unread === 1 ? "One file" : `${unread} files`} had no text the app could read.`
    : "";
  return {
    included,
    missing,
    complete: missing.length === 0,
    line: [includedText, missingText, unreadText].filter(Boolean).join(" "),
  };
}

export function fileFinding(reading) {
  if (!reading?.readable) return "No text could be read";
  const found = partsFound(reading);
  return found.length ? found.join(", ") : "No insurance part recognised";
}
