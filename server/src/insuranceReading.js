import { extractTextItems } from "./detectFields.js";

/** The parts one insurance submission has to cover, whether they arrive in one file or several. */
export const INSURANCE_PARTS = [
  ["el", "Employers’ Liability", /employers?'?\s+liabilit/i],
  ["pl", "Public Liability", /public(?:\s+and\s+products)?\s+liabilit/i],
  ["pi", "Professional Indemnity", /professional\s+indemnity/i],
  ["premium", "Premium receipt", /premium\s+(receipt|paid)|receipt\s+(of|for)\s+premium/i],
];

const MONTHS = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const emptyParts = () => Object.fromEntries(INSURANCE_PARTS.map(([key]) => [key, false]));

const blankPolicy = () => ({
  insurer: "",
  policyNumber: "",
  cover: null,
  expiresOn: "",
  continuous: false,
  startedOn: "",
});

/** Which insurance parts a piece of text actually names. */
export function classifyInsuranceText(text) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  if (flat.length < 40) return { readable: false, parts: emptyParts() };
  return {
    readable: true,
    parts: Object.fromEntries(INSURANCE_PARTS.map(([key, , pattern]) => [key, pattern.test(flat)])),
  };
}

/** One visual line from the PDF, so a limit stays with its label. */
export function linesFromPages(pages) {
  const lines = [];
  for (const page of pages || []) {
    const items = [...(page.items || [])].sort((a, b) => b.y - a.y || a.x - b.x);
    let row = [];
    let y = null;
    for (const item of items) {
      if (y != null && Math.abs(item.y - y) > 3) {
        lines.push(row.sort((a, b) => a.x - b.x).map((part) => part.str).join(" ").replace(/\s+/g, " ").trim());
        row = [];
      }
      y = item.y;
      row.push(item);
    }
    if (row.length) {
      lines.push(row.sort((a, b) => a.x - b.x).map((part) => part.str).join(" ").replace(/\s+/g, " ").trim());
    }
  }
  return lines.filter(Boolean);
}

function isoDate(value) {
  const text = String(value || "").replace(/(\d)(st|nd|rd|th)\b/gi, "$1").trim();
  const words = text.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (words) {
    const month = MONTHS[words[2].toLowerCase()];
    if (!month) return "";
    return `${words[3]}-${String(month).padStart(2, "0")}-${words[1].padStart(2, "0")}`;
  }
  const numeric = text.match(/(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})/);
  if (!numeric) return "";
  return `${numeric[3]}-${numeric[2].padStart(2, "0")}-${numeric[1].padStart(2, "0")}`;
}

