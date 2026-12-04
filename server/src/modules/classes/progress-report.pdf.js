import PDFDocument from "pdfkit";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { HttpError } from "../../utils/http-error.js";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const PAGE_MARGIN = 36;
const IMAGE_LIMIT = 5 * 1024 * 1024;
export const BRAND = Object.freeze({
  navy: "#0c2e67",
  blue: "#0876df",
  yellow: "#ffce3c",
  ink: "#092552",
  muted: "#62728c",
});
const REPORT_FONTS = Object.freeze({
  body: fileURLToPath(new URL("../../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff", import.meta.url)),
  bodyBold: fileURLToPath(new URL("../../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-700-normal.woff", import.meta.url)),
  displayBold: fileURLToPath(new URL("../../../node_modules/@fontsource/manrope/files/manrope-latin-700-normal.woff", import.meta.url)),
  displayExtraBold: fileURLToPath(new URL("../../../node_modules/@fontsource/manrope/files/manrope-latin-800-normal.woff", import.meta.url)),
});

export function registerReportFonts(document) {
  document.registerFont("DM Sans", REPORT_FONTS.body);
  document.registerFont("DM Sans Bold", REPORT_FONTS.bodyBold);
  document.registerFont("Manrope Bold", REPORT_FONTS.displayBold);
  document.registerFont("Manrope ExtraBold", REPORT_FONTS.displayExtraBold);
}

function percentage(value, total) {
  return total ? `${Math.round((value / total) * 100)}%` : "No sessions recorded";
}

export function safePdfText(value) {
  return String(value || "")
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/\s+/g, " ")
    .trim();
}

function mixColors(first, second, amount) {
  const firstChannels = first.match(/[a-f\d]{2}/gi).map((channel) => Number.parseInt(channel, 16));
  const secondChannels = second.match(/[a-f\d]{2}/gi).map((channel) => Number.parseInt(channel, 16));
  return `#${firstChannels.map((channel, index) => (
    Math.round(channel * (1 - amount) + secondChannels[index] * amount)
      .toString(16).padStart(2, "0")
  )).join("")}`;
}

