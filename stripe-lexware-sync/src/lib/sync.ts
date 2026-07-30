import type { ContactMode, ProductType } from "@prisma/client";
import { ConnectionStatus, ImportStatus, Provider, SyncJobStatus, VoucherKind } from "@prisma/client";
import type Stripe from "stripe";
import { auditLog } from "@/lib/audit";
import { decryptSecret } from "@/lib/crypto";
import { centsToEuro, lastDayOfMonth, monthKey, toDateOnly, unixSeconds } from "@/lib/dates";
import { prisma } from "@/lib/db";
import {
  createLexwareContact,
  createLexwareVoucher,
  fetchLexwareCategories,
  findLexwareContact,
  findLexwareVoucherByNumber,
  uploadLexwareVoucherFile,
  validateLexwareKey
} from "@/lib/lexware-client";
import type { LexwareCategory, LexwareProfile } from "@/lib/lexware-client";
import { generateFeeSummaryPdf } from "@/lib/pdf";
import { stripeClient } from "@/lib/stripe-client";
import { classifyStripeInvoiceTax } from "@/lib/tax-classifier";

type RunSyncInput = {
  userId: string;
  periodStart: Date;
  periodEnd: Date;
};

type SyncCounters = {
  revenueImported: number;
  feeImported: number;
  reviewCount: number;
  duplicateCount: number;
};

type TaxGroup = {
  grossAmount: number;
  taxAmount: number;
  taxRatePercent: number;
};

type FeeBucket = {
  month: string;
  total: number;
  lines: Array<{
    date: string;
    stripeBalanceTransactionId: string;
    description: string;
    feeAmount: number;
  }>;
};

export async function refreshLexwareReferenceData(userId: string, apiKey: string): Promise<LexwareProfile> {
  const [profile, categories] = await Promise.all([validateLexwareKey(apiKey), fetchLexwareCategories(apiKey)]);

  await prisma.connection.upsert({
    where: { userId_provider: { userId, provider: Provider.LEXWARE } },
    update: {
      status: ConnectionStatus.CONNECTED,
      profile: JSON.parse(JSON.stringify(profile)),
      lastValidatedAt: new Date(),
      lastError: null
    },
    create: {
      userId,
      provider: Provider.LEXWARE,
      status: ConnectionStatus.CONNECTED,
      profile: JSON.parse(JSON.stringify(profile)),
      lastValidatedAt: new Date()
    }
  });

  for (const category of categories) {
    await prisma.lexwareCategory.upsert({
      where: { userId_categoryId: { userId, categoryId: category.id } },
      update: {
        name: category.name,
        type: category.type,
        groupName: category.groupName ?? null,
        contactRequired: category.contactRequired,
        splitAllowed: category.splitAllowed
      },
      create: {
        userId,
        categoryId: category.id,
        name: category.name,
        type: category.type,
        groupName: category.groupName ?? null,
        contactRequired: category.contactRequired,
        splitAllowed: category.splitAllowed
      }
    });
  }

  return profile;
}

