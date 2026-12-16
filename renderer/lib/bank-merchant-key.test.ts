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
