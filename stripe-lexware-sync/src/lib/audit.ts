import { prisma } from "@/lib/db";

export async function auditLog(userId: string | null, action: string, message: string, metadata?: unknown) {
  await prisma.auditLog.create({
    data: {
      userId,
      action,
      message,
      metadata: metadata === undefined ? undefined : JSON.parse(JSON.stringify(metadata))
    }
  });
}