export async function runSync(input: RunSyncInput) {
  const job = await prisma.syncJob.create({
    data: {
      userId: input.userId,
      status: SyncJobStatus.RUNNING,
      startedAt: new Date(),
      periodStart: input.periodStart,
      periodEnd: input.periodEnd
    }
  });

  const counters: SyncCounters = {
    revenueImported: 0,
    feeImported: 0,
    reviewCount: 0,
    duplicateCount: 0
  };

  try {
    const context = await loadSyncContext(input.userId);
    const stripe = stripeClient();
    const balanceTransactions = await listBalanceTransactions(stripe, context.stripeAccountId, input.periodStart, input.periodEnd);
    const feeBuckets = new Map<string, FeeBucket>();

    for (const balanceTransaction of balanceTransactions) {
      addFeeToBucket(feeBuckets, balanceTransaction);

      if (!isRevenueMovement(balanceTransaction)) continue;

      const invoice = await resolveInvoice(stripe, context.stripeAccountId, balanceTransaction);
      if (!invoice) {
        await review(input.userId, job.id, {
          stripeObjectId: balanceTransaction.id,
          reasonCode: "missing_invoice",
          message: "Stripe balance transaction could not be resolved to a paid invoice."
        });
        counters.reviewCount++;
        continue;
      }

      await importRevenueInvoice({
        userId: input.userId,
        jobId: job.id,
        apiKey: context.lexwareApiKey,
        profile: context.lexwareProfile,
        categories: context.categories,
        settings: context.settings,
        invoice,
        balanceTransaction
      })
        .then((result) => {
          if (result === "imported") counters.revenueImported++;
          if (result === "duplicate") counters.duplicateCount++;
          if (result === "review") counters.reviewCount++;
        })
        .catch(async (error: unknown) => {
          counters.reviewCount++;
          await review(input.userId, job.id, {
            stripeInvoiceId: invoice.id,
            stripeObjectId: balanceTransaction.id,
            reasonCode: "lexware_import_failed",
            message: error instanceof Error ? error.message : "Lexware import failed."
          });
        });
    }

    for (const bucket of feeBuckets.values()) {
      await importFeeSummary({
        userId: input.userId,
        jobId: job.id,
        apiKey: context.lexwareApiKey,
        categories: context.categories,
        settings: context.settings,
        bucket
      })
        .then((result) => {
          if (result === "imported") counters.feeImported++;
          if (result === "duplicate") counters.duplicateCount++;
          if (result === "review") counters.reviewCount++;
        })
        .catch(async (error: unknown) => {
          counters.reviewCount++;
          await review(input.userId, job.id, {
            stripeObjectId: bucket.month,
            reasonCode: "fee_summary_failed",
            message: error instanceof Error ? error.message : "Monthly fee summary import failed."
          });
        });
    }

    await prisma.syncJob.update({
      where: { id: job.id },
      data: {
        status: SyncJobStatus.COMPLETED,
        finishedAt: new Date(),
        ...counters
      }
    });
    await auditLog(input.userId, "sync.completed", "Stripe to Lexware sync completed.", counters);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed.";
    await prisma.syncJob.update({
      where: { id: job.id },
      data: {
        status: SyncJobStatus.FAILED,
        finishedAt: new Date(),
        errorMessage: message,
        ...counters
      }
    });
    await auditLog(input.userId, "sync.failed", message);
    throw error;
  }

  return prisma.syncJob.findUniqueOrThrow({ where: { id: job.id } });
}

async function loadSyncContext(userId: string) {
  const [stripeConnection, lexwareConnection, settings, categories] = await Promise.all([
    prisma.connection.findUnique({ where: { userId_provider: { userId, provider: Provider.STRIPE } } }),
    prisma.connection.findUnique({ where: { userId_provider: { userId, provider: Provider.LEXWARE } } }),
    prisma.syncSettings.upsert({
      where: { userId },
      update: {},
      create: { userId, startDate: new Date() }
    }),
    prisma.lexwareCategory.findMany({ where: { userId } })
  ]);

  if (!stripeConnection?.stripeAccountId || stripeConnection.status !== ConnectionStatus.CONNECTED) {
    throw new Error("Stripe is not connected.");
  }
  if (!lexwareConnection?.encryptedSecret || lexwareConnection.status !== ConnectionStatus.CONNECTED) {
    throw new Error("Lexware is not connected.");
  }

  return {
    stripeAccountId: stripeConnection.stripeAccountId,
    lexwareApiKey: decryptSecret(lexwareConnection.encryptedSecret),
    lexwareProfile: lexwareConnection.profile as LexwareProfile,
    settings,
    categories: categories.map((category) => ({
      id: category.categoryId,
      name: category.name,
      type: category.type,
      groupName: category.groupName,
      contactRequired: category.contactRequired,
      splitAllowed: category.splitAllowed
    })) satisfies LexwareCategory[]
  };
}

async function listBalanceTransactions(stripe: Stripe, stripeAccountId: string, from: Date, to: Date) {
  const results: Stripe.BalanceTransaction[] = [];
  let startingAfter: string | undefined;

  do {
    const page = await stripe.balanceTransactions.list(
      {
        limit: 100,
        starting_after: startingAfter,
        created: {
          gte: unixSeconds(from),
          lte: unixSeconds(to)
        },
        expand: ["data.source"]
      },
      { stripeAccount: stripeAccountId }
    );

    results.push(...page.data);
    startingAfter = page.has_more ? page.data.at(-1)?.id : undefined;
  } while (startingAfter);

  return results;
}

function isRevenueMovement(balanceTransaction: Stripe.BalanceTransaction): boolean {
  if (balanceTransaction.currency?.toLowerCase() !== "eur") return false;
  if ((balanceTransaction.amount ?? 0) <= 0) return false;
  const category = balanceTransaction.reporting_category ?? balanceTransaction.type;
  return ["charge", "payment", "payment_method_transfer"].some((accepted) => category?.includes(accepted));
}

