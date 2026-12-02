"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

// Someone working on the screen sees a new message within a few seconds; a screen left open with nobody touching
// it asks less and less often (each ask is a call to the server, all day long on a support desk left open)
const FAST_MS = 4_000;
const SLOW_MS = 15_000;
const IDLE_MS = 30_000;
const SLOW_AFTER = 2 * 60_000;
const IDLE_AFTER = 10 * 60_000;

/** How long to wait before the next ask, from how long ago someone touched the screen or something moved. */
export function nextDelay(quietForMs: number) {
  if (quietForMs >= IDLE_AFTER) return IDLE_MS;
  if (quietForMs >= SLOW_AFTER) return SLOW_MS;
  return FAST_MS;
}

/**
 * Keeps an open screen current without F5: while the tab is in front, asks `src` for the version of what is on
 * the screen, and reloads the screen's data when it moved. Only the data reloads: the message being typed, the
 * open tab and the scroll stay where they are. Every 4 s while someone uses the screen, slower when nobody does,
 * right away when the tab comes back to the front or someone touches it after a quiet while.
 */
export function LiveRefresh({ src, version }: { src: string; version: string }) {
  const router = useRouter();
  // What the screen shows now; a reload brings the new version along
  const shown = useRef(version);
  useEffect(() => {
    shown.current = version;
  }, [version]);

  useEffect(() => {
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastActive = Date.now();
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(tick, nextDelay(Date.now() - lastActive));
    };
    const check = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const res = await fetch(src, { cache: "no-store" });
        if (!res.ok) return;
        const { version: latest } = (await res.json()) as { version: string };
        if (latest !== shown.current) {
          shown.current = latest;
          lastActive = Date.now();
          router.refresh();
        }
      } catch {
        // Offline for a moment: the next round catches up
      } finally {
        busy = false;
      }
    };
    const tick = async () => {
      await check();
      schedule();
    };
    const onActive = () => {
      const wasQuiet = Date.now() - lastActive >= SLOW_AFTER;
      lastActive = Date.now();
      // Back after a quiet while: catch up now instead of waiting for the slow round
      if (wasQuiet) void tick();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      lastActive = Date.now();
      void tick();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pointerdown", onActive);
    window.addEventListener("keydown", onActive);
    window.addEventListener("scroll", onActive, { passive: true, capture: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pointerdown", onActive);
      window.removeEventListener("keydown", onActive);
      window.removeEventListener("scroll", onActive, { capture: true });
    };
  }, [src, router]);

  return null;
}
