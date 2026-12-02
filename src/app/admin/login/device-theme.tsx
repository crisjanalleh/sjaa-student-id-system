"use client";

import { useLayoutEffect } from "react";
import { applySavedTheme } from "@/lib/preferences";

/**
 * Sign-in stays Light-first. The workspace theme is restored after navigation.
 */
export default function DeviceTheme() {
  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-theme", "light");
    return () => applySavedTheme();
  }, []);
  return null;
}
