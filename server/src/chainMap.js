import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { embedLogoImage, resolveBrandPack } from "./bake.js";
import { contractReference, ukDate } from "./coverStamp.js";
import { db } from "./db.js";
import { localDay } from "./ddChecks.js";
import { contractPartyDetails } from "./documentFields.js";
import {
  BODY_BOTTOM,
  BODY_TOP,
  CONTENT_W,
  MARGIN,
  PAGE,
  brokerLegalName,
  drawFrame,
  packText,
  packTheme,
  wordmarkParts,
  wrapText,
} from "./packLayout.js";
import { recordForEnvelopeParty } from "./savedSignatures.js";

const parse = (json, fallback) => {
  try {
    return json ? JSON.parse(json) ?? fallback : fallback;
  } catch {
    return fallback;
  }
};

const text = (value) => String(value ?? "").trim();

function centre(page, value, x, width, y, size, font, color) {
  const line = packText(value);
  page.drawText(line, {
    x: x + (width - font.widthOfTextAtSize(line, size)) / 2,
    y,
    size,
    font,
    color,
  });
}

function arrow(page, x, fromY, toY, color) {
  page.drawLine({ start: { x, y: fromY }, end: { x, y: toY + 5 }, thickness: 1.2, color });
  page.drawLine({ start: { x: x - 3.4, y: toY + 8 }, end: { x, y: toY + 4.2 }, thickness: 1.2, color });
  page.drawLine({ start: { x: x + 3.4, y: toY + 8 }, end: { x, y: toY + 4.2 }, thickness: 1.2, color });
}

function boxHeight(titleLines, detailLines) {
  return 16 + titleLines.length * 12 + detailLines.length * 10;
}

function drawBox(page, { x, y, w, h, titleLines, detailLines, theme, font, bold, fill }) {
  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    color: fill || theme.tint,
    borderColor: theme.accent,
    borderWidth: 0.9,
  });
  const block = titleLines.length * 12 + detailLines.length * 10;
  let cursor = y + (h + block) / 2 - 10;
  for (const line of titleLines) {
    centre(page, line, x + 6, w - 12, cursor, 9, bold, theme.ink);
    cursor -= 12;
  }
  for (const line of detailLines) {
    centre(page, line, x + 6, w - 12, cursor, 7.5, font, theme.muted);
    cursor -= 10;
  }
}

function chainFacts(envelope) {
  const saved = parse(envelope.pack_json, {});
  const values = saved.values || {};
  const counts = saved.counts || {};
  const parties = contractPartyDetails(envelope.id);
  const byRole = Object.fromEntries(parties.map((party) => [party.role_key, party]));
  const contractor = byRole.supplier || null;
  const record = contractor ? recordForEnvelopeParty(envelope, contractor) : null;
  const higher = envelope.contract_type === "three_higher" || envelope.contract_type === "four";
  const count = Math.max(0, Number(counts["contractor.chain_entities"] ?? 0));
  const entities = [];
  for (let index = 0; index < count; index += 1) {
    const name = text(values[`contractor.chain_entities[${index}].legal_name`]);
    if (!name) continue;
    entities.push({
      name,
      number: text(values[`contractor.chain_entities[${index}].company_number`]),
      office: text(values[`contractor.chain_entities[${index}].registered_office`]),
      directors: text(values[`contractor.chain_entities[${index}].directors`]),
      vat: text(values[`contractor.chain_entities[${index}].vat_number`]),
      ern: text(values[`contractor.chain_entities[${index}].ern`]),
      paye: text(values[`contractor.chain_entities[${index}].paye_ref`]),
      function: text(values[`partc.chain[${index}].function`]),
    });
  }
  return {
    higher,
    reference: contractReference(envelope, "DD"),
    client: text(byRole.company?.company_name) || "Client",
    contractor: text(contractor?.company_name) || "Contractor",
    contractorNumber: text(contractor?.company_number || record?.company_number),
    supplier: envelope.party_shape === "four" ? text(byRole.spv?.company_name) || "Supplier" : "",
    payer: text(values["contractor.payers"]) || text(contractor?.company_name) || "Contractor",
    employer:
      text(values["contractor.employing_entities"]) ||
      (envelope.party_shape === "four" ? text(byRole.spv?.company_name) : text(contractor?.company_name)) ||
      "Contractor",
    ern: text(values["contractor.ern"]) || text(record?.paye_reference),
    entities,
  };
}

function entityRow(entityId) {
  return db
    .prepare("SELECT id, display_name, legal_name, company_number, registered_office, brand_json FROM entities WHERE id = ?")
    .get(entityId);
}

