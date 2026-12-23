import { useEffect, useState } from "react";

function kindOf(mime, name) {
  const type = String(mime || "").toLowerCase();
  const file = String(name || "").toLowerCase();
  if (type.startsWith("image/") || type.includes("svg") || /\.(svg|png|jpe?g|gif|webp)$/.test(file)) return "image";
  if (type.includes("pdf") || file.endsWith(".pdf")) return "pdf";
  return "file";
}

function shapeUrl(src) {
  const hash = src.indexOf("#");
  const path = hash === -1 ? src : src.slice(0, hash);
  return `${path}${path.includes("?") ? "&" : "?"}shape=1`;
}

function frameUrl(src) {
  const hash = src.indexOf("#");
  const path = hash === -1 ? src : src.slice(0, hash);
  return `${path}#page=1&zoom=page-fit&toolbar=0&navpanes=0&scrollbar=0`;
}

function openUrl(src) {
  const hash = src.indexOf("#");
  return hash === -1 ? src : src.slice(0, hash);
}

export default function FileThumb({ src, mime, name, title, actions }) {
  const kind = kindOf(mime, name);
  const [shape, setShape] = useState(null);

  useEffect(() => {
    if (kind !== "pdf" || !src) return undefined;
    let stop = false;
    fetch(shapeUrl(src), { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!stop && data?.width > 0 && data?.height > 0) setShape({ width: data.width, height: data.height });
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [kind, src]);

  const style = shape ? { "--pw": String(shape.width), "--ph": String(shape.height) } : undefined;
  const href = src ? openUrl(src) : "";
  const label = title || name || "file";

  return (
    <div className="file-preview">
      <a className="file-thumb" href={href || undefined} target="_blank" rel="noreferrer" style={style} aria-label={`Open ${label}`}>
        {kind === "image" && src ? (
          <img
            src={src}
            alt=""
            onLoad={(event) => {
              const img = event.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setShape({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
          />
        ) : null}
        {kind === "pdf" && src && shape ? (
          <iframe title={`${label} preview`} scrolling="no" src={frameUrl(src)} />
        ) : null}
        {kind === "file" ? <span>No preview</span> : null}
      </a>
      {href || actions ? (
        <div className="file-actions">
          {href ? (
            <a className="btn secondary" href={href} target="_blank" rel="noreferrer">
              Open
            </a>
          ) : null}
          {actions}
        </div>
      ) : null}
    </div>
  );
}
