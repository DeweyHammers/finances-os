// @vitest-environment node
/**
 * The merchant key (renderer/lib/bank-merchant-key.ts): the one stable name a
 * bank transaction is known by, which the import's rules are stored and found
 * under.
 *
 * EVERY LINE HERE IS INVENTED. They are written in the common shapes of US
 * bank lines (a purchase with its date, store number, city, reference and
 * card; a payroll deposit; a payment-app transfer), with made-up merchants,
 * people, towns and numbers. No real bank line was looked at for this file.
 */
import { describe, it, expect } from "vitest";
import {
  MERCHANT_SUGGESTION_THRESHOLD,
  cleanBankDescription,
  merchantIdentity,
  merchantKeySimilarity,
  normalizeMerchantKey,
  personToPersonParty,
  ruleLookupKey,
  shownMerchantName,
  specificMerchantName,
} from "./bank-merchant-key";

describe("normalizeMerchantKey — the key form of a name", () => {
  it("is the same for every way of writing one name", () => {
    for (const name of ["Corner Market", "CORNER MARKET", "  corner   market ", "Corner-Market", "Corner Market."]) {
      expect(normalizeMerchantKey(name)).toBe("corner market");
    }
  });

  it("drops apostrophes and accents, spells out &", () => {
    expect(normalizeMerchantKey("Rosie's Café")).toBe("rosies cafe");
    expect(normalizeMerchantKey("City Power & Light")).toBe("city power and light");
    expect(normalizeMerchantKey("Streambox.com")).toBe("streambox com");
  });

  it("is empty for a name with nothing in it", () => {
    expect(normalizeMerchantKey("")).toBe("");
    expect(normalizeMerchantKey(" -- ")).toBe("");
  });
});

describe("cleanBankDescription — the bank's line without its noise", () => {
  it("removes the date, the store number, the city, the reference and the card", () => {
    expect(cleanBankDescription("PURCHASE AUTHORIZED ON 12/01 CORNER MARKET #12 ANYTOWN CA S586274123456789 CARD 1234")).toBe("Corner Market");
  });

  it("gives the SAME name for the same merchant on another day, with another reference", () => {
    const first = cleanBankDescription("PURCHASE AUTHORIZED ON 12/01 CORNER MARKET #12 ANYTOWN CA S586274123456789 CARD 1234");
    const second = cleanBankDescription("PURCHASE AUTHORIZED ON 12/09 CORNER MARKET #12 ANYTOWN CA S586281765432100 CARD 1234");
    const otherCard = cleanBankDescription("PURCHASE AUTHORIZED ON 01/02 CORNER MARKET #12 ANYTOWN CA S586299000000001 CARD 9876");
    expect(second).toBe(first);
    expect(otherCard).toBe(first);
  });

  it.each([
    // [the bank's line, the name]
    ["RECURRING PAYMENT AUTHORIZED ON 12/03 STREAMBOX.COM 800-555-0100 CA S386337654321098 CARD 1234", "Streambox.com"],
    ["ACME PAYROLL DIRECT DEP 121226 XXXXX1234 RIVERA ALEX", "Acme Payroll"],
    ["CHECKCARD 1203 DINER ANYTOWN CA 24000000000000000000000", "Diner"],
    ["POS PURCHASE 12/04 FUEL STOP 0042 SPRINGFIELD IL", "Fuel Stop"],
    ["CORNER MARKET SAN JOSE CA", "Corner Market"],
    ["DINER ANYTOWN CA", "Diner"],
    ["7 ELEVEN 34567 ANYTOWN CA", "7 Eleven"],
    ["CITY POWER & LIGHT BILL PAY 251201", "City Power & Light Bill Pay"],
    ["ATM WITHDRAWAL AUTHORIZED ON 12/05 100 MAIN ST ANYTOWN CA 0001234 ATM ID 9876 CARD 1234", "Atm Withdrawal"],
    ["SQ *COFFEE CART ANYTOWN CA", "Sq Coffee Cart"],
    ["PURCHASE RETURN AUTHORIZED ON 12/08 CORNER MARKET #12 ANYTOWN CA S586274999999999 CARD 1234", "Corner Market"],
    ["GARDEN CENTRE 2026-12-01 REF # AB12CD34", "Garden Centre"],
  ])("%s → %s", (line, name) => {
    expect(cleanBankDescription(line)).toBe(name);
  });

  it("keeps the casing of a line that is not all capitals", () => {
    expect(cleanBankDescription("Corner Market #12 Anytown")).toBe("Corner Market");
  });

  it("keeps a two-word name whose second word happens to be a state code", () => {
    expect(cleanBankDescription("PIZZA LA")).toBe("Pizza La");
  });

  it("is empty for a line made of numbers only", () => {
    expect(cleanBankDescription("123456 7890")).toBe("");
    expect(cleanBankDescription("   ")).toBe("");
  });
});

