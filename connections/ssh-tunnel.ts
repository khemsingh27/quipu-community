import type { Client as SshClient } from "ssh2";
import net from "node:net";
import { mapSshError } from "../drivers/executors/errors";
import { optionalImport } from "../core/optional-import";

// Opens a local TCP listener that forwards every connection through an SSH
// session to a remote host:port — the same shape TablePlus/DBeaver use so an
// ordinary DB client (pg/mysql2), which only knows how to connect(host, port),
// can use the tunnel with zero awareness that SSH is involved. Once open, the
// caller just points its executor at 127.0.0.1:<localPort>.
//
// `ssh2` is loaded lazily (see ../core/optional-import.ts) — importing this
// file never requires it to be installed until a connection actually needs
// an SSH tunnel.

export interface SshTunnelConfig {
  sshHost: string;
  sshPort: number;
  sshUsername: string;
  /** PEM content, not a path — the caller (connections/store.ts) already resolved paste-vs-file. */
  privateKey: string;
  passphrase?: string;
  remoteHost: string;
  remotePort: number;
  /** 0/undefined = OS-assigned free port. */
  localPort?: number;
  /** ssh2 handshake timeout, ms. */
  readyTimeoutMs?: number;
  /** Called once if the SSH link drops after opening. The tunnel is already closed by then. */
  onLost?: () => void;
}

export interface OpenTunnelResult {
  localPort: number;
  close: () => Promise<void>;
}

export async function openSshTunnel(cfg: SshTunnelConfig): Promise<OpenTunnelResult> {
  const target = `${cfg.sshHost}:${cfg.sshPort}`;
  const { Client: SshClientCtor } = await optionalImport<typeof import("ssh2")>("ssh2");
  const ssh: SshClient = new SshClientCtor();

  await new Promise<void>((resolve, reject) => {
    ssh.on("ready", resolve);
    // Never removed: once the tunnel is open, an "error" nobody listens to
    // would be an uncaught exception. Rejecting a settled promise does nothing.
    ssh.on("error", (err: unknown) => reject(mapSshError(err, target)));
    ssh.on("close", () => reject(mapSshError(new Error("Connection closed during the handshake"), target)));
    try {
      ssh.connect({
        host: cfg.sshHost,
        port: cfg.sshPort,
        username: cfg.sshUsername,
        privateKey: cfg.privateKey,
        passphrase: cfg.passphrase,
        readyTimeout: cfg.readyTimeoutMs ?? 15_000,
        // Without these a link that died quietly (sleep, Wi-Fi change) is never noticed.
        keepaliveInterval: 10_000,
        keepaliveCountMax: 3,
      });
    } catch (err) {
      // ssh2 throws synchronously for a malformed key before any 'error' event fires.
      reject(mapSshError(err, target));
    }
  });

  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    try {
      ssh.forwardOut(socket.remoteAddress ?? "127.0.0.1", socket.remotePort ?? 0, cfg.remoteHost, cfg.remotePort, (err, stream) => {
        if (err) {
          socket.destroy();
          return;
        }
        socket.pipe(stream).pipe(socket);
        stream.on("error", () => socket.destroy());
        socket.on("error", () => stream.end());
      });
    } catch {
      // ssh2 throws "Not connected" here when the link is already down.
      socket.destroy();
    }
  });

  let localPort: number;
  try {
    localPort = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(cfg.localPort ?? 0, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve((server.address() as net.AddressInfo).port);
      });
    });
  } catch (err) {
    ssh.end();
    throw mapSshError(err, `127.0.0.1:${cfg.localPort ?? 0}`);
  }

  let closed = false;
  const onLinkDown = () => {
    if (closed) return;
    closed = true;
    server.close();
    // Queries waiting on these sockets fail now instead of hanging.
    for (const socket of sockets) socket.destroy();
    ssh.end();
    cfg.onLost?.();
  };
  ssh.on("error", onLinkDown);
  ssh.on("close", onLinkDown);

  return {
    localPort,
    close: () =>
      new Promise<void>((resolve) => {
        if (closed) return resolve();
        closed = true;
        server.close(() => {
          ssh.end();
          resolve();
        });
        // server.close() only stops new connections; force it if sockets never drain.
        setTimeout(() => {
          ssh.end();
          resolve();
        }, 5_000);
      }),
  };
}
