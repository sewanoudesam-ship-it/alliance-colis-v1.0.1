// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions pin remote dependencies.
// The original file remains private and unchanged. This helper only creates a
// per-request copy for the authenticated purchaser.
import {
  degrees,
  PDFDocument,
  rgb,
  StandardFonts,
} from "https://esm.sh/pdf-lib@1.17.1";

function safePdfText(value: string): string {
  const cleaned = Array.from(value.normalize("NFC"))
    .filter((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point >= 32 && point !== 127;
    })
    .slice(0, 254)
    .map((character) => {
      const point = character.codePointAt(0) ?? 0;
      // Standard Helvetica supports WinAnsi. Preserve Latin-1 buyer emails and
      // replace unsupported Unicode glyphs rather than failing a paid download.
      return point >= 32 && point <= 255 ? character : "?";
    })
    .join("")
    .trim();
  return cleaned || "Compte acheteur";
}

export async function addBuyerPdfWatermark(
  sourceBytes: Uint8Array,
  buyerIdentifier: string,
): Promise<Uint8Array> {
  const document = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: false,
  });
  const pages = document.getPages();
  if (pages.length === 0) throw new Error("pdf_has_no_pages");

  const font = await document.embedFont(StandardFonts.Helvetica);
  const text = `Acheteur: ${safePdfText(buyerIdentifier)} | Alliance Colis`;
  for (const page of pages) {
    const { width, height } = page.getSize();
    const fontSize = Math.max(9, Math.min(15, width * 0.024));
    page.drawText(text, {
      x: width * 0.06,
      y: height * 0.48,
      size: fontSize,
      font,
      color: rgb(0.32, 0.32, 0.32),
      opacity: 0.24,
      rotate: degrees(-28),
      maxWidth: width * 0.88,
      lineHeight: fontSize + 2,
    });
  }
  return document.save({ useObjectStreams: true });
}
