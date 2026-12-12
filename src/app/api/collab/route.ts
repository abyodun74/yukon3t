import type { NextRequest } from "next/server";
import { createCollab } from "@/lib/collab-create-server";
import { handleCreateRoute } from "@/lib/create-route-handler";

/** Creates a Collab for the /collab/new form as a plain route (see /api/stories). Idempotent on clientRequestId. */
export async function POST(request: NextRequest) {
  return handleCreateRoute(request, "api/collab", (fd) => createCollab(fd));
}
