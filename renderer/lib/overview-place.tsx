"use client";

/**
 * overview-place — where the user last was on the Overview: the month, the
 * view (one week / whole month / yearly costs) and the picked pay week.
 *
 * Why it exists (user report, Jan 2 2027: "I was updating the Bills and going
 * back to overview then back to income … then back to overview … it feels a
 * little worse now than it did before"). Until the graphite redesign the
 * Overview showed every pay week at once. Since then one of them is PICKED,
 * and the page forgot the pick, the view and the month each time it was left,
 * so every trip to Bills or Income ended with finding the same week again.
 *
 * Kept in memory only: a new start of the app opens on the current pay week,
 * and so does a new day, or the page would go on showing last week's pick.
 * Outside the provider (tests, the phone's parity test) nothing is remembered
 * and the Overview opens as it always did.
 */
import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";

export type OverviewMode = "week" | "month" | "year";

export interface OverviewPlace {
  year: number;
  /** 0–11, like `Date.getMonth()`. */
  month: number;
  mode: OverviewMode;
  /** The pay week the user picked in that month (its index); null = none, so the one that covers today. */
  week: number | null;
}

interface OverviewPlaceMemory {
  /** Today's place, or null when there is none. */
  recall: () => OverviewPlace | null;
  /** Note a part of it; the rest stays as it was. */
  remember: (part: Partial<OverviewPlace>) => void;
}

const FORGETFUL: OverviewPlaceMemory = { recall: () => null, remember: () => {} };

const OverviewPlaceContext = createContext<OverviewPlaceMemory>(FORGETFUL);

export const OverviewPlaceProvider = ({ children }: { children: ReactNode }) => {
  // A ref, not state: noting the place must not redraw the app.
  const kept = useRef<{ day: string; place: OverviewPlace } | null>(null);
  const memory = useMemo<OverviewPlaceMemory>(() => {
    const recall = () => (kept.current?.day === new Date().toDateString() ? kept.current.place : null);
    return {
      recall,
      remember: (part) => {
        const now = new Date();
        const before = recall() ?? { year: now.getFullYear(), month: now.getMonth(), mode: "week" as const, week: null };
        kept.current = { day: now.toDateString(), place: { ...before, ...part } };
      },
    };
  }, []);
  return <OverviewPlaceContext.Provider value={memory}>{children}</OverviewPlaceContext.Provider>;
};

/** The Overview's memory of its own place. */
export const useOverviewPlace = (): OverviewPlaceMemory => useContext(OverviewPlaceContext);
