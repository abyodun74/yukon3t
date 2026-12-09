"use client";

import { useEffect, useState } from "react";

/**
 * `value` once it has stopped changing for `ms` (a trailing debounce held in state). Used so a suggestion is worked out
 * after a typing pause, never per keystroke; the timer is cleared on every change and on unmount.
 */
export function useSettledValue<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
