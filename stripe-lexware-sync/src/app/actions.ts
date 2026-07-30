"use server";

import { ConnectionStatus, ContactMode, ProductType, Provider } from "@prisma/client";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auditLog } from "@/lib/audit";
import { createSession, destroySession, hashPassword, requireUser, verifyPassword } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { parseDateInput, endOfDateInput } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { refreshLexwareReferenceData, runSync } from "@/lib/sync";

const authSchema = z.object({
  email: z.string().email().transform((value) => value.toLowerCase()),
  password: z.string().min(10)
});

export async function signupAction(formData: FormData) {
  const parsed = authSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password")
  });
  if (!parsed.success) redirect("/signup?error=invalid");

  const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existing) redirect("/signup?error=exists");

  const user = await prisma.user.create({
    data: {
      email: parsed.data.email,
      passwordHash: await hashPassword(parsed.data.password),
      settings: {
        create: {
          productType: ProductType.SERVICE,
          contactMode: ContactMode.COLLECTIVE,
          startDate: new Date()
        }
      }
    }
  });

  await auditLog(user.id, "account.created", "User account created.");
  await createSession(user.id);
  redirect("/onboarding");
}

export async function loginAction(formData: FormData) {
  const parsed = authSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password")
  });
  if (!parsed.success) redirect("/login?error=invalid");

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    redirect("/login?error=invalid");
  }

  await createSession(user.id);
  await auditLog(user.id, "account.login", "User logged in.");
  redirect("/dashboard");
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}

export async function connectLexwareAction(formData: FormData) {
  const user = await requireUser();
  const apiKey = String(formData.get("apiKey") ?? "").trim();
  if (apiKey.length < 20) redirect("/onboarding?error=lexware_key");

  try {
    await prisma.connection.upsert({
      where: { userId_provider: { userId: user.id, provider: Provider.LEXWARE } },
      update: {
        encryptedSecret: encryptSecret(apiKey),
        status: ConnectionStatus.CONNECTED,
        lastError: null
      },
      create: {
        userId: user.id,
        provider: Provider.LEXWARE,
        status: ConnectionStatus.CONNECTED,
        encryptedSecret: encryptSecret(apiKey)
      }
    });
    await refreshLexwareReferenceData(user.id, apiKey);
    await auditLog(user.id, "lexware.connected", "Lexware Public API key connected.");
  } catch (error) {
    await prisma.connection.upsert({
      where: { userId_provider: { userId: user.id, provider: Provider.LEXWARE } },
      update: {
        status: ConnectionStatus.ERROR,
        lastError: error instanceof Error ? error.message : "Lexware validation failed."
      },
      create: {
        userId: user.id,
        provider: Provider.LEXWARE,
        status: ConnectionStatus.ERROR,
        lastError: error instanceof Error ? error.message : "Lexware validation failed."
      }
    });
    redirect("/onboarding?error=lexware_validation");
  }

  redirect("/onboarding");
}

export async function saveSettingsAction(formData: FormData) {
  const user = await requireUser();
  const productType = formData.get("productType") === ProductType.GOODS ? ProductType.GOODS : ProductType.SERVICE;
  const contactMode = formData.get("contactMode") === ContactMode.INDIVIDUAL ? ContactMode.INDIVIDUAL : ContactMode.COLLECTIVE;
  const startDate = formData.get("startDate") ? parseDateInput(formData.get("startDate")) : null;
  const incomeCategoryId = emptyToNull(formData.get("incomeCategoryId"));
  const feeCategoryId = emptyToNull(formData.get("feeCategoryId"));

  await prisma.syncSettings.upsert({
    where: { userId: user.id },
    update: {
      productType,
      contactMode,
      startDate,
      incomeCategoryId,
      feeCategoryId
    },
    create: {
      userId: user.id,
      productType,
      contactMode,
      startDate,
      incomeCategoryId,
      feeCategoryId
    }
  });

  await auditLog(user.id, "settings.updated", "Sync settings updated.", {
    productType,
    contactMode,
    startDate,
    incomeCategoryId,
    feeCategoryId
  });

  redirect("/dashboard");
}

export async function runSyncAction(formData: FormData) {
  const user = await requireUser();
  const periodStart = parseDateInput(formData.get("periodStart"));
  const periodEnd = endOfDateInput(formData.get("periodEnd"));
  if (periodEnd < periodStart) redirect("/dashboard?error=date_range");

  await runSync({ userId: user.id, periodStart, periodEnd });
  redirect("/dashboard");
}

function emptyToNull(value: FormDataEntryValue | null): string | null {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}
