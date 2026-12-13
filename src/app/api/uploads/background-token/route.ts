import { NextResponse, type NextRequest } from "next/server";
import { AuthError, requireVerifiedUser } from "@/lib/auth-guards";
import { sessionSecret } from "@/lib/auth-cookie";
import { bearerTokenFrom } from "@/lib/background-bearer";
import { BG_RESERVED_MAX_AGE_SECONDS, BG_TOKEN_MAX_AGE_SECONDS, mintBackgroundToken, normalizeMintRequest } from "@/lib/background-upload-token";
import { getDeviceId } from "@/lib/device-id";
import { evaluateDevice } from "@/lib/device-trust";
import { reportForbiddenRequest } from "@/lib/forbidden-request-report";
import { checkRateLimit, rateLimitRetryAfterMs } from "@/lib/rate-limit";
import { isSameOriginUploadRequest } from "@/lib/upload-route-guard";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Mints the short-lived bearer token the NATIVE background uploader (Android WorkManager / iOS background URLSession)
 * sends instead of the WebView cookie, so queued posts keep sending after the app was swiped away. Only ever reachable
 * from the signed-in foreground app: the normal cookie session (member guard, verified account, same-origin guard) is
 * the credential, a bearer cannot mint another bearer, and the device must be one this account already trusts (the
 * same check createPost's new-device step-up makes), so attestation / device rules are not weakened: a device that
 * could not post from the foreground cannot get a token. The token names the clientRequestIds and kinds it may send
 * (src/lib/background-upload-token.ts) and lives 36 hours (12 hours for a reserved batch of at most 8 keys). The device step-up is NOT re-run when a token is used: the device id minted into it is trusted for its life. Never logs the token.
 */
export async function POST(request: NextRequest) {
  if (bearerTokenFrom(request.headers) !== null) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  if (!isSameOriginUploadRequest(request.headers)) {
    reportForbiddenRequest("uploads/background-token", request.headers);
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
  }
  const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const reserved = input.reserved === true;
  const wanted = normalizeMintRequest(input.requestIds, input.kinds, reserved);
  if (!wanted) return NextResponse.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
  // A reservation (keys handed out ahead of time, for offline posts) is smaller and shorter-lived than a token minted for
  // one queued item: a stolen reservation can create at most BG_RESERVED_MAX_IDS items, for BG_RESERVED_MAX_AGE_SECONDS.
  const maxAge = reserved ? BG_RESERVED_MAX_AGE_SECONDS : BG_TOKEN_MAX_AGE_SECONDS;

  try {
    const user = await requireVerifiedUser();
    if (!(await checkRateLimit("backgroundTokenMint", user.id))) {
      const retryAfterMs = rateLimitRetryAfterMs("backgroundTokenMint");
      return NextResponse.json(
        { error: "rate_limited", retryAfterMs },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) } },
      );
    }
    const deviceId = await getDeviceId();
    // No device id, or one this account has not confirmed: the foreground path would stop at the step-up too.
    if (!deviceId || (await evaluateDevice(user.id, deviceId)).status === "unrecognized") {
      return NextResponse.json({ error: "device_check" }, { status: 403, headers: NO_STORE });
    }
    const token = await mintBackgroundToken({ userId: user.id, requestIds: wanted.requestIds, kinds: wanted.kinds, deviceId }, sessionSecret(), maxAge);
    return NextResponse.json(
      { error: null, token, expiresAt: Date.now() + maxAge * 1000 },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
    console.error("[uploads/background-token] failed");
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: NO_STORE });
  }
}
