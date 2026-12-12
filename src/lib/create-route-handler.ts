import { NextResponse, type NextRequest } from "next/server";
import { AuthError } from "@/lib/auth-guards";
import { reportForbiddenRequest } from "@/lib/forbidden-request-report";
import { isSameOriginUploadRequest } from "@/lib/upload-route-guard";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The shared body of the create routes (POST /api/stories, /api/muse, /api/collab, the same contract as /api/posts):
 * same-origin guard, FormData body, the caller's own checks in `run`, then
 *   - `run` returned `{ error: "rate_limited", retryAfterMs }` -> 429 + Retry-After (the client waits quietly and sends
 *     the same request again);
 *   - any other returned value -> 200 JSON (the server's verdict: `{ error: null, ... }` or `{ error: "<code>" }`);
 *   - AuthError -> 401 `unauthorized`;
 *   - any other throw -> 500 `server_error` (not a verdict: the work may or may not have been stored, so the client
 *     repeats the request with the same clientRequestId, which `run` answers with success if it exists).
 */
export async function handleCreateRoute(
  request: NextRequest,
  tag: string,
  run: (formData: FormData) => Promise<Record<string, unknown>>,
): Promise<NextResponse> {
  if (!isSameOriginUploadRequest(request.headers)) {
    reportForbiddenRequest(tag, request.headers);
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
  }
  try {
    const result = await run(formData);
    if (result.error === "rate_limited") {
      const retryAfterMs = typeof result.retryAfterMs === "number" ? result.retryAfterMs : undefined;
      const headers: Record<string, string> = { ...NO_STORE };
      if (retryAfterMs) headers["Retry-After"] = String(Math.max(1, Math.ceil(retryAfterMs / 1000)));
      return NextResponse.json(result, { status: 429, headers });
    }
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
    }
    console.error(`[${tag}] threw`, err);
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: NO_STORE });
  }
}
