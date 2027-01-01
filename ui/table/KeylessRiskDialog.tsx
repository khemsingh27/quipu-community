"use client";

import type { Dispatch, SetStateAction } from "react";
import { StudioConfirm } from "../shared/ui";

// The "edit at your own risk" dialog for a table with no primary key and no
// composite key. Confirming calls setRiskAccepted(modelName, true), which
// unlocks single-row editing for the table (see canEditRow in TableView.tsx).

export function KeylessRiskDialog({
  modelName,
  riskDialogOpen,
  setRiskDialogOpen,
  setRiskAccepted,
}: {
  modelName: string;
  riskDialogOpen: boolean;
  setRiskDialogOpen: Dispatch<SetStateAction<boolean>>;
  setRiskAccepted: (table: string, accepted: boolean) => void;
}) {
  return (
    <StudioConfirm
      open={riskDialogOpen}
      title={`Edit ${modelName} without a primary key?`}
      message={
        <>
          <code className="st-mono rounded bg-[var(--st-input-bg)] px-1 py-0.5">{modelName}</code> has no primary
          key (and no composite key either) — nothing in this table is guaranteed to be unique. A row edit here
          works by matching every column's current value instead, so if any other row happens to have the exact
          same values in every column, your change (or a delete, later) will apply to that row too, silently.
          <br />
          <br />
          This is on you to judge safe for this table — proceed only if you're confident its rows are
          effectively unique in practice, or that a rare double-update wouldn't matter here.
        </>
      }
      confirmLabel="Edit anyway"
      tone="danger"
      onConfirm={() => {
        setRiskAccepted(modelName, true);
        setRiskDialogOpen(false);
      }}
      onCancel={() => setRiskDialogOpen(false)}
    />
  );
}
