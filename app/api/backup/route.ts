import { connection } from "next/server";

// Passes the backend's backup archive through to the browser. The backend
// URL stays on the server, so the download goes through here.
export async function GET() {
  await connection();
  const backendUrl = process.env.BACKEND_URL?.replace(/\/+$/, "");
  if (!backendUrl) {
    return new Response("BACKEND_URL is not configured.", { status: 500 });
  }

  let response: Response;
  try {
    response = await fetch(`${backendUrl}/backup`, { cache: "no-store" });
  } catch {
    return new Response(
      "Could not reach the collection backend. Confirm it is running.",
      { status: 502 }
    );
  }

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    return new Response(
      `The backend could not create the backup (HTTP ${response.status}). ${detail}`.trim(),
      { status: 502 }
    );
  }

  return new Response(response.body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition":
        response.headers.get("content-disposition") ??
        'attachment; filename="vexing-bauble-backup.zip"',
      "Cache-Control": "no-store",
    },
  });
}
