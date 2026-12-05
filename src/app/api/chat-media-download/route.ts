import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AuthError, requireVerifiedUser } from "@/lib/auth-guards";
import { prepareChatMediaDownload } from "@/lib/chat-media-download-server";
import { CHAT_MEDIA_DOWNLOAD_HEADER } from "@/lib/chat-media-download";
import { isSameOriginUploadRequest } from "@/lib/upload-route-guard";

const NO_STORE = { "Cache-Control": "private, no-store" };
const bodySchema = z.object({ messageId: z.string().cuid() });

const STATUS: Record<string, number> = {
  unavailable: 404,
  view_once: 403,
  not_saveable: 403,
  hidden_locked: 403,
  rate_limited: 429,
  not_configured: 503,
};

/**
 * A download link for one chat photo or video (src/lib/chat-media-download-server.ts decides). A route, not a Server
 * Action: Next runs a page's Server Actions one at a time, so a slow download must never hold up sending a message.
 * Answers `{ ok: true, url, fileName, kind }` (a 5-minute presigned R2 link that downloads as an attachment) or
 * `{ ok: false, error }`. Never streams bytes itself and never takes a URL from the client: only a message id.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginUploadRequest(request.headers, CHAT_MEDIA_DOWNLOAD_HEADER)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  let viewer;
  try {
    viewer = await requireVerifiedUser();
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
    }
    throw err;
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: NO_STORE });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: NO_STORE });

  try {
    const answer = await prepareChatMediaDownload(viewer.id, parsed.data.messageId);
    if (answer.ok) return NextResponse.json(answer, { headers: NO_STORE });
    return NextResponse.json(answer, { status: STATUS[answer.error] ?? 400, headers: NO_STORE });
  } catch (err) {
    console.error("[chat-media-download] failed", err);
    return NextResponse.json({ ok: false, error: "server_error" }, { status: 500, headers: NO_STORE });
  }
}
