import { useState } from "react";
import { api } from "./api.js";
import SignaturePad from "./SignaturePad.jsx";

/** The signature applied for this signatory when a contract is sent: typed in a handwriting font, or an uploaded image. */
function sameChoice(draft, signature) {
  if (!draft || !signature) return false;
  if (draft.method !== signature.method) return false;
  if (draft.method === "uploaded") return draft.dataUrl === signature.url;
  if (draft.method === "typed") return (draft.text || "") === (signature.text || "");
  return false;
}

export default function SavedSignature({ partyId, signerName, signature, onSaved }) {
  const [reset, setReset] = useState(0);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unchanged = sameChoice(draft, signature);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const saved = await api.savePartySignature(partyId, draft);
      setDraft(null);
      onSaved?.(saved);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sig-stack">
      <SignaturePad
        key={`${signerName}-${signature?.saved_at || "new"}-${reset}`}
        modes={["typed", "uploaded"]}
        defaultName={signerName}
        initial={
          signature?.url
            ? { dataUrl: signature.url, method: signature.method, text: signature.text || signerName }
            : null
        }
        onChange={setDraft}
      />
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={!draft || unchanged || busy} onClick={save}>
          {busy ? "Saving…" : "Save signature"}
        </button>
        {signature && draft && !unchanged ? (
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={() => {
              setDraft(null);
              setReset((value) => value + 1);
            }}
          >
            Cancel
          </button>
        ) : null}
      </div>
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}
