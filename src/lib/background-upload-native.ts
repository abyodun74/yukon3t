"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";

// The web side of the native background uploader (Android: BackgroundUploadPlugin.java + BackgroundUploadWorker.java,
// WorkManager; iOS: BackgroundUploadPlugin.swift, a background URLSession). The posting outbox (post-outbox.ts) hands
// a queued post to it when the post cannot be sent right now, so it keeps sending after the app was swiped away.
// Feature-detected: browsers and builds without the plugin never touch it.

export type NativeFileSpec = {
  fileId: string;
  uploadKind: string;
  name: string;
  mime: string;
  /** The form field this upload's URL goes into when the create call is made. */
  field: string;
  /** Several uploads share the field as a JSON array (post images, "mediaUrls"). */
  asArray?: boolean;
  /** Already uploaded: nothing to stage, the URL only goes into the create call. */
  resultUrl?: string;
};

export type NativeEnqueue = {
  id: string;
  userId: string;
  clientRequestId: string;
  kind: "story" | "muse" | "collab" | "post";
  token: string;
  tokenExpiresAt: number;
  origin: string;
  fields: [string, string][];
  files: NativeFileSpec[];
  arrayTail: string[];
};

export type NativeJobResult = { id: string; userId: string; ok: boolean; code?: string; at?: number };

export interface BackgroundUploadPlugin {
  stageChunk(options: { id: string; fileId: string; base64: string; first: boolean }): Promise<void>;
  enqueue(options: NativeEnqueue): Promise<void>;
  cancel(options: { id: string }): Promise<void>;
  cancelForUser(options: { userId: string }): Promise<void>;
  list(): Promise<{ jobs: { id: string; userId: string }[] }>;
  drain(options: { userId: string }): Promise<{ results: NativeJobResult[] }>;
  /** Forgets results the web layer has applied (drain keeps them until then). */
  ack(options: { ids: string[] }): Promise<void>;
  /** The reserved-token JSON, kept ONLY in the app's native private storage. */
  getTokenStore(): Promise<{ value?: string }>;
  setTokenStore(options: { value: string }): Promise<void>;
  clearTokenStore(): Promise<void>;
  kick(): Promise<void>;
  addListener(event: "backgroundUploadResult", handler: (result: NativeJobResult) => void): Promise<{ remove: () => Promise<void> }>;
}

export const BackgroundUpload = registerPlugin<BackgroundUploadPlugin>("BackgroundUpload");

/** True only inside the native app whose build carries the plugin (older builds, browsers and iOS-without-it: false). */
export function backgroundUploadAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("BackgroundUpload");
  } catch {
    return false;
  }
}
