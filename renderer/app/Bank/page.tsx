"use client";

/**
 * /Bank route — thin Next.js entry point.
 *
 * The page itself is components/bank/BankPage.tsx: the user's bank
 * connections (one card per bank, its accounts as tiles) and the rules the
 * import has learned. Kept as a one-liner so routing stays separated from
 * view logic, matching the pattern used by every other route in this app.
 */

import { BankPage } from "../../components/bank/BankPage";

export default function Page() {
  return <BankPage />;
}
