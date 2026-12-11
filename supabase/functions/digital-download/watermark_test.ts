// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions pin remote dependencies.
import { PDFDocument } from "https://esm.sh/pdf-lib@1.17.1";
import { addBuyerPdfWatermark } from "./watermark.ts";

Deno.test("watermark personnalisé conserve toutes les pages du PDF", async () => {
  const source = await PDFDocument.create();
  source.addPage([612, 792]);
  source.addPage([612, 792]);
  source.addPage([612, 792]);

  const original = await source.save();
  const stamped = await addBuyerPdfWatermark(original, "buyer@example.com");
  const delivered = await PDFDocument.load(stamped);

  if (delivered.getPageCount() !== 3) {
    throw new Error(`Expected 3 pages, got ${delivered.getPageCount()}`);
  }
  if (stamped.byteLength <= original.byteLength) {
    throw new Error(
      "Expected the personalized copy to contain watermark content",
    );
  }
  if (original.byteLength === 0) {
    throw new Error("Expected an unchanged non-empty source PDF");
  }
});

Deno.test("watermark accepte une adresse email non latine sans bloquer la livraison", async () => {
  const source = await PDFDocument.create();
  source.addPage([612, 792]);
  const original = await source.save();
  const stamped = await addBuyerPdfWatermark(
    original,
    "acheteur-用户@example.com",
  );
  const delivered = await PDFDocument.load(stamped);
  if (delivered.getPageCount() !== 1) {
    throw new Error("The PDF page was not preserved");
  }
});
