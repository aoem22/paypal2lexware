export function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseDateInput(value: FormDataEntryValue | null): Date {
  if (!value || typeof value !== "string") {
    throw new Error("A date is required.");
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid date.");
  }

  return date;
}

export function endOfDateInput(value: FormDataEntryValue | null): Date {
  const date = parseDateInput(value);
  date.setUTCHours(23, 59, 59, 999);
  return date;
}

export function unixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function lastDayOfMonth(month: string): Date {
  const [year, monthNumber] = month.split("-").map((part) => Number.parseInt(part, 10));
  return new Date(Date.UTC(year, monthNumber, 0, 12, 0, 0, 0));
}

export function centsToEuro(cents: number | null | undefined): number {
  return Math.round(((cents ?? 0) / 100 + Number.EPSILON) * 100) / 100;
}
