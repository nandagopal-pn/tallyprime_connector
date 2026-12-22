import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { AlertCircle, ArrowDownToLine, Check, ChevronRight, CircleHelp, Database, FileCode2, FileJson, FileSpreadsheet, Gauge, Link2, Loader2, RefreshCw, Server, Settings2, ShieldCheck, Table2, Wifi, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

type Dataset = "company" | "ledgers" | "vouchers" | "stock";
type RecordRow = Record<string, unknown>;

const profiles: Record<Dataset, string[]> = {
  company: ["Name"],
  ledgers: ["Name", "Parent", "OpeningBalance", "ClosingBalance"],
  vouchers: ["Date", "VoucherNumber", "VoucherTypeName", "PartyLedgerName", "Amount", "Narration"],
  stock: ["Name", "Parent", "BaseUnits", "OpeningBalance", "ClosingBalance", "ClosingRate"],
};

const labels: Record<Dataset, string> = { company: "Company", ledgers: "Ledgers", vouchers: "Vouchers", stock: "Stock items" };
const settingsKey = "tally-bridge-connector-settings";

function formatKey(key: string) {
  return key.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (char) => char.toUpperCase());
}

function xmlEscape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function xmlTag(value: string) {
  const tag = value.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[^A-Za-z_]+/, "_");
  return (tag || "FIELD").toUpperCase();
}

