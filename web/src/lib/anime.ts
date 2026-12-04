"use client";

import { createScope } from "animejs";
import { useEffect, type DependencyList, type RefObject } from "react";

/**
 * Runs anime.js (v4) animations inside a scope rooted at `root`, so selectors resolve within
 * the component and everything is reverted on unmount or when `deps` change. Skipped entirely
 * for users who ask the OS for reduced motion.
 */
export function useAnime(root: RefObject<HTMLElement | SVGElement | null>, setup: () => void, deps: DependencyList) {
  useEffect(() => {
    if (!root.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const scope = createScope({ root: root.current }).add(setup);
    return () => {
      scope.revert();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
