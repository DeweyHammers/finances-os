/**
 * bank-merchant-key — who a bank transaction is with, as ONE stable name.
 *
 * The bank import ("assign once, never again", plans/bank-import.md) learns a
 * rule the first time a merchant shows up and applies it from then on. That
 * only works if the same merchant produces the same key every time, although
 * the bank's line for it changes with every purchase:
 *
 *   PURCHASE AUTHORIZED ON 12/01 CORNER MARKET #12 ANYTOWN CA S586274123456 CARD 1234
 *   PURCHASE AUTHORIZED ON 12/09 CORNER MARKET #12 ANYTOWN CA S586281765432 CARD 1234
 *
 * Both must come out as "Corner Market" (the name shown) and "corner market"
 * (the key a `BankRule` is stored and looked up by).
 *
 * Where the name comes from, in this order (plan → "The merchant key"):
 *   1. a PERSON-TO-PERSON payment is keyed on the RECIPIENT, never on the
 *      payment app — otherwise every payment sent through the same app would
 *      share one rule and land in one person's Plan item. Which transactions
 *      those are is read from the connector's own label for the party
 *      ("payment_app"), not from a list of app names;
 *   2. the connector's cleaned merchant name, when it gives one;
 *   3. a counterparty the connector labels as a merchant or marketplace;
 *   4. the bank's own description with the noise removed: dates, card digits,
 *      reference and store numbers, the city at the end.
 *
 * ONE MERCHANT, SEVERAL ENVELOPES (Dec 16 2026). A chain that sells groceries
 * and fuel reaches the bank under ONE merchant name; only the bank's line
 * tells the two apart, by a word:
 *
 *   PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #2409 ANYTOWN CA …      (the shop)
 *   PURCHASE AUTHORIZED ON 12/14 CORNER MARKET FUEL2409 ANYTOWN CA …   (the pumps)
 *
 * So a transaction has up to TWO names: the GENERAL one (the merchant, steps
 * 1–4 above: `name` / `key`) and, when the bank's line says more than the
 * merchant's name, a SPECIFIC one (`specific`: "Corner Market Fuel" /
 * "corner market fuel"). A rule may be stored under either key. The matching
 * (bank-matching.ts) looks the specific key up first and never applies a rule
 * of the general key to a line that says more — it asks instead.
 *
 * This file is pure (no React, no Refine, no Node APIs): the desktop, the
 * phone and the cloud job all import it, so a row's key is computed the same
 * way wherever it is looked at.
 *
 * WHAT IS VERIFIED AND WHAT IS NOT. The spike showed that about three in four
 * transactions carry a cleaned merchant name and roughly one in eight carry
 * neither a merchant name nor a named counterparty, so step 4 is needed. The
 * WORDING of real bank lines was never looked at (the repo is public and the
 * spike logs counts only), so the clean-up below is written against invented
 * lines in the common shapes US banks use. It does not have to be perfect: a
 * line it cleans badly still gives a key that is stable for THAT merchant, so
 * "assign once" holds; the cost of a miss is one extra question (and step 7
 * of the matching, "close to a rule", usually turns it into a one-tap yes).
 */

/** The fields of a bank transaction this file reads (connector-neutral). */
export interface MerchantSource {
  /** The connector's cleaned merchant name ("Corner Market"), when it has one. */
  merchantName?: string | null;
  /** The bank's own line for the transaction. */
  description?: string | null;
  /** The parties the connector names, each with the kind it gives them. */
  counterparties?: ReadonlyArray<{ name?: string | null; type?: string | null }> | null;
}

export interface MerchantIdentity {
  /** The name to show ("Corner Market"). Stored on the row as `bankMerchant`. */
  name: string;
  /** `normalizeMerchantKey(name)` — what a BankRule is stored and found by. */
  key: string;
  /** True when this is a payment to or from a person (keyed on that person). */
  personToPerson: boolean;
  /** Which of the four sources the name came from (for logs and tests). */
  source: "recipient" | "merchant-name" | "counterparty" | "description";
  /**
   * Present only when the bank's line says MORE than the merchant's name: the
   * merchant's name with the line's extra words ("Corner Market Fuel") and its
   * key ("corner market fuel"). This is then the name shown for the
   * transaction and the first key a rule is looked up by. Absent for a
   * person-to-person payment (keyed on the person, whatever the line says)
   * and when the name itself came from the line (there is nothing to compare).
   */
  specific?: { name: string; key: string };
}