function contractorChainFacts(party) {
  const name = text(party.company_name) || "Contractor";
  return {
    higher: Boolean(text(party.paye_reference)),
    reference: text(party.company_number) || name,
    client: "Named on each contract",
    contractor: name,
    contractorNumber: text(party.company_number),
    supplier: "",
    payer: name,
    employer: name,
    ern: text(party.paye_reference),
    entities: [],
  };
}

/** The clause 6.2 chain map for this contract, drawn in the broker's pack style. */
export async function buildChainMapPdf(envelopeId, { framed = true } = {}) {
  const envelope = db.prepare("SELECT * FROM envelopes WHERE id = ?").get(envelopeId);
  if (!envelope) throw new Error("Contract not found");
  return renderChainMap(entityRow(envelope.entity_id), chainFacts(envelope), { framed });
}

/** The same chain map for a contractor record, before a client is named on a contract. */
export async function buildContractorChainMapPdf(partyId, { framed = true } = {}) {
  const party = db.prepare("SELECT * FROM directory_parties WHERE id = ?").get(partyId);
  if (!party || party.kind !== "contractor") throw new Error("Contractor not found");
  if (!party.entity_id) throw new Error("This contractor is not assigned to a broker");
  return renderChainMap(entityRow(party.entity_id), contractorChainFacts(party), { framed });
}

