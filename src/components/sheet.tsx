"use client";

import { AnimatePresence, useDragControls, useIsPresent, type PanInfo } from "motion/react";
// The small `m` components: animation and drag code is loaded lazily by MotionProvider (root layout).
import * as m from "motion/react-m";
import { X } from "lucide-react";
import { useEffect, useId, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { hapticImpact } from "@/lib/haptics";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { registerOverlay, type OverlayKind } from "@/lib/overlay-registry";
import type { OverlayLayer } from "@/lib/overlay-layers";
import { OverlayPortal, useOverlayLang, useOverlayZ } from "@/components/overlay-root";
import { useUiText } from "@/components/ui-text";

type SheetVariant = "dialog" | "bottom-sheet";

/**
 * Shared chrome for every modal/dialog in the app — replaces each one
 * hand-rolling its own backdrop + panel + open/close mechanics (share,
 * report, likers, recorders, channel settings, the muse composer, etc.;
 * see the apple-design skill's "spatial consistency"/"materials" sections
 * for why this needed to be one component, not ~20 slightly-different
 * ones). Two things no amount of per-component CSS tweaking could fix on
 * its own:
 *
 * - A real exit animation. The old `.animate-modal-panel-in` CSS class
 *   (still used by anything not yet migrated onto this) only ever played
 *   on mount — `onClose` just unmounted the component, so every modal
 *   popped in smoothly and vanished instantly. AnimatePresence here keeps
 *   the panel mounted for exactly as long as its exit animation takes,
 *   and that exit mirrors the entrance (HIG's "enters and exits along the
 *   same path").
 * - A real material. `.hig-material` (globals.css) + backdrop-blur
 *   instead of a flat `bg-surface`, with the reduced-transparency/
 *   contrast fallback that marker class already wires up.
 *
 * `variant="bottom-sheet"` adds a drag-to-dismiss handle — `drag`/
 * `dragElastic` below are motion's own built-in rubber-banding and
 * velocity tracking, not hand-rolled physics; `dragMomentum` (on by
 * default) is what gives a fast downward flick its own inertia instead of
 * stopping the instant the pointer lifts. Dragging is never the only way
 * out, though (Voice Control and VoiceOver users can't perform it): a
 * titled sheet has its own Close button, Escape closes any sheet, and an
 * untitled one is expected to render its own cancel/dismiss button.
 *
 * Accessibility lives here too, so all ~20 callers get it at once: the
 * dialog is named after its title (or `ariaLabel`, for a sheet that renders
 * its own heading), focus moves into it on open and back to whatever opened
 * it on close — see useDialogFocus.
 *
 * Layering (2026-11-14): every sheet is portaled into the root overlay host
 * (#overlay-root, src/components/overlay-root.tsx) instead of rendering inside
 * whatever opened it, and takes its z-index from the one overlay scale
 * (src/lib/overlay-layers.ts): `layer` ("sheet" by default, "confirm" for
 * ConfirmDialog), raised to one above the overlay it was opened from (a sheet
 * from the Story viewer, from a call, from another sheet). While open it is
 * registered in the overlay registry (src/lib/overlay-registry.ts), so a
 * starting call closes it (`closeOnCallStart`, on by default).
 */
export function Sheet({
  open,
  onClose,
  variant = "dialog",
  responsive = false,
  title,
  ariaLabel,
  children,
  panelClassName,
  panelStyle,
  bodyClassName,
  dragFromHandle = false,
  layer = "sheet",
  closeOnCallStart = true,
  onExitComplete,
  stopEventPropagation = false,
  lang,
  dir,
}: {
  open: boolean;
  onClose: () => void;
  variant?: SheetVariant;
  /** bottom-sheet only: becomes a centered dialog at the `sm` breakpoint instead of staying bottom-anchored — same responsive switch muse-composer.tsx/review-prompt-gate.tsx's own hand-rolled modals used (a touch-first bottom sheet makes less sense once there's a mouse pointer and real screen width). Drag-to-dismiss stays active at every width — harmless on desktop, just rarely used there. */
  responsive?: boolean;
  /** Omit for a panel that renders its own heading — not every migrated modal used a plain string title. */
  title?: ReactNode;
  /** Accessible name for a sheet with no `title` (one that renders its own heading, or none at all) — ignored when `title` is set, since the visible title already names the dialog. */
  ariaLabel?: string;
  children: ReactNode;
  /** Extra width/sizing classes for the panel — each modal's own content decides this (max-w-sm vs max-w-md, etc.). */
  panelClassName?: string;
  /** bottom-sheet only: extra inline style for the panel (merged after its own safe-area padding), e.g. CSS variables a caller's panel class reads. */
  panelStyle?: CSSProperties;
  /** bottom-sheet only: replaces the default "px-4 pb-4" wrapper around `children` (a sheet that lays out its own fixed header/scroll/footer regions passes a flex column here). */
  bodyClassName?: string;
  /** bottom-sheet only: drag-to-dismiss starts only from the grabber and title row, never from the content. For a sheet whose content scrolls: a whole-panel drag sets touch-action pan-x on the panel, so a downward swipe inside the list would move the sheet instead of scrolling it. Off by default, so every other sheet keeps its whole-panel drag. */
  dragFromHandle?: boolean;
  /** For a sheet whose wording is in the reader's language while the screen under it is English (see ui-text.tsx): a sheet inside an already-translated screen inherits both and passes neither. */
  lang?: string;
  dir?: "ltr" | "rtl";
  /** Which tier of the overlay scale (src/lib/overlay-layers.ts) this sheet sits on: "sheet" (pickers, menus, forms), "confirm" (ConfirmDialog) or "sessionSwitch" (the end-current-session prompt, above calls and the ring). Opened from inside another overlay it always lands one above that overlay. */
  layer?: Extract<OverlayLayer, "sheet" | "confirm" | "sessionSwitch">;
  /** Closed (through onClose) when a call starts, so a started call never sits behind the sheet that started it. Off only for a sheet whose onClose has side effects a call start must not trigger (CallButton's own "Calling…" sheet, whose onClose cancels the call). */
  closeOnCallStart?: boolean;
  /** Runs once the close animation has finished and the sheet is gone from the screen: lets a caller open the next overlay only after this one has left (create picker -> Story composer). */
  onExitComplete?: () => void;
  /** Stops taps and pointer events inside the sheet from reaching the React tree that rendered it (a portal still bubbles React events through it): for a dialog opened from a tappable surface (Story viewer tap zones, a post card). */
  stopEventPropagation?: boolean;
}) {
  const titleId = useId();
  const dialogRef = useDialogFocus<HTMLDivElement>(open, onClose);
  const z = useOverlayZ(layer);
  // A portaled sheet can't inherit lang/dir from the part of the page that opened it, so an English part
  // (EnglishOnly) hands them over through context; explicit props win.
  const inherited = useOverlayLang();
  const sheetLang = lang ?? inherited?.lang;
  const sheetDir = dir ?? inherited?.dir;
  // Registered while open, so closeAllOverlays() (a call starting) can close it. The latest onClose is read through
  // a ref: callers pass inline arrows, and re-registering on every render would be pointless churn.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open || !closeOnCallStart) return undefined;
    const kind: OverlayKind = layer === "confirm" ? "confirm" : "sheet";
    return registerOverlay(() => onCloseRef.current(), kind);
  }, [open, closeOnCallStart, layer]);
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const content = (
    <AnimatePresence onExitComplete={onExitComplete}>
      {open && (
        <SheetBackdrop
          dialogRef={dialogRef}
          zIndex={z}
          safeAreaPadding={variant !== "bottom-sheet"}
          className={
            variant === "bottom-sheet"
              ? `fixed inset-0 flex items-end justify-center bg-black/60 outline-none ${responsive ? "sm:items-center sm:p-4" : ""}`
              : // items-start + the panel's own my-auto (see DialogPanel), not
                // items-center: both center a panel that fits, but when the
                // panel is taller than the screen (a long form at a large
                // iOS text size) items-center pushes its top — the title and
                // Close button — above the viewport where no scroll can
                // reach it. Auto margins collapse to 0 instead, so the panel
                // starts at the top and this backdrop scrolls to the rest.
                // Top/bottom gutters come from SheetBackdrop's safe-area
                // padding (Dynamic Island / status bar, home indicator).
                "fixed inset-0 flex items-start justify-center overflow-y-auto overscroll-contain bg-black/60 px-4 outline-none"
          }
          onClose={onClose}
          labelledBy={title !== undefined ? titleId : undefined}
          label={title !== undefined ? undefined : ariaLabel}
          lang={sheetLang}
          dir={sheetDir}
        >
          {variant === "bottom-sheet" ? (
            <BottomSheetPanel
              onClose={onClose}
              title={title}
              titleId={titleId}
              responsive={responsive}
              panelClassName={panelClassName}
              panelStyle={panelStyle}
              bodyClassName={bodyClassName}
              dragFromHandle={dragFromHandle}
            >
              {children}
            </BottomSheetPanel>
          ) : (
            <DialogPanel onClose={onClose} title={title} titleId={titleId} panelClassName={panelClassName}>
              {children}
            </DialogPanel>
          )}
        </SheetBackdrop>
      )}
    </AnimatePresence>
  );
  return (
    <OverlayPortal z={z}>
      {stopEventPropagation ? (
        <div className="contents" onClick={stop} onPointerDown={stop} onPointerUp={stop}>
          {content}
        </div>
      ) : (
        content
      )}
    </OverlayPortal>
  );
}

