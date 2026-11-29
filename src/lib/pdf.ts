import fs from "node:fs";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import { formatDisplayDate, formatDisplayDateTimeIST } from "./dates";
import { formatINR } from "./money";

export interface PdfInvoiceData {
  invoiceNumber: string;
  status: "draft" | "sent" | "paid" | "overdue";
  issueDate: string;
  dueDate: string;
  paidAt?: string | null;
  gstRate: number;
  subtotalPaise: number;
  gstPaise: number;
  totalPaise: number;
  businessName: string;
  businessLogo: string | null;
  businessAddress: string;
  businessGstin: string;
  businessPhone: string;
  businessEmail: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  notes: string;
  terms: string;
  items: Array<{
    description: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
}

const FONT_DIR = path.join(process.cwd(), "src", "assets", "fonts");

function loadCustomFonts(): { regular: Uint8Array; bold: Uint8Array } | null {
  const regularPath = path.join(FONT_DIR, "NotoSans-Regular.ttf");
  const boldPath = path.join(FONT_DIR, "NotoSans-Bold.ttf");
  if (fs.existsSync(regularPath) && fs.existsSync(boldPath)) {
    return {
      regular: new Uint8Array(fs.readFileSync(regularPath)),
      bold: new Uint8Array(fs.readFileSync(boldPath)),
    };
  }
  return null;
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const paragraphs = text.replaceAll("\r\n", "\n").split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const words = para.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
          let chunk = "";
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

async function embedLogo(doc: PDFDocument, dataUrl: string | null): Promise<PDFImage | null> {
  if (!dataUrl) return null;
  const match = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const [, kind, b64] = match;
  if (!b64) return null;
  const bytes = Buffer.from(b64, "base64");
  try {
    return kind === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  } catch {
    return null;
  }
}

export async function generateInvoicePdf(data: PdfInvoiceData): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);

  const customFonts = loadCustomFonts();
  const hasUnicodeRupee = Boolean(customFonts);

  const regularFont = customFonts
    ? await doc.embedFont(customFonts.regular)
    : await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = customFonts
    ? await doc.embedFont(customFonts.bold)
    : await doc.embedFont(StandardFonts.HelveticaBold);

  const formatMoney = (paise: number): string => {
    const formatted = formatINR(paise);
    return hasUnicodeRupee ? formatted : formatted.replace("₹", "Rs. ");
  };

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 42;
  const contentWidth = pageWidth - margin * 2;
  const footerReserved = 42;

  // Color palette matching the web UI
  const brandBlue = rgb(0.11, 0.31, 0.85);
  const brandBlueSoft = rgb(0.94, 0.96, 1.0);
  const brandBlueBorder = rgb(0.75, 0.83, 0.98);
  const slate900 = rgb(0.06, 0.09, 0.16);
  const slate700 = rgb(0.2, 0.25, 0.33);
  const slate500 = rgb(0.39, 0.45, 0.55);
  const slate400 = rgb(0.58, 0.64, 0.72);
  const borderLight = rgb(0.88, 0.91, 0.94);
  const surfaceSoft = rgb(0.97, 0.98, 0.99);
  const emerald600 = rgb(0.02, 0.59, 0.41);
  const emeraldBg = rgb(0.93, 0.99, 0.96);
  const rose600 = rgb(0.86, 0.15, 0.15);
  const roseBg = rgb(1.0, 0.95, 0.95);
  const amber700 = rgb(0.71, 0.33, 0.04);
  const amberBg = rgb(1.0, 0.98, 0.92);