async function renderChainMap(entity, facts, { framed = true } = {}) {
  const theme = packTheme(entity);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let logo = null;
  const brand = resolveBrandPack(entity?.id);
  if (brand.logo) {
    try {
      logo = await embedLogoImage(doc, brand.logo);
    } catch {
      logo = null;
    }
  }
  const brokerName = entity?.display_name || "Broker";
  const wordmark = wordmarkParts(brokerName);
  const footer = `Chain map  ·  ${facts.reference}`;
  let pageNumber = 0;
  let page = null;
  let y = BODY_TOP;

  const newPage = () => {
    pageNumber += 1;
    page = doc.addPage([PAGE.w, PAGE.h]);
    if (framed) drawFrame(page, { pageNumber, theme, font, bold, logo, wordmark, footer });
    y = BODY_TOP;
  };
  const ensure = (height) => {
    if (!page || y - height < BODY_BOTTOM) newPage();
  };

  newPage();
  page.drawText("CHAIN MAP", { x: MARGIN, y: y - 13, size: 13, font: bold, color: theme.accent });
  y -= 28;
  page.drawText(packText("Payroll chain for the Terms of Business"), { x: MARGIN, y, size: 9, font, color: theme.ink });
  y -= 16;
  const intro = wrapText(
    "Every company used to supply, employ, pay or process payroll for the Workers. A Chain Entity is used only when it is named here and approved.",
    font,
    8.5,
    CONTENT_W
  );
  for (const line of intro) {
    page.drawText(line, { x: MARGIN, y, size: 8.5, font, color: theme.muted });
    y -= 11.5;
  }
  y -= 10;

  const spineW = 280;
  const spineX = MARGIN + (CONTENT_W - spineW) / 2;
  const mid = spineX + spineW / 2;
  const steps = [
    { title: facts.client, lines: ["Client", "Provides the payroll funding"] },
    { title: brokerName, lines: ["Broker", "Manages and monitors compliance", "Not the employer or the payer"] },
    {
      title: facts.contractor,
      lines: ["Contractor", facts.contractorNumber ? `Company number ${facts.contractorNumber}` : "Primary counterparty"],
    },
  ];
  if (facts.supplier) steps.push({ title: facts.supplier, lines: ["Supplier", "Named on this 4-way contract"] });

  const drawStep = (title, lines) => {
    const titleLines = wrapText(title, bold, 9, spineW - 16);
    const detailLines = lines.flatMap((line) => wrapText(line, font, 7.5, spineW - 16));
    const h = boxHeight(titleLines, detailLines);
    ensure(h + 18);
    y -= h;
    drawBox(page, { x: spineX, y, w: spineW, h, titleLines, detailLines, theme, font, bold });
    return h;
  };

  steps.forEach((step, index) => {
    drawStep(step.title, step.lines);
    if (index < steps.length - 1) {
      ensure(16);
      y -= 16;
      arrow(page, mid, y + 16, y, theme.accent);
    }
  });

  const branches = facts.entities.length
    ? facts.entities.map((entity) => ({
        title: entity.name,
        lines: [entity.function || "Chain Entity", entity.number ? `Company number ${entity.number}` : "Disclosed and approved"],
      }))
    : [{ title: "Contractor itself", lines: ["Employment, payroll, RTI", "and Worker payment"] }];

  if (branches.length === 1) {
    ensure(16);
    y -= 16;
    arrow(page, mid, y + 16, y, theme.accent);
    drawStep(branches[0].title, branches[0].lines);
  } else {
    const gap = 12;
    const branchW = (CONTENT_W - gap * (branches.length - 1)) / branches.length;
    const laid = branches.map((branch) => ({
      titleLines: wrapText(branch.title, bold, 8.5, branchW - 12),
      detailLines: branch.lines.flatMap((line) => wrapText(line, font, 7.5, branchW - 12)),
    }));
    const branchH = Math.max(...laid.map((item) => boxHeight(item.titleLines, item.detailLines)));
    ensure(branchH + 40);
    const splitY = y - 10;
    page.drawLine({ start: { x: mid, y }, end: { x: mid, y: splitY }, thickness: 1.2, color: theme.accent });
    const centres = laid.map((_, index) => MARGIN + index * (branchW + gap) + branchW / 2);
    page.drawLine({
      start: { x: centres[0], y: splitY },
      end: { x: centres[centres.length - 1], y: splitY },
      thickness: 1.2,
      color: theme.accent,
    });
    y = splitY - 14;
    centres.forEach((x) => arrow(page, x, splitY, y, theme.accent));
    y -= branchH;
    laid.forEach((item, index) => {
      drawBox(page, {
        x: MARGIN + index * (branchW + gap),
        y,
        w: branchW,
        h: branchH,
        titleLines: item.titleLines,
        detailLines: item.detailLines,
        theme,
        font,
        bold,
        fill: rgb(1, 1, 1),
      });
    });
    const mergeY = y - 10;
    centres.forEach((x) => page.drawLine({ start: { x, y }, end: { x, y: mergeY }, thickness: 1.2, color: theme.accent }));
    page.drawLine({
      start: { x: centres[0], y: mergeY },
      end: { x: centres[centres.length - 1], y: mergeY },
      thickness: 1.2,
      color: theme.accent,
    });
    y = mergeY - 14;
    arrow(page, mid, mergeY, y, theme.accent);
  }

  ensure(16);
  y -= 16;
  arrow(page, mid, y + 16, y, theme.accent);
  drawStep("Workers", [`Paid by ${facts.payer}`, "From an account in the Payer’s own name"]);

  y -= 26;
  ensure(24);
  page.drawText("WHAT THE MAP STATES", { x: MARGIN, y, size: 10, font: bold, color: theme.accent });
  y -= 8;

  const rows = [
    ["Payer", facts.payer],
    ...(facts.higher ? [["Employing Entity", facts.employer]] : []),
    ...(facts.higher && facts.ern ? [["Contractor ERN", facts.ern]] : []),
  ];
  if (!facts.entities.length) {
    rows.unshift(["Chain Entities", "None. The Contractor performs the payroll chain itself."]);
  }
  for (const entity of facts.entities) {
    const bits = [
      entity.number && `Company number ${entity.number}`,
      entity.office,
      entity.directors && `Directors: ${entity.directors}`,
      entity.vat && `VAT ${entity.vat}`,
      entity.function,
      facts.higher && entity.ern && `ERN ${entity.ern}`,
      facts.higher && entity.paye && `PAYE ${entity.paye}`,
    ].filter(Boolean);
    rows.push([entity.name, bits.join(" · ") || "Details to the extent applicable"]);
  }
  rows.push(["Timing", "Delivered on or before the commencement date, and updated within 5 business days of any change."]);

  const labelW = 118;
  for (const [label, value] of rows) {
    const lines = wrapText(value, font, 8, CONTENT_W - labelW - 16);
    const h = Math.max(22, lines.length * 11 + 10);
    ensure(h);
    y -= h;
    page.drawRectangle({ x: MARGIN, y, width: CONTENT_W, height: h, borderColor: theme.rule, borderWidth: 0.6 });
    page.drawRectangle({ x: MARGIN, y, width: 3, height: h, color: theme.accent });
    const labelLines = wrapText(label, bold, 8, labelW - 16);
    labelLines.forEach((line, index) => {
      page.drawText(line, { x: MARGIN + 12, y: y + h - 14 - index * 11, size: 8, font: bold, color: theme.ink });
    });
    lines.forEach((line, index) => {
      page.drawText(line, { x: MARGIN + labelW, y: y + h - 14 - index * 11, size: 8, font, color: theme.ink });
    });
  }

  y -= 18;
  ensure(12);
  page.drawText(packText(brokerLegalName(entity) || brokerName), { x: MARGIN, y, size: 7.5, font, color: theme.muted });
  page.drawText(packText(`Prepared ${ukDate(localDay())}`), {
    x: MARGIN,
    y: y - 12,
    size: 7.5,
    font,
    color: theme.muted,
  });

  return Buffer.from(await doc.save());
}