// The dialog variant's top/bottom gutters: never under the Dynamic Island / status bar or the home indicator
// (viewport-fit=cover, so env() is the real inset; --status-bar-inset-top / --safe-area-inset-bottom are the
// Android edge-to-edge fallbacks nav.tsx also uses).
const SAFE_AREA_PADDING: CSSProperties = {
  paddingTop: "max(1rem, env(safe-area-inset-top), var(--status-bar-inset-top, 0px))",
  paddingBottom: "max(1rem, env(safe-area-inset-bottom), var(--safe-area-inset-bottom, 0px))",
};

/**
 * The full-screen backdrop, and the dialog element itself. AnimatePresence keeps it mounted after `open` turns false,
 * for as long as its exit animation takes: still covering the whole screen at its layer, but fading to nothing. From that
 * moment it must stop being in the way, or it is an invisible layer catching every tap and scroll (each one landing
 * on onClose again, for a sheet that is already closed) until the animation is done; and for good if that animation
 * never finishes, which is what a page whose animation frames have stopped (a WebView paused in the background) can
 * leave behind. So once it is exiting it lets touches through, stops calling onClose and is no longer announced as a
 * modal dialog (other code treats an aria-modal element as an open sheet).
 */
function SheetBackdrop({
  dialogRef,
  zIndex,
  safeAreaPadding,
  className,
  onClose,
  labelledBy,
  label,
  lang,
  dir,
  children,
}: {
  dialogRef: Ref<HTMLDivElement>;
  zIndex: number;
  safeAreaPadding: boolean;
  className: string;
  onClose: () => void;
  labelledBy?: string;
  label?: string;
  lang?: string;
  dir?: "ltr" | "rtl";
  children: ReactNode;
}) {
  const isPresent = useIsPresent();
  return (
    <m.div
      ref={dialogRef}
      className={className}
      style={{ zIndex, ...(safeAreaPadding ? SAFE_AREA_PADDING : null), ...(isPresent ? null : { pointerEvents: "none" as const }) }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={isPresent ? onClose : undefined}
      role="dialog"
      aria-modal={isPresent ? "true" : undefined}
      aria-hidden={isPresent ? undefined : true}
      aria-labelledby={labelledBy}
      aria-label={label}
      tabIndex={-1}
      lang={lang}
      dir={dir}
    >
      {children}
    </m.div>
  );
}

// No overshoot: a plain ease-out tween whose curve never passes its target
// (every control point is within 0..1), so the dialog fades and scales up
// from 0.97 and stops dead. A fade+scale from the panel's own center (not a
// fixed offset), same spatial idea as a popover scaling from its trigger.
// NOT a spring with `damping: 1`: in motion `damping` is the raw physics
// coefficient (stiffness defaults to 100), so `damping: 1` is a damping
// ratio of 0.05, a long wobble, and it also overrides `duration`. That is
// what made every sheet bounce on open (sheet-springs.test.ts).
const DIALOG_TRANSITION = { type: "tween" as const, duration: 0.2, ease: [0.22, 1, 0.36, 1] as const };

function DialogPanel({
  onClose,
  title,
  titleId,
  panelClassName,
  children,
}: {
  onClose: () => void;
  title?: ReactNode;
  titleId: string;
  panelClassName?: string;
  children: ReactNode;
}) {
  const closeLabel = useUiText().t.close;
  // panelClassName appends rather than truly overrides (two same-specificity
  // Tailwind classes setting the same property resolve by generated-CSS
  // order, not source order, so appending a conflicting max-w-* after the
  // base one here would be unreliable either way) — dropping the base
  // max-w-sm whenever the caller supplies its own is what actually makes
  // a width override behave predictably.
  const widthOverride = panelClassName?.includes("max-w-");
  return (
    <m.div
      className={`hig-material my-auto w-full ${widthOverride ? "" : "max-w-sm"} rounded-xl border border-line bg-surface/90 p-4 backdrop-blur-xl ${panelClassName ?? ""}`}
      initial={{ opacity: 0, y: 12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.97 }}
      transition={DIALOG_TRANSITION}
      onClick={(e) => e.stopPropagation()}
    >
      {title !== undefined && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id={titleId} className="min-w-0 text-sm font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={closeLabel} className="shrink-0 text-foreground-soft hover:text-danger">
            <X size={18} aria-hidden />
          </button>
        </div>
      )}
      {children}
    </m.div>
  );
}