  let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
  // Top accent strip on page 1
  page.drawRectangle({
    x: 0,
    y: pageHeight - 6,
    width: pageWidth,
    height: 6,
    color: brandBlue,
  });

  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin + footerReserved) {
      page = doc.addPage([pageWidth, pageHeight]);
      page.drawRectangle({
        x: 0,
        y: pageHeight - 4,
        width: pageWidth,
        height: 4,
        color: brandBlue,
      });
      y = pageHeight - margin;
    }
  };

  const rightAlignX = (text: string, font: PDFFont, size: number, rightEdge = pageWidth - margin) =>
    rightEdge - font.widthOfTextAtSize(text, size);

  // ─── 1. Header: Logo & Business info (left) + Invoice title & Status badge (right) ───
  const logoImage = await embedLogo(doc, data.businessLogo);
  let leftY = y;

  if (logoImage) {
    const maxLogoW = 104;
    const maxLogoH = 44;
    const scale = Math.min(maxLogoW / logoImage.width, maxLogoH / logoImage.height, 1);
    const drawW = logoImage.width * scale;
    const drawH = logoImage.height * scale;
    page.drawImage(logoImage, {
      x: margin,
      y: leftY - drawH,
      width: drawW,
      height: drawH,
    });
    leftY -= drawH + 10;
  }

  page.drawText(data.businessName, {
    x: margin,
    y: leftY - 14,
    size: 15,
    font: boldFont,
    color: slate900,
  });
  leftY -= 20;

  const bizDetailLines: string[] = [];
  if (data.businessAddress.trim()) {
    bizDetailLines.push(...wrapText(data.businessAddress.trim(), regularFont, 9, 270));
  }
  if (data.businessGstin.trim()) bizDetailLines.push(`GSTIN: ${data.businessGstin.trim()}`);
  if (data.businessPhone.trim()) bizDetailLines.push(`Phone: ${data.businessPhone.trim()}`);
  if (data.businessEmail.trim()) bizDetailLines.push(`Email: ${data.businessEmail.trim()}`);

  for (const line of bizDetailLines) {
    leftY -= 13;
    page.drawText(line, {
      x: margin,
      y: leftY,
      size: 9,
      font: regularFont,
      color: slate500,
    });
  }

  // Right header block
  const docTitle = data.businessGstin.trim() ? "TAX INVOICE" : "INVOICE";
  let rightY = y - 16;
  page.drawText(docTitle, {
    x: rightAlignX(docTitle, boldFont, 19),
    y: rightY,
    size: 19,
    font: boldFont,
    color: brandBlue,
  });
  rightY -= 18;
  page.drawText(data.invoiceNumber, {
    x: rightAlignX(data.invoiceNumber, boldFont, 11.5),
    y: rightY,
    size: 11.5,
    font: boldFont,
    color: slate900,
  });

  // Status pill
  rightY -= 26;
  const badgeConfig =
    data.status === "paid"
      ? { label: "PAID", bg: emeraldBg, border: emerald600, text: emerald600 }
      : data.status === "overdue"
        ? { label: "OVERDUE", bg: roseBg, border: rose600, text: rose600 }
        : data.status === "sent"
          ? { label: "SENT", bg: amberBg, border: amber700, text: amber700 }
          : { label: "DRAFT", bg: surfaceSoft, border: borderLight, text: slate500 };

  const badgeTextW = boldFont.widthOfTextAtSize(badgeConfig.label, 9.5);
  const badgeW = Math.max(60, badgeTextW + 22);
  const badgeH = 20;
  const badgeX = pageWidth - margin - badgeW;
  page.drawRectangle({
    x: badgeX,
    y: rightY,
    width: badgeW,
    height: badgeH,
    color: badgeConfig.bg,
    borderColor: badgeConfig.border,
    borderWidth: data.status === "paid" ? 1.5 : 0.85,
  });
  page.drawText(badgeConfig.label, {
    x: badgeX + (badgeW - badgeTextW) / 2,
    y: rightY + 6,
    size: 9.5,
    font: boldFont,
    color: badgeConfig.text,
  });

  y = Math.min(leftY, rightY) - 20;

  // ─── 2. Two-column Summary Card: Bill To (left) & Dates/Total (right) ───
  const customerMetaLines: string[] = [];
  if (data.customerEmail) customerMetaLines.push(data.customerEmail);
  if (data.customerPhone) customerMetaLines.push(data.customerPhone);
  const showPaidOn = data.status === "paid" && Boolean(data.paidAt);
  const rightMetaCount = showPaidOn ? 4 : 3;
  const cardHeight = Math.max(24 + rightMetaCount * 16, 44 + customerMetaLines.length * 14);
  const cardBottomY = y - cardHeight;

  page.drawRectangle({
    x: margin,
    y: cardBottomY,
    width: contentWidth,
    height: cardHeight,
    color: surfaceSoft,
    borderColor: borderLight,
    borderWidth: 0.75,
  });

  // Left: Bill To
  let billY = y - 16;
  page.drawText("BILL TO", {
    x: margin + 14,
    y: billY,
    size: 8,
    font: boldFont,
    color: slate400,
  });
  billY -= 15;
  page.drawText(data.customerName, {
    x: margin + 14,
    y: billY,
    size: 11,
    font: boldFont,
    color: slate900,
  });
  for (const meta of customerMetaLines) {
    billY -= 14;
    page.drawText(meta, {
      x: margin + 14,
      y: billY,
      size: 9,
      font: regularFont,
      color: slate700,
    });
  }

  // Right: Dates & Total highlight inside summary card
  const metaRightEdge = pageWidth - margin - 14;
  const metaLabelX = margin + contentWidth * 0.56;
  let metaY = y - 18;

  const drawMetaLine = (label: string, value: string, emphasize = false) => {
    page.drawText(label, {
      x: metaLabelX,
      y: metaY,
      size: 8.5,
      font: regularFont,
      color: slate500,
    });
    const valFont = emphasize ? boldFont : regularFont;
    const valSize = emphasize ? 10 : 9;
    page.drawText(value, {
      x: rightAlignX(value, valFont, valSize, metaRightEdge),
      y: metaY,
      size: valSize,
      font: valFont,
      color: emphasize ? slate900 : slate700,
    });
    metaY -= 16;
  };

  drawMetaLine("Invoice Date", formatDisplayDate(data.issueDate));
  drawMetaLine("Due Date", formatDisplayDate(data.dueDate), true);
  if (showPaidOn && data.paidAt) {
    drawMetaLine("Paid On", formatDisplayDateTimeIST(data.paidAt));
  }
  drawMetaLine(
    data.status === "paid" ? "Amount Paid" : "Amount Due",
    formatMoney(data.totalPaise),
    true
  );

  y = cardBottomY - 20;

  // ─── 3. Line Items Table ───
  const colIdxX = margin + 10;
  const colDescX = margin + 42;
  const colQtyRight = margin + contentWidth * 0.63;
  const colRateRight = margin + contentWidth * 0.81;
  const colTotalRight = pageWidth - margin - 10;
  const descMaxWidth = contentWidth * 0.5;

  const drawTableHeader = () => {
    page.drawRectangle({
      x: margin,
      y: y - 24,
      width: contentWidth,
      height: 24,
      color: brandBlueSoft,
      borderColor: brandBlueBorder,
      borderWidth: 0.75,
    });
    const headerTextY = y - 15.5;
    page.drawText("S.No", {
      x: colIdxX,
      y: headerTextY,
      size: 8,
      font: boldFont,
      color: brandBlue,
    });
    page.drawText("ITEM DESCRIPTION", {
      x: colDescX,
      y: headerTextY,
      size: 8,
      font: boldFont,
      color: brandBlue,
    });
    page.drawText("QTY", {
      x: rightAlignX("QTY", boldFont, 8, colQtyRight),
      y: headerTextY,
      size: 8,
      font: boldFont,
      color: brandBlue,
    });
    page.drawText("RATE", {
      x: rightAlignX("RATE", boldFont, 8, colRateRight),
      y: headerTextY,
      size: 8,
      font: boldFont,
      color: brandBlue,
    });
    page.drawText("AMOUNT", {
      x: rightAlignX("AMOUNT", boldFont, 8, colTotalRight),
      y: headerTextY,
      size: 8,
      font: boldFont,
      color: brandBlue,
    });
    y -= 24;
  };

  drawTableHeader();

  data.items.forEach((item, index) => {
    const descLines = wrapText(item.description, regularFont, 9.5, descMaxWidth);
    const rowHeight = Math.max(26, descLines.length * 13 + 12);

    if (y - rowHeight < margin + footerReserved + 60) {
      page = doc.addPage([pageWidth, pageHeight]);
      page.drawRectangle({
        x: 0,
        y: pageHeight - 4,
        width: pageWidth,
        height: 4,
        color: brandBlue,
      });
      y = pageHeight - margin;
      drawTableHeader();
    }

    if (index % 2 === 1) {
      page.drawRectangle({
        x: margin,
        y: y - rowHeight,
        width: contentWidth,
        height: rowHeight,
        color: surfaceSoft,
      });
    }

    page.drawText(String(index + 1), {
      x: colIdxX,
      y: y - 16,
      size: 9,
      font: regularFont,
      color: slate400,
    });

    let lineY = y - 16;
    for (const dLine of descLines) {
      page.drawText(dLine, {
        x: colDescX,
        y: lineY,
        size: 9.5,
        font: regularFont,
        color: slate900,
      });
      lineY -= 13;
    }

    const qtyText = String(item.quantity);
    const rateText = formatMoney(item.unitPricePaise);
    const totalText = formatMoney(item.lineTotalPaise);

    page.drawText(qtyText, {
      x: rightAlignX(qtyText, regularFont, 9.5, colQtyRight),
      y: y - 16,
      size: 9.5,
      font: regularFont,
      color: slate700,
    });
    page.drawText(rateText, {
      x: rightAlignX(rateText, regularFont, 9.5, colRateRight),
      y: y - 16,
      size: 9.5,
      font: regularFont,
      color: slate700,
    });
    page.drawText(totalText, {
      x: rightAlignX(totalText, boldFont, 9.5, colTotalRight),
      y: y - 16,
      size: 9.5,
      font: boldFont,
      color: slate900,
    });

    y -= rowHeight;
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageWidth - margin, y },
      thickness: 0.5,
      color: borderLight,
    });
  });

  // ─── 4. Totals Summary Box (right-aligned) ───
  ensureSpace(112);
  y -= 16;

  const boxWidth = 230;
  const boxX = pageWidth - margin - boxWidth;
  const boxTopY = y;
  const isPaid = data.status === "paid";
  const boxHeight = isPaid ? 96 : 72;

  page.drawRectangle({
    x: boxX,
    y: boxTopY - boxHeight,
    width: boxWidth,
    height: boxHeight,
    color: surfaceSoft,
    borderColor: borderLight,
    borderWidth: 0.75,
  });

  const drawTotalRow = (rowY: number, label: string, value: string) => {
    page.drawText(label, {
      x: boxX + 12,
      y: rowY,
      size: 9,
      font: regularFont,
      color: slate500,
    });
    page.drawText(value, {
      x: rightAlignX(value, regularFont, 9, boxX + boxWidth - 12),
      y: rowY,
      size: 9,
      font: regularFont,
      color: slate900,
    });
  };

  drawTotalRow(boxTopY - 17, "Subtotal", formatMoney(data.subtotalPaise));
  drawTotalRow(boxTopY - 34, `GST (${data.gstRate}%)`, formatMoney(data.gstPaise));

  // Highlighted total band sits cleanly below GST with 8pt clearance
  const bandHeight = 28;
  const bandBottomY = boxTopY - 44 - bandHeight;
  page.drawRectangle({
    x: boxX,
    y: bandBottomY,
    width: boxWidth,
    height: bandHeight,
    color: brandBlueSoft,
    borderColor: brandBlueBorder,
    borderWidth: 0.75,
  });
  page.drawText("Total", {
    x: boxX + 12,
    y: bandBottomY + 10,
    size: 10.5,
    font: boldFont,
    color: slate900,
  });
  const grandTotalText = formatMoney(data.totalPaise);
  page.drawText(grandTotalText, {
    x: rightAlignX(grandTotalText, boldFont, 11, boxX + boxWidth - 12),
    y: bandBottomY + 10,
    size: 11,
    font: boldFont,
    color: brandBlue,
  });

  if (isPaid) {
    const paidRowY = bandBottomY - 16;
    page.drawText("Balance Due", {
      x: boxX + 12,
      y: paidRowY,
      size: 8.5,
      font: boldFont,
      color: emerald600,
    });
    const zeroBalance = formatMoney(0);
    page.drawText(zeroBalance, {
      x: rightAlignX(zeroBalance, boldFont, 8.5, boxX + boxWidth - 12),
      y: paidRowY,
      size: 8.5,
      font: boldFont,
      color: emerald600,
    });
  }

  y = boxTopY - boxHeight - 20;

  // ─── 5. Notes & Terms Cards ───
  const hasNotes = Boolean(data.notes.trim());
  const hasTerms = Boolean(data.terms.trim());

  if (hasNotes || hasTerms) {
    const blocks: Array<{ title: string; lines: string[] }> = [];
    if (hasNotes) {
      blocks.push({
        title: "NOTES",
        lines: wrapText(data.notes.trim(), regularFont, 8.5, contentWidth - 24),
      });
    }
    if (hasTerms) {
      blocks.push({
        title: "TERMS & CONDITIONS",
        lines: wrapText(data.terms.trim(), regularFont, 8.5, contentWidth - 24),
      });
    }

    for (const block of blocks) {
      const blockHeight = 28 + block.lines.length * 12;
      ensureSpace(blockHeight + 10);
      page.drawRectangle({
        x: margin,
        y: y - blockHeight,
        width: contentWidth,
        height: blockHeight,
        color: surfaceSoft,
        borderColor: borderLight,
        borderWidth: 0.75,
      });
      page.drawText(block.title, {
        x: margin + 12,
        y: y - 15,
        size: 8,
        font: boldFont,
        color: slate400,
      });
      let textY = y - 28;
      for (const line of block.lines) {
        page.drawText(line, {
          x: margin + 12,
          y: textY,
          size: 8.5,
          font: regularFont,
          color: slate700,
        });
        textY -= 12;
      }
      y -= blockHeight + 10;
    }
  }

  // ─── 6. Consistent Page Footers ───
  const pages = doc.getPages();
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const footerY = 24;
    p.drawLine({
      start: { x: margin, y: footerY + 12 },
      end: { x: pageWidth - margin, y: footerY + 12 },
      thickness: 0.5,
      color: borderLight,
    });
    p.drawText(`${data.businessName} • Invoice ${data.invoiceNumber}`, {
      x: margin,
      y: footerY,
      size: 8,
      font: regularFont,
      color: slate400,
    });
    const pageLabel = `Page ${idx + 1} of ${totalPages}`;
    p.drawText(pageLabel, {
      x: rightAlignX(pageLabel, regularFont, 8),
      y: footerY,
      size: 8,
      font: regularFont,
      color: slate400,
    });
  });

  const pdfBytes = await doc.save();
  return Buffer.from(pdfBytes);
}
