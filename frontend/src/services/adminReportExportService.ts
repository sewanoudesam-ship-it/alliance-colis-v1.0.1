import type { AdminConfirmedOrderPayment } from "./adminControlService";
import type { LogisticsQueueItem, Order } from "../types";

export type AdminReportRow = {
  date: string;
  orderId: string;
  status: string;
  amount: number;
  paidAmount: number | null;
  paymentStatus: string;
  logisticsStage: string;
  blocker: string;
  address: string;
};

export type AdminReportData = {
  from: string;
  to: string;
  rows: AdminReportRow[];
};

const BRAND_BLUE = "0B2A4A";
const BRAND_GOLD = "F5A623";
const STATUS_LABELS: Record<string, string> = {
  pending: "En attente",
  payment_pending: "Paiement en attente",
  paid: "Payée",
  preparing: "En préparation",
  waiting_courier: "En attente de coursier",
  courier_assigned: "Coursier assigné",
  picked_up: "Colis récupéré",
  in_delivery: "En livraison",
  delivered: "Livrée",
  completed: "Terminée",
  cancelled: "Annulée",
  refunded: "Remboursée",
};

function escapeCsv(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("fr-FR");
}

function formatMoney(value: number | null): string {
  return value === null ? "—" : `${new Intl.NumberFormat("fr-FR").format(value)} FCFA`;
}

function safeFilePart(value: string): string {
  return value.replaceAll(/[^0-9A-Za-z-]+/g, "-");
}