function spreadsheetSafeValue(value: unknown) {
  const text = String(value ?? "");
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function downloadBlob(content: BlobPart, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function AppLogo() {
  return <div className="flex items-center gap-3"><div className="logo-mark"><span /><span /><span /></div><div><div className="text-[15px] font-bold tracking-[-0.02em]">Tally Bridge</div><div className="meta-label mt-0.5">Prime connector</div></div></div>;
}

export default function Home() {
  const [dataset, setDataset] = useState<Dataset>("company");
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("9000");
  const [timeoutMs, setTimeoutMs] = useState("12000");
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [fromDate, setFromDate] = useState("2026-04-01");
  const [toDate, setToDate] = useState("2026-04-30");
  const [fields, setFields] = useState<string[]>(profiles.company);
  const [customField, setCustomField] = useState("");
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [company, setCompany] = useState("No company loaded");
  const [source, setSource] = useState<"tally" | null>(null);
  const [busy, setBusy] = useState<"connect" | "fetch" | null>(null);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(settingsKey);
      if (saved) {
        const settings = JSON.parse(saved) as Partial<{ host: string; port: string; timeoutMs: string }>;
        if (typeof settings.host === "string") setHost(settings.host);
        if (typeof settings.port === "string") setPort(settings.port);
        if (typeof settings.timeoutMs === "string") setTimeoutMs(settings.timeoutMs);
      }
    } catch {
      // Ignore malformed local settings and use safe defaults.
    }
    setSettingsLoaded(true);
  }, []);

  useEffect(() => {
    if (settingsLoaded) localStorage.setItem(settingsKey, JSON.stringify({ host, port, timeoutMs }));
  }, [host, port, timeoutMs, settingsLoaded]);

  const visibleFields = useMemo(() => rows.length ? Object.keys(rows[0]) : fields, [rows, fields]);

  function changeDataset(next: Dataset) {
    setDataset(next); setRows([]); setError(""); setFields(profiles[next]); setCustomField("");
  }

  function toggleField(field: string) {
    setFields((current) => current.includes(field) ? current.filter((item) => item !== field) : [...current, field]);
  }

  function addCustomField() {
    const field = customField.trim();
    if (!/^[A-Za-z_$][A-Za-z0-9_$.:() -]{0,79}$/.test(field)) {
      setError("Field names may use letters, numbers, spaces, _, $, ., :, (, ), or - only.");
      return;
    }
    if (!fields.includes(field)) setFields((current) => [...current, field]);
    setCustomField(""); setError("");
  }

  function validateSettings() {
    const portNumber = Number(port);
    const timeoutNumber = Number(timeoutMs);
    if (!host.trim()) return "Host is required.";
    if (!Number.isInteger(portNumber) || portNumber < 1024 || portNumber > 65535) return "Port must be an integer between 1024 and 65535.";
    if (!Number.isInteger(timeoutNumber) || timeoutNumber < 1000 || timeoutNumber > 30000) return "Timeout must be between 1,000 ms and 30,000 ms.";
    return "";
  }

  async function post(path: string, payload: Record<string, unknown>) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok === false) throw new Error(body.message || "Request failed.");
    return body;
  }

  async function testConnection() {
    const validationError = validateSettings();
    if (validationError) { setError(validationError); return; }
    setBusy("connect"); setError("");
    try {
      const result = await post("/api/tally/connection", { host, port: Number(port), timeoutMs: Number(timeoutMs) });
      setCompany(result.company || "Active Tally company"); setConnected(true); setSource("tally"); toast.success(result.message);
    } catch (err) { setConnected(false); setSource(null); setError(err instanceof Error ? err.message : "Connection failed."); toast.error("Connection failed"); }
    finally { setBusy(null); }
  }

  async function fetchData() {
    const settingsError = validateSettings();
    if (settingsError) { setError(settingsError); return; }
    if (dataset === "vouchers" && (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate))) { setError("Use YYYY-MM-DD for both voucher dates."); return; }
    if (dataset === "vouchers" && fromDate > toDate) { setError("From date must be earlier than or equal to To date."); return; }
    if (!fields.length) { setError("Select at least one field."); return; }
    setBusy("fetch"); setError("");
    try {
      const result = await post("/api/tally/data", { dataset, host, port: Number(port), timeoutMs: Number(timeoutMs), fields, fromDate, toDate });
      setRows(result.records || []); setCompany(result.company || company); setSource("tally"); setConnected(true); toast.success(`${result.records?.length ?? 0} ${labels[dataset].toLowerCase()} loaded`);
    } catch (err) { setError(err instanceof Error ? err.message : "Tally request failed."); toast.error("Request failed"); }
    finally { setBusy(null); }
  }

  function exportData(kind: "json" | "xml" | "xlsx") {
    if (!rows.length) { toast.error("Fetch data before exporting."); return; }
    const stamp = dataset === "vouchers" ? `_${fromDate}_${toDate}` : "";
    if (kind === "json") downloadBlob(JSON.stringify({ dataset, company, records: rows }, null, 2), `${dataset}${stamp}.json`, "application/json;charset=utf-8");
    if (kind === "xml") {
      const items = rows.map((row) => `<ITEM>${Object.entries(row).map(([key, value]) => `<${xmlTag(key)}>${xmlEscape(String(value ?? ""))}</${xmlTag(key)}>`).join("")}</ITEM>`).join("");
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<TALLY_EXPORT dataset="${xmlEscape(dataset)}"><COMPANY>${xmlEscape(company)}</COMPANY>${items}</TALLY_EXPORT>`;
      downloadBlob(xml, `${dataset}${stamp}.xml`, "application/xml;charset=utf-8");
    }
    if (kind === "xlsx") {
      const safeRows = rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, spreadsheetSafeValue(value)])));
      const sheet = XLSX.utils.json_to_sheet(safeRows); const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, labels[dataset].slice(0, 31)); XLSX.writeFile(book, `${dataset}${stamp}.xlsx`);
    }
    toast.success(`${kind.toUpperCase()} export downloaded`);
  }

  const connectionLabel = connected ? "Tally reachable" : "Not tested";
  return <div className="min-h-screen bg-[#f7f5f0] text-[#191817]">
    <header className="app-header"><AppLogo /><div className="header-actions"><div className={`connection-pill ${connected ? "is-on" : ""}`}><span className="status-dot" />{connectionLabel}</div><button className="icon-button" title="Connector settings" onClick={() => document.getElementById("connection-settings")?.scrollIntoView({ behavior: "smooth", block: "center" })}><Settings2 size={17} /></button><div className="avatar">TB</div></div></header>
    <div className="app-shell">
      <aside className="side-rail">
        <div className="rail-section"><div className="meta-label mb-3">Workspace</div><button className="rail-item active" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}><Gauge size={16} />Overview</button><button className="rail-item" onClick={() => document.getElementById("results")?.scrollIntoView({ behavior: "smooth" })}><Database size={16} />Data explorer</button><button className="rail-item" onClick={() => document.getElementById("dataset-settings")?.scrollIntoView({ behavior: "smooth", block: "center" })}><FileCode2 size={16} />Field profiles</button></div>
        <div className="rail-section mt-auto"><div className="meta-label mb-3">Connection</div><div className="rail-note"><span className={`status-dot ${connected ? "on" : ""}`} /><div><div className="font-semibold text-[13px]">Tally Prime</div><div className="mono-note">{host}:{port}</div></div></div><div className="rail-footer"><CircleHelp size={14} />Keep Tally open<br />while requests run.</div></div>
      </aside>
      <main className="main-content">
        <div className="page-heading"><div><div className="eyebrow">Connection workspace <span className="eyebrow-line" /></div><h1>Read Tally without the XML friction.</h1><p>Inspect company data, retrieve masters and vouchers, then hand clean records to your BI workflow.</p></div><div className="heading-meta"><div className="meta-label">Active source</div><div className="font-semibold">{source === "tally" ? "Tally Prime" : "No response yet"}</div><div className="mono-note">Last request {rows.length ? "just now" : "not run"}</div></div></div>
        <section className="notice-strip"><div className="notice-icon"><ShieldCheck size={17} /></div><div><div className="font-semibold text-[13px]">Tally must stay open</div><div className="text-[12px] text-[#655f58]">Use the same host and port configured in Tally Prime. Port 9000 is common, but another designated port may be in use.</div></div><div className="ml-auto flex items-center gap-2 text-[11px] font-semibold text-[#4f46e5]"><Wifi size={14} />Live bridge</div></section>
        <section id="connection-settings" className="connection-panel paper-card"><div className="panel-top"><div><div className="section-kicker">01 / Endpoint</div><h2>Connection details</h2></div><div className={`health-badge ${connected ? "healthy" : ""}`}><span className="status-dot" />{connected ? "Ready" : "Needs test"}</div></div><div className="endpoint-grid"><label><span>Host</span><input value={host} onChange={(e) => { setHost(e.target.value); setConnected(false); }} placeholder="127.0.0.1" /></label><label><span>Port</span><input inputMode="numeric" value={port} onChange={(e) => { setPort(e.target.value.replace(/\D/g, "")); setConnected(false); }} placeholder="9000" /></label><label><span>Timeout (ms)</span><input inputMode="numeric" value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value.replace(/\D/g, ""))} placeholder="12000" /></label><div className="settings-hint"><span className="meta-label">Saved locally</span><span>Used for every request</span></div><Button onClick={testConnection} disabled={busy !== null} className="test-button">{busy === "connect" ? <Loader2 className="animate-spin" /> : <Link2 />}Test connection</Button></div>{error && <div className="error-banner"><AlertCircle size={16} /><span>{error}</span><button onClick={() => setError("")}><X size={14} /></button></div>}</section>
        <div className="workspace-grid"><section id="dataset-settings" className="data-card paper-card"><div className="data-card-top"><div><div className="section-kicker">02 / Dataset</div><h2>Choose what to retrieve</h2></div><div className="record-count">{rows.length ? `${rows.length} records` : "No records"}</div></div><div className="dataset-tabs">{(Object.keys(labels) as Dataset[]).map((item) => <button key={item} className={`dataset-tab ${dataset === item ? "selected" : ""}`} onClick={() => changeDataset(item)}>{item === "company" ? <Server size={15} /> : item === "ledgers" ? <Table2 size={15} /> : item === "vouchers" ? <FileCode2 size={15} /> : <Database size={15} />}{labels[item]}<ChevronRight size={13} className="ml-auto" /></button>)}</div>{dataset === "vouchers" && <div className="date-row"><label><span>From</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></label><span className="date-arrow">→</span><label><span>To</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} /></label></div>}<div className="fields-box"><div className="fields-head"><span className="meta-label">Requested fields</span><button onClick={() => setFields(profiles[dataset])}>Reset profile</button></div><div className="field-chips">{fields.map((field) => <button key={field} className="field-chip selected" onClick={() => toggleField(field)}><Check size={12} />{formatKey(field)}</button>)}</div><div className="add-field-row"><input value={customField} onChange={(e) => setCustomField(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCustomField()} placeholder="Add a Tally field for your version" /><button onClick={addCustomField}>Add field</button></div></div><Button onClick={fetchData} disabled={busy !== null} className="fetch-button">{busy === "fetch" ? <Loader2 className="animate-spin" /> : <RefreshCw size={16} />}Fetch {labels[dataset].toLowerCase()}<span className="shortcut">⌘ ↵</span></Button></section>
          <aside className="context-card"><div className="section-kicker">Connection notes</div><h3>{company}</h3><div className="context-line"><span className={`status-dot ${connected ? "on" : ""}`} /><span>{source === "tally" ? "HTTP/XML response" : "Waiting for Tally"}</span></div><div className="divider" /><div className="meta-label">Expected behavior</div><p>Tally is a local service. A closed instance, wrong port, incompatible field, or invalid XML response will produce a direct diagnostic here.</p><div className="mini-callout"><AlertCircle size={15} /><span>For hosted deployments, the server must be able to reach the Tally machine.</span></div></aside></div>
        <section id="results" className="results-card paper-card"><div className="results-head"><div><div className="section-kicker">03 / Results</div><h2>{rows.length ? `${labels[dataset]} returned` : "Your records will appear here"}</h2></div><div className="export-actions"><button onClick={() => exportData("xlsx")} disabled={!rows.length}><FileSpreadsheet size={15} />XLSX</button><button onClick={() => exportData("json")} disabled={!rows.length}><FileJson size={15} />JSON</button><button onClick={() => exportData("xml")} disabled={!rows.length}><FileCode2 size={15} />XML</button></div></div>{rows.length ? <div className="table-wrap"><table><thead><tr>{visibleFields.map((field) => <th key={field}>{formatKey(field)}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index}>{visibleFields.map((field) => <td key={field}>{String(row[field] ?? "—")}</td>)}</tr>)}</tbody></table></div> : <div className="empty-state"><div className="empty-icon"><ArrowDownToLine size={20} /></div><div><div className="font-semibold text-[14px]">No data loaded yet</div><p>Choose a dataset, adjust the field list if needed, and fetch from Tally.</p></div></div>}</section>
        <footer className="app-footer"><span>© 2026 Tally Bridge</span><span className="footer-dot">·</span><span>Built for developers and data analysts</span><span className="ml-auto mono-note">connector v0.2</span></footer>
      </main>
    </div>
  </div>;
}
