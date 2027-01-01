import { NextRequest, NextResponse } from "next/server";
import { createConnectionsHandler } from "../../../../../connections/handler";
import { getActiveHandle } from "../../../../../server/active";
import { isOwnRequest } from "../../../../lib/own-requests";
import { toNextResponse } from "../../../../lib/studio-adapter";

// Route connection management and per-database requests through one local origin.
const connectionsHandle = createConnectionsHandler();

async function serve(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }): Promise<NextResponse> {
  if (!isOwnRequest(req.headers)) {
    return NextResponse.json(
      { success: false, message: "Quipu only answers its own window. Open it at http://localhost or http://127.0.0.1.", code: "NOT_OWN_REQUEST" },
      { status: 403 },
    );
  }

  const { path: rawSegments } = await ctx.params;
  const seg = rawSegments ?? [];
  const bodyText = req.method === "GET" ? undefined : await req.text();

  if (seg[0] === "connections") {
    const path = `/${seg.join("/")}`;
    const res = await connectionsHandle({ method: req.method, path, query: req.nextUrl.searchParams, bodyText });
    return toNextResponse(res);
  }

  const [connectionId, ...tail] = seg;
  if (!connectionId) {
    return NextResponse.json(
      { success: false, message: "No connection is active — choose or create one to get started.", code: "NO_ACTIVE_CONNECTION" },
      { status: 409 },
    );
  }

  // Optional /db/<database> prefix selecting WHICH database on this
  // connection the rest of the path addresses. Next.js has already
  // percent-decoded each segment, so this is the database's real name.
  // Absent = the connection profile's own database, which is exactly the
  // shape every request had before multiple databases could be open, so
  // older clients keep working unchanged.
  const hasDbPrefix = tail[0] === "db" && tail.length >= 2;
  const database = hasDbPrefix ? tail[1] : undefined;
  const rest = hasDbPrefix ? tail.slice(2) : tail;

  let handle;
  try {
    handle = getActiveHandle(connectionId, database);
  } catch {
    // This connection+database isn't live in this process (never activated,
    // or the server restarted since) — same "show the connections screen"
    // outcome, distinct code so the UI can offer to reactivate instead of
    // just retrying.
    return NextResponse.json(
      { success: false, message: "This connection needs to be reactivated.", code: "CONNECTION_NOT_ACTIVE" },
      { status: 409 },
    );
  }

  const res = await handle({ method: req.method, path: `/${rest.join("/")}`, segments: rest, query: req.nextUrl.searchParams, bodyText });
  return toNextResponse(res);
}

export const GET = serve;
export const POST = serve;
export const PUT = serve;
export const PATCH = serve;
export const DELETE = serve;
