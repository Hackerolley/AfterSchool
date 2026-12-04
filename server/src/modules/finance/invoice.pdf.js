import PDFDocument from "pdfkit";
import sharp from "sharp";
import {
  BRAND,
  drawFooter,
  drawMetricCard,
  loadReportImage,
  registerReportFonts,
  safePdfText,
} from "../classes/progress-report.pdf.js";
import { formatPdfMoney } from "./finance-money.js";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const PAGE_MARGIN = 36;
const TABLE_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2;
const TABLE_BOTTOM = PAGE_HEIGHT - 70;
const PAYMENT_METHOD_LABELS = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  card: "Card",
  mobile_money: "Mobile money",
  cheque: "Cheque",
  other: "Other",
};

function initials(value) {
  return safePdfText(value).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "S";
}

function dateLabel(value) {
  if (!value) return "Not set";
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, day)));
}

function fitPdfText(document, value, x, y, width, font, maxSize, minSize = 9) {
  const text = safePdfText(value);
  let fontSize = maxSize;
  document.font(font);
  while (fontSize > minSize && document.widthOfString(text, { fontSize }) > width) fontSize -= 0.5;
  document.fontSize(fontSize).text(text, x, y, { width, lineBreak: false });
}

function drawItemsHeader(document, y, brandDark) {
  const columns = { description: 245, quantity: 46, unit: 105, total: TABLE_WIDTH - 396 };
  document.roundedRect(PAGE_MARGIN, y, TABLE_WIDTH, 27, 8).fill(brandDark);
  document.rect(PAGE_MARGIN, y + 15, TABLE_WIDTH, 12).fill(brandDark);
  document.font("DM Sans Bold").fontSize(8.5).fillColor("#ffffff")
    .text("DESCRIPTION", PAGE_MARGIN + 11, y + 9, { width: columns.description - 15 })
    .text("QTY", PAGE_MARGIN + columns.description, y + 9, { width: columns.quantity, align: "center" })
    .text("UNIT PRICE", PAGE_MARGIN + columns.description + columns.quantity, y + 9, { width: columns.unit, align: "right" })
    .text("AMOUNT", PAGE_MARGIN + columns.description + columns.quantity + columns.unit, y + 9, { width: columns.total - 10, align: "right" });
  return columns;
}

