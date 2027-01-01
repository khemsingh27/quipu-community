import { X509Certificate } from "node:crypto";
import net from "node:net";
import { checkServerIdentity, type ConnectionOptions } from "node:tls";
import { StudioError } from "../core/errors";
import { pastedOrFile } from "./pasted-or-file";
import type { ConnectionMode, ConnectionTls } from "./types";

// TLS for Postgres and MySQL. "on" encrypts but accepts any certificate, like
// sslmode=require. "verify" also checks that the certificate is trusted and
// made for this host, like sslmode=verify-full.

export interface ResolvedTls {
  verify: boolean;
  /** PEM text. Without it, the public certificate authorities that ship with Node are trusted. */
  ca?: string;
  /** The database's own host name, which is what its certificate is for. Through an SSH tunnel the address we connect to is 127.0.0.1. */
  host: string;
}

interface TlsSource {
  mode: ConnectionMode;
  direct?: { host: string; tls?: ConnectionTls; tlsCa?: string };
  ssh?: { remoteHost: string };
}

export function resolveTls({ mode, direct, ssh }: TlsSource): ResolvedTls | undefined {
  if (!direct?.tls || direct.tls === "off") return undefined;
  const host = mode === "ssh" && ssh ? ssh.remoteHost : direct.host;
  // Anything but a plain "on" is checked, so a damaged value never means less safety.
  if (direct.tls === "on") return { verify: false, host };
  return { verify: true, ca: direct.tlsCa?.trim() ? readCa(direct.tlsCa) : undefined, host };
}

function readCa(value: string): string {
  const pem = pastedOrFile(value, (file) => new StudioError(422, `Could not read the CA certificate file at "${file}"`, "TLS_CA_INVALID"));
  try {
    new X509Certificate(pem);
  } catch {
    throw new StudioError(422, "The CA certificate could not be read. Use a PEM file, which starts with -----BEGIN CERTIFICATE-----", "TLS_CA_INVALID");
  }
  return pem;
}

const serverName = (host: string) => (net.isIP(host) ? undefined : host);

export function postgresTls({ verify, ca, host }: ResolvedTls): ConnectionOptions {
  if (!verify) return { rejectUnauthorized: false, servername: serverName(host) };
  // Node would compare the certificate with "localhost" when the address is a number.
  return { rejectUnauthorized: true, ca, servername: serverName(host), checkServerIdentity: (_name, cert) => checkServerIdentity(host, cert) };
}

/** mysql2 always compares the certificate with its own `host` option, so a tunnel is passed as a ready stream instead. */
export function mysqlTls({ verify, ca, host }: ResolvedTls, address: { host: string; port: number }) {
  if (!verify) return { ssl: { rejectUnauthorized: false } };
  // For a number address mysql2 gives Node no name, and Node then compares the
  // certificate with "localhost": the wrong server could pass.
  if (net.isIP(host)) {
    throw new StudioError(422, "To check a MySQL server's certificate, connect with its host name instead of its IP address.", "TLS_CERT_INVALID");
  }
  const ssl = { rejectUnauthorized: true, verifyIdentity: true, ca };
  return address.host === host ? { ssl } : { ssl, host, stream: () => net.connect({ ...address, noDelay: true }) };
}