export async function loadReportImage(url, description) {
  if (!url) return null;

  let imageUrl;
  try {
    imageUrl = new URL(url);
  } catch {
    throw new HttpError(502, `The ${description} image URL is invalid.`);
  }
  if (
    imageUrl.protocol !== "https:"
    || imageUrl.hostname !== "res.cloudinary.com"
    || imageUrl.port
    || imageUrl.username
    || imageUrl.password
  ) {
    throw new HttpError(502, `The ${description} image is not stored on the supported image service.`);
  }

  const response = await fetch(imageUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new HttpError(502, `The ${description} image could not be loaded for the report.`);
  }
  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim();
  if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
    throw new HttpError(502, `The ${description} image format is not supported in reports.`);
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > IMAGE_LIMIT) {
    throw new HttpError(502, `The ${description} image is too large to include in the report.`);
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > IMAGE_LIMIT) {
      throw new HttpError(502, `The ${description} image is too large to include in the report.`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function initials(value) {
  return safePdfText(value).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "S";
}

function fitText(document, value, x, y, width, font, maxSize, minSize = 8) {
  const text = safePdfText(value);
  document.font(font);
  let fontSize = maxSize;
  while (fontSize > minSize && document.widthOfString(text, { fontSize }) > width) fontSize -= 0.5;
  document.fontSize(fontSize).text(text, x, y, { width, lineBreak: false });
}

function drawStudentAvatar(document, x, y, size, gender, avatarBuffer, brandColor) {
  if (avatarBuffer) {
    document.save();
    document.circle(x + size / 2, y + size / 2, size / 2).clip();
    document.image(avatarBuffer, x, y, { width: size, height: size });
    document.restore();
  } else {
    const color = gender === "female"
      ? BRAND.blue
      : gender === "male"
        ? BRAND.navy
        : BRAND.muted;
    const centerX = x + size / 2;
    const centerY = y + size / 2;
    document.circle(centerX, centerY, size / 2).fill(mixColors(color, "#ffffff", 0.86));
    document.circle(centerX, centerY - size * 0.13, size * 0.14).fill(color);
    document.ellipse(centerX, centerY + size * 0.28, size * 0.28, size * 0.21).fill(color);
  }
  document.lineWidth(1.5).strokeColor(brandColor)
    .circle(x + size / 2, y + size / 2, size / 2)
    .stroke();
}

export function drawMetricCard(document, x, y, width, label, value, brandDark, brandTint) {
  const height = 72;
  document.roundedRect(x, y, width, height, 9).fillAndStroke("#ffffff", brandTint);
  document.roundedRect(x, y, width, 25, 9).fill(brandDark);
  document.rect(x, y + 15, width, 10).fill(brandDark);
  document.font("DM Sans Bold").fontSize(8.5).fillColor("#ffffff")
    .text(safePdfText(label).toUpperCase(), x + 5, y + 8, { width: width - 10, align: "center" });
  document.rect(x, y + 24, width, 2).fill(BRAND.yellow);
  document.font("Manrope Bold").fontSize(value.length > 12 ? 15 : 21).fillColor(brandDark)
    .text(safePdfText(value), x + 6, y + 36, { width: width - 12, align: "center", lineBreak: false });
}

export function drawFooter(document, schoolName, brandDark) {
  document.rect(0, PAGE_HEIGHT - 32, PAGE_WIDTH, 32).fill(brandDark);
  document.rect(0, PAGE_HEIGHT - 34, PAGE_WIDTH, 2).fill(BRAND.yellow);
  document.font("DM Sans").fontSize(8).fillColor("#ffffff")
    .text(safePdfText(schoolName), PAGE_MARGIN, PAGE_HEIGHT - 47, {
      width: PAGE_WIDTH - PAGE_MARGIN * 2,
      align: "center",
      lineBreak: false,
    });
}

export async function createProgressReportPdf(report) {
  const [logoSource, avatarSource] = await Promise.all([
    loadReportImage(report.school?.logoUrl, "school logo"),
    loadReportImage(report.student?.avatarUrl, "student profile"),
  ]);
  const [logoBuffer, avatarBuffer] = await Promise.all([
    logoSource
      ? sharp(logoSource).rotate().resize(180, 90, { fit: "contain", background: "#ffffff" }).png().toBuffer()
      : null,
    avatarSource
      ? sharp(avatarSource).rotate().resize(240, 240, { fit: "cover" }).jpeg({ quality: 84 }).toBuffer()
      : null,
  ]);
  const brandColor = BRAND.blue;
  const brandDark = BRAND.navy;
  const brandTint = mixColors(brandColor, "#ffffff", 0.93);
  const schoolName = safePdfText(report.school?.name) || "School";
  const teacherName = safePdfText(report.teacherName) || "Class teacher";
  const studentName = safePdfText(report.studentName) || "Student";
  const attendanceTotal = report.attendance.present + report.attendance.late + report.attendance.absent;
  const attendanceRate = attendanceTotal
    ? `${Math.round(((report.attendance.present + report.attendance.late) / attendanceTotal) * 100)}%`
    : "No records";
  const overallGrade = report.progress.grade ?? report.assignments.averageScore;

  return new Promise((resolve, reject) => {
    const document = new PDFDocument({
      size: "A4",
      margin: PAGE_MARGIN,
      info: { Title: `${schoolName} Monthly Student Report`, Author: schoolName },
    });
    registerReportFonts(document);
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("error", reject);
    document.on("end", () => resolve(Buffer.concat(chunks)));

    const schoolLogoX = PAGE_MARGIN;
    const schoolLogoY = 25;
    if (logoBuffer) {
      document.image(logoBuffer, schoolLogoX, schoolLogoY, { fit: [60, 60], align: "center", valign: "center" });
    } else {
      document.roundedRect(schoolLogoX, schoolLogoY, 60, 60, 10).fill(brandDark);
      document.font("Manrope ExtraBold").fontSize(20).fillColor("#ffffff")
        .text(initials(schoolName), schoolLogoX, schoolLogoY + 18, { width: 60, align: "center" });
    }
    fitText(document, schoolName, 112, 31, 250, "Manrope ExtraBold", 19, 12);
    document.font("DM Sans Bold").fontSize(9).fillColor(BRAND.blue)
      .text("STUDENT LEARNING & PROGRESS", 112, 59, { width: 250, characterSpacing: 0.8 });
    document.font("Manrope ExtraBold").fontSize(16).fillColor(brandDark)
      .text("MONTHLY REPORT", 379, 31, { width: 180, align: "right" });
    document.font("DM Sans").fontSize(10).fillColor(BRAND.muted)
      .text(safePdfText(report.monthLabel), 379, 56, { width: 180, align: "right" });
    document.moveTo(PAGE_MARGIN, 99).lineTo(PAGE_WIDTH - PAGE_MARGIN, 99)
      .lineWidth(2).strokeColor(brandDark).stroke();
    document.moveTo(PAGE_WIDTH - PAGE_MARGIN - 70, 99).lineTo(PAGE_WIDTH - PAGE_MARGIN, 99)
      .lineWidth(3).strokeColor(BRAND.yellow).stroke();

    document.roundedRect(PAGE_MARGIN, 113, PAGE_WIDTH - PAGE_MARGIN * 2, 122, 12).fill(brandTint);
    drawStudentAvatar(document, 48, 134, 80, report.student?.gender, avatarBuffer, brandColor);
    document.moveTo(143, 128).lineTo(143, 220).lineWidth(1).strokeColor(brandColor).stroke();
    document.moveTo(433, 128).lineTo(433, 220).lineWidth(1).strokeColor(brandColor).stroke();

    const studentRows = [
      ["Student name", studentName],
      ["Student ID", safePdfText(report.student?.studentNumber) || "Not recorded"],
      ["Class", [report.className, report.courseName].filter(Boolean).map(safePdfText).join(" | ")],
      ["Teacher", teacherName],
    ];
    studentRows.forEach(([label, value], index) => {
      const y = 128 + index * 23;
      document.font("DM Sans").fontSize(9).fillColor(BRAND.ink)
        .text(label, 158, y, { width: 88, lineBreak: false });
      fitText(document, value, 246, y - 1, 177, "DM Sans Bold", 10.5, 8);
    });
    document.font("DM Sans Bold").fontSize(9).fillColor(BRAND.blue)
      .text("REPORT MONTH", 449, 146, { width: 102 });
    document.font("Manrope Bold").fontSize(12).fillColor(brandDark)
      .text(safePdfText(report.monthLabel), 449, 168, { width: 102 });
    document.font("DM Sans").fontSize(8).fillColor(BRAND.muted)
      .text(`Generated ${safePdfText(report.generatedAt)}`, 449, 193, { width: 102 });

    const cardY = 251;
    const cardGap = 11;
    const cardWidth = (PAGE_WIDTH - PAGE_MARGIN * 2 - cardGap * 2) / 3;
    [
      ["Attendance", attendanceRate],
      ["Overall performance", overallGrade === null ? "Not graded" : `${overallGrade}%`],
      ["Progress rating", report.progress.rating === null ? "Not rated" : `${report.progress.rating}/5`],
    ].forEach(([label, value], index) => {
      drawMetricCard(document, PAGE_MARGIN + index * (cardWidth + cardGap), cardY, cardWidth, label, value, brandDark, brandTint);
    });

    const tableX = PAGE_MARGIN;
    const tableWidth = PAGE_WIDTH - PAGE_MARGIN * 2;
    const headerY = 344;
    const columns = { area: 124, result: 112, details: tableWidth - 236 };
    document.font("Manrope Bold").fontSize(13).fillColor(brandDark)
      .text("Monthly learning snapshot", tableX, 331);
    document.roundedRect(tableX, headerY, tableWidth, 27, 8).fill(brandDark);
    document.rect(tableX, headerY + 15, tableWidth, 12).fill(brandDark);
    document.font("DM Sans Bold").fontSize(9).fillColor("#ffffff")
      .text("AREA", tableX + 12, headerY + 9, { width: columns.area - 16 })
      .text("RESULT", tableX + columns.area + 4, headerY + 9, { width: columns.result - 8 })
      .text("MONTHLY DETAILS", tableX + columns.area + columns.result + 4, headerY + 9);

    const assignmentCount = report.assignments.total;
    const rows = [
      {
        area: "Attendance",
        result: attendanceRate,
        details: `Present ${report.attendance.present} | Late ${report.attendance.late} | Absent ${report.attendance.absent} | Excused ${report.attendance.excused}`,
      },
      {
        area: "Assignments",
        result: report.assignments.averageScore === null ? "Not graded" : `${report.assignments.averageScore}% average`,
        details: `${assignmentCount} assigned | ${report.assignments.submitted} submitted | ${report.assignments.reviewed} reviewed`,
      },
      {
        area: "Learning progress",
        result: report.progress.rating === null ? "Not rated" : `${report.progress.rating}/5`,
        details: [
          `Current topic: ${safePdfText(report.progress.currentTopic) || "Not provided"}`,
          `Next topic: ${safePdfText(report.progress.nextTopic) || "Not provided"}`,
        ].join("   "),
      },
    ];
    let rowY = headerY + 27;
    rows.forEach((row) => {
      const details = safePdfText(row.details);
      document.font("DM Sans").fontSize(9);
      const detailsHeight = document.heightOfString(details, { width: columns.details - 18, lineGap: 2 });
      const rowHeight = Math.max(37, detailsHeight + 14);
      document.rect(tableX, rowY, tableWidth, rowHeight).fill("#ffffff");
      document.moveTo(tableX, rowY + rowHeight).lineTo(tableX + tableWidth, rowY + rowHeight)
        .lineWidth(0.7).strokeColor(brandTint).stroke();
      document.font("DM Sans Bold").fontSize(9).fillColor(BRAND.ink)
        .text(safePdfText(row.area), tableX + 12, rowY + 11, { width: columns.area - 18 });
      document.font("Manrope Bold").fontSize(9).fillColor(brandDark)
        .text(safePdfText(row.result), tableX + columns.area + 4, rowY + 11, { width: columns.result - 8 });
      document.font("DM Sans").fontSize(9).fillColor(BRAND.ink)
        .text(details, tableX + columns.area + columns.result + 4, rowY + 9, {
          width: columns.details - 16,
          lineGap: 2,
        });
      rowY += rowHeight;
    });

    const feedback = safePdfText(report.progress.feedback) || "No teacher comment recorded.";
    const focus = safePdfText(report.progress.nextTopic) || "No next-month focus recorded.";
    const commentY = rowY + 17;
    const commentWidth = (tableWidth - 20) / 2;
    document.font("DM Sans").fontSize(9.5);
    const feedbackHeight = document.heightOfString(feedback, { width: commentWidth - 20, lineGap: 2 });
    const focusHeight = document.heightOfString(focus, { width: commentWidth - 20, lineGap: 2 });
    const commentHeight = Math.max(94, 44 + Math.max(feedbackHeight, focusHeight));
    const focusX = tableX + tableWidth / 2 + 12;

    if (commentY + commentHeight <= 672) {
      document.roundedRect(tableX, commentY, tableWidth, commentHeight, 11).fill(brandTint);
      document.moveTo(tableX + tableWidth / 2, commentY + 13)
        .lineTo(tableX + tableWidth / 2, commentY + commentHeight - 13)
        .lineWidth(1).strokeColor(brandColor).stroke();
      document.font("Manrope Bold").fontSize(11).fillColor(brandDark)
        .text("Teacher's comment", tableX + 17, commentY + 13, { width: commentWidth - 25 });
      document.font("DM Sans").fontSize(9.5).fillColor(BRAND.ink)
        .text(feedback, tableX + 17, commentY + 35, { width: commentWidth - 25, lineGap: 2 });
      document.font("Manrope Bold").fontSize(11).fillColor(brandDark)
        .text("Next month focus", focusX, commentY + 13, { width: commentWidth - 25 });
      document.font("DM Sans").fontSize(9.5).fillColor(BRAND.ink)
        .text(focus, focusX, commentY + 35, { width: commentWidth - 25, lineGap: 2 });
    } else {
      document.addPage();
      document.font("Manrope ExtraBold").fontSize(15).fillColor(brandDark)
        .text(`${schoolName} - MONTHLY REPORT CONTINUED`, PAGE_MARGIN, 38, { width: tableWidth });
      document.moveTo(PAGE_MARGIN, 66).lineTo(PAGE_WIDTH - PAGE_MARGIN, 66)
        .lineWidth(1.5).strokeColor(brandColor).stroke();
      document.font("Manrope Bold").fontSize(11).fillColor(brandDark)
        .text("Teacher's comment", PAGE_MARGIN, 86);
      document.font("DM Sans").fontSize(10).fillColor(BRAND.ink)
        .text(feedback, PAGE_MARGIN, 105, { width: tableWidth, lineGap: 3 });
      document.moveDown();
      document.font("Manrope Bold").fontSize(11).fillColor(brandDark)
        .text("Next month focus", PAGE_MARGIN, document.y);
      document.font("DM Sans").fontSize(10).fillColor(BRAND.ink)
        .text(focus, PAGE_MARGIN, document.y + 5, { width: tableWidth, lineGap: 3 });
    }

    const signatureY = Math.max(700, Math.min(PAGE_HEIGHT - 95, document.y + 35));
    document.moveTo(PAGE_MARGIN, signatureY).lineTo(PAGE_MARGIN + 150, signatureY)
      .lineWidth(1.2).strokeColor(brandDark).stroke();
    document.moveTo(PAGE_WIDTH - PAGE_MARGIN - 150, signatureY).lineTo(PAGE_WIDTH - PAGE_MARGIN, signatureY)
      .lineWidth(1.2).strokeColor(brandDark).stroke();
    document.font("Manrope Bold").fontSize(10).fillColor(brandDark)
      .text(teacherName, PAGE_MARGIN, signatureY + 9, { width: 150 });
    document.font("DM Sans").fontSize(9).fillColor(BRAND.muted)
      .text("Class teacher", PAGE_MARGIN, signatureY + 24);
    document.font("Manrope Bold").fontSize(10).fillColor(brandDark)
      .text(schoolName, PAGE_WIDTH - PAGE_MARGIN - 150, signatureY + 9, { width: 150, align: "right" });
    document.font("DM Sans").fontSize(9).fillColor(BRAND.muted)
      .text("School", PAGE_WIDTH - PAGE_MARGIN - 150, signatureY + 24, { width: 150, align: "right" });
    drawFooter(document, schoolName, brandDark);
    document.end();
  });
}
