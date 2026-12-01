// The client-safe half of original-video-save.ts (no zod: client bundles stay free of it, client-bundle-zod.test.ts):
// what a "may this video offer Save?" question looks like. The route validates with videoSaveTargetSchema.

export const VIDEO_SAVE_MAX_TARGETS = 50;

export type VideoSaveTarget = { kind: "post" | "message"; id: string };

export function videoSaveKey(target: VideoSaveTarget): string {
  return `${target.kind}:${target.id}`;
}
