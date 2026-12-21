const DATA_IMAGE =
  /(<img\b[^>]*?\bsrc\s*=\s*["'])(data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+))(["'])/gi;

function extFor(mime) {
  const subtype = String(mime || "")
    .split("/")[1]
    .toLowerCase()
    .replace("+xml", "");
  if (subtype === "jpeg") return "jpg";
  if (subtype === "svg") return "png";
  return subtype || "png";
}

function setAttr(tag, name, value) {
  const attr = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, "i");
  if (attr.test(tag)) return tag.replace(attr, ` ${name}="${value}"`);
  return tag.replace(/\/?>$/, (end) => ` ${name}="${value}"${end}`);
}

function mergeStyle(tag, extra) {
  const style = tag.match(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i);
  if (!style) return setAttr(tag, "style", extra);
  const current = style[2] ?? style[3] ?? "";
  const next = `${current.replace(/;?\s*$/, "")};${extra}`;
  return tag.replace(style[0], ` style="${next}"`);
}

function fluidTable(tag) {
  const widthAttr = (tag.match(/\swidth\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || "";
  const pixel = /^(\d+)(px)?$/i.exec(widthAttr);
  let next = tag
    .replace(/max-width\s*:\s*\d{3,}px/gi, "max-width:100%")
    .replace(/(^|[^-])width\s*:\s*\d{3,}px/gi, "$1width:100%");
  if (!widthAttr || (pixel && Number(pixel[1]) >= 320)) {
    next = setAttr(next, "width", "100%");
    return mergeStyle(next, "width:100%;max-width:100%");
  }
  return mergeStyle(next, "max-width:100%");
}

function fluidImage(tag) {
  return mergeStyle(tag, "max-width:100%;height:auto");
}

/** Make pasted signature tables and images fit the mail window. */
export function fluidMailHtml(html) {
  return String(html || "")
    .replace(/<table\b[^>]*>/gi, fluidTable)
    .replace(/<img\b[^>]*>/gi, fluidImage)
    .replace(/min-width\s*:\s*\d{3,}px/gi, "min-width:0");
}

/**
 * Gmail and most mail clients drop data: images. Attach those pictures inline
 * and point the signature at the attached copy.
 */
export function prepareMailHtml(html) {
  const attachments = [];
  let index = 0;
  const withCids = String(html || "").replace(DATA_IMAGE, (_match, pre, _data, mime, b64, post) => {
    index += 1;
    const cid = `signature-${index}@attest`;
    attachments.push({
      filename: `signature-${index}.${extFor(mime)}`,
      content: Buffer.from(String(b64).replace(/\s+/g, ""), "base64"),
      cid,
      contentType: mime,
      contentDisposition: "inline",
    });
    return `${pre}cid:${cid}${post}`;
  });
  return {
    html: `<div style="width:100%;max-width:100%;">${fluidMailHtml(withCids)}</div>`,
    attachments,
  };
}