describe("merchantIdentity — where the name comes from", () => {
  it("uses the connector's cleaned merchant name when there is one", () => {
    expect(
      merchantIdentity({ merchantName: "Corner Market", description: "PURCHASE AUTHORIZED ON 12/01 CRNR MKT #12 ANYTOWN CA S586274123456789 CARD 1234" }),
    ).toEqual({ name: "Corner Market", key: "corner market", personToPerson: false, source: "merchant-name" });
  });

  it("uses a party the connector calls a merchant when there is no merchant name", () => {
    expect(
      merchantIdentity({ merchantName: null, description: "POS 1234 CM ANYTOWN", counterparties: [{ name: "Corner Market", type: "merchant" }] }),
    ).toMatchObject({ name: "Corner Market", key: "corner market", source: "counterparty" });
  });

  it("does NOT use the bank itself as the name: a financial institution is the party of many unrelated lines", () => {
    expect(
      merchantIdentity({
        merchantName: null,
        description: "ONLINE TRANSFER TO RAINY DAY SAVINGS REF #IB0ABC123",
        counterparties: [{ name: "Example Bank", type: "financial_institution" }],
      }),
    ).toMatchObject({ name: "Online Transfer To Rainy Day Savings", source: "description" });
  });

  it("falls back to the cleaned bank line — the one-in-eight case with neither name nor party", () => {
    expect(merchantIdentity({ merchantName: null, description: "ACME PAYROLL DIRECT DEP 121226 XXXXX1234 RIVERA ALEX", counterparties: [] })).toEqual({
      name: "Acme Payroll",
      key: "acme payroll",
      personToPerson: false,
      source: "description",
    });
  });

  it("is null when nothing stable is left", () => {
    expect(merchantIdentity({ merchantName: " ", description: "000123 4567" })).toBeNull();
    expect(merchantIdentity({})).toBeNull();
  });
});

