import type { NextRequest } from "next/server";
import { createStory } from "@/app/actions/stories";
import { handleCreateRoute } from "@/lib/create-route-handler";

/**
 * createStory for the Story composer and share-in, as a plain route the browser calls with its own timeout and abort
 * (posting-client.ts) instead of through the tab's Server Action queue, which has neither (see /api/posts). The body is
 * the composer's FormData with a clientRequestId; createStory does every check itself and is idempotent on that key.
 */
export async function POST(request: NextRequest) {
  return handleCreateRoute(request, "api/stories", (fd) => createStory(fd));
}
