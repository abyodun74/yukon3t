import { NextResponse } from "next/server";
import { z } from "zod";
import { requireVerifiedViewer, AuthError } from "@/lib/auth-guards";
import { originalVideoSaveAllowed } from "@/lib/original-video-save";
import { VIDEO_SAVE_MAX_TARGETS } from "@/lib/original-video-save-shared";

const videoSaveTargetSchema = z.object({ kind: z.enum(["post", "message"]), id: z.string().cuid() });
const bodySchema = z.object({ targets: z.array(videoSaveTargetSchema).min(1).max(VIDEO_SAVE_MAX_TARGETS) });

/**
 * Whether each post / chat-message video may offer Save for its original file (src/lib/original-video-save.ts). A
 * route, not a Server Action: Next runs a page's Server Actions one at a time, so a chat full of videos asking this
 * would hold up sending messages. The client batches every video on screen into one request
 * (src/lib/use-original-video-save.ts). Read-only; guests may ask (they see public posts). Anything refused or failed
 * answers false (`allowed` holds only the keys asked about).
 */
export async function POST(request: Request) {
  let viewer;
  try {
    viewer = await requireVerifiedViewer();
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ allowed: {} }, { status: 401 });
    throw err;
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ allowed: {} }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ allowed: {} }, { status: 400 });

  const allowed = await originalVideoSaveAllowed(viewer.id, parsed.data.targets);
  return NextResponse.json(
    { allowed: Object.fromEntries(allowed) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
