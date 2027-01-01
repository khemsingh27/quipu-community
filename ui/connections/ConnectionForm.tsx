"use client";

import { useState } from "react";
import { useStudioFetch } from "../api/transport";
import { StudioError, StudioTooltip, useBackdropClose } from "../shared/ui";
import { CheckIcon, KeyIcon, PlugIcon, ServerIcon, XIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import { hexA } from "../shared/color";
import {
  DEFAULT_PORTS,
  ENVIRONMENTS,
  ENVIRONMENT_COLORS,
  ENVIRONMENT_LABELS,
  TLS_CHOICES,
  isThisComputer,
  type ConnectionEngine,
  type ConnectionMode,
  type ConnectionProfile,
  type ConnectionProfileInput,
  type ConnectionTestResult,
} from "./model";

// Create/edit form. An explicit segmented Direct/SSH Tunnel switch (never a
// checkbox buried in a field list) so the two connection styles stay
// visually distinct, per the product spec. Secret fields (db password, ssh
// private key, ssh passphrase) are masked on edit: leaving one untouched
// omits it from the payload entirely (server keeps the stored value);
// clearing it explicitly sends "".

const input =
  "h-[34px] rounded-lg border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-3 text-[13px] text-[var(--st-fg)] outline-none disabled:cursor-not-allowed disabled:opacity-50";
const label = "flex flex-col gap-1.5 text-xs font-semibold text-[var(--st-fg)]";
const primaryButton =
  "inline-flex h-[34px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--st-accent)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:cursor-default disabled:opacity-50";
const secondaryButton =
  "h-[34px] cursor-pointer rounded-lg border border-[var(--st-input-border)] px-4 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] disabled:cursor-default disabled:opacity-50";

/** A password/key input that starts blank + shows an "unchanged" placeholder rather than ever re-populating the real secret. */
function SecretField({
  labelText,
  hasExisting,
  value,
  onChange,
  multiline,
  placeholder,
}: {
  labelText: string;
  hasExisting: boolean;
  value: string | undefined;
  onChange: (next: string | undefined) => void;
  multiline?: boolean;
  placeholder?: string;
}) {
  const cleared = value === "";
  const fieldClass = cn(input, multiline && "h-auto min-h-[84px] resize-y py-2 font-mono text-[12px]");
  return (
    <label className={label}>
      <span className="flex items-center justify-between">
        {labelText}
        {hasExisting && !cleared && (
          <button type="button" onClick={() => onChange("")} className="cursor-pointer text-[11px] font-normal text-[var(--st-fg-faint)] underline hover:text-[var(--st-danger)]">
            Clear saved value
          </button>
        )}
        {cleared && (
          <button type="button" onClick={() => onChange(undefined)} className="cursor-pointer text-[11px] font-normal text-[var(--st-fg-faint)] underline">
            Undo
          </button>
        )}
      </span>
      {multiline ? (
        <textarea
          value={cleared ? "" : value ?? ""}
          disabled={cleared}
          onChange={(e) => onChange(e.target.value || undefined)}
          placeholder={cleared ? "Will be cleared on save" : hasExisting ? "•••• (unchanged — type to replace)" : placeholder}
          className={fieldClass}
        />
      ) : (
        <input
          type="password"
          value={cleared ? "" : value ?? ""}
          disabled={cleared}
          onChange={(e) => onChange(e.target.value || undefined)}
          placeholder={cleared ? "Will be cleared on save" : hasExisting ? "•••• (unchanged — type to replace)" : placeholder}
          className={fieldClass}
        />
      )}
    </label>
  );
}

/**
 * The form's first values. It holds the fields of every engine and mode, so
 * switching back and forth loses nothing; buildPayload() sends only the ones
 * the chosen engine and mode use.
 */
function initialInput(existing: ConnectionProfile | null): ConnectionProfileInput {
  const engine = existing?.engine ?? "postgres";
  const port = existing?.direct?.port ?? DEFAULT_PORTS[engine === "sqlite" ? "postgres" : engine];
  return {
    name: existing?.name ?? "",
    engine,
    mode: existing?.mode ?? "direct",
    environment: existing?.environment ?? "local",
    direct: {
      host: existing?.direct?.host ?? "127.0.0.1",
      port,
      database: existing?.direct?.database ?? "",
      username: existing?.direct?.username ?? "",
      tls: existing?.direct?.tls ?? "off",
      tlsCa: existing?.direct?.tlsCa ?? "",
    },
    filePath: existing?.filePath ?? "",
    ssh: {
      host: existing?.ssh?.host ?? "",
      port: existing?.ssh?.port ?? 22,
      username: existing?.ssh?.username ?? "",
      localPort: existing?.ssh?.localPort,
      remoteHost: existing?.ssh?.remoteHost ?? "127.0.0.1",
      remotePort: existing?.ssh?.remotePort ?? port,
    },
  };
}

/** A port that is still some engine's default follows the engine. One the user typed stays. */
function portFor(engine: ConnectionEngine, port: number): number {
  return port === DEFAULT_PORTS.postgres || port === DEFAULT_PORTS.mysql ? DEFAULT_PORTS[engine] : port;
}

export function ConnectionForm({
  connection,
  onSaved,
  onCancel,
}: {
  connection: ConnectionProfile | null;
  onSaved: (connection: ConnectionProfile) => void;
  onCancel: () => void;
}) {
  const studioFetch = useStudioFetch();
  const backdrop = useBackdropClose(onCancel);
  const [lastTest, setLastTest] = useState<{ details: string; result: ConnectionTestResult } | null>(null);

  const [engine, setEngine] = useState<ConnectionEngine>(connection?.engine ?? "postgres");
  const [mode, setMode] = useState<ConnectionMode>(connection?.mode ?? "direct");
  const [form, setForm] = useState<ConnectionProfileInput>(() => initialInput(connection));
  const [password, setPassword] = useState<string | undefined>(undefined);
  const [privateKey, setPrivateKey] = useState<string | undefined>(undefined);
  const [passphrase, setPassphrase] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const switchEngine = (next: ConnectionEngine) => {
    setEngine(next);
    if (next === "sqlite") {
      setMode("direct");
      return;
    }
    setForm((f) => ({
      ...f,
      direct: { ...f.direct!, port: portFor(next, f.direct!.port) },
      ssh: { ...f.ssh!, remotePort: portFor(next, f.ssh!.remotePort) },
    }));
  };

  function buildPayload(): ConnectionProfileInput {
    return {
      ...form,
      name: form.name.trim(),
      engine,
      mode,
      direct: engine === "sqlite" ? undefined : { ...form.direct!, password },
      filePath: engine === "sqlite" ? form.filePath : undefined,
      ssh: mode === "ssh" ? { ...form.ssh!, privateKey, passphrase } : undefined,
    };
  }

  const tls = form.direct?.tls ?? "off";
  const tlsNote =
    tls === "off" && mode === "direct" && !isThisComputer(form.direct?.host ?? "")
      ? "Your data travels unencrypted. Turn this on for a database on another computer."
      : TLS_CHOICES.find((choice) => choice.value === tls)?.note;

  // A result only holds for the details it was tested with, so an edit hides it.
  const testResult = lastTest && lastTest.details === JSON.stringify(buildPayload()) ? lastTest.result : null;

  async function handleTest() {
    setBusy("test");
    setFormError(null);
    setLastTest(null);
    const details = JSON.stringify(buildPayload());
    try {
      // The id lets the server fill in the saved secrets this form never gets to see.
      const path = `/connections/test-draft${connection ? `?id=${encodeURIComponent(connection.id)}` : ""}`;
      const res = await studioFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: details });
      const data = await res.json();
      if (!data.success) throw new Error(data.message ?? "Test failed");
      setLastTest({ details, result: data.result as ConnectionTestResult });
    } catch (err) {
      setLastTest({ details, result: { ok: false, message: err instanceof Error ? err.message : String(err) } });
    } finally {
      setBusy(null);
    }
  }

  async function handleSave() {
    setBusy("save");
    setFormError(null);
    try {
      const payload = buildPayload();
      if (!payload.name) throw new Error("Connection name is required");
      const res = connection
        ? await studioFetch(`/connections/${encodeURIComponent(connection.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        : await studioFetch("/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!data.success) throw new Error(data.message ?? "Could not save the connection");
      onSaved(data.connection as ConnectionProfile);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[6vh] backdrop-blur-[2px]" {...backdrop}>
      <div
        role="dialog"
        aria-label={connection ? `Edit ${connection.name}` : "New connection"}
        className="flex max-h-[88vh] w-[620px] max-w-[96vw] flex-col overflow-hidden rounded-[12px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] shadow-[var(--st-modal-shadow)]"
      >
        <div className="flex h-[54px] shrink-0 items-center gap-3 border-b border-[var(--st-border)] px-4">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--st-accent-soft)] text-[var(--st-accent)]">
            <PlugIcon size={16} />
          </span>
          <h2 className="text-sm font-[680] text-[var(--st-fg)]">{connection ? "Edit connection" : "New connection"}</h2>
          <span className="flex-1" />
          <StudioTooltip label="Close">
            <button onClick={onCancel} aria-label="Close" className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]">
              <XIcon />
            </button>
          </StudioTooltip>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <label className={cn(label, "mb-4")}>
            Connection name
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Production DB" className={input} />
          </label>

          <div className={cn(label, "mb-4")}>
            Environment
            <div className="flex gap-1.5">
              {ENVIRONMENTS.map((env) => {
                const on = (form.environment ?? "local") === env;
                const color = ENVIRONMENT_COLORS[env];
                return (
                  <button
                    key={env}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, environment: env }))}
                    style={on ? { borderColor: hexA(color, 0.5), background: hexA(color, 0.14), color } : undefined}
                    className={cn(
                      "h-8 flex-1 cursor-pointer rounded-lg border text-[12px] font-semibold",
                      !on && "border-[var(--st-border)] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
                    )}
                  >
                    {ENVIRONMENT_LABELS[env]}
                  </button>
                );
              })}
            </div>
            {form.environment === "production" && (
              <p className="text-[11px] font-normal text-[var(--st-fg-faint)]">
                Opens read-only. You can turn on writes in the top bar while it is open.
              </p>
            )}
          </div>

          <div className={cn(label, "mb-4")}>
            Engine
            <div className="flex gap-1.5">
              {(["postgres", "mysql", "sqlite"] as const).map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => switchEngine(e)}
                  className={cn(
                    "h-[31px] cursor-pointer rounded-md border px-3 text-[12px] font-semibold capitalize",
                    engine === e ? "border-[var(--st-accent)] bg-[var(--st-accent-soft)] text-[var(--st-accent)]" : "border-[var(--st-border)] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
                  )}
                >
                  {e}
                </button>
              ))}
            </div>
          </div>

          {engine !== "sqlite" && (
            <div className="mb-4">
              <div className={cn(label, "mb-1.5")}>Connect via</div>
              <div className="inline-flex rounded-md border border-[var(--st-border)] p-0.5">
                <button
                  type="button"
                  onClick={() => setMode("direct")}
                  className={cn(
                    "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[5px] px-3 text-[12px] font-semibold",
                    mode === "direct" ? "bg-[var(--st-accent)] text-white" : "text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
                  )}
                >
                  <ServerIcon size={13} />
                  Direct
                </button>
                <button
                  type="button"
                  onClick={() => setMode("ssh")}
                  className={cn(
                    "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[5px] px-3 text-[12px] font-semibold",
                    mode === "ssh" ? "bg-[var(--st-accent)] text-white" : "text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
                  )}
                >
                  <KeyIcon size={13} />
                  SSH Tunnel
                </button>
              </div>
            </div>
          )}

          {engine === "sqlite" ? (
            <label className={cn(label, "mb-4")}>
              File path
              <input
                value={form.filePath ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, filePath: e.target.value }))}
                placeholder="/path/to/database.sqlite"
                className={cn(input, "st-mono")}
              />
            </label>
          ) : (
            <fieldset className="mb-4 rounded-lg border border-[var(--st-border)] p-3">
              <legend className="px-1 text-[11px] font-bold uppercase text-[var(--st-fg-faint)]">Database</legend>
              <div className="grid grid-cols-[1fr_100px] gap-3">
                <label className={label}>
                  Host
                  <input
                    value={form.direct?.host ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, direct: { ...f.direct!, host: e.target.value } }))}
                    placeholder="127.0.0.1"
                    className={cn(input, "st-mono")}
                  />
                </label>
                <label className={label}>
                  Port
                  <input
                    type="number"
                    value={form.direct?.port ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, direct: { ...f.direct!, port: Number(e.target.value) } }))}
                    className={cn(input, "st-mono")}
                  />
                </label>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className={label}>
                  Database
                  <input
                    value={form.direct?.database ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, direct: { ...f.direct!, database: e.target.value } }))}
                    className={cn(input, "st-mono")}
                  />
                </label>
                <label className={label}>
                  Username
                  <input
                    value={form.direct?.username ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, direct: { ...f.direct!, username: e.target.value } }))}
                    className={cn(input, "st-mono")}
                  />
                </label>
              </div>
              <div className="mt-3">
                <SecretField labelText="Password" hasExisting={!!connection?.direct?.hasPassword} value={password} onChange={setPassword} placeholder="Leave blank if none" />
              </div>
              <div role="group" aria-label="TLS encryption" className={cn(label, "mt-3")}>
                TLS encryption
                <div className="flex gap-1.5">
                  {TLS_CHOICES.map((choice) => (
                    <button
                      key={choice.value}
                      type="button"
                      aria-pressed={tls === choice.value}
                      onClick={() => setForm((f) => ({ ...f, direct: { ...f.direct!, tls: choice.value } }))}
                      className={cn(
                        "h-[31px] cursor-pointer rounded-md border px-3 text-[12px] font-semibold",
                        tls === choice.value ? "border-[var(--st-accent)] bg-[var(--st-accent-soft)] text-[var(--st-accent)]" : "border-[var(--st-border)] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
                      )}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
                {tlsNote && <p className="text-[11px] font-normal text-[var(--st-fg-faint)]">{tlsNote}</p>}
              </div>
              {tls === "verify" && (
                <label className={cn(label, "mt-3")}>
                  CA certificate (optional)
                  <textarea
                    value={form.direct?.tlsCa ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, direct: { ...f.direct!, tlsCa: e.target.value } }))}
                    placeholder={`Paste it, or a path such as ~/certs/rds-ca.pem. Leave blank if your provider uses a public certificate.`}
                    className={cn(input, "h-auto min-h-[64px] resize-y py-2 font-mono text-[12px]")}
                  />
                </label>
              )}
            </fieldset>
          )}

          {mode === "ssh" && (
            <fieldset className="mb-4 rounded-lg border border-[var(--st-border)] p-3">
              <legend className="px-1 text-[11px] font-bold uppercase text-[var(--st-fg-faint)]">SSH tunnel</legend>
              <div className="grid grid-cols-[1fr_100px] gap-3">
                <label className={label}>
                  SSH host
                  <input
                    value={form.ssh?.host ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, ssh: { ...f.ssh!, host: e.target.value } }))}
                    placeholder="203.0.113.10"
                    className={cn(input, "st-mono")}
                  />
                </label>
                <label className={label}>
                  SSH port
                  <input
                    type="number"
                    value={form.ssh?.port ?? 22}
                    onChange={(e) => setForm((f) => ({ ...f, ssh: { ...f.ssh!, port: Number(e.target.value) } }))}
                    className={cn(input, "st-mono")}
                  />
                </label>
              </div>
              <label className={cn(label, "mt-3")}>
                SSH username
                <input value={form.ssh?.username ?? ""} onChange={(e) => setForm((f) => ({ ...f, ssh: { ...f.ssh!, username: e.target.value } }))} placeholder="root" className={cn(input, "st-mono")} />
              </label>
              <div className="mt-3">
                <SecretField
                  labelText="Private key"
                  hasExisting={!!connection?.ssh?.hasPrivateKey}
                  value={privateKey}
                  onChange={setPrivateKey}
                  multiline
                  placeholder={"Paste key contents, or a path such as ~/.ssh/id_ed25519"}
                />
              </div>
              <div className="mt-3">
                <SecretField labelText="Passphrase (if the key is encrypted)" hasExisting={!!connection?.ssh?.hasPassphrase} value={passphrase} onChange={setPassphrase} placeholder="Leave blank if none" />
              </div>
              <div className="mt-3 grid grid-cols-[1fr_1fr] gap-3">
                <label className={label}>
                  Remote DB host
                  <StudioTooltip label="The database host as reachable FROM the SSH server — often 127.0.0.1 or an internal IP, not the same as your local view of it.">
                    <input
                      value={form.ssh?.remoteHost ?? ""}
                      onChange={(e) => setForm((f) => ({ ...f, ssh: { ...f.ssh!, remoteHost: e.target.value } }))}
                      placeholder="127.0.0.1"
                      className={cn(input, "st-mono w-full")}
                    />
                  </StudioTooltip>
                </label>
                <label className={label}>
                  Remote DB port
                  <input
                    type="number"
                    value={form.ssh?.remotePort ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, ssh: { ...f.ssh!, remotePort: Number(e.target.value) } }))}
                    className={cn(input, "st-mono")}
                  />
                </label>
              </div>
              <label className={cn(label, "mt-3")}>
                Local forwarding port
                <StudioTooltip label="The port on this machine the tunnel listens on. Leave blank to pick a free one automatically each time you connect.">
                  <input
                    type="number"
                    value={form.ssh?.localPort ?? ""}
                    onChange={(e) => setForm((f) => ({ ...f, ssh: { ...f.ssh!, localPort: e.target.value ? Number(e.target.value) : undefined } }))}
                    placeholder="auto"
                    className={cn(input, "st-mono w-full")}
                  />
                </StudioTooltip>
              </label>
            </fieldset>
          )}
        </div>

        {/* Outside the scrolling part, so the answer to Test or Save is always in view. */}
        {(testResult || formError) && (
          <div className="max-h-[30%] shrink-0 space-y-3 overflow-y-auto px-5 py-3">
            {testResult && (
              <div className={cn("rounded-md px-3 py-2 text-[12.5px]", testResult.ok ? "bg-[var(--st-ok-bg)] text-[var(--st-green)]" : "bg-[var(--st-danger-bg)] text-[var(--st-danger)]")}>
                {testResult.ok ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CheckIcon size={13} /> Connected{testResult.version ? ` — ${testResult.version}` : ""}
                  </span>
                ) : (
                  testResult.message
                )}
              </div>
            )}
            {formError && <StudioError msg={formError} />}
          </div>
        )}

        <div className="flex h-[60px] shrink-0 items-center gap-2 border-t border-[var(--st-border)] px-4">
          <button type="button" disabled={busy !== null} onClick={handleTest} className={secondaryButton}>
            {busy === "test" ? "Testing…" : "Test connection"}
          </button>
          <span className="flex-1" />
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button type="button" disabled={busy !== null} onClick={handleSave} className={primaryButton}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
