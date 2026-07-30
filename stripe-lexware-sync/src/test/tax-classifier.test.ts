import { describe, expect, it } from "vitest";
import { classifyStripeInvoiceTax } from "@/lib/tax-classifier";
import type { LexwareCategory } from "@/lib/lexware-client";

const categories: LexwareCategory[] = [
  {
    id: "8f8664a0-fd86-11e1-a21f-0800200c9a66",
    name: "Dienstleistungen",
    type: "income",
    contactRequired: false,
    splitAllowed: true,
    groupName: "Einnahmen"
  },
  {
    id: "8f8664a8-fd86-11e1-a21f-0800200c9a66",
    name: "Warenverkäufe",
    type: "income",
    contactRequired: false,
    splitAllowed: true,
    groupName: "Einnahmen"
  },
  {
    id: "380a20cb-d04c-426e-b49c-84c22adfa362",
    name: "Fremdleistungen §13b",
    type: "income",
    contactRequired: true,
    splitAllowed: false,
    groupName: "Einnahmen"
  },
  {
    id: "d73b880f-c24a-41ea-a862-18d90e1c3d82",
    name: "Elektronische Dienstleistungen",
    type: "income",
    contactRequired: false,
    splitAllowed: true,
    groupName: "Einnahmen"
  },
  {
    id: "ef5b1a6e-f690-4004-9a19-91276348894f",
    name: "Dienstleistungen an Drittländer",
    type: "income",
    contactRequired: false,
    splitAllowed: true,
    groupName: "Einnahmen"
  }
];

describe("classifyStripeInvoiceTax", () => {
  it("maps German taxable service revenue to domestic income", () => {
    const result = classifyStripeInvoiceTax({
      countryCode: "DE",
      totalTaxAmount: 19,
      productType: "SERVICE",
      hasCustomerTaxId: false,
      profile: { smallBusiness: false, distanceSalesPrinciple: "ORIGIN" },
      categories
    });

    expect(result).toMatchObject({
      ok: true,
      categoryId: "8f8664a0-fd86-11e1-a21f-0800200c9a66",
      reason: "domestic"
    });
  });

  it("requires an individual contact for EU B2B reverse charge services", () => {
    const result = classifyStripeInvoiceTax({
      countryCode: "FR",
      totalTaxAmount: 0,
      productType: "SERVICE",
      hasCustomerTaxId: true,
      profile: { smallBusiness: false, distanceSalesPrinciple: "ORIGIN" },
      categories
    });

    expect(result).toMatchObject({
      ok: true,
      categoryId: "380a20cb-d04c-426e-b49c-84c22adfa362",
      requiresIndividualContact: true,
      reason: "eu_reverse_charge"
    });
  });

  it("maps EU B2C service revenue with VAT to electronic services", () => {
    const result = classifyStripeInvoiceTax({
      countryCode: "FR",
      totalTaxAmount: 20,
      productType: "SERVICE",
      hasCustomerTaxId: false,
      profile: { smallBusiness: false, distanceSalesPrinciple: "ORIGIN" },
      categories
    });

    expect(result).toMatchObject({
      ok: true,
      categoryId: "d73b880f-c24a-41ea-a862-18d90e1c3d82",
      reason: "eu_b2c"
    });
  });

  it("maps third-country service revenue to third-country services", () => {
    const result = classifyStripeInvoiceTax({
      countryCode: "US",
      totalTaxAmount: 0,
      productType: "SERVICE",
      hasCustomerTaxId: false,
      profile: { smallBusiness: false, distanceSalesPrinciple: "ORIGIN" },
      categories
    });

    expect(result).toMatchObject({
      ok: true,
      categoryId: "ef5b1a6e-f690-4004-9a19-91276348894f",
      reason: "third_country"
    });
  });

  it("returns review metadata when country is missing", () => {
    const result = classifyStripeInvoiceTax({
      countryCode: null,
      totalTaxAmount: 0,
      productType: "SERVICE",
      hasCustomerTaxId: false,
      profile: { smallBusiness: false, distanceSalesPrinciple: "ORIGIN" },
      categories
    });

    expect(result).toMatchObject({
      ok: false,
      reasonCode: "missing_customer_country"
    });
  });
});
