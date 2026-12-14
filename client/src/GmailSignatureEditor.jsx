import { useEffect, useRef } from "react";
import {
  collectClipboardImages,
  extractGmailFragment,
  htmlToText,
  inlineSignatureImages,
  textToSimpleHtml,
} from "./gmailSignature.js";

export default function GmailSignatureEditor({
  html,
  onChange,
  resolveImages,
  placeholder = "Paste your Gmail signature here…",
  label = "Gmail signature",
}) {
  const ref = useRef(null);
  const lastSet = useRef("");
  const applying = useRef(false);
  const applied = useRef(false);

  useEffect(() => {
    if (!ref.current) return;
    const next = html || "";
    if (!applied.current || next !== lastSet.current) {
      applying.current = true;
      ref.current.innerHTML = next;
      lastSet.current = next;
      applying.current = false;
      applied.current = true;
    }
  }, [html]);

  function emit(nextHtml, plain) {
    lastSet.current = nextHtml;
    onChange({
      html: nextHtml,
      text: plain || htmlToText(nextHtml),
    });
  }

  function onPaste(event) {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const files = collectClipboardImages(clipboard);
    const clipHtml = clipboard.getData("text/html");
    const clipText = clipboard.getData("text/plain");
    if (!clipHtml && !clipText && !files.length) return;
    event.preventDefault();
    const pasted = clipHtml ? extractGmailFragment(clipHtml) : textToSimpleHtml(clipText);
    if (ref.current) ref.current.innerHTML = pasted;
    emit(pasted, clipText || htmlToText(pasted));
    if (!files.length && !/<img\b/i.test(pasted)) return;
    inlineSignatureImages(pasted, files, { fetchRemote: resolveImages })
      .then((inlined) => {
        if (!ref.current || lastSet.current !== pasted || inlined === pasted) return;
        ref.current.innerHTML = inlined;
        emit(inlined, clipText || htmlToText(inlined));
      })
      .catch(() => {});
  }

  function onInput() {
    if (!applied.current || applying.current || !ref.current) return;
    const next = ref.current.innerHTML;
    if (next === lastSet.current) return;
    emit(next);
  }

  return (
    <div
      ref={ref}
      className="gmail-signature-editor"
      contentEditable
      suppressContentEditableWarning
      tabIndex={0}
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      data-placeholder={placeholder}
      onPaste={onPaste}
      onInput={onInput}
    />
  );
}
