import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import { captureError } from "@/lib/error-tracking";
import { isSameOriginUploadRequest } from "@/lib/upload-route-guard";
import {
  CHAT_MEDIA_RESOLVE_HEADER,
  CHAT_MEDIA_RESOLVE_MAX,
  isChatMediaMessageId,
  isChatMediaVariant,
  type ChatMediaResolveAnswer,
} from "@/lib/chat-media-links";
import {
  chatMediaLinkPolicy,
  chatMediaStreamLink,
  chatMediaTargetFor,
  chatMediaViewer,
  createChatMediaAuthorizer,
  logRefusal,
} from "@/lib/chat-media-access";

const NO_STORE = { "Cache-Control": "private, no-store" };

const bodySchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().refine(isChatMediaMessageId),
        variant: z.string().refine(isChatMediaVariant),
      }),
    )
    .min(1)
    .max(CHAT_MEDIA_RESOLVE_MAX),
});

/**
 * POST /api/chat-media/resolve `{ items: [{ id, variant }] }` (up to 50): playable links for chat videos and voice notes
 * (CLAUDE.md "Private chat media"). A same-origin fetch with the `x-yk-chat-media: 1` header (CSRF guard like
 * /api/chat-media-download), session cookie included; the player sets the answer as the element's `src`, because the
 * media loader of iOS WKWebView may not send the session cookie to a same-origin route (design risk R5).
 *
 * Each item is authorised exactly like GET /api/chat-media/<id>/<variant> (src/lib/chat-media-access.ts). An item the
 * viewer may not open answers `url: null` (never why). A private file's link is a presigned GET valid 2 h from the start
 * of its window (15 min in a secret chat) with `expiresAt` (ms) so the player re-mints in time; a legacy public file
 * answers its public URL with `expiresAt: null`. Counted per item against chatMediaResolve.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginUploadRequest(request.headers, CHAT_MEDIA_RESOLVE_HEADER)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  const who = await chatMediaViewer();
  if (!who.ok) {
    if (who.status === 401) logRefusal("unauthenticated");
    return NextResponse.json(
      { ok: false, error: who.status === 401 ? "unauthorized" : "unavailable" },
      { status: who.status, headers: NO_STORE },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: NO_STORE });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers: NO_STORE });
  const items = parsed.data.items as { id: string; variant: "m" | "t" }[];

  if (!(await checkRateLimit("chatMediaResolve", who.viewer.id, { rate: items.length }))) {
    logRefusal("rate_limited");
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } },
    );
  }

  const authorize = createChatMediaAuthorizer(who.viewer);
  try {
    const links = await Promise.all(
      items.map(async ({ id, variant }) => {
        const decision = await authorize(id);
        if (!decision.ok) {
          logRefusal(decision.reason);
          return { id, variant, url: null, expiresAt: null };
        }
        const media = chatMediaTargetFor(decision.row, variant);
        if (media.kind === "none") {
          logRefusal("no_media");
          return { id, variant, url: null, expiresAt: null };
        }
        try {
          const link = await chatMediaStreamLink(media, chatMediaLinkPolicy(decision.secret));
          return { id, variant, ...link };
        } catch (err) {
          console.error("[chat-media] failed to sign a playback link");
          void captureError(err, { where: "chat-media:resolve" });
          return { id, variant, url: null, expiresAt: null };
        }
      }),
    );
    const answer: ChatMediaResolveAnswer = { ok: true, links };
    return NextResponse.json(answer, { headers: { ...NO_STORE, "Referrer-Policy": "no-referrer" } });
  } catch (err) {
    console.error("[chat-media] resolve failed");
    void captureError(err, { where: "chat-media:resolve" });
    return NextResponse.json({ ok: false, error: "server_error" }, { status: 500, headers: NO_STORE });
  }
}
