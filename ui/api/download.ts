"use client";

export type DownloadResult = { ok: true; fileName: string; headers: Headers } | { ok: false; message: string };

/**
 * Fetches a file route and saves the reply. A plain link would load an error
 * reply as a page and replace the whole app, so errors come back as a message.
 */
export async function downloadFile(
  studioFetch: (path: string, init?: RequestInit) => Promise<Response>,
  path: string,
): Promise<DownloadResult> {
  try {
    const res = await studioFetch(path);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      return { ok: false, message: body?.message ?? `Download failed (${res.status})` };
    }
    const fileName = fileNameFrom(res.headers.get("Content-Disposition") ?? "") ?? "download";
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // The browser still reads the URL after the click, so free it a bit later.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { ok: true, fileName, headers: res.headers };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function fileNameFrom(disposition: string): string | null {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // Fall through to the plain name.
    }
  }
  return /filename="([^"]*)"/i.exec(disposition)?.[1] || null;
}
