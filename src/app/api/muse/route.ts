import type { NextRequest } from "next/server";
import { createMuse } from "@/app/actions/muse";
import { handleCreateRoute } from "@/lib/create-route-handler";

/** createMuse for the Muse composer and share-in as a plain route (see /api/stories). Idempotent on clientRequestId. */
export async function POST(request: NextRequest) {
  return handleCreateRoute(request, "api/muse", (fd) => createMuse(fd));
}
