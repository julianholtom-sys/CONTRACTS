import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import SignaturePad from "./SignaturePad.jsx";

/** The signature applied for this signatory when a contract is sent: typed in a handwriting font, or an uploaded image. */
export default function SavedSignature({ partyId, signerName, signature, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState(false);
  const savedUpload = useRef("");
  const showPad = editing || !signature;

  async function save(next = draft) {
    setBusy(true);
    setError("");
    try {
      const saved = await api.savePartySignature(partyId, next);
      setEditing(false);
      setDraft(null);
      onSaved?.(saved);
    } catch (err) {
      if (next?.method === "uploaded") savedUpload.current = "";
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (draft?.method !== "uploaded" || !draft.dataUrl || savedUpload.current === draft.dataUrl) return;
    savedUpload.current = draft.dataUrl;
    save(draft);
  }, [draft]);

  return (
    <div className="sig-stack">
      {showPad ? (
        <>
          <SignaturePad key={signerName} modes={["typed", "uploaded"]} defaultName={signerName} onChange={setDraft} />
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button type="button" className="btn" disabled={!draft?.dataUrl || busy} onClick={() => save()}>
              {busy ? "Saving…" : "Save signature"}
            </button>
            {signature ? (
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setDraft(null);
                }}
              >
                Cancel
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div className="sig-preview">
            <span className="muted">{signerName}</span>
            <img src={signature.url} alt={`${signerName}’s signature`} />
          </div>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button type="button" className="btn secondary" onClick={() => setEditing(true)}>
              Change signature
            </button>
            <button type="button" className="btn danger" disabled={busy} onClick={() => setPendingDelete(true)}>
              Delete signature
            </button>
          </div>
        </>
      )}
      {error ? <p className="error">{error}</p> : null}
      {pendingDelete ? (
        <ConfirmDialog
          title="Are you sure?"
          message={`Delete the saved signature for ${signerName}?`}
          confirmLabel="Yes, delete signature"
          busy={busy}
          onCancel={() => (busy ? null : setPendingDelete(false))}
          onConfirm={async () => {
            setBusy(true);
            setError("");
            try {
              const saved = await api.deletePartySignature(partyId);
              setPendingDelete(false);
              onSaved?.(saved);
            } catch (err) {
              setError(err.message);
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}