function fileName(data: AdminReportData, extension: string): string {
  return `alliance-colis-mouvements-${safeFilePart(data.from)}-au-${safeFilePart(data.to)}.${extension}`;
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function reportTitle(data: AdminReportData): string {
  return `Mouvements de la plateforme · ${data.from} au ${data.to}`;
}

export function buildAdminReportData(
  orders: Order[],
  confirmedPayments: AdminConfirmedOrderPayment[] | null,
  logisticsQueue: LogisticsQueueItem[],
  from: string,
  to: string,
): AdminReportData {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T23:59:59.999`);
  const paymentByOrder = new Map((confirmedPayments ?? []).map((payment) => [payment.order_id, payment.paid_amount]));
  const queueByOrder = new Map(logisticsQueue.map((item) => [item.order_id, item]));
  const rows = orders
    .filter((order) => {
      const createdAt = new Date(order.created_at);
      return createdAt >= start && createdAt <= end;
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .map((order): AdminReportRow => {
      const paidAmount = paymentByOrder.get(order.id) ?? null;
      const queue = queueByOrder.get(order.id);
      return {
        date: formatDate(order.created_at),
        orderId: order.id,
        status: STATUS_LABELS[order.status] ?? order.status,
        amount: Number(order.total_amount ?? 0),
        paidAmount,
        paymentStatus: paidAmount === null ? "Non confirmé" : "Confirmé",
        logisticsStage: queue?.stage?.replaceAll("_", " ") ?? "Non renseigné",
        blocker: queue?.blocker_code ?? "Aucun",
        address: order.delivery_address || "Non renseignée",
      };
    });
  return { from, to, rows };
}

export function exportAdminReportCsv(data: AdminReportData): void {
  const header = ["Date", "Commande", "Statut", "Montant", "Montant payé", "Paiement", "Étape logistique", "Blocage", "Adresse"];
  const lines = [header, ...data.rows.map((row) => [row.date, row.orderId, row.status, row.amount, row.paidAmount ?? "", row.paymentStatus, row.logisticsStage, row.blocker, row.address])]
    .map((line) => line.map((value) => escapeCsv(value)).join(";"));
  downloadBlob(new Blob(["\ufeff", lines.join("\n")], { type: "text/csv;charset=utf-8" }), fileName(data, "csv"));
}

export async function exportAdminReportExcel(data: AdminReportData): Promise<void> {
  const XLSX = await import("xlsx");
  const summary = [
    ["ALLIANCE COLIS", "Rapport des mouvements de la plateforme"],
    ["Période", `${data.from} au ${data.to}`],
    ["Généré le", new Date().toLocaleString("fr-FR")],
    ["Nombre de mouvements", data.rows.length],
    [],
  ];
  const rows = data.rows.map((row) => ({
    Date: row.date,
    Commande: row.orderId,
    Statut: row.status,
    "Montant (FCFA)": row.amount,
    "Montant payé (FCFA)": row.paidAmount ?? "",
    Paiement: row.paymentStatus,
    "Étape logistique": row.logisticsStage,
    Blocage: row.blocker,
    Adresse: row.address,
  }));
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(summary);
  XLSX.utils.sheet_add_json(sheet, rows, { origin: "A6" });
  sheet["A1"].s = { font: { bold: true, color: { rgb: "FFFFFF" }, sz: 16 }, fill: { fgColor: { rgb: BRAND_BLUE } } };
  sheet["A2"].s = { font: { bold: true, color: { rgb: BRAND_GOLD } } };
  sheet["!cols"] = [{ wch: 22 }, { wch: 38 }, { wch: 24 }, { wch: 16 }, { wch: 20 }, { wch: 18 }, { wch: 24 }, { wch: 28 }, { wch: 55 }];
  sheet["!freeze"] = { xSplit: 0, ySplit: 5 };
  XLSX.utils.book_append_sheet(workbook, sheet, "Mouvements");
  const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  downloadBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName(data, "xlsx"));
}

function pdfCell(value: string, x: number, y: number, width: number, pdf: import("jspdf").jsPDF): void {
  const lines = pdf.splitTextToSize(value, width - 4) as string[];
  pdf.text(lines.slice(0, 2), x + 2, y + 4);
}

export async function exportAdminReportPdf(data: AdminReportData): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const columns = [
    { label: "Date", width: 30, value: (row: AdminReportRow) => row.date.slice(0, 16) },
    { label: "Commande", width: 39, value: (row: AdminReportRow) => row.orderId.slice(0, 16) },
    { label: "Statut", width: 31, value: (row: AdminReportRow) => row.status },
    { label: "Montant", width: 25, value: (row: AdminReportRow) => formatMoney(row.amount) },
    { label: "Paiement", width: 25, value: (row: AdminReportRow) => row.paymentStatus },
    { label: "Logistique", width: 35, value: (row: AdminReportRow) => row.logisticsStage },
    { label: "Blocage", width: 34, value: (row: AdminReportRow) => row.blocker },
    { label: "Adresse", width: 58, value: (row: AdminReportRow) => row.address },
  ];
  const drawHeader = () => {
    pdf.setFillColor(`#${BRAND_BLUE}`);
    pdf.rect(0, 0, pageWidth, 28, "F");
    pdf.setTextColor(255, 255, 255);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(18);
    pdf.text("ALLIANCE COLIS", 14, 12);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    pdf.text("Administration · Rapport premium des mouvements", 14, 19);
    pdf.setTextColor(`#${BRAND_GOLD}`);
    pdf.setFontSize(10);
    pdf.text(`${data.from} au ${data.to}`, pageWidth - 14, 15, { align: "right" });
    pdf.setTextColor(35, 49, 67);
  };
  const drawTableHeader = (y: number) => {
    let x = 12;
    pdf.setFillColor(245, 247, 250);
    pdf.rect(12, y, columns.reduce((sum, column) => sum + column.width, 0), 9, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7.5);
    columns.forEach((column) => { pdf.text(column.label, x + 2, y + 6); x += column.width; });
  };
  drawHeader();
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9);
  pdf.text(`${data.rows.length} mouvement(s) · généré le ${new Date().toLocaleString("fr-FR")}`, 14, 37);
  let y = 45;
  drawTableHeader(y);
  y += 9;
  data.rows.forEach((row, index) => {
    const rowHeight = 12;
    if (y + rowHeight > pageHeight - 14) {
      pdf.addPage();
      drawHeader();
      y = 36;
      drawTableHeader(y);
      y += 9;
    }
    if (index % 2 === 0) {
      pdf.setFillColor(252, 253, 255);
      pdf.rect(12, y, columns.reduce((sum, column) => sum + column.width, 0), rowHeight, "F");
    }
    let x = 12;
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.1);
    columns.forEach((column) => { pdf.setTextColor(35, 49, 67); pdfCell(column.value(row), x, y, column.width, pdf); x += column.width; });
    pdf.setDrawColor(225, 231, 239);
    pdf.line(12, y + rowHeight, x, y + rowHeight);
    y += rowHeight;
  });
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page);
    pdf.setTextColor(100, 116, 139);
    pdf.setFontSize(7);
    pdf.text(`Alliance Colis · Document administratif confidentiel · ${page}/${pages}`, 14, pageHeight - 7);
  }
  pdf.save(fileName(data, "pdf"));
}

