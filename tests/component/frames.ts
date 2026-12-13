import { act } from "react";
import { onTestFinished, vi } from "vitest";

// Holds animation frames until the test calls the returned `nextFrame`, so the
// test can place work between two frames, as a busy browser does. Call it inside
// a test; the real frame functions come back when the test ends.
export function holdAnimationFrames() {
  const frames = new Map<number, FrameRequestCallback>();
  let lastFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++lastFrame, callback);
    return lastFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  // Runs the frames requested so far. Frames they request wait for the next call.
  return function nextFrame() {
    const due = [...frames.values()];
    frames.clear();
    act(() => {
      for (const callback of due) callback(performance.now());
    });
  };
}