async function resolveInvoice(stripe: Stripe, stripeAccountId: string, balanceTransaction: Stripe.BalanceTransaction) {
  const source = balanceTransaction.source;
  const sourceId = typeof source === "string" ? source : source?.id;
  if (!sourceId) return null;

  let invoiceId: string | null = null;

  if (sourceId.startsWith("in_")) {
    invoiceId = sourceId;
  }

  if (!invoiceId && sourceId.startsWith("ch_")) {
    const charge = await stripe.charges.retrieve(
      sourceId,
      { expand: ["payment_intent"] },
      { stripeAccount: stripeAccountId }
    );
    invoiceId =
      readExpandableId((charge as unknown as { invoice?: string | { id?: string } }).invoice) ??
      readExpandableInvoiceId((charge.payment_intent as unknown as { invoice?: string | { id?: string } } | null)?.invoice) ??
      charge.metadata?.invoice_id ??
      null;
  }

  if (!invoiceId && sourceId.startsWith("py_")) {
    const paymentIntent = await stripe.paymentIntents.retrieve(
      sourceId,
      { expand: ["invoice"] },
      { stripeAccount: stripeAccountId }
    );
    invoiceId = readExpandableInvoiceId((paymentIntent as unknown as { invoice?: string | { id?: string } }).invoice);
  }

  if (!invoiceId) return null;

  return stripe.invoices.retrieve(
    invoiceId,
    { expand: ["customer", "lines.data.tax_amounts.tax_rate"] },
    { stripeAccount: stripeAccountId }
  );
}

function readExpandableId(value: string | { id?: string } | undefined | null): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id ?? null;
}

function readExpandableInvoiceId(value: string | { id?: string } | undefined | null): string | null {
  const id = readExpandableId(value);
  return id?.startsWith("in_") ? id : null;
}