function docxCell(text: string, header: boolean, docx: typeof import("docx")): InstanceType<typeof docx.TableCell> {
  const { TableCell, ShadingType, Paragraph, TextRun } = docx;
  return new TableCell({
    shading: header ? { fill: BRAND_BLUE, type: ShadingType.CLEAR } : undefined,
    margins: { top: 100, bottom: 100, left: 100, right: 100 },
    children: [new Paragraph({ children: [new TextRun({ text, bold: header, color: header ? "FFFFFF" : "233143", size: 16 })] })],
  });
}

export async function exportAdminReportWord(data: AdminReportData): Promise<void> {
  const docx = await import("docx");
  const { AlignmentType, BorderStyle, Document, HeadingLevel, Header, Packer, Paragraph, Table, TableRow, TextRun, WidthType } = docx;
  const headers = ["Date", "Commande", "Statut", "Montant", "Paiement", "Logistique", "Blocage", "Adresse"];
  const rows = data.rows.map((row) => [row.date, row.orderId, row.status, formatMoney(row.amount), row.paymentStatus, row.logisticsStage, row.blocker, row.address]);
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: "DDE5EE" }, insideVertical: { style: BorderStyle.SINGLE, size: 2, color: "DDE5EE" }, top: { style: BorderStyle.SINGLE, size: 2, color: "DDE5EE" }, bottom: { style: BorderStyle.SINGLE, size: 2, color: "DDE5EE" }, left: { style: BorderStyle.SINGLE, size: 2, color: "DDE5EE" }, right: { style: BorderStyle.SINGLE, size: 2, color: "DDE5EE" } },
    rows: [new TableRow({ children: headers.map((header) => docxCell(header, true, docx)) }), ...rows.map((row) => new TableRow({ children: row.map((value) => docxCell(value, false, docx)) }))],
  });
  const document = new Document({
    creator: "Alliance Colis",
    title: reportTitle(data),
    description: "Rapport administratif des mouvements de la plateforme Alliance Colis",
    sections: [{
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: "ALLIANCE COLIS · ADMINISTRATION", bold: true, color: BRAND_BLUE })] })] }) },
      children: [
        new Paragraph({ text: "ALLIANCE COLIS", heading: HeadingLevel.TITLE, style: "Title" }),
        new Paragraph({ text: "Rapport premium des mouvements de la plateforme", spacing: { after: 120 } }),
        new Paragraph({ children: [new TextRun({ text: "Période : ", bold: true }), new TextRun({ text: `${data.from} au ${data.to}` })] }),
        new Paragraph({ children: [new TextRun({ text: "Mouvements : ", bold: true }), new TextRun({ text: String(data.rows.length) })], spacing: { after: 260 } }),
        table,
        new Paragraph({ text: "Document administratif confidentiel · Généré par Alliance Colis", alignment: AlignmentType.CENTER, spacing: { before: 240 } }),
      ],
    }],
  });
  const blob = await Packer.toBlob(document);
  downloadBlob(blob, fileName(data, "docx"));
}
