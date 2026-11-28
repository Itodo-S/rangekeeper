"use client";

import { useState } from "react";

import { IconCheck, IconCopy } from "./icons";

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked: nothing to do, the address is still selectable */
        }
      }}
      aria-label={done ? `${label} copied` : `Copy ${label}`}
      title={done ? "Copied" : "Copy"}
      className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink"
    >
      {done ? <IconCheck size={14} className="text-good-ink" /> : <IconCopy size={14} />}
    </button>
  );
}