// The sheet glides up and stops exactly on its final position: an iOS-like
// ease-out tween, no overshoot or settle wobble (the owner asked for no
// bouncing when anything opens). Same exit path in reverse. See
// DIALOG_TRANSITION for why this is not a `damping: 1` spring; any spring
// here must have a damping ratio >= 1 (sheet-springs.test.ts).
const SHEET_TRANSITION = { type: "tween" as const, duration: 0.3, ease: [0.32, 0.72, 0, 1] as const };
// Release spring-back after a short drag: damping ratio
// 50 / (2*sqrt(600)) ~ 1.02, so it returns to rest without wobbling.
const SHEET_DRAG_TRANSITION = { bounceStiffness: 600, bounceDamping: 50 };
// Past this downward drag distance (or a fast-enough downward flick,
// DISMISS_VELOCITY below, regardless of distance), the sheet dismisses
// instead of springing back — same "use velocity, not just position, to
// decide reverse vs. commit" rule as the skill's Quick Reference table.
const DISMISS_DISTANCE_PX = 120;
const DISMISS_VELOCITY_PX_PER_S = 800;

function BottomSheetPanel({
  onClose,
  title,
  titleId,
  responsive,
  panelClassName,
  panelStyle,
  bodyClassName,
  dragFromHandle,
  children,
}: {
  onClose: () => void;
  title?: ReactNode;
  titleId: string;
  responsive?: boolean;
  panelClassName?: string;
  panelStyle?: CSSProperties;
  bodyClassName?: string;
  dragFromHandle?: boolean;
  children: ReactNode;
}) {
  const closeLabel = useUiText().t.close;
  const dragControls = useDragControls();
  // dragFromHandle: the grabber and title row start the drag themselves (the panel's own listener is off). A press on
  // a button there (Close) is left alone so it stays a plain tap.
  function startHandleDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if ((e.target as Element | null)?.closest?.("button, a, input, textarea, select")) return;
    dragControls.start(e);
  }
  const handleProps = dragFromHandle ? { onPointerDown: startHandleDrag, style: { touchAction: "none" as const } } : {};
  // Only handles the DISMISS decision — a non-dismissing release needs no
  // code of its own: dragConstraints={{top:0, bottom:0}} already makes
  // motion auto-spring the panel back to y:0 the instant the drag ends,
  // same as any native sheet's "didn't drag far/fast enough" snap-back.
  function handleDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.y > DISMISS_DISTANCE_PX || info.velocity.y > DISMISS_VELOCITY_PX_PER_S) {
      hapticImpact("light");
      onClose();
    }
  }

  // Same override-vs-append reasoning as DialogPanel's own widthOverride.
  const widthOverride = panelClassName?.includes("max-w-");
  return (
    <m.div
      className={`hig-material w-full ${widthOverride ? "" : "max-w-lg"} rounded-t-2xl border-t border-x border-line bg-surface/90 backdrop-blur-xl ${responsive ? "sm:rounded-2xl sm:max-w-sm" : ""} ${panelClassName ?? ""}`}
      style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))", ...panelStyle }}
      initial={{ y: "100%" }}
      animate={{ y: 0 }}
      exit={{ y: "100%" }}
      transition={SHEET_TRANSITION}
      drag="y"
      dragListener={!dragFromHandle}
      dragControls={dragFromHandle ? dragControls : undefined}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragTransition={SHEET_DRAG_TRANSITION}
      // Free movement downward (1 = no added resistance — there's really
      // nothing below to "hold it back" except the dismiss decision
      // itself), real rubber-band resistance upward (there's nowhere
      // further up to reveal, so dragging up should visibly push back).
      dragElastic={{ top: 0.15, bottom: 1 }}
      onDragEnd={handleDragEnd}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Drag handle — a visual affordance, not the only draggable area;
          the whole panel is the drag target (motion's `drag` prop above
          applies to this entire m.div), matching how a real iOS
          sheet can be dragged from its header, not just a tiny grabber.
          With dragFromHandle, only this grabber and the title row start
          the drag (see startHandleDrag), so scrollable content scrolls. */}
      <div className="flex shrink-0 justify-center pb-1 pt-2" aria-hidden {...handleProps}>
        <div className="h-1 w-9 rounded-full bg-foreground-soft/30" />
      </div>
      {title !== undefined && (
        <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2" {...handleProps}>
          <h2 id={titleId} className="min-w-0 text-sm font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={closeLabel} className="shrink-0 text-foreground-soft hover:text-danger">
            <X size={18} aria-hidden />
          </button>
        </div>
      )}
      <div className={bodyClassName ?? "px-4 pb-4"}>{children}</div>
    </m.div>
  );
}
