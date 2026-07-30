import { z } from "zod";

const BASE_URL = process.env.LEXWARE_API_BASE_URL ?? "https://api.lexware.io";
const RATE_LIMIT_MS = 550;
const lastRequestByKey = new Map<string, number>();

export const lexwareProfileSchema = z.object({
  organizationId: z.string(),
  companyName: z.string().optional(),
  connectionId: z.string().optional(),
  taxType: z.string().optional(),
  distanceSalesPrinciple: z.string().optional(),
  smallBusiness: z.boolean().optional(),
  businessFeatures: z.array(z.string()).optional()
});

export const lexwareCategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  contactRequired: z.boolean().default(false),
  splitAllowed: z.boolean().default(false),
  groupName: z.string().optional().nullable()
});

export type LexwareProfile = z.infer<typeof lexwareProfileSchema>;
export type LexwareCategory = z.infer<typeof lexwareCategorySchema>;

type LexwareFetchOptions = {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  retry?: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function applyRateLimit(apiKey: string) {
  const keyHash = apiKey.slice(-10);
  const previous = lastRequestByKey.get(keyHash) ?? 0;
  const wait = Math.max(0, RATE_LIMIT_MS - (Date.now() - previous));
  if (wait > 0) await sleep(wait);
  lastRequestByKey.set(keyHash, Date.now());
}

async function lexwareFetch(apiKey: string, path: string, options: LexwareFetchOptions = {}) {
  const retry = options.retry ?? 0;
  await applyRateLimit(apiKey);

  const response = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
      ...options.headers
    },
    body: options.body
  });

  if (response.status === 429 && retry < 4) {
    await sleep(800 * 2 ** retry);
    return lexwareFetch(apiKey, path, { ...options, retry: retry + 1 });
  }

  return response;
}

async function parseLexwareError(response: Response): Promise<string> {
  const text = await response.text();
  if (!text) return `${response.status} ${response.statusText}`;

  try {
    const json = JSON.parse(text) as {
      message?: string;
      details?: Array<{ field?: string; message?: string }>;
      IssueList?: Array<{ i18nKey?: string; source?: string }>;
    };
    if (json.details?.length) {
      return json.details.map((detail) => `${detail.field ?? "field"}: ${detail.message ?? "invalid"}`).join("; ");
    }
    if (json.IssueList?.length) {
      return json.IssueList.map((issue) => `${issue.source ?? "field"}: ${issue.i18nKey ?? "invalid"}`).join("; ");
    }
    return json.message ?? text;
  } catch {
    return text;
  }
}

export async function validateLexwareKey(apiKey: string): Promise<LexwareProfile> {
  const response = await lexwareFetch(apiKey, "/v1/profile");
  if (!response.ok) {
    throw new Error(await parseLexwareError(response));
  }
  return lexwareProfileSchema.parse(await response.json());
}

export async function fetchLexwareCategories(apiKey: string): Promise<LexwareCategory[]> {
  const response = await lexwareFetch(apiKey, "/v1/posting-categories");
  if (!response.ok) {
    throw new Error(await parseLexwareError(response));
  }
  return z.array(lexwareCategorySchema).parse(await response.json());
}

export async function createLexwareContact(apiKey: string, payload: unknown): Promise<string> {
  const response = await lexwareFetch(apiKey, "/v1/contacts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(await parseLexwareError(response));
  const json = (await response.json()) as { id?: string };
  if (!json.id) throw new Error("Lexware did not return a contact id.");
  return json.id;
}

export async function findLexwareContact(apiKey: string, query: { email?: string; name?: string }): Promise<string | null> {
  const params = new URLSearchParams();
  if (query.email && query.email.length >= 3) params.set("email", query.email);
  if (query.name && query.name.length >= 3) params.set("name", query.name);
  if (!params.size) return null;

  const response = await lexwareFetch(apiKey, `/v1/contacts?${params.toString()}&customer=true&page=0&size=1`);
  if (!response.ok) return null;
  const json = (await response.json()) as { content?: Array<{ id?: string }> };
  return json.content?.[0]?.id ?? null;
}

export async function findLexwareVoucherByNumber(apiKey: string, voucherNumber: string): Promise<string | null> {
  const params = new URLSearchParams({
    voucherType: "salesinvoice,purchaseinvoice",
    voucherStatus: "any",
    voucherNumber,
    page: "0",
    size: "1"
  });
  const response = await lexwareFetch(apiKey, `/v1/voucherlist?${params.toString()}`);
  if (!response.ok) return null;
  const json = (await response.json()) as { content?: Array<{ id?: string }> };
  return json.content?.[0]?.id ?? null;
}

export async function createLexwareVoucher(apiKey: string, payload: unknown): Promise<string> {
  const response = await lexwareFetch(apiKey, "/v1/vouchers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(await parseLexwareError(response));
  const json = (await response.json()) as { id?: string };
  if (!json.id) throw new Error("Lexware did not return a voucher id.");
  return json.id;
}

export async function uploadLexwareVoucherFile(
  apiKey: string,
  voucherId: string,
  file: Buffer,
  filename: string,
  mimeType = "application/pdf"
): Promise<string | null> {
  const form = new FormData();
  const fileBytes = new Uint8Array(file.length);
  fileBytes.set(file);
  form.append("file", new Blob([fileBytes.buffer], { type: mimeType }), filename);

  const response = await lexwareFetch(apiKey, `/v1/vouchers/${voucherId}/files`, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: form
  });
  if (!response.ok) throw new Error(await parseLexwareError(response));
  const json = (await response.json()) as { id?: string };
  return json.id ?? null;
}
