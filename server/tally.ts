import axios from "axios";
import { XMLParser } from "fast-xml-parser";

export type Dataset = "company" | "ledgers" | "vouchers" | "stock";
export type TallyConfig = { host: string; port: number; timeoutMs: number; mock: boolean };

export const fieldProfiles: Record<Exclude<Dataset, "company">, string[]> = {
  ledgers: ["Name", "Parent", "OpeningBalance", "ClosingBalance"],
  vouchers: ["Date", "VoucherNumber", "VoucherTypeName", "PartyLedgerName", "Amount", "Narration"],
  stock: ["Name", "Parent", "BaseUnits", "OpeningBalance", "ClosingBalance", "ClosingRate"],
};

const mockData: Record<Dataset, Record<string, unknown>[]> = {
  company: [{ name: "Example Manufacturing Pvt Ltd", gstin: "29AAACE1234F1Z5", financialYear: "2026–27", booksFrom: "2026-04-01", currency: "INR" }],
  ledgers: [
    { Name: "Northwind Traders", Parent: "Sundry Debtors", OpeningBalance: "84000.00", ClosingBalance: "96000.00" },
    { Name: "Bank Account - HDFC", Parent: "Bank Accounts", OpeningBalance: "320500.00", ClosingBalance: "288400.00" },
    { Name: "Sales Account", Parent: "Sales Accounts", OpeningBalance: "0.00", ClosingBalance: "1248000.00" },
    { Name: "Office Rent", Parent: "Indirect Expenses", OpeningBalance: "0.00", ClosingBalance: "72000.00" },
  ],
  vouchers: [
    { Date: "2026-04-01", VoucherNumber: "12", VoucherTypeName: "Sales", PartyLedgerName: "Northwind Traders", Amount: "12500.00", Narration: "April order" },
    { Date: "2026-04-03", VoucherNumber: "13", VoucherTypeName: "Receipt", PartyLedgerName: "Northwind Traders", Amount: "5000.00", Narration: "Part payment" },
    { Date: "2026-04-08", VoucherNumber: "17", VoucherTypeName: "Purchase", PartyLedgerName: "Acme Components", Amount: "34800.00", Narration: "Raw material purchase" },
    { Date: "2026-04-14", VoucherNumber: "23", VoucherTypeName: "Payment", PartyLedgerName: "Office Rent", Amount: "24000.00", Narration: "April rent" },
  ],
  stock: [
    { Name: "Aluminium Sheet 2mm", Parent: "Raw Materials", BaseUnits: "Nos", OpeningBalance: "140", ClosingBalance: "98", ClosingRate: "1850.00" },
    { Name: "Control Panel Assembly", Parent: "Finished Goods", BaseUnits: "Nos", OpeningBalance: "24", ClosingBalance: "31", ClosingRate: "18500.00" },
    { Name: "Copper Wire 1.5mm", Parent: "Raw Materials", BaseUnits: "Mtr", OpeningBalance: "1200", ClosingBalance: "840", ClosingRate: "68.00" },
  ],
};

function tallyDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Use YYYY-MM-DD for both voucher dates.");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error(`Invalid date: ${value}`);
  return value.replaceAll("-", "");
}

export function validateRange(fromDate?: string, toDate?: string) {
  if (!fromDate || !toDate) throw new Error("From and To dates are required for voucher requests.");
  const from = tallyDate(fromDate);
  const to = tallyDate(toDate);
  if (from > to) throw new Error("From date must be earlier than or equal to To date.");
  return { from, to };
}

export function mockRecords(dataset: Dataset, fromDate?: string, toDate?: string) {
  let records = mockData[dataset];
  if (dataset === "vouchers" && fromDate && toDate) {
    records = records.filter((record) => String(record.Date) >= fromDate && String(record.Date) <= toDate);
  }
  return records;
}

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

export function requestXml(dataset: Dataset, fields: string[], fromDate?: string, toDate?: string) {
  const dateVars = dataset === "vouchers" && fromDate && toDate ? `<SVFROMDATE>${tallyDate(fromDate)}</SVFROMDATE><SVTODATE>${tallyDate(toDate)}</SVTODATE>` : "";
  const type = dataset === "company" ? "List of Companies" : dataset === "ledgers" ? "Ledger" : dataset === "stock" ? "StockItem" : "Voucher";
  const collectionName = `TallyBridge ${dataset}`;
  const fetchFields = fields.map((field) => escapeXml(field)).join(",");
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${collectionName}</ID></HEADER><BODY><DESC><STATICVARIABLES>${dateVars}<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="${collectionName}"><TYPE>${type}</TYPE><FETCH>${fetchFields}</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}

function normalizeText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value).trim();
}

function collectRecords(value: unknown, output: Record<string, unknown>[] = []) {
  if (!value || typeof value !== "object") return output;
  if (Array.isArray(value)) {
    for (const item of value) collectRecords(item, output);
    return output;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  const hasData = keys.some((key) => ["NAME", "DATE", "VOUCHERNUMBER", "VOUCHERTYPENAME", "LEDGER", "STOCKITEM"].includes(key.toUpperCase()));
  if (hasData) {
    const normalized: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) normalized[key] = normalizeText(entry);
    output.push(normalized);
  }
  for (const entry of Object.values(record)) collectRecords(entry, output);
  return output;
}

export async function callTally(config: TallyConfig, dataset: Dataset, fields: string[], fromDate?: string, toDate?: string) {
  if (config.mock) return { records: mockRecords(dataset, fromDate, toDate), rawXml: "", source: "mock" as const, company: "Example Manufacturing Pvt Ltd" };
  if (dataset === "vouchers") validateRange(fromDate, toDate);
  const xml = requestXml(dataset, fields, fromDate, toDate);
  try {
    const response = await axios.post(`http://${config.host}:${config.port}`, xml, { timeout: config.timeoutMs, headers: { "Content-Type": "text/xml; charset=utf-8" }, responseType: "text" });
    const rawXml = String(response.data);
    if (!rawXml.trim()) throw new Error("Tally returned an empty response.");
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
    const parsed = parser.parse(rawXml) as Record<string, unknown>;
    const lineError = JSON.stringify(parsed).match(/LINEERROR[^\"]*[\"]([^\"]+)/i)?.[1];
    if (lineError) throw new Error(`Tally rejected the request: ${lineError}`);
    const records = collectRecords(parsed);
    return { records, rawXml, source: "tally" as const, company: "Active Tally company" };
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      if (error.code === "ECONNREFUSED") throw new Error(`Cannot connect to Tally at ${config.host}:${config.port}. Keep Tally Prime open and verify the configured port.`);
      if (error.code === "ETIMEDOUT" || error.code === "ECONNABORTED") throw new Error(`Tally did not respond within ${config.timeoutMs} ms. Check that Tally is open and the port matches.`);
      if (error.response) throw new Error(`Tally returned HTTP ${error.response.status}. Check the Tally HTTP/XML service.`);
    }
    throw error;
  }
}
