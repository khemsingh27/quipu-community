"use client";

import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { DownloadIcon, PlusIcon, TableIcon, TrashIcon, UploadIcon } from "../shared/icons";
import type { ConnectionProfile } from "./model";
import type { RowMenuState } from "./connectionsTypes";
import { defaultDatabaseOf } from "./connectionList";

// One menu for both row kinds. On a database row it acts on THAT
// database (backup/import target it by name); on a connection row it acts
// on the connection and its default database.

const MARGIN = 8;

const menuItem = "flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-[12.5px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]";

export function ConnectionRowMenu({
  rowMenu,
  setRowMenu,
  openDatabase,
  openEditForm,
  backup,
  setImportTarget,
  setCreateTarget,
  setDeleteTarget,
}: {
  rowMenu: NonNullable<RowMenuState>;
  setRowMenu: Dispatch<SetStateAction<RowMenuState>>;
  openDatabase: (connection: ConnectionProfile, database: string) => Promise<void>;
  openEditForm: (id: string) => void;
  backup: (connection: ConnectionProfile, database?: string) => Promise<void>;
  setImportTarget: (target: { connection: ConnectionProfile; database: string } | null) => void;
  setCreateTarget: (connection: ConnectionProfile | null) => void;
  setDeleteTarget: (connection: ConnectionProfile | null) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(rowMenu.y);
  // On a row near the bottom the menu would reach past the window's edge.
  useLayoutEffect(() => {
    const height = menuRef.current?.offsetHeight ?? 0;
    setTop(Math.max(MARGIN, Math.min(rowMenu.y, window.innerHeight - height - MARGIN)));
  }, [rowMenu]);

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={rowMenu.database ? `${rowMenu.database} actions` : `${rowMenu.connection.name} actions`}
      onClick={(e) => e.stopPropagation()}
      style={{ left: rowMenu.x, top }}
      className="fixed z-[70] w-[190px] overflow-hidden rounded-lg border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] py-1 shadow-[var(--st-modal-shadow)]"
    >
      {rowMenu.database ? (
        <button
          role="menuitem"
          onClick={() => {
            const { connection, database } = rowMenu;
            setRowMenu(null);
            void openDatabase(connection, database!);
          }}
          className={menuItem}
        >
          <TableIcon size={13} />
          <span>Open in new tab</span>
        </button>
      ) : (
        <button
          role="menuitem"
          onClick={() => {
            openEditForm(rowMenu.connection.id);
            setRowMenu(null);
          }}
          className={menuItem}
        >
          Edit connection
        </button>
      )}
      <button role="menuitem" onClick={() => void backup(rowMenu.connection, rowMenu.database)} className={menuItem}>
        <DownloadIcon size={13} />
        <span>Backup{rowMenu.database ? " this database" : " database"}</span>
      </button>
      <button
        role="menuitem"
        onClick={() => {
          setImportTarget({ connection: rowMenu.connection, database: rowMenu.database ?? defaultDatabaseOf(rowMenu.connection) });
          setRowMenu(null);
        }}
        className={menuItem}
      >
        <UploadIcon size={13} />
        <span>Import into{rowMenu.database ? " this…" : "…"}</span>
      </button>
      {!rowMenu.database && (
        <>
          <button
            role="menuitem"
            onClick={() => {
              setCreateTarget(rowMenu.connection);
              setRowMenu(null);
            }}
            className={menuItem}
          >
            <PlusIcon size={13} />
            <span>New database…</span>
          </button>
          <div className="my-1 h-px bg-[var(--st-border)]" />
          <button
            role="menuitem"
            onClick={() => {
              setDeleteTarget(rowMenu.connection);
              setRowMenu(null);
            }}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-[12.5px] text-[var(--st-danger)] hover:bg-[var(--st-danger-bg)]"
          >
            <TrashIcon size={13} />
            <span>Delete connection…</span>
          </button>
        </>
      )}
    </div>
  );
}