function parsePeriod(text) {
  const continuous = text.match(
    /continuous cover from\s+([0-9]{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+[0-9]{4}|\d{1,2}[/. -]\d{1,2}[/. -]\d{4})\s*,?\s*until the policy is cancelled/i
  );
  if (continuous) return { continuous: true, startedOn: isoDate(continuous[1]), expiresOn: "" };
  const range = text.match(
    /(?:period of insurance|from)\s*:?\s*([0-9]{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+[0-9]{4}|\d{1,2}[/. -]\d{1,2}[/. -]\d{4})\s*(?:to|until|–|-)\s*([0-9]{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+[0-9]{4}|\d{1,2}[/. -]\d{1,2}[/. -]\d{4})/i
  );
  if (!range || /cancelled/i.test(range[2])) return { continuous: false, startedOn: "", expiresOn: "" };
  return { continuous: false, startedOn: isoDate(range[1]), expiresOn: isoDate(range[2]) };
}

function parseBlock(text) {
  const policy = text.match(
    /policy(?:\s+number)?\s*:\s*([A-Z0-9][A-Z0-9/-]{1,20}(?:\s+[A-Z0-9/-]{1,20}){0,4}(?:\s*\(\d{1,3}\))?)/i
  );
  const insurer = text.match(
    /insurer\s*:\s*(.+?)(?=\s+(?:period|policy|limit|excess|geographical|signed|employers|what)\b|$)/i
  );
  const cover = text.match(/(?:employers'?\s+liability\s+limit|limit of indemnity)\s*:\s*£\s*([\d,]{4,})/i);
  const amount = cover ? Number(cover[1].replace(/,/g, "")) : null;
  return {
    ...blankPolicy(),
    insurer: insurer ? insurer[1].trim().replace(/\s+/g, " ") : "",
    policyNumber: policy ? policy[1].replace(/\s+/g, " ").trim() : "",
    cover: Number.isFinite(amount) && amount >= 100000 ? amount : null,
    ...parsePeriod(text),
  };
}

function certificateKey(line) {
  if (/certificate of employers/i.test(line)) return "el";
  if (/certificate of public/i.test(line)) return "pl";
  if (/certificate of professional/i.test(line)) return "pi";
  return "";
}

function scheduleKey(line) {
  const text = line.trim();
  if (text.length > 80 || /special limits|endorsement|mandatory|named employer/i.test(text)) return "";
  if (/^employers'?\s+liability\b/i.test(text)) return "el";
  if (/^public(?:\s+and\s+products)?\s+liability\b/i.test(text)) return "pl";
  if (/^professional indemnity\b/i.test(text)) return "pi";
  return "";
}

function takeBlock(lines, index) {
  const chunk = [];
  for (let n = index + 1; n < lines.length && n < index + 16; n += 1) {
    if (certificateKey(lines[n]) || scheduleKey(lines[n])) break;
    chunk.push(lines[n]);
  }
  return chunk.join(" ");
}

function fillGaps(target, extra) {
  if (!extra) return;
  if (!target.insurer && extra.insurer) target.insurer = extra.insurer;
  if (!target.policyNumber && extra.policyNumber) target.policyNumber = extra.policyNumber;
  if (target.cover == null && extra.cover != null) target.cover = extra.cover;
  if (!target.expiresOn && extra.expiresOn) target.expiresOn = extra.expiresOn;
  if (!target.startedOn && extra.startedOn) target.startedOn = extra.startedOn;
  if (extra.continuous) target.continuous = true;
}

/** Insurer, policy number, cover and period for each policy the file actually sets out. */
export function extractInsuranceDetails(lines) {
  const list = lines || [];
  const policies = {};
  const remember = (key, block) => {
    if (!key || !block) return;
    policies[key] = policies[key] || blankPolicy();
    fillGaps(policies[key], block);
  };
  list.forEach((line, index) => remember(certificateKey(line), parseBlock(takeBlock(list, index))));
  list.forEach((line, index) => {
    const key = scheduleKey(line);
    if (!key || policies[key]?.cover != null) return;
    remember(key, parseBlock(takeBlock(list, index)));
  });
  const flat = list.join(" ");
  const payeLine = flat.match(/HMRC ERN[\s\S]{0,500}?(\d{3})([A-Z][A-Z0-9]{4,10})\s+£/i);
  const payeSlashed = flat.match(/\b(\d{3}\/[A-Z][A-Z0-9]{1,10})\b/);
  const payeReference = payeSlashed?.[1] || (payeLine ? `${payeLine[1]}/${payeLine[2]}` : "");
  return {
    policies,
    payeReference: /^\d{3}\/[A-Z0-9]{1,10}$/.test(payeReference) ? payeReference : "",
  };
}

export async function readInsurancePdf(bytes) {
  try {
    const pages = await extractTextItems(bytes);
    const lines = linesFromPages(pages);
    const classified = classifyInsuranceText(lines.join("\n"));
    return { ...classified, ...extractInsuranceDetails(lines) };
  } catch {
    return { ...classifyInsuranceText(""), policies: {}, payeReference: "" };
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

/** The first useful value of each figure across the uploaded insurance files. */
export function mergeInsuranceReadings(readings) {
  const policies = {};
  let payeReference = "";
  for (const reading of readings || []) {
    if (!payeReference && reading?.payeReference) payeReference = reading.payeReference;
    for (const [key, policy] of Object.entries(reading?.policies || {})) {
      policies[key] = policies[key] || blankPolicy();
      fillGaps(policies[key], policy);
    }
  }
  return { policies, payeReference };
}