export async function createStudentInvoicePdf({ invoice, student, school, payments, generatedAt }) {
  const logoSource = await loadReportImage(school.logoUrl, "school logo");
  const logoBuffer = logoSource
    ? await sharp(logoSource).rotate().resize(180, 90, { fit: "contain", background: "#ffffff" }).png().toBuffer()
    : null;
  const schoolName = safePdfText(school.name) || "School";
  const studentName = safePdfText(student.name) || "Student";
  const brandDark = BRAND.navy;
  const brandColor = BRAND.blue;
  const brandTint = "#edf5ff";

  return new Promise((resolve, reject) => {
    const document = new PDFDocument({
      size: "A4",
      margin: PAGE_MARGIN,
      info: {
        Title: `${invoice.invoiceNumber} - Student invoice`,
        Author: schoolName,
      },
    });
    registerReportFonts(document);
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("error", reject);
    document.on("end", () => resolve(Buffer.concat(chunks)));

    if (logoBuffer) {
      document.image(logoBuffer, PAGE_MARGIN, 25, { fit: [60, 60], align: "center", valign: "center" });
    } else {
      document.roundedRect(PAGE_MARGIN, 25, 60, 60, 10).fill(brandDark);
      document.font("Manrope ExtraBold").fontSize(20).fillColor("#ffffff")
        .text(initials(schoolName), PAGE_MARGIN, 43, { width: 60, align: "center" });
    }
    document.fillColor(brandDark);
    fitPdfText(document, schoolName, 112, 31, 250, "Manrope ExtraBold", 18, 12);
    document.font("DM Sans Bold").fontSize(9).fillColor(brandColor)
      .text("STUDENT FINANCE", 112, 59, { width: 250, characterSpacing: 0.8 });
    document.font("Manrope ExtraBold").fontSize(17).fillColor(brandDark)
      .text("INVOICE", 379, 29, { width: 180, align: "right" });
    document.font("DM Sans Bold").fontSize(10).fillColor(brandColor)
      .text(invoice.invoiceNumber, 379, 53, { width: 180, align: "right" });
    document.font("DM Sans").fontSize(8.5).fillColor(BRAND.muted)
      .text(`Issued ${dateLabel(invoice.issueDate)}`, 379, 70, { width: 180, align: "right" });
    document.moveTo(PAGE_MARGIN, 99).lineTo(PAGE_WIDTH - PAGE_MARGIN, 99)
      .lineWidth(2).strokeColor(brandDark).stroke();
    document.moveTo(PAGE_WIDTH - PAGE_MARGIN - 70, 99).lineTo(PAGE_WIDTH - PAGE_MARGIN, 99)
      .lineWidth(3).strokeColor(BRAND.yellow).stroke();

    document.roundedRect(PAGE_MARGIN, 113, TABLE_WIDTH, 108, 12).fill(brandTint);
    document.moveTo(326, 127).lineTo(326, 207).lineWidth(1).strokeColor(brandColor).stroke();
    document.font("DM Sans Bold").fontSize(8.5).fillColor(brandColor)
      .text("BILL TO", 52, 130, { width: 250, characterSpacing: 0.6 });
    document.fillColor(brandDark);
    fitPdfText(document, studentName, 52, 148, 260, "Manrope Bold", 13, 10);
    document.fillColor(BRAND.ink);
    fitPdfText(document, student.email || "", 52, 169, 260, "DM Sans", 9, 7.5);
    document.fillColor(BRAND.muted);
    fitPdfText(document, `Student ID: ${safePdfText(student.studentNumber) || "Not recorded"}`, 52, 188, 260, "DM Sans", 8.5, 7);
    document.font("DM Sans Bold").fontSize(8.5).fillColor(brandColor)
      .text("DUE DATE", 346, 133, { width: 180, characterSpacing: 0.6 });
    document.font("Manrope Bold").fontSize(13).fillColor(brandDark)
      .text(dateLabel(invoice.dueDate), 346, 153, { width: 190 });
    document.font("DM Sans").fontSize(8.5).fillColor(BRAND.muted)
      .text(`Currency: ${invoice.currency}`, 346, 179, { width: 180 });

    const cardY = 237;
    const cardGap = 11;
    const cardWidth = (TABLE_WIDTH - cardGap * 2) / 3;
    [
      ["Invoice total", formatPdfMoney(invoice.totalMinor, invoice.currency)],
      ["Paid to date", formatPdfMoney(invoice.paidMinor, invoice.currency)],
      ["Balance due", formatPdfMoney(invoice.balanceMinor, invoice.currency)],
    ].forEach(([label, value], index) => {
      drawMetricCard(
        document,
        PAGE_MARGIN + index * (cardWidth + cardGap),
        cardY,
        cardWidth,
        label,
        value,
        brandDark,
        brandTint,
      );
    });

    document.font("Manrope Bold").fontSize(13).fillColor(brandDark)
      .text("Invoice items", PAGE_MARGIN, 326);
    let y = 347;
    let columns = drawItemsHeader(document, y, brandDark);
    y += 27;

    const addContinuationPage = (sectionTitle) => {
      drawFooter(document, schoolName, brandDark);
      document.addPage();
      document.font("Manrope ExtraBold").fontSize(14).fillColor(brandDark)
        .text(`${invoice.invoiceNumber} - CONTINUED`, PAGE_MARGIN, 35, { width: TABLE_WIDTH });
      document.moveTo(PAGE_MARGIN, 63).lineTo(PAGE_WIDTH - PAGE_MARGIN, 63)
        .lineWidth(1.5).strokeColor(brandColor).stroke();
      y = 82;
      if (sectionTitle === "items") {
        columns = drawItemsHeader(document, y, brandDark);
        y += 27;
      } else if (sectionTitle !== "payment history") {
        document.font("Manrope Bold").fontSize(12).fillColor(brandDark)
          .text(sectionTitle, PAGE_MARGIN, y);
        y += 23;
      }
    };

    invoice.items.forEach((item) => {
      const description = safePdfText(item.description);
      document.font("DM Sans").fontSize(9);
      const descriptionHeight = document.heightOfString(description, { width: columns.description - 18, lineGap: 1 });
      const rowHeight = Math.max(31, descriptionHeight + 12);
      if (y + rowHeight > TABLE_BOTTOM) addContinuationPage("items");
      document.rect(PAGE_MARGIN, y, TABLE_WIDTH, rowHeight).fill("#ffffff");
      document.moveTo(PAGE_MARGIN, y + rowHeight).lineTo(PAGE_MARGIN + TABLE_WIDTH, y + rowHeight)
        .lineWidth(0.7).strokeColor(brandTint).stroke();
      document.font("DM Sans").fontSize(9).fillColor(BRAND.ink)
        .text(description, PAGE_MARGIN + 11, y + 9, { width: columns.description - 18, lineGap: 1 });
      document.font("DM Sans").fontSize(9).fillColor(BRAND.ink)
        .text(String(item.quantity), PAGE_MARGIN + columns.description, y + 10, { width: columns.quantity, align: "center" });
      document.font("DM Sans").fontSize(9).fillColor(BRAND.ink)
        .text(formatPdfMoney(item.unitAmountMinor, invoice.currency), PAGE_MARGIN + columns.description + columns.quantity, y + 10, { width: columns.unit, align: "right" });
      document.font("DM Sans Bold").fontSize(9).fillColor(brandDark)
        .text(formatPdfMoney(item.totalMinor, invoice.currency), PAGE_MARGIN + columns.description + columns.quantity + columns.unit, y + 10, { width: columns.total - 10, align: "right" });
      y += rowHeight;
    });

    if (invoice.note) {
      const note = safePdfText(invoice.note);
      document.font("DM Sans").fontSize(9);
      const noteHeight = document.heightOfString(note, { width: TABLE_WIDTH - 28, lineGap: 2 });
      const boxHeight = Math.max(46, noteHeight + 28);
      if (y + boxHeight > TABLE_BOTTOM) addContinuationPage("Invoice note");
      document.roundedRect(PAGE_MARGIN, y + 8, TABLE_WIDTH, boxHeight, 9).fill(brandTint);
      document.font("Manrope Bold").fontSize(9).fillColor(brandDark)
        .text("Invoice note", PAGE_MARGIN + 13, y + 18);
      document.font("DM Sans").fontSize(9).fillColor(BRAND.ink)
        .text(note, PAGE_MARGIN + 13, y + 34, { width: TABLE_WIDTH - 26, lineGap: 2 });
      y += boxHeight + 12;
    }

    if (payments.length > 0) {
      const displayedPayments = payments.slice(-10);
      const paymentTableHeight = 24 + displayedPayments.length * 25 + 18;
      if (y + paymentTableHeight > TABLE_BOTTOM) addContinuationPage("payment history");
      else y += 14;
      document.font("Manrope Bold").fontSize(12).fillColor(brandDark)
        .text("Payment history", PAGE_MARGIN, y);
      y += 21;
      const paymentColumns = { date: 115, method: 125, reference: 160, amount: TABLE_WIDTH - 400 };
      document.roundedRect(PAGE_MARGIN, y, TABLE_WIDTH, 24, 7).fill(brandDark);
      document.rect(PAGE_MARGIN, y + 13, TABLE_WIDTH, 11).fill(brandDark);
      document.font("DM Sans Bold").fontSize(8).fillColor("#ffffff")
        .text("DATE", PAGE_MARGIN + 10, y + 8, { width: paymentColumns.date })
        .text("METHOD", PAGE_MARGIN + paymentColumns.date, y + 8, { width: paymentColumns.method })
        .text("REFERENCE", PAGE_MARGIN + paymentColumns.date + paymentColumns.method, y + 8, { width: paymentColumns.reference })
        .text("AMOUNT", PAGE_MARGIN + paymentColumns.date + paymentColumns.method + paymentColumns.reference, y + 8, { width: paymentColumns.amount - 10, align: "right" });
      y += 24;
      displayedPayments.forEach((payment) => {
        const rowHeight = 25;
        document.moveTo(PAGE_MARGIN, y + rowHeight).lineTo(PAGE_MARGIN + TABLE_WIDTH, y + rowHeight)
          .lineWidth(0.7).strokeColor(brandTint).stroke();
        document.font("DM Sans").fontSize(8.5).fillColor(BRAND.ink)
          .text(dateLabel(payment.paidOn), PAGE_MARGIN + 10, y + 8, { width: paymentColumns.date - 12, lineBreak: false })
          .text(PAYMENT_METHOD_LABELS[payment.method] || "Other", PAGE_MARGIN + paymentColumns.date, y + 8, { width: paymentColumns.method - 8 })
          .text(safePdfText(payment.reference) || "-", PAGE_MARGIN + paymentColumns.date + paymentColumns.method, y + 8, { width: paymentColumns.reference - 8, lineBreak: false })
          .text(formatPdfMoney(payment.amountMinor, invoice.currency), PAGE_MARGIN + paymentColumns.date + paymentColumns.method + paymentColumns.reference, y + 8, { width: paymentColumns.amount - 10, align: "right", lineBreak: false });
        y += rowHeight;
      });
      if (payments.length > displayedPayments.length) {
        document.font("DM Sans").fontSize(8).fillColor(BRAND.muted)
          .text(`Showing the latest ${displayedPayments.length} of ${payments.length} payment records.`, PAGE_MARGIN, y + 5, { width: TABLE_WIDTH });
        y += 18;
      }
    }

    document.font("DM Sans").fontSize(8).fillColor(BRAND.muted)
      .text(`Generated ${dateLabel(generatedAt)}`, PAGE_MARGIN, Math.min(y + 12, TABLE_BOTTOM - 12), {
        width: TABLE_WIDTH,
        align: "right",
      });
    drawFooter(document, schoolName, brandDark);
    document.end();
  });
}