async function importRevenueInvoice(input: {
  userId: string;
  jobId: string;
  apiKey: string;
  profile: LexwareProfile;
  categories: LexwareCategory[];
  settings: { productType: ProductType; contactMode: ContactMode; incomeCategoryId: string | null };
  invoice: Stripe.Invoice;
  balanceTransaction: Stripe.BalanceTransaction;
}): Promise<"imported" | "duplicate" | "review"> {
  const invoiceAny = input.invoice as Stripe.Invoice & {
    total_tax_amounts?: Array<{ amount: number; tax_rate?: { percentage?: number } | string | null }>;
    paid?: boolean;
  };
  const stripeInvoiceId = input.invoice.id;
  if (!stripeInvoiceId) {
    return addInvoiceReview(input, "missing_invoice_id", "Stripe invoice did not include an id.");
  }
  const voucherNumber = input.invoice.number ?? stripeInvoiceId;

  const existingImport = await prisma.importedVoucher.findUnique({
    where: { userId_stripeInvoiceId: { userId: input.userId, stripeInvoiceId } }
  });
  if (existingImport) return "duplicate";

  const existingLexwareVoucher = await findLexwareVoucherByNumber(input.apiKey, voucherNumber);
  if (existingLexwareVoucher) {
    await prisma.importedVoucher.create({
      data: {
        userId: input.userId,
        syncJobId: input.jobId,
        kind: VoucherKind.REVENUE,
        status: ImportStatus.SKIPPED_DUPLICATE,
        stripeInvoiceId,
        stripeBalanceTransactionId: input.balanceTransaction.id,
        lexwareVoucherId: existingLexwareVoucher,
        voucherNumber,
        totalGrossAmount: centsToEuro(input.invoice.total ?? 0),
        totalTaxAmount: centsToEuro(totalTaxAmount(input.invoice))
      }
    });
    return "duplicate";
  }

  const countryCode = invoiceCountry(input.invoice);
  const taxAmount = centsToEuro(totalTaxAmount(input.invoice));
  const hasTaxEvidence =
    taxAmount > 0 ||
    Boolean(input.invoice.automatic_tax?.status) ||
    Boolean(invoiceAny.total_tax_amounts?.length) ||
    Boolean((input.invoice.lines?.data ?? []).some((line) => lineTaxRows(line).length));

  if (input.invoice.currency?.toLowerCase() !== "eur") {
    return addInvoiceReview(input, "unsupported_currency", "Only EUR Stripe invoices are imported in the MVP.");
  }
  if (input.invoice.status !== "paid" && invoiceAny.paid !== true) {
    return addInvoiceReview(input, "invoice_not_paid", "Stripe invoice is not paid/finalized.");
  }
  if (!input.invoice.invoice_pdf) {
    return addInvoiceReview(input, "missing_invoice_pdf", "Stripe invoice has no invoice_pdf URL.");
  }
  if (!hasTaxEvidence) {
    return addInvoiceReview(input, "missing_tax_data", "Stripe invoice has no usable tax evidence.");
  }

  const classification = classifyStripeInvoiceTax({
    countryCode,
    totalTaxAmount: taxAmount,
    productType: input.settings.productType,
    hasCustomerTaxId: hasCustomerTaxId(input.invoice),
    profile: input.profile,
    categories: input.categories,
    preferredIncomeCategoryId: input.settings.incomeCategoryId
  });

  if (!classification.ok) {
    return addInvoiceReview(input, classification.reasonCode, classification.message);
  }

  const taxGroups = buildTaxGroups(input.invoice);
  if (taxGroups.length > 1) {
    const category = input.categories.find((item) => item.id === classification.categoryId);
    if (!category?.splitAllowed) {
      return addInvoiceReview(input, "category_split_not_allowed", "Lexware category does not allow multiple tax rates.");
    }
  }

  const pdf = await downloadPdf(input.invoice.invoice_pdf);
  const useIndividualContact =
    input.settings.contactMode === "INDIVIDUAL" || classification.requiresIndividualContact;
  const contact = useIndividualContact ? await ensureLexwareContact(input.apiKey, input.invoice) : null;

  const voucherPayload = {
    type: "salesinvoice",
    voucherStatus: "open",
    voucherNumber,
    voucherDate: toDateOnly(new Date((input.invoice.created ?? input.balanceTransaction.created) * 1000)),
    dueDate: toDateOnly(new Date(((input.invoice.due_date ?? input.invoice.created) ?? input.balanceTransaction.created) * 1000)),
    totalGrossAmount: centsToEuro(input.invoice.total ?? 0),
    totalTaxAmount: taxAmount,
    taxType: "gross",
    useCollectiveContact: !contact,
    contactId: contact?.id,
    contactName: contact ? undefined : invoiceCustomerLabel(input.invoice),
    remark: `Stripe invoice ${voucherNumber} / ${stripeInvoiceId}`,
    voucherItems: taxGroups.map((group) => ({
      amount: group.grossAmount,
      taxAmount: group.taxAmount,
      taxRatePercent: group.taxRatePercent,
      categoryId: classification.categoryId
    }))
  };

  const lexwareVoucherId = await createLexwareVoucher(input.apiKey, voucherPayload);
  const lexwareFileId = await uploadLexwareVoucherFile(
    input.apiKey,
    lexwareVoucherId,
    pdf,
    `stripe-invoice-${voucherNumber}.pdf`
  );

  await prisma.importedVoucher.create({
    data: {
      userId: input.userId,
      syncJobId: input.jobId,
      kind: VoucherKind.REVENUE,
      status: ImportStatus.IMPORTED,
      stripeInvoiceId,
      stripeBalanceTransactionId: input.balanceTransaction.id,
      lexwareVoucherId,
      lexwareFileId,
      voucherNumber,
      totalGrossAmount: centsToEuro(input.invoice.total ?? 0),
      totalTaxAmount: taxAmount
    }
  });

  return "imported";
}

function totalTaxAmount(invoice: Stripe.Invoice): number {
  const invoiceAny = invoice as Stripe.Invoice & {
    total_tax_amounts?: Array<{ amount: number }>;
    total_taxes?: Array<{ amount: number }>;
  };
  const taxRows = invoiceAny.total_tax_amounts ?? invoiceAny.total_taxes ?? [];
  return taxRows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
}

