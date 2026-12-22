import axios from "axios";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { XMLParser } from "fast-xml-parser";

export type Dataset = "company" | "ledgers" | "vouchers" | "stock";
export type TallyConfig = { host: string; port: number; timeoutMs: number };

export class TallyInputError extends Error {
  code = "INVALID_TALLY_INPUT";
  constructor(message: string) {
    super(message);
    this.name = "TallyInputError";
  }
}

export const fieldProfiles: Record<Dataset, string[]> = {
  company: ["Name"],
  ledgers: ["Name", "Parent", "OpeningBalance", "ClosingBalance"],
  vouchers: ["Date", "VoucherNumber", "VoucherTypeName", "PartyLedgerName", "Amount", "Narration"],
  stock: ["Name", "Parent", "BaseUnits", "OpeningBalance", "ClosingBalance", "ClosingRate"],
};

const SAFE_FIELD = /^[A-Za-z_$][A-Za-z0-9_$.:() -]{0,79}$/;

function isPrivateIpv4(value: string) {
  const octets = value.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = octets;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isPrivateIpv6(value: string) {
  const normalized = value.toLowerCase();
  return normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb");
}

function isAllowedAddress(address: string) {
  return isIP(address) === 4 ? isPrivateIpv4(address) : isPrivateIpv6(address);
}

function hostIsListed(host: string) {
  const configured = (process.env.TALLY_ALLOWED_HOSTS ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  return configured.includes(host.toLowerCase());
}

export async function validateTallyConfig(config: TallyConfig) {
  const host = config.host.trim();
  if (!host || host.length > 253 || /[\s/@?#\\]/.test(host)) throw new TallyInputError("Host must be a local hostname or private-network IP address.");
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new TallyInputError("Port must be an integer between 1024 and 65535.");
  if (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 30000) throw new TallyInputError("Timeout must be between 1,000 ms and 30,000 ms.");
  if (host.toLowerCase() === "localhost" || isAllowedAddress(host) || hostIsListed(host)) return;
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new TallyInputError("Host contains unsupported characters.");
  try {
    const addresses = await lookup(host, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => !isAllowedAddress(address))) throw new TallyInputError("Only localhost and private-network Tally hosts are allowed.");
  } catch (error) {
    if (error instanceof TallyInputError) throw error;
    throw new TallyInputError(`Could not resolve Tally host '${host}'.`);
  }
}

export function normalizeFields(dataset: Dataset, fields: unknown) {
  const requested = Array.isArray(fields) ? fields.map((field) => String(field).trim()).filter(Boolean) : fieldProfiles[dataset];
  const unique = [...new Set(requested)];
  if (!unique.length) throw new TallyInputError("Select at least one field.");
  const invalid = unique.find((field) => !SAFE_FIELD.test(field));
  if (invalid) throw new TallyInputError(`Field '${invalid}' contains unsupported characters.`);
  if (unique.length > 30) throw new TallyInputError("A maximum of 30 fields can be requested at once.");
  return unique;
}

function tallyDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TallyInputError("Use YYYY-MM-DD for both voucher dates.");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new TallyInputError(`Invalid date: ${value}`);
  return value.replaceAll("-", "");
}

export function validateRange(fromDate?: string, toDate?: string) {
  if (!fromDate || !toDate) throw new TallyInputError("From and To dates are required for voucher requests.");
  const from = tallyDate(fromDate);
  const to = tallyDate(toDate);
  if (from > to) throw new TallyInputError("From date must be earlier than or equal to To date.");
  return { from, to };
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
    value.forEach((item) => collectRecords(item, output));
    return output;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  const hasData = keys.some((key) => ["NAME", "DATE", "VOUCHERNUMBER", "VOUCHERTYPENAME", "LEDGER", "STOCKITEM"].includes(key.toUpperCase()));
  if (hasData) output.push(Object.fromEntries(Object.entries(record).map(([key, entry]) => [key, normalizeText(entry)])));
  Object.values(record).forEach((entry) => collectRecords(entry, output));
  return output;
}

function safeConnectHost(host: string, address?: string) {
  const target = address ?? host;
  return isIP(target) === 6 ? `[${target}]` : target;
}

export async function callTally(config: TallyConfig, dataset: Dataset, fields: string[], fromDate?: string, toDate?: string) {
  await validateTallyConfig(config);
  const normalizedFields = normalizeFields(dataset, fields);
  if (dataset === "vouchers") validateRange(fromDate, toDate);
  const xml = requestXml(dataset, normalizedFields, fromDate, toDate);
  let connectHost = config.host;
  if (config.host.toLowerCase() !== "localhost" && !isAllowedAddress(config.host) && !hostIsListed(config.host)) {
    const resolved = await lookup(config.host, { family: 0 });
    connectHost = resolved.address;
  } else if (config.host.toLowerCase() === "localhost") {
    connectHost = "127.0.0.1";
  }
  try {
    const response = await axios.post(`http://${safeConnectHost(connectHost)}:${config.port}`, xml, {
      timeout: config.timeoutMs,
      headers: { "Content-Type": "text/xml; charset=utf-8", Accept: "text/xml, application/xml" },
      responseType: "text",
      maxContentLength: 2_000_000,
      maxBodyLength: 128_000,
      proxy: false,
    });
    const rawXml = String(response.data);
    if (!rawXml.trim()) throw new Error("Tally returned an empty response.");
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: false, parseTagValue: false });
    const parsed = parser.parse(rawXml) as Record<string, unknown>;
    const serialized = JSON.stringify(parsed);
    const errorMatch = serialized.match(/LINEERROR[^\"]*?[\"]([^\"]+)/i);
    if (errorMatch) throw new Error(`Tally rejected the request: ${errorMatch[1]}`);
    return { records: collectRecords(parsed), rawXml, source: "tally" as const, company: "Active Tally company" };
  } catch (error: unknown) {
    if (error instanceof TallyInputError) throw error;
    if (axios.isAxiosError(error)) {
      if (error.code === "ECONNREFUSED" || error.code === "EHOSTUNREACH" || error.code === "ENOTFOUND") throw new Error(`Cannot connect to Tally at ${config.host}:${config.port}. Keep Tally Prime open and verify the configured port.`);
      if (error.code === "ETIMEDOUT" || error.code === "ECONNABORTED") throw new Error(`Tally did not respond within ${config.timeoutMs} ms. Check that Tally is open and the port matches.`);
      if (error.response) throw new Error(`Tally returned HTTP ${error.response.status}. Check the Tally HTTP/XML service.`);
      if (error.message.includes("maxContentLength")) throw new Error("Tally response exceeded the 2 MB safety limit. Narrow the date range or field list.");
    }
    throw error;
  }
}
