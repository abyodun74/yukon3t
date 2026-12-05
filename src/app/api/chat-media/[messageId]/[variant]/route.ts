import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { captureError } from "@/lib/error-tracking";
import { parseChatMediaRoute } from "@/lib/chat-media-links";
import {
  ChatBucketNotConfiguredError,
  chatMediaLinkPolicy,
  chatMediaRedirect,
  chatMediaTargetFor,
  chatMediaViewer,
  createChatMediaAuthorizer,
  logRefusal,
} from "@/lib/chat-media-access";

// Every non-redirect answer: never cached, so a later sign-in, unblock or unlock isn't stuck behind it.
const NO_STORE = { "Cache-Control": "private, no-store" };

let reportedMissingBucket = false;
let lastSignFailureReportAt = 0;

function refuse(status: 401 | 404 | 429 | 503) {
  return new NextResponse(null, {
    status,
    headers: status === 429 ? { ...NO_STORE, "Retry-After": "60" } : NO_STORE,
  });
}

/**
 * GET /api/chat-media/<messageId>/<m|t>: one chat message's photo / video / voice note (`m`) or a video's still frame
 * (`t`), for `<img src>` and `<video poster>` (CLAUDE.md "Private chat media"; video and audio PLAY through POST
 * /api/chat-media/resolve instead). Signed-in members only: src/lib/chat-media-access.ts decides (membership,
 * hidden-chat lock, deletes, view-once never, blocks, admin-on-report), and every refusal is the same 404.
 *
 * Answers a 302: a legacy row (every row before Phase 2) to its still-public URL, a private one to a presigned GET
 * signed at the start of its 15-minute window (5 in a secret chat); the redirect may be reused privately for the rest of
 * the window. Bytes never pass through this server. `Referrer-Policy: no-referrer` keeps the thread URL away from R2.
 * The path has no file extension, so src/proxy.ts runs on it but skips the page rate limit (PAGE_LIMIT_EXEMPT_PREFIXES);
 * this route's own per-user limiter (chatMediaView) applies instead.
 */
export async function GET(_request: NextRequest, ctx: { params: Promise<{ messageId: string; variant: string }> }) {
  const { messageId, variant } = await ctx.params;
  const target = parseChatMediaRoute(messageId, variant);
  if (!target) {
    logRefusal("bad_path");
    return refuse(404);
  }

  const who = await chatMediaViewer();
  if (!who.ok) {
    if (who.status === 401) logRefusal("unauthenticated");
    return refuse(who.status);
  }
  if (!(await checkRateLimit("chatMediaView", who.viewer.id))) {
    logRefusal("rate_limited");
    return refuse(429);
  }

  const decision = await createChatMediaAuthorizer(who.viewer)(target.messageId);
  if (!decision.ok) {
    logRefusal(decision.reason);
    return refuse(404);
  }
  const media = chatMediaTargetFor(decision.row, target.variant);
  if (media.kind === "none") {
    logRefusal("no_media");
    return refuse(404);
  }

  let redirect;
  try {
    redirect = await chatMediaRedirect(media, chatMediaLinkPolicy(decision.secret));
  } catch (err) {
    if (err instanceof ChatBucketNotConfiguredError) {
      if (!reportedMissingBucket) {
        reportedMissingBucket = true;
        console.error("[chat-media] R2_CHAT_BUCKET_NAME is not configured but a message has private media");
      }
      return refuse(503);
    }
    const now = Date.now();
    if (now - lastSignFailureReportAt > 10 * 60 * 1000) {
      lastSignFailureReportAt = now;
      console.error("[chat-media] failed to sign a chat media redirect");
      void captureError(err, { where: "chat-media:redirect" });
    }
    return refuse(503);
  }

  return new NextResponse(null, {
    status: 302,
    headers: {
      Location: redirect.location,
      "Cache-Control": `private, max-age=${redirect.maxAgeSeconds}`,
      "Referrer-Policy": "no-referrer",
    },
  });
}