function buildTaxGroups(invoice: Stripe.Invoice): TaxGroup[] {
  const byRate = new Map<number, TaxGroup>();

  for (const line of invoice.lines?.data ?? []) {
    const taxes = lineTaxRows(line);
    const lineTax = taxes.reduce((sum, tax) => sum + (tax.amount ?? 0), 0);
    const rate = taxes[0]?.tax_rate;
    const taxRatePercent =
      typeof rate === "object" && rate && "percentage" in rate ? Number(rate.percentage ?? 0) : inferTaxRate(line.amount, lineTax);
    const key = Number.isFinite(taxRatePercent) ? taxRatePercent : 0;
    const existing = byRate.get(key) ?? { grossAmount: 0, taxAmount: 0, taxRatePercent: key };
    existing.grossAmount += centsToEuro((line.amount ?? 0) + lineTax);
    existing.taxAmount += centsToEuro(lineTax);
    byRate.set(key, existing);
  }

  if (byRate.size) {
    return Array.from(byRate.values()).map((group) => ({
      grossAmount: roundMoney(group.grossAmount),
      taxAmount: roundMoney(group.taxAmount),
      taxRatePercent: group.taxRatePercent
    }));
  }

  const taxAmount = centsToEuro(totalTaxAmount(invoice));
  const gross = centsToEuro(invoice.total ?? 0);
  return [
    {
      grossAmount: gross,
      taxAmount,
      taxRatePercent: inferTaxRate((invoice.total ?? 0) - totalTaxAmount(invoice), totalTaxAmount(invoice))
    }
  ];
}

function lineTaxRows(line: Stripe.InvoiceLineItem): Array<{ amount?: number; tax_rate?: { percentage?: number } | string | null }> {
  const lineAny = line as Stripe.InvoiceLineItem & {
    tax_amounts?: Array<{ amount?: number; tax_rate?: { percentage?: number } | string | null }>;
    taxes?: Array<{ amount?: number; tax_rate?: { percentage?: number } | string | null }>;
  };
  return lineAny.tax_amounts ?? lineAny.taxes ?? [];
}

function inferTaxRate(netCents: number, taxCents: number): number {
  if (!taxCents || !netCents) return 0;
  return Math.round((taxCents / netCents) * 10000) / 100;
}

function invoiceCountry(invoice: Stripe.Invoice): string | null {
  const customer = expandedCustomer(invoice);
  return invoice.customer_address?.country ?? customer?.address?.country ?? null;
}

function hasCustomerTaxId(invoice: Stripe.Invoice): boolean {
  const customer = expandedCustomer(invoice);
  const customerAny = customer as Stripe.Customer & { tax_ids?: { data?: unknown[] } };
  return Boolean(invoice.customer_tax_ids?.length || customerAny?.tax_ids?.data?.length || invoice.customer_tax_exempt === "reverse");
}

function invoiceCustomerLabel(invoice: Stripe.Invoice): string {
  const customer = expandedCustomer(invoice);
  return invoice.customer_name ?? customer?.name ?? invoice.customer_email ?? customer?.email ?? "Stripe Kunde";
}

async function ensureLexwareContact(apiKey: string, invoice: Stripe.Invoice): Promise<{ id: string }> {
  const name = invoiceCustomerLabel(invoice);
  const email = invoice.customer_email ?? expandedCustomer(invoice)?.email ?? undefined;
  const existing = await findLexwareContact(apiKey, { email, name });
  if (existing) return { id: existing };

  const address = invoice.customer_address;
  const id = await createLexwareContact(apiKey, {
    version: 0,
    roles: { customer: {} },
    company: { name },
    addresses: address?.country
      ? {
          billing: [
            {
              street: address.line1 ?? "-",
              zip: address.postal_code ?? "-",
              city: address.city ?? "-",
              countryCode: address.country
            }
          ]
        }
      : undefined,
    emailAddresses: email ? { business: [email] } : undefined,
    note: `Imported from Stripe customer ${typeof invoice.customer === "string" ? invoice.customer : expandedCustomer(invoice)?.id ?? ""}`
  });
  return { id };
}

function expandedCustomer(invoice: Stripe.Invoice): Stripe.Customer | null {
  const customer = invoice.customer;
  if (!customer || typeof customer === "string") return null;
  return "deleted" in customer && customer.deleted ? null : customer;
}

