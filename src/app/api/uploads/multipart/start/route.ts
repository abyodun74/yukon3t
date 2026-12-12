import type { NextRequest } from "next/server";
import { startMultipartUpload } from "@/app/actions/media";
import { handleCreateRoute } from "@/lib/create-route-handler";

/**
 * Starting a multipart video upload as a plain route the composers call with their own timeout and abort (upload-client.ts, post-composer.tsx) instead
 * of the startMultipartUpload Server Action: a tab's Server Actions run one at a time with no timeout, so one that never settled blocked
 * every later upload. The action does every check itself; this adds the same-origin guard, 401 and 500 mapping.
 */
export async function POST(request: NextRequest) {
  return handleCreateRoute(request, "uploads/multipart/start", (fd) => startMultipartUpload(fd));
}
