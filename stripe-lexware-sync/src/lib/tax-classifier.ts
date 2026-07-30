import type { ProductType } from "@prisma/client";
import type { LexwareCategory, LexwareProfile } from "@/lib/lexware-client";

export type TaxClassificationInput = {
  countryCode: string | null;
  totalTaxAmount: number;
  productType: ProductType;
  hasCustomerTaxId: boolean;
  profile: Pick<LexwareProfile, "distanceSalesPrinciple" | "smallBusiness">;
  categories: LexwareCategory[];
  preferredIncomeCategoryId?: string | null;
};

export type TaxClassification =
  | {
      ok: true;
      categoryId: string;
      categoryName: string;
      taxRatePercent: number;
      requiresIndividualContact: boolean;
      reason: "domestic" | "small_business" | "eu_b2c" | "eu_reverse_charge" | "third_country";
    }
  | {
      ok: false;
      reasonCode: string;
      message: string;
    };

const EU_COUNTRIES = new Set([
  "AT",
  "BE",
  "BG",
  "CY",
  "CZ",
  "DE",
  "DK",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "HU",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK"
]);

const FALLBACK_CATEGORY_IDS: Record<string, string> = {
  "warenverkaeufe": "8f8664a8-fd86-11e1-a21f-0800200c9a66",
  "dienstleistungen": "8f8664a0-fd86-11e1-a21f-0800200c9a66",
  "einnahmen": "8f8664a1-fd86-11e1-a21f-0800200c9a66",
  "innergemeinschaftliche_lieferung": "9075a4e3-66de-4795-a016-3889feca0d20",
  "fremdleistungen_13b": "380a20cb-d04c-426e-b49c-84c22adfa362",
  "ausfuhrlieferungen_drittlaender": "93d24c20-ea84-424e-a731-5e1b78d1e6a9",
  "dienstleistungen_drittlaender": "ef5b1a6e-f690-4004-9a19-91276348894f",
  "kleinunternehmer": "f5c7fee8-f184-4e7a-ab04-8f7e7ad6c207",
  "fernverkauf": "7c112b66-0565-479c-bc18-5845e080880a",
  "elektronische_dienstleistungen": "d73b880f-c24a-41ea-a862-18d90e1c3d82",
  "fernverkauf_destination": "4ebd965a-7126-416c-9d8c-a5c9366ee473",
  "elektronische_dienstleistungen_destination": "7ecea006-844c-4c98-a02d-aa3142640dd5"
};

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function findCategory(
  categories: LexwareCategory[],
  key: keyof typeof FALLBACK_CATEGORY_IDS,
  names: string[]
): LexwareCategory | null {
  const normalizedNames = names.map(normalize);
  const byName = categories.find((category) => normalizedNames.includes(normalize(category.name)));
  if (byName) return byName;

  const fallbackId = FALLBACK_CATEGORY_IDS[key];
  const byId = categories.find((category) => category.id === fallbackId);
  return byId ?? null;
}

function domesticCategory(input: TaxClassificationInput): LexwareCategory | null {
  if (input.preferredIncomeCategoryId) {
    const preferred = input.categories.find((category) => category.id === input.preferredIncomeCategoryId);
    if (preferred) return preferred;
  }

  if (input.profile.smallBusiness) {
    return findCategory(input.categories, "kleinunternehmer", ["Einnahmen als Kleinunternehmer"]);
  }

  return input.productType === "GOODS"
    ? findCategory(input.categories, "warenverkaeufe", ["Warenverkäufe"])
    : findCategory(input.categories, "dienstleistungen", ["Dienstleistungen"]);
}

export function classifyStripeInvoiceTax(input: TaxClassificationInput): TaxClassification {
  const country = input.countryCode?.toUpperCase() ?? null;
  if (!country) {
    return {
      ok: false,
      reasonCode: "missing_customer_country",
      message: "Stripe invoice has no customer country, so VAT treatment cannot be classified."
    };
  }

  if (country === "DE") {
    const category = domesticCategory(input);
    if (!category) return missingCategory("domestic income");
    return {
      ok: true,
      categoryId: category.id,
      categoryName: category.name,
      taxRatePercent: input.totalTaxAmount > 0 ? 19 : 0,
      requiresIndividualContact: category.contactRequired,
      reason: input.profile.smallBusiness ? "small_business" : "domestic"
    };
  }

  const isEu = EU_COUNTRIES.has(country);
  const isReverseCharge = isEu && input.hasCustomerTaxId && input.totalTaxAmount === 0;
  if (isReverseCharge) {
    const category =
      input.productType === "GOODS"
        ? findCategory(input.categories, "innergemeinschaftliche_lieferung", ["Innergemeinschaftliche Lieferung"])
        : findCategory(input.categories, "fremdleistungen_13b", ["Fremdleistungen §13b", "Fremdleistungen 13b"]);
    if (!category) return missingCategory("EU reverse charge");
    return {
      ok: true,
      categoryId: category.id,
      categoryName: category.name,
      taxRatePercent: 0,
      requiresIndividualContact: true,
      reason: "eu_reverse_charge"
    };
  }

  if (isEu && input.totalTaxAmount > 0) {
    const destination = input.profile.distanceSalesPrinciple === "DESTINATION";
    const category =
      input.productType === "GOODS"
        ? findCategory(
            input.categories,
            destination ? "fernverkauf_destination" : "fernverkauf",
            destination ? ["Fernverkauf in EU-Land steuerpflichtig"] : ["Fernverkauf"]
          )
        : findCategory(
            input.categories,
            destination ? "elektronische_dienstleistungen_destination" : "elektronische_dienstleistungen",
            destination
              ? ["Elektronische Dienstleistung in EU-Land steuerpflichtig"]
              : ["Elektronische Dienstleistungen"]
          );
    if (!category) return missingCategory("EU B2C distance sale");
    return {
      ok: true,
      categoryId: category.id,
      categoryName: category.name,
      taxRatePercent: 0,
      requiresIndividualContact: category.contactRequired,
      reason: "eu_b2c"
    };
  }

  if (!isEu) {
    const category =
      input.productType === "GOODS"
        ? findCategory(input.categories, "ausfuhrlieferungen_drittlaender", ["Ausfuhrlieferungen an Drittländer"])
        : findCategory(input.categories, "dienstleistungen_drittlaender", ["Dienstleistungen an Drittländer"]);
    if (!category) return missingCategory("third-country sale");
    return {
      ok: true,
      categoryId: category.id,
      categoryName: category.name,
      taxRatePercent: 0,
      requiresIndividualContact: category.contactRequired,
      reason: "third_country"
    };
  }

  return {
    ok: false,
    reasonCode: "unsupported_tax_case",
    message: "The invoice did not match a supported VAT classification for the MVP."
  };
}

function missingCategory(label: string): TaxClassification {
  return {
    ok: false,
    reasonCode: "missing_lexware_category",
    message: `No Lexware posting category could be found for ${label}.`
  };
}
