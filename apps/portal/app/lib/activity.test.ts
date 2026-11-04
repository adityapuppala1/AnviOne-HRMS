import { it, expect, vi } from "vitest";
import { trackActivity, lastActive } from "./activity";
it("ignores programmatic scroll but counts actual pointer, keyboard, touch and wheel input", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-04T12:00:00Z"));
  const listeners = new Map<string, () => void>(),
    values = new Map<string, string>();
  vi.stubGlobal("window", {
    addEventListener: (name: string, handler: () => void) =>
      listeners.set(name, handler),
    removeEventListener: (name: string) => listeners.delete(name),
  });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  let stop: (() => void) | undefined;
  try {
    stop = trackActivity();
    const initial = lastActive();
    vi.advanceTimersByTime(1000);
    expect(listeners.has("scroll")).toBe(false);
    listeners.get("scroll")?.();
    expect(lastActive()).toBe(initial);
    for (const name of ["pointerdown", "keydown", "touchstart", "wheel"]) {
      vi.advanceTimersByTime(1000);
      listeners.get(name)?.();
      expect(lastActive()).toBe(Date.now());
    }
    stop();
    expect(listeners.size).toBe(0);
  } finally {
    stop?.();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
