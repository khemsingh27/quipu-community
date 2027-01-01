import { NextResponse } from "next/server";
import type { StudioResponse } from "../../core/protocol";

export function toNextResponse(res: StudioResponse): NextResponse {
  if (res.kind === "json") return NextResponse.json(res.body, { status: res.status, headers: res.headers });
  if (res.kind === "file") {
    return new NextResponse(typeof res.body === "string" ? res.body : new Uint8Array(res.body), {
      status: res.status,
      headers: res.headers,
    });
  }
  return new NextResponse(null, { status: res.status });
}