describe("a person-to-person payment is keyed on the recipient, never on the app", () => {
  // "Paydash" is a made-up payment app. The module knows no such name: it is
  // recognised because the CONNECTOR calls that party a payment app, which is
  // how an app that is in no list — the user's own included — is handled.
  const PAYDASH = [{ name: "Paydash", type: "payment_app" }];
  const viaPaydash = (description: string) => ({ merchantName: "Paydash", description, counterparties: PAYDASH });

  it("takes the name after TO", () => {
    const sent = viaPaydash("PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ");
    expect(personToPersonParty(sent)).toEqual({ name: "Rivera Alex" });
    expect(merchantIdentity(sent)).toEqual({ name: "Rivera Alex", key: "rivera alex", personToPerson: true, source: "recipient" });
  });

  it("two people paid through the same app get two different keys", () => {
    const alex = merchantIdentity(viaPaydash("PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ"));
    const sam = merchantIdentity(viaPaydash("PAYDASH TO OKAFOR SAM ON 12/02 REF # PP0DEF34UVW"));
    expect(alex!.key).toBe("rivera alex");
    expect(sam!.key).toBe("okafor sam");
    // Never the app: that would send every payment through it to one Plan item.
    expect(alex!.key).not.toContain("paydash");
  });

  it("the same person gives the same key on another day", () => {
    const first = merchantIdentity(viaPaydash("PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ"));
    const second = merchantIdentity(viaPaydash("PAYDASH TO RIVERA ALEX ON 12/20 REF # PP0QRS56TUV"));
    expect(second).toEqual(first);
  });

  it("takes the name after FROM for money received", () => {
    expect(merchantIdentity(viaPaydash("PAYDASH FROM OKAFOR SAM ON 12/02 REF # PP0DEF34UVW"))).toMatchObject({ name: "Okafor Sam", personToPerson: true });
  });

  it("without TO or FROM, takes what is left once the app's own words are gone", () => {
    expect(merchantIdentity(viaPaydash("PAYDASH PAYMENT ALEX RIVERA"))).toMatchObject({ name: "Alex Rivera", key: "alex rivera", personToPerson: true });
    // The connector need not repeat the app as the merchant name.
    expect(merchantIdentity({ merchantName: null, description: "PAYDASH INSTANT PMT SAM OKAFOR", counterparties: PAYDASH })).toMatchObject({ key: "sam okafor", personToPerson: true });
  });

  it("works on a line that is not in capitals", () => {
    expect(merchantIdentity(viaPaydash("Paydash payment to Alex Rivera 12345678"))).toMatchObject({ name: "Alex Rivera", key: "alex rivera", personToPerson: true });
  });

  it("gets NO key when the line names nobody — it must not be keyed on the app", () => {
    const nobody = viaPaydash("PAYDASH PAYMENT 1234567890");
    expect(personToPersonParty(nobody)).toBe("unnamed");
    expect(merchantIdentity(nobody)).toBeNull();
  });

  it("a few widely used apps are also recognised by the wording alone, for a connector that labels no parties", () => {
    expect(merchantIdentity({ description: "VENMO PAYMENT ALEX RIVERA" })).toMatchObject({ name: "Alex Rivera", key: "alex rivera", personToPerson: true });
    expect(merchantIdentity({ description: "CASH APP*SAM OKAFOR" })).toMatchObject({ key: "sam okafor", personToPerson: true });
    const nobody = { merchantName: "Venmo", description: "VENMO PAYMENT 1234567890" };
    expect(personToPersonParty(nobody)).toBe("unnamed");
    expect(merchantIdentity(nobody)).toBeNull();
  });

  it("an app the module has never heard of, with no label from the connector, is just a name like any other", () => {
    // Without the connector's label there is nothing to say this is a payment
    // app: the line is cleaned like a merchant's. Still stable per recipient.
    expect(personToPersonParty({ description: "PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ" })).toBeNull();
    expect(merchantIdentity({ description: "PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ" })).toMatchObject({
      key: "paydash to rivera alex",
      personToPerson: false,
      source: "description",
    });
  });

  it("a merchant paid THROUGH an app, which the connector names, is a merchant", () => {
    const viaApp = { merchantName: "Streambox", description: "PAYPAL *STREAMBOX 402-555-0100 CA" };
    expect(personToPersonParty(viaApp)).toBeNull();
    expect(merchantIdentity(viaApp)).toMatchObject({ name: "Streambox", key: "streambox", personToPerson: false, source: "merchant-name" });
    // The same when the app is one only the connector knows.
    const labelled = { merchantName: "Streambox", description: "PAYDASH *STREAMBOX", counterparties: [...PAYDASH, { name: "Streambox", type: "merchant" }] };
    expect(merchantIdentity(labelled)).toMatchObject({ key: "streambox", personToPerson: false });
  });

  it("an ordinary purchase is not a person-to-person payment", () => {
    expect(personToPersonParty({ merchantName: "Corner Market", description: "CORNER MARKET #12 ANYTOWN CA" })).toBeNull();
    expect(personToPersonParty({ description: "ACME PAYROLL DIRECT DEP 121226" })).toBeNull();
  });
});

describe("merchantKeySimilarity — \"close to a rule, not equal\"", () => {
  it("is 1 only for equal keys", () => {
    expect(merchantKeySimilarity("corner market", "corner market")).toBe(1);
    expect(merchantKeySimilarity("corner market", "cornermarket")).toBeLessThan(1);
  });

  it.each([
    ["corner market", "cornermarket"], // the same letters
    ["corner market", "corner market express"], // one name opens the other
    ["corner market", "corner mkt"], // word for word, abbreviated
    ["corner market", "corner markt"], // a typo
    ["streambox", "streambox com"],
  ])("%s / %s is close enough to ask", (a, b) => {
    expect(merchantKeySimilarity(a, b)).toBeGreaterThanOrEqual(MERCHANT_SUGGESTION_THRESHOLD);
    // The order of the two never matters.
    expect(merchantKeySimilarity(b, a)).toBe(merchantKeySimilarity(a, b));
  });

  it.each([
    ["corner market", "garden centre"],
    ["corner market", "market street diner"],
    ["fuel stop", "bus stop cafe"],
    ["rivera alex", "okafor sam"],
    ["diner", "bakery"],
    ["a", "a b"],
  ])("%s / %s are different merchants", (a, b) => {
    expect(merchantKeySimilarity(a, b)).toBeLessThan(MERCHANT_SUGGESTION_THRESHOLD);
  });

  it("is 0 when either side is empty", () => {
    expect(merchantKeySimilarity("", "corner market")).toBe(0);
    expect(merchantKeySimilarity("corner market", "")).toBe(0);
  });
});

