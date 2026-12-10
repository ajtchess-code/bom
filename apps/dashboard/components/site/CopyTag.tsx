"use client";
// A tag players type into the game, with a button that copies it.
import { useState } from "react";

export default function CopyTag({ value, className, buttonClassName }: { value: string; className?: string; buttonClassName?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  return (
    <span className={className}>
      <code>{value}</code>
      <button type="button" className={buttonClassName} onClick={copy} aria-live="polite">
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}