async function downloadPdf(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download Stripe invoice PDF: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function addInvoiceReview(
  input: {
    userId: string;
    jobId: string;
    invoice: Stripe.Invoice;
    balanceTransaction: Stripe.BalanceTransaction;
  },
  reasonCode: string,
  message: string
): Promise<"review"> {
  await review(input.userId, input.jobId, {
    stripeInvoiceId: input.invoice.id,
    stripeObjectId: input.balanceTransaction.id,
    reasonCode,
    message
  });
  return "review";
}

async function review(
  userId: string,
  syncJobId: string,
  data: {
    stripeInvoiceId?: string;
    stripeObjectId?: string;
    reasonCode: string;
    message: string;
    details?: unknown;
  }
) {
  await prisma.reviewItem.create({
    data: {
      userId,
      syncJobId,
      stripeInvoiceId: data.stripeInvoiceId,
      stripeObjectId: data.stripeObjectId,
      reasonCode: data.reasonCode,
      message: data.message,
      details: data.details === undefined ? undefined : JSON.parse(JSON.stringify(data.details))
    }
  });
}

function addFeeToBucket(buckets: Map<string, FeeBucket>, balanceTransaction: Stripe.BalanceTransaction) {
  if (balanceTransaction.currency?.toLowerCase() !== "eur") return;
  if ((balanceTransaction.fee ?? 0) <= 0) return;

  const date = new Date(balanceTransaction.created * 1000);
  const month = monthKey(date);
  const bucket =
    buckets.get(month) ??
    ({
      month,
      total: 0,
      lines: []
    } satisfies FeeBucket);

  const feeAmount = centsToEuro(balanceTransaction.fee);
  bucket.total = roundMoney(bucket.total + feeAmount);
  bucket.lines.push({
    date: toDateOnly(date),
    stripeBalanceTransactionId: balanceTransaction.id,
    description: balanceTransaction.description ?? balanceTransaction.reporting_category ?? balanceTransaction.type,
    feeAmount
  });
  buckets.set(month, bucket);
}

async function importFeeSummary(input: {
  userId: string;
  jobId: string;
  apiKey: string;
  categories: LexwareCategory[];
  settings: { feeCategoryId: string | null };
  bucket: FeeBucket;
}): Promise<"imported" | "duplicate" | "review"> {
  const existing = await prisma.importedVoucher.findUnique({
    where: { userId_stripeFeeMonth: { userId: input.userId, stripeFeeMonth: input.bucket.month } }
  });
  if (existing) return "duplicate";

  const voucherNumber = `STRIPE-FEES-${input.bucket.month}`;
  const existingLexwareVoucher = await findLexwareVoucherByNumber(input.apiKey, voucherNumber);
  if (existingLexwareVoucher) return "duplicate";

  const category = findFeeCategory(input.categories, input.settings.feeCategoryId);
  if (!category) {
    await review(input.userId, input.jobId, {
      stripeObjectId: input.bucket.month,
      reasonCode: "missing_fee_category",
      message: "No Lexware expense category for Stripe fees is configured or detectable."
    });
    return "review";
  }

  const pdf = await generateFeeSummaryPdf(input.bucket.month, input.bucket.total, input.bucket.lines);
  const voucherDate = toDateOnly(lastDayOfMonth(input.bucket.month));
  const voucherPayload = {
    type: "purchaseinvoice",
    voucherStatus: "open",
    voucherNumber,
    voucherDate,
    dueDate: voucherDate,
    totalGrossAmount: input.bucket.total,
    totalTaxAmount: 0,
    taxType: "gross",
    useCollectiveContact: true,
    contactName: "Stripe",
    remark: `Stripe fee summary ${input.bucket.month}`,
    voucherItems: [
      {
        amount: input.bucket.total,
        taxAmount: 0,
        taxRatePercent: 0,
        categoryId: category.id
      }
    ]
  };

  const lexwareVoucherId = await createLexwareVoucher(input.apiKey, voucherPayload);
  const lexwareFileId = await uploadLexwareVoucherFile(
    input.apiKey,
    lexwareVoucherId,
    pdf,
    `stripe-fees-${input.bucket.month}.pdf`
  );

  await prisma.importedVoucher.create({
    data: {
      userId: input.userId,
      syncJobId: input.jobId,
      kind: VoucherKind.FEE_SUMMARY,
      status: ImportStatus.IMPORTED,
      stripeFeeMonth: input.bucket.month,
      lexwareVoucherId,
      lexwareFileId,
      voucherNumber,
      totalGrossAmount: input.bucket.total,
      totalTaxAmount: 0
    }
  });

  return "imported";
}

function findFeeCategory(categories: LexwareCategory[], configuredId: string | null) {
  if (configuredId) {
    const configured = categories.find((category) => category.id === configuredId);
    if (configured) return configured;
  }

  return (
    categories.find((category) => category.type === "outgo" && /gebuehr|gebühr|bank|geldverkehr/i.test(category.name)) ??
    categories.find((category) => category.type === "outgo")
  );
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