// ── One merchant, several envelopes (Dec 16 2026) ───────────────────────────
//
// A chain's shop and its pumps reach the bank under ONE merchant name. Only
// the bank's line tells them apart, by a word glued to the store number.
// Made-up lines in that shape.

const SHOP_LINE = "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #2409 ANYTOWN CA S586274123456789 CARD 1234";
const FUEL_LINE = "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET FUEL2409 ANYTOWN CA S586281765432100 CARD 1234";

describe("cleanBankDescription — a word glued to a store number is kept", () => {
  it("\"FUEL2409\" gives the word, and the number ends the name like any store number", () => {
    expect(cleanBankDescription(FUEL_LINE)).toBe("Corner Market Fuel");
    expect(cleanBankDescription(SHOP_LINE)).toBe("Corner Market");
  });

  it("is the same on another day, with another reference and another store", () => {
    expect(cleanBankDescription("PURCHASE AUTHORIZED ON 12/20 CORNER MARKET FUEL0731 SPRINGFIELD IL S586299000000001 CARD 9876")).toBe("Corner Market Fuel");
  });

  it.each([
    // [the bank's line, the name] — what must NOT be taken for a word
    ["CORNER MARKET S586274123456 ANYTOWN CA", "Corner Market"], // one letter and a long number: a reference
    ["CORNER MARKET REF123456 ANYTOWN CA", "Corner Market"], // a label glued to its number
    ["CORNER MARKET CARD1234", "Corner Market"],
    ["CORNER MARKET PP0ABC12XYZ", "Corner Market"], // letters and digits mixed
    ["CORNER MARKET ABC5862741234567", "Corner Market"], // too long for a store number
    ["STUDIO54 ANYTOWN CA", "Studio54"], // one or two digits: part of a name, kept whole as before
  ])("%s → %s", (line, name) => {
    expect(cleanBankDescription(line)).toBe(name);
  });
});

