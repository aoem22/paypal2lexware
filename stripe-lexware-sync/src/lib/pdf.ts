import PDFDocument from "pdfkit";

export type FeeSummaryLine = {
  date: string;
  stripeBalanceTransactionId: string;
  description: string;
  feeAmount: number;
};

export async function generateFeeSummaryPdf(month: string, total: number, lines: FeeSummaryLine[]): Promise<Buffer> {
  const doc = new PDFDocument({ margin: 48, size: "A4" });
  const chunks: Buffer[] = [];

  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
  });

  doc.fontSize(20).text(`Stripe Gebührenübersicht ${month}`, { continued: false });
  doc.moveDown(0.5);
  doc.fontSize(10).fillColor("#53606f").text("Automatisch aus Stripe Balance Transactions erzeugter Beleganhang.");
  doc.moveDown(1);
  doc.fillColor("#111827").fontSize(13).text(`Summe Gebühren: ${total.toFixed(2)} EUR`);
  doc.moveDown(1);

  doc.fontSize(9).fillColor("#111827");
  doc.text("Datum", 48, doc.y, { width: 80, continued: true });
  doc.text("Stripe Referenz", { width: 150, continued: true });
  doc.text("Beschreibung", { width: 190, continued: true });
  doc.text("Gebühr EUR", { width: 80, align: "right" });
  doc.moveTo(48, doc.y + 4).lineTo(545, doc.y + 4).strokeColor("#d1d5db").stroke();
  doc.moveDown(0.6);

  lines.forEach((line) => {
    if (doc.y > 760) doc.addPage();
    doc.fillColor("#111827").fontSize(8);
    doc.text(line.date, 48, doc.y, { width: 80, continued: true });
    doc.text(line.stripeBalanceTransactionId, { width: 150, continued: true });
    doc.text(line.description.slice(0, 70), { width: 190, continued: true });
    doc.text(line.feeAmount.toFixed(2), { width: 80, align: "right" });
  });

  doc.end();
  return done;
}
