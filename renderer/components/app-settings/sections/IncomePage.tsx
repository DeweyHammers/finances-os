"use client";

/**
 * IncomePage — the /Income route.
 *
 * The page itself — its frame (shared/Page), the income cards and the dialogs
 * — is IncomesSection in this same directory; edit that. This wrapper is what
 * the route imports and has been since the page had a panel of its own around
 * the section (until the graphite redesign, Dec 23 2026: `<Page>` is the frame
 * of every page now, and the section needs to hand it its title row).
 */

import { IncomesSection } from "./IncomesSection";

export function IncomePage() {
  return <IncomesSection />;
}