/** The name to show for a transaction: the specific one when the bank's line gave one. Stored on the row as `bankMerchant`. */
export function shownMerchantName(identity: MerchantIdentity | null | undefined): string | null {
  return identity ? (identity.specific?.name ?? identity.name) : null;
}

/** The FIRST key a rule for a transaction is looked up by: the specific one when there is one, else the merchant's. */
export function ruleLookupKey(identity: MerchantIdentity | null | undefined): string | null {
  return identity ? (identity.specific?.key ?? identity.key) : null;
}

/**
 * The key form of a name: lower case, accents and apostrophes dropped, "&"
 * spelled out, everything that is not a letter or digit turned into one
 * space. "Corner Market", "CORNER MARKET" and "Corner-Market" all give
 * "corner market".
 *
 * A rule's `merchantKey` is ALWAYS made by this function and a row's key is
 * always `normalizeMerchantKey(row.bankMerchant)`, so the two can be compared
 * with `===` (and by the database's unique index).
 */
export function normalizeMerchantKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // the accents NFKD split off
    .toLowerCase()
    .replace(/['’`]/g, "") // "Joe's" → "joes", not "joe s"
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// ── Cleaning the bank's own description ─────────────────────────────────────

/**
 * Phrases a bank puts IN FRONT of the merchant. Stripped from the start,
 * repeatedly, before anything else. Order matters: longer phrases first.
 */
const LEADING_BOILERPLATE: RegExp[] = [
  /^(?:PURCHASE RETURN|RECURRING PAYMENT|PURCHASE|PAYMENT|WITHDRAWAL|DEPOSIT)\s+AUTHORIZED\s+ON\b/i,
  // "CHECKCARD 1203 DINER …": the four digits are the purchase's MMDD.
  /^CHECK\s?CARD(?:\s+PURCHASE)?(?:\s+\d{4})?\b/i,
  /^(?:POS|DEBIT CARD|DBT CRD|VISA|DEBIT)\s+(?:PURCHASE|DEBIT|PUR)\b/i,
  /^(?:POINT OF SALE|POS)\b/i,
  /^(?:RECURRING|PURCHASE)\b(?=\s)/i,
];

/**
 * Markers after which a bank line holds only references: ids, the card, the
 * account holder's own name. Everything from the marker on is dropped —
 * unless the marker opens the line, in which case only the marker goes.
 */
const TAIL_MARKERS =
  /\s(?:DIRECT DEP(?:OSIT)?|DIR DEP|PPD ID|WEB ID|CO ID|DES:|INDN:|ID:|REF(?:ERENCE)?\s*(?:#|NO\b|NUM\b|NUMBER\b)|CONF(?:IRMATION)?\s*#|TRACE\s*(?:#|NO\b|NUMBER\b)|CARD\s+(?:ENDING\b|\d{4}\b)|ATM ID\b).*$/i;

/** US state and territory codes: a two-letter word at the very end is one of these or stays. */
const US_STATES = new Set(
  (
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA " +
    "RI SC SD TN TX UT VT VA WA WV WI WY PR"
  ).split(" "),
);

/** First words of two-word city names ("SAN JOSE", "FORT WORTH"), so both words go with the state. */
const CITY_FIRST_WORDS = new Set(
  "SAN SANTA LOS LAS NEW FORT FT SAINT ST EL LA NORTH SOUTH EAST WEST N S E W MT MOUNT PORT LAKE PALM LONG DES SALT GRAND CAPE".split(" "),
);

/** Has at least one letter (a name word, as opposed to a number). */
const hasLetter = (token: string) => /[a-z]/i.test(token);
/** How many digits a token holds. */
const digitCount = (token: string) => (token.match(/\d/g) ?? []).length;

/**
 * True for a token that is a number of the store, the terminal, the phone or
 * the reference — never part of a merchant's name.
 */
function isNumberNoise(token: string): boolean {
  if (/^#/.test(token)) return true; // "#12", "#00421"
  if (/^[X*]+\d*$/i.test(token) && /[X*]{2,}/i.test(token)) return true; // "XXXXX1234", "****"
  if (/^\d[\d-]{6,}$/.test(token)) return true; // "800-555-0100"
  if (/^\d+$/.test(token)) return true; // a bare number (the caller keeps a leading one)
  // Letters and digits mixed with three or more digits: "S586274123456", "PP0ABC12XYZ".
  // "24HR" or "7ELEVEN" (one or two digits) are names and stay.
  return digitCount(token) >= 3;
}

/**
 * Labels a bank glues to a reference number ("REF123456", "CARD1234"). A
 * token that starts with one of these is a reference, not a word of the name.
 */
const GLUED_LABELS = new Set(
  "ref card id conf auth trace trn txn seq term pos atm store str loc acct tel ck chk check inv invoice order ord web tid mid".split(" "),
);

/**
 * A WORD glued to a store number: "FUEL2409" → "FUEL". Null for anything else.
 *
 * The bank writes the pumps of a chain as "… MARKET FUEL2409" and its shop as
 * "… MARKET #2409": the word is the only thing that tells the two apart, so
 * it must survive the clean-up (it used to be thrown away whole, as a store
 * number). Deliberately narrow: at least three letters, then three to six
 * digits and nothing else. One letter and a long number ("S586274123456") is a
 * reference; letters and digits mixed ("PP0ABC12XYZ") are one too; a word with
 * one or two digits ("STUDIO54") is a name and is kept whole, as before.
 */
function gluedWord(token: string): string | null {
  const match = /^([A-Za-z]{3,})\d{3,6}$/.exec(token);
  if (!match || GLUED_LABELS.has(match[1].toLowerCase())) return null;
  return match[1];
}

/** "CORNER MARKET" → "Corner Market". Only applied to a line with no lower-case letters. */
function titleCase(words: string[]): string {
  return words.map((w) => (/[a-z]/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(" ");
}

/**
 * The bank's line with the noise removed, as a displayable name:
 *
 *   "PURCHASE AUTHORIZED ON 12/01 CORNER MARKET #12 ANYTOWN CA S586274123456 CARD 1234" → "Corner Market"
 *   "ACME PAYROLL DIRECT DEP 121226 XXXXX1234 RIVERA ALEX"                              → "Acme Payroll"
 *   "CHECKCARD 1203 DINER ANYTOWN CA 24000000000000000000000"                           → "Diner"
 *   "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET FUEL2409 ANYTOWN CA S58… CARD 1234"     → "Corner Market Fuel"
 *
 * Returns "" when nothing is left (a line made of numbers only).
 */
export function cleanBankDescription(raw: string): string {
  // "*" is a separator in card lines ("SQ *COFFEE CART", "PAYPAL *STREAMBOX").
  let text = raw.replace(/\*/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return "";

  // 1. Phrases in front of the merchant, and the reference tail behind it.
  //    Both are repeated until the line stops changing, because stripping one
  //    can uncover another ("POS PURCHASE AUTHORIZED ON …").
  for (let changed = true; changed; ) {
    changed = false;
    for (const pattern of LEADING_BOILERPLATE) {
      const next = text.replace(pattern, "").trim();
      if (next !== text && next !== "") {
        text = next;
        changed = true;
      }
    }
  }
  // The space in front lets a marker be found right after the merchant; a
  // marker that OPENS the line is not matched (it needs something before it).
  text = text.replace(TAIL_MARKERS, "").trim();

  // 2. Dates: "ON 12/01", "12/01/26", "2026-12-01" — and an "AUTHORIZED ON"
  //    left in the middle of a line ("ATM WITHDRAWAL AUTHORIZED ON 12/05 …").
  text = text
    .replace(/\bAUTHORIZED\s+ON\b/gi, " ")
    .replace(/\b(?:ON\s+)?\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?!\S)/gi, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 3. Word by word. The first number AFTER the name ends the name: what
  //    follows a store number is the city, the state and more references
  //    ("CORNER MARKET #12 ANYTOWN CA …"). Numbers BEFORE any name word are
  //    kept when short ("7 ELEVEN", "1 800 FLOWERS", "24 HOUR GYM").
  const kept: string[] = [];
  let sawNameWord = false;
  for (const token of text.split(" ")) {
    if (!token) continue;
    // A word glued to a store number ("FUEL2409"): the word belongs to the
    // name, and the number ends it like any other store number.
    const glued = gluedWord(token);
    if (glued) {
      kept.push(glued);
      sawNameWord = true;
      break;
    }
    if (isNumberNoise(token)) {
      if (sawNameWord) break; // the name is over
      if (/^\d{1,4}$/.test(token)) kept.push(token); // a leading number that may be part of the name
      continue;
    }
    kept.push(token.replace(/[,;]+$/, ""));
    if (hasLetter(token)) sawNameWord = true;
  }
  // A leading number with no name word after it is not a name.
  if (!sawNameWord) return "";

  // 4. The city and state at the end, when no store number already cut them
  //    off: "DINER ANYTOWN CA" → "DINER", "CORNER MARKET SAN JOSE CA" →
  //    "CORNER MARKET". Only with three or more words, so a two-word name
  //    whose second word happens to be a state code ("PIZZA LA") survives.
  if (kept.length >= 3 && US_STATES.has(kept[kept.length - 1].toUpperCase())) {
    kept.pop(); // the state
    kept.pop(); // the city (its last word)
    if (kept.length >= 2 && CITY_FIRST_WORDS.has(kept[kept.length - 1].toUpperCase())) kept.pop();
  }

  const wasAllCaps = !/[a-z]/.test(raw);
  return wasAllCaps ? titleCase(kept) : kept.join(" ");
}

// ── Person-to-person payments ───────────────────────────────────────────────

/**
 * Payment apps recognised by the WORDING of a line, for a connector that does
 * not label the parties. This list is only the fallback and is deliberately
 * short: the main signal is a party the connector itself calls a
 * "payment_app" (the spike saw those labels on the real connection), whose
 * NAME then comes from the data — so an app that is not listed here, the
 * user's own included, is recognised all the same and nothing about any one
 * person's bank has to be written into this file.
 */
const KNOWN_PAYMENT_APPS = ["venmo", "paypal", "cash app", "cashapp", "apple cash"];

/** Words of a payment-app line that are not anyone's name (besides the app's own). */
const PAYMENT_FILLER = new Set("payment pmt transfer xfer inst instant money sent send received online cashout".split(" "));

/** The key forms of the payment apps this transaction's parties name. */
function paymentAppParties(source: MerchantSource): string[] {
  return (source.counterparties ?? [])
    .filter((c) => (c.type ?? "").toLowerCase() === "payment_app")
    .map((c) => normalizeMerchantKey(c.name ?? ""))
    .filter(Boolean);
}

/**
 * The person on the other side of a payment-app transaction, or:
 *   - `null`      — this is not a person-to-person payment;
 *   - `"unnamed"` — it is one, but the line names nobody. Such a transaction
 *                   gets NO key: keying it on the app would send every payment
 *                   through that app to one Plan item.
 *
 * It counts as person-to-person when the connector lists a party of the kind
 * "payment_app", or the bank's line opens with one of the few apps known by
 * name — and the connector's merchant name is empty or is just that app. A
 * merchant paid THROUGH an app, which the connector names ("Streambox"), is a
 * merchant.
 *
 * The recipient is what follows "TO" / "FROM" in the cleaned line; without
 * those words, what is left of the line once the app's own words are gone.
 * (Where the name sits in real lines was not looked at — see the file header.)
 */
export function personToPersonParty(source: MerchantSource): { name: string } | "unnamed" | null {
  const description = source.description ?? "";
  const cleaned = cleanBankDescription(description);
  const cleanedKey = normalizeMerchantKey(cleaned);

  // The apps in play: the ones the connector names as parties of this
  // transaction, and a known one the line opens with.
  const apps = paymentAppParties(source);
  const hasAppParty = (source.counterparties ?? []).some((c) => (c.type ?? "").toLowerCase() === "payment_app");
  const opening = KNOWN_PAYMENT_APPS.find((app) => cleanedKey === app || cleanedKey.startsWith(app + " "));
  if (opening) apps.push(opening);
  if (!hasAppParty && !opening) return null;

  // The connector named a real merchant: trust it over the wording.
  const merchantKey = normalizeMerchantKey(source.merchantName ?? "");
  if (merchantKey && !apps.includes(merchantKey) && !KNOWN_PAYMENT_APPS.includes(merchantKey)) return null;
  if ((source.counterparties ?? []).some((c) => ["merchant", "marketplace"].includes((c.type ?? "").toLowerCase()) && (c.name ?? "").trim())) {
    return null;
  }

  // The app's own words are not part of anybody's name.
  const appWords = new Set([...apps, ...KNOWN_PAYMENT_APPS].flatMap((app) => app.split(" ")));
  // "PAYDASH TO RIVERA ALEX" / "PAYDASH PAYMENT FROM ALEX RIVERA".
  const directed = /\b(?:TO|FROM)\s+(.+)$/i.exec(cleaned);
  const words = (directed ? directed[1] : cleaned).split(" ").filter((w) => {
    const word = normalizeMerchantKey(w);
    return word && !PAYMENT_FILLER.has(word) && !appWords.has(word);
  });
  const name = words.join(" ").trim();
  return name && /[a-z]/i.test(name) ? { name } : "unnamed";
}

// ── What the bank's line says beyond the merchant's name ────────────────────

/**
 * Words that follow a merchant's name in a bank line and say nothing about
 * WHAT was bought: web endings, company forms, payment wording. "Streambox"
 * and "STREAMBOX.COM", "City Power" and "CITY POWER BILL PAY" are one
 * merchant with one envelope, so these never make a specific name.
 */
const LINE_FILLER = new Set(
  (
    "com www net org inc llc ltd co corp company the and of store stores shop online web internet " +
    "pos purchase payment payments pmt pymt pay bill billpay autopay auto recurring debit credit card ach epay " +
    "usa us"
  ).split(" "),
);

/** How many extra words a specific name takes from the line at most (what follows is rarely about the purchase). */
const SPECIFIC_MAX_WORDS = 3;

/**
 * The SPECIFIC name of a transaction: the merchant's name plus the words the
 * bank's line puts right after it — or null when the line says nothing more.
 *
 *   merchant "Corner Market", line "… CORNER MARKET FUEL2409 ANYTOWN CA …" → "Corner Market Fuel"
 *   merchant "Corner Market", line "… CORNER MARKET #2409 ANYTOWN CA …"    → null
 *
 * How the line is read:
 *   - the merchant's name has to be FOUND in the cleaned line, word for word
 *     (a word may be abbreviated — "MKT" for "market" — or written together,
 *     "CORNERMARKET"). When it cannot be found the line is written too
 *     differently to say what is "more", and there is no specific name: the
 *     merchant's own key is all there is, as before;
 *   - only the words AFTER the name count. Words in front of it are the card
 *     processor's tags ("SQ", "TST");
 *   - filler words (LINE_FILLER) are skipped, and at most SPECIFIC_MAX_WORDS
 *     are taken;
 *   - the name is built on the MERCHANT's spelling, not the line's, so the key
 *     is "corner market fuel" however the bank abbreviates the chain.
 *
 * Not verified on real lines (see the file header). A miss costs one
 * question: a line whose extra word is not about the purchase (a town with no
 * state behind it) is asked about once — "Same as Corner Market?" — and a
 * yes saves it for good.
 */
export function specificMerchantName(merchantName: string, description: string | null | undefined): { name: string; key: string } | null {
  const general = normalizeMerchantKey(merchantName);
  const cleaned = cleanBankDescription(description ?? "");
  if (!general || !cleaned) return null;

  // The cleaned line as display words, each with its key form. One display
  // word can give several key words ("STREAMBOX.COM" → "streambox", "com").
  const display = cleaned.split(" ").filter(Boolean);
  const lineWords: { word: string; from: number }[] = [];
  display.forEach((token, index) => {
    for (const word of normalizeMerchantKey(token).split(" ")) if (word) lineWords.push({ word, from: index });
  });
  const generalWords = general.split(" ");
  const generalCompact = generalWords.join("");

  // Where the merchant's name ends in the line: the first place it is found.
  let endsAt = -1;
  for (let start = 0; start < lineWords.length && endsAt < 0; start++) {
    // Word for word (abbreviations allowed) …
    const window = lineWords.slice(start, start + generalWords.length);
    if (
      window.length === generalWords.length &&
      window.every((w, i) => w.word === generalWords[i] || abbreviates(w.word, generalWords[i]) || abbreviates(generalWords[i], w.word))
    ) {
      endsAt = start + generalWords.length;
      break;
    }
    // … or the same letters, split differently ("CORNERMARKET", "7ELEVEN").
    let joined = "";
    for (let end = start; end < lineWords.length && joined.length < generalCompact.length; end++) {
      joined += lineWords[end].word;
      if (joined === generalCompact) endsAt = end + 1;
    }
  }
  if (endsAt < 0) return null;

  // The words after it that say something, in the line's own spelling.
  const extra: string[] = [];
  for (const { word } of lineWords.slice(endsAt)) {
    if (extra.length >= SPECIFIC_MAX_WORDS) break;
    if (LINE_FILLER.has(word) || !/[a-z]/.test(word)) continue;
    extra.push(word.charAt(0).toUpperCase() + word.slice(1));
  }
  if (extra.length === 0) return null;

  const name = `${merchantName.replace(/\s+/g, " ").trim()} ${extra.join(" ")}`;
  const key = normalizeMerchantKey(name);
  return key && key !== general ? { name, key } : null;
}

// ── The identity ────────────────────────────────────────────────────────────

/**
 * Who a bank transaction is with: the name to show and the key a rule is
 * found by. `null` when there is nothing stable to go by (a payment-app
 * transfer that names nobody, a line of numbers only) — such a transaction
 * can never match or create a rule and always goes to the inbox.
 */
export function merchantIdentity(source: MerchantSource): MerchantIdentity | null {
  const build = (name: string, from: MerchantIdentity["source"], personToPerson = false): MerchantIdentity | null => {
    const trimmed = name.replace(/\s+/g, " ").trim();
    const key = normalizeMerchantKey(trimmed);
    return key ? { name: trimmed, key, personToPerson, source: from } : null;
  };

  // 1. A person: keyed on the recipient, never on the app.
  const person = personToPersonParty(source);
  if (person === "unnamed") return null;
  if (person) return build(person.name, "recipient", true);

  // The merchant's name is known (steps 2 and 3): see whether the bank's line
  // says more than that name, which gives the transaction its specific name.
  const withSpecific = (identity: MerchantIdentity | null): MerchantIdentity | null => {
    if (!identity) return null;
    const specific = specificMerchantName(identity.name, source.description);
    return specific ? { ...identity, specific } : identity;
  };

  // 2. The connector's cleaned merchant name.
  if (source.merchantName?.trim()) return withSpecific(build(source.merchantName, "merchant-name"));

  // 3. A party the connector calls a merchant or a marketplace. Parties of
  //    other kinds (a financial institution, a payment app) are not used: the
  //    bank itself is the "party" of many unrelated transactions.
  const party = (source.counterparties ?? []).find(
    (c) => ["merchant", "marketplace"].includes((c.type ?? "").toLowerCase()) && (c.name ?? "").trim(),
  );
  if (party?.name) return withSpecific(build(party.name, "counterparty"));

  // 4. The bank's own line, cleaned. The line IS the name here, extra words
  //    included ("Corner Market Fuel"), so there is nothing to compare it with.
  return build(cleanBankDescription(source.description ?? ""), "description");
}

// ── "Close to a rule, not equal" ────────────────────────────────────────────

/** Classic edit distance (insert / delete / replace), on short strings. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/** "mkt" abbreviates "market": same first letter, its letters appear in order, at least three of them. */
function abbreviates(short: string, long: string): boolean {
  if (short.length < 3 || short.length >= long.length || short[0] !== long[0]) return false;
  let at = 0;
  for (const ch of long) if (ch === short[at]) at++;
  return at === short.length;
}

/** Below this two keys are different merchants; at or above it the inbox asks "Same as …?". */
export const MERCHANT_SUGGESTION_THRESHOLD = 0.8;

/**
 * How alike two merchant KEYS are, 0 … 1. 1 only for equal keys. Used for
 * step 7 of the matching — a SUGGESTION the user confirms, never an
 * assignment — so it may be generous:
 *
 *   "corner market" / "cornermarket"           0.97  the same letters
 *   "corner market" / "corner market express"  0.9   one name opens the other
 *   "corner market" / "corner mkt"             0.85  word for word, abbreviated
 *   "corner market" / "corner markt"           0.92  a typo (edit distance)
 *   "corner market" / "garden centre"          low
 */
export function merchantKeySimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const compactA = a.replace(/ /g, "");
  const compactB = b.replace(/ /g, "");
  if (compactA === compactB) return 0.97;

  let score = 0;
  // One name is the other's opening words (a branch, a city or "express"
  // tacked on). At least four letters, so "a" does not open everything.
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.replace(/ /g, "").length >= 4 && longer.startsWith(shorter + " ")) score = 0.9;

  // Word for word the same, some words abbreviated ("mkt" for "market").
  const wordsA = a.split(" ");
  const wordsB = b.split(" ");
  if (
    wordsA.length === wordsB.length &&
    wordsA.every((word, i) => word === wordsB[i] || abbreviates(word, wordsB[i]) || abbreviates(wordsB[i], word))
  ) {
    score = Math.max(score, 0.85);
  }

  // A typo or a small change. Short keys are too easy to hit by accident.
  const longest = Math.max(compactA.length, compactB.length);
  if (longest >= 5) score = Math.max(score, 1 - editDistance(compactA, compactB) / longest);
  return score;
}