describe("the specific name — what the bank's line says beyond the merchant's name", () => {
  it("the shop has only the merchant's key; the pumps get a specific one on top of it", () => {
    const shop = merchantIdentity({ merchantName: "Corner Market", description: SHOP_LINE });
    const fuel = merchantIdentity({ merchantName: "Corner Market", description: FUEL_LINE });
    // Both are the same merchant …
    expect(shop).toEqual({ name: "Corner Market", key: "corner market", personToPerson: false, source: "merchant-name" });
    expect(fuel).toMatchObject({ name: "Corner Market", key: "corner market", source: "merchant-name" });
    // … and only the fuel line says more.
    expect(shop!.specific).toBeUndefined();
    expect(fuel!.specific).toEqual({ name: "Corner Market Fuel", key: "corner market fuel" });
    // What is shown, and what a rule is looked up by first.
    expect(shownMerchantName(shop)).toBe("Corner Market");
    expect(shownMerchantName(fuel)).toBe("Corner Market Fuel");
    expect(ruleLookupKey(shop)).toBe("corner market");
    expect(ruleLookupKey(fuel)).toBe("corner market fuel");
  });

  it("without the connector's merchant name the two lines still get different keys", () => {
    const shop = merchantIdentity({ merchantName: null, description: SHOP_LINE, counterparties: [] });
    const fuel = merchantIdentity({ merchantName: null, description: FUEL_LINE, counterparties: [] });
    expect(shop).toMatchObject({ name: "Corner Market", key: "corner market", source: "description" });
    expect(fuel).toMatchObject({ name: "Corner Market Fuel", key: "corner market fuel", source: "description" });
    // The line IS the name here, so there is no second key beside it.
    expect(fuel!.specific).toBeUndefined();
    expect(ruleLookupKey(fuel)).toBe("corner market fuel");
    // Close enough for the inbox to ask "Same as Corner Market?".
    expect(merchantKeySimilarity(fuel!.key, shop!.key)).toBeGreaterThanOrEqual(MERCHANT_SUGGESTION_THRESHOLD);
  });

  it("is the same key on another day, at another store of the chain", () => {
    const other = merchantIdentity({ merchantName: "Corner Market", description: "PURCHASE AUTHORIZED ON 12/20 CORNER MARKET FUEL0731 SPRINGFIELD IL S586299000000001 CARD 9876" });
    expect(other!.specific).toEqual({ name: "Corner Market Fuel", key: "corner market fuel" });
  });

  it("is built on the MERCHANT's spelling, however the bank abbreviates the chain", () => {
    expect(specificMerchantName("Corner Market", "PURCHASE AUTHORIZED ON 12/14 CRNR MKT FUEL2409 ANYTOWN CA")).toEqual({ name: "Corner Market Fuel", key: "corner market fuel" });
    expect(specificMerchantName("Corner Market", "CORNERMARKET FUEL2409 ANYTOWN CA")).toEqual({ name: "Corner Market Fuel", key: "corner market fuel" });
    // A card processor's tag in front of the name is not "more".
    expect(specificMerchantName("Coffee Cart", "SQ *COFFEE CART ANYTOWN CA")).toBeNull();
    expect(specificMerchantName("Corner Market", "TST* CORNER MARKET FUEL2409")).toEqual({ name: "Corner Market Fuel", key: "corner market fuel" });
  });

  it("a party the connector calls a merchant gets one the same way", () => {
    expect(merchantIdentity({ merchantName: null, description: FUEL_LINE, counterparties: [{ name: "Corner Market", type: "merchant" }] })).toMatchObject({
      key: "corner market",
      source: "counterparty",
      specific: { key: "corner market fuel" },
    });
  });

  it("there is none when the merchant's name cannot be found in the line", () => {
    // The line is written too differently to say what is "more": the
    // merchant's own key is all there is, exactly as before.
    expect(specificMerchantName("Corner Market", "POS 1234 CM HOLDINGS FUEL2409 ANYTOWN")).toBeNull();
    expect(specificMerchantName("Corner Market", "")).toBeNull();
    expect(specificMerchantName("Corner Market", null)).toBeNull();
  });

  it("words that say nothing about the purchase never make one", () => {
    expect(specificMerchantName("Streambox", "RECURRING PAYMENT AUTHORIZED ON 12/03 STREAMBOX.COM 800-555-0100 CA")).toBeNull();
    expect(specificMerchantName("City Power & Light", "CITY POWER & LIGHT BILL PAY 251201")).toBeNull();
    expect(specificMerchantName("Acme Payroll", "ACME PAYROLL INC DIRECT DEP 121226 XXXXX1234 RIVERA ALEX")).toBeNull();
    expect(specificMerchantName("Corner Market", "CORNER MARKET STORE 12 ANYTOWN CA")).toBeNull();
  });

  it("takes at most three extra words", () => {
    expect(specificMerchantName("Corner Market", "CORNER MARKET GARDEN AND PATIO FURNITURE OUTLET #12")!.name).toBe("Corner Market Garden Patio Furniture");
  });
});

describe("a person-to-person payment keeps its one key, whatever else the line says", () => {
  const PAYDASH = [{ name: "Paydash", type: "payment_app" }];
  const viaPaydash = (description: string) => ({ merchantName: "Paydash", description, counterparties: PAYDASH });

  it("the same person on other days, with other reference codes: the same key, and no specific one", () => {
    const first = merchantIdentity(viaPaydash("PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ"));
    const second = merchantIdentity(viaPaydash("PAYDASH TO RIVERA ALEX ON 12/20 REF # PP0QRS56TUV"));
    const third = merchantIdentity(viaPaydash("PAYDASH TO RIVERA ALEX ON 01/03 REF # ABC123456"));
    expect(first).toEqual({ name: "Rivera Alex", key: "rivera alex", personToPerson: true, source: "recipient" });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(first!.specific).toBeUndefined();
    expect(ruleLookupKey(first)).toBe("rivera alex");
  });

  it("without the connector's label it is keyed on \"app to person\" — still one key per person", () => {
    const first = merchantIdentity({ description: "PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ" });
    const second = merchantIdentity({ description: "PAYDASH TO RIVERA ALEX ON 12/20 REF # PP0QRS56TUV" });
    expect(first!.key).toBe("paydash to rivera alex");
    expect(second).toEqual(first);
  });
});
