import { useRef } from "react";
import FileThumb from "./FileThumb.jsx";

export default function FileSlot({
  label,
  fileName,
  mime,
  present,
  previewUrl,
  accept,
  busy,
  uploadLabel,
  deleteLabel = "Delete",
  emptyText = "No file yet",
  onUpload,
  onDelete,
  children,
}) {
  const inputRef = useRef(null);
  const hasFile = Boolean(present);

  return (
    <div className={`brand-slot${hasFile ? " is-complete" : ""}`}>
      <div className="brand-slot-head">
        <h3>{label}</h3>
        <span className={`badge ${hasFile ? "completed" : "draft"}`}>
          {hasFile ? "Complete" : "Not set"}
        </span>
      </div>
      {hasFile ? (
        <div className="brand-slot-preview">
          {previewUrl ? (
            <FileThumb
              src={previewUrl}
              mime={mime}
              name={fileName}
              title={`${label} preview`}
              actions={
                <>
                  {onUpload ? (
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy}
                      onClick={() => inputRef.current?.click()}
                    >
                      Replace
                    </button>
                  ) : null}
                  {onDelete ? (
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy}
                      onClick={onDelete}
                    >
                      {deleteLabel}
                    </button>
                  ) : null}
                </>
              }
            />
          ) : (
            <p className="muted">File uploaded</p>
          )}
          <div className="brand-slot-filemeta">
            <span className="meta">{fileName || "Uploaded file"}</span>
          </div>
        </div>
      ) : (
        <div className="brand-slot-empty">{emptyText}</div>
      )}
      {onUpload ? (
        <>
          {hasFile ? null : (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {uploadLabel || `Upload ${label.toLowerCase()}`}
            </button>
          )}
          <input
            ref={inputRef}
            className="file-slot-input"
            type="file"
            accept={accept}
            aria-hidden="true"
            tabIndex={-1}
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onUpload(file);
            }}
          />
        </>
      ) : null}
      {children}
    </div>
  );
}
