export interface ShareDocument {
  title: string;
  issuer?: string;
  reference: string;
  rows: { label: string; value: string }[];
}

export type FileShareFormat = "pdf" | "image";

const WIDTH = 960;
const MARGIN = 54;
const ROW_HEIGHT = 34;
const ROWS_PER_PAGE = 30;
const INK = "#18231d";
const MUTED = "#505c54";
// Explicit font stack with reliable Naira (₦ / U+20A6) glyph support across Android, iOS, Windows, macOS, and Linux.
const FONT_FAMILY = "Inter, 'Segoe UI', Roboto, 'Noto Sans', Arial, system-ui, sans-serif";

function canvas(height: number) {
  const element = document.createElement("canvas");
  element.width = WIDTH;
  element.height = height;
  const context = element.getContext("2d");
  if (!context) throw new Error("This browser could not create the document.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, WIDTH, height);
  return { element, context };
}

function wrap(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  return text.split(/\r?\n/).flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (context.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const character of word) {
        if (line && context.measureText(line + character).width > width) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    lines.push(line);
    return lines;
  });
}

function exportRows(source: ShareDocument) {
  const { context } = canvas(1);
  context.font = `24px ${FONT_FAMILY}`;
  return source.rows.flatMap(({ label, value }) => {
    const labels = wrap(context, label, 300);
    const values = wrap(context, value, 510);
    return Array.from({ length: Math.max(labels.length, values.length) }, (_, index) => ({
      label: labels[index] ?? "",
      value: values[index] ?? "",
      isFirst: index === 0,
    }));
  });
}

function renderPage(source: ShareDocument, rows: ReturnType<typeof exportRows>, page?: string) {
  const { element, context } = canvas(148 + rows.length * ROW_HEIGHT + 56);
  context.fillStyle = INK;
  context.font = `bold 34px ${FONT_FAMILY}`;
  context.fillText(source.title, MARGIN, 62, WIDTH - 2 * MARGIN);
  context.fillStyle = MUTED;
  context.font = `24px ${FONT_FAMILY}`;
  context.fillText([source.issuer, source.reference].filter(Boolean).join(" · "), MARGIN, 104, WIDTH - 2 * MARGIN);
  rows.forEach(({ label, value, isFirst }, index) => {
    const y = 148 + index * ROW_HEIGHT;
    if (isFirst) {
      context.fillStyle = "#e5eae6";
      context.fillRect(MARGIN, y - 25, WIDTH - 2 * MARGIN, 1);
    }
    context.fillStyle = MUTED;
    context.fillText(label, MARGIN, y);
    context.fillStyle = INK;
    context.fillText(value, MARGIN + 334, y);
  });
  if (page) {
    context.fillStyle = MUTED;
    context.textAlign = "right";
    context.fillText(page, WIDTH - MARGIN, element.height - 20);
  }
  return element;
}

export async function exportShareDocument(source: ShareDocument, format: FileShareFormat): Promise<File> {
  const filename = `${source.title}-${source.reference}`.replace(/[^a-z0-9-]+/gi, "-").replace(/^-+|-+$/g, "") || "document";
  const rows = exportRows(source);
  if (format === "image") {
    if (148 + rows.length * ROW_HEIGHT + 56 > 8192) {
      throw new Error("This document is too long for one image. Choose PDF to keep every row.");
    }
    const image = renderPage(source, rows);
    const blob = await new Promise<Blob>((resolve, reject) => image.toBlob(
      (result) => result ? resolve(result) : reject(new Error("Could not create the image.")),
      "image/png",
    ));
    return new File([blob], `${filename}.png`, { type: "image/png" });
  }

  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const pageCount = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE));
  for (let index = 0; index < pageCount; index++) {
    if (index > 0) pdf.addPage();
    const offset = index * ROWS_PER_PAGE;
    const image = renderPage(source, rows.slice(offset, offset + ROWS_PER_PAGE), `${index + 1} / ${pageCount}`);
    const jpegDataUrl = image.toDataURL("image/jpeg", 0.92);
    pdf.addImage(jpegDataUrl, "JPEG", 10, 10, 190, (190 * image.height) / image.width, undefined, "FAST");
  }
  return new File([pdf.output("blob")], `${filename}.pdf`, { type: "application/pdf" });
}
