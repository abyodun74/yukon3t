#import <Capacitor/Capacitor.h>

// Registers BackgroundUploadPlugin.swift with Capacitor's bridge (same mechanism as ShareReceiverPlugin.m). The class name
// also needs to be in packageClassList: scripts/fix-ios-package-class-list.mjs (LOCAL_PLUGIN_CLASSES).
CAP_PLUGIN(BackgroundUploadPlugin, "BackgroundUpload",
  CAP_PLUGIN_METHOD(stageChunk, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(enqueue, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(cancel, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(cancelForUser, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(list, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(drain, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(ack, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(getTokenStore, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(setTokenStore, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(clearTokenStore, CAPPluginReturnPromise);
  CAP_PLUGIN_METHOD(kick, CAPPluginReturnPromise);
)
