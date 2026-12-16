import React, { useEffect, useRef, useState } from "react";
import { copyText } from "../../lib/copyText";
import { shorten } from "../../lib/shorten";

const FEEDBACK_MS = 2000;

type Result = "idle" | "copied" | "failed";

interface Props {
  label: string;
  address: string;
  copyName: string;
}

const AddressChip: React.FC<Props> = ({ label, address, copyName }) => {
  const [result, setResult] = useState<Result>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (result === "failed") {
      field.current?.focus();
      field.current?.select();
    }
  }, [result]);

  async function copy(): Promise<void> {
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    const ok = await copyText(address);
    setResult(ok ? "copied" : "failed");
    if (ok) {
      timer.current = setTimeout(() => setResult("idle"), FEEDBACK_MS);
    }
  }

  return (
    <span className="d-inline-flex flex-wrap align-items-center gap-1">
      <span className="small text-body-secondary">{label}</span>
      <span className="address-pill">
        <span title={address}>{shorten(address)}</span>
        <button type="button" className="btn btn-sm btn-link p-0" aria-label={copyName} onClick={copy}>
          {result === "copied" ? "✓" : "⧉"}
        </button>
      </span>
      <span aria-live="polite" className="small text-body-secondary">
        {result === "copied" ? "Copied" : null}
        {result === "failed" ? "Copy failed. Select the address to copy it." : null}
      </span>
      {result === "failed" ? (
        <input ref={field} readOnly className="form-control form-control-sm w-auto" value={address} aria-label={`${label} (full address)`} />
      ) : null}
    </span>
  );
};

export default AddressChip;
