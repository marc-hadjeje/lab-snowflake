import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

type Table = "RetailEvents" | "RetailCatalog" | "RetailStock";
type Verification = { LastEventUtc: string; LastSourceUtc: string; LastIngestionUtc: string; CloudUtc: string; Rows: number };
type Receipt = { clockOffsetMs: number; clockRoundTripMs: number; verification: Verification | null };
export type Sender = (table: Table, rows: unknown[]) => Promise<Receipt>;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export function entraSender(): { send: Sender; close: () => void } {
  let child: ChildProcessWithoutNullStreams | null = null;
  let active: { id: string; resolve: (value: Receipt) => void; reject: (error: Error) => void; timer: NodeJS.Timeout } | null = null;
  let diagnostic = "";
  function fail(error: Error) {
    if (active) { clearTimeout(active.timer); active.reject(error); active = null; }
  }
  function launch() {
    const process = spawn("python", ["-u", resolve(import.meta.dirname, "entra_stream.py")], {
      cwd: import.meta.dirname, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    diagnostic = "";
    child = process;
    process.stderr.on("data", (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString()).slice(-1000); });
    process.on("error", error => fail(error));
    process.on("exit", code => {
      if (child === process) child = null;
      fail(new Error(diagnostic.trim() || `Retail Entra worker exited (${code}). Pending events retained.`));
    });
    createInterface({ input: process.stdout }).on("line", line => {
      try {
        const message: unknown = JSON.parse(line);
        if (!isRecord(message) || !active || message.id !== active.id) throw new Error("Invalid Retail worker acknowledgement.");
        if (message.ok !== true) throw new Error(typeof message.error === "string" ? message.error : "Retail streaming failed.");
        if (typeof message.clockOffsetMs !== "number" || typeof message.clockRoundTripMs !== "number") throw new Error("Missing cloud clock calibration.");
        let verification: Verification | null = null;
        if (message.verification !== null) {
          const value = message.verification;
          if (!isRecord(value) || typeof value.LastEventUtc !== "string" || typeof value.LastSourceUtc !== "string" ||
              typeof value.LastIngestionUtc !== "string" || typeof value.CloudUtc !== "string" ||
              typeof value.Rows !== "number" || value.Rows < 1) throw new Error("Invalid cloud event verification.");
          verification = { LastEventUtc: value.LastEventUtc, LastSourceUtc: value.LastSourceUtc,
            LastIngestionUtc: value.LastIngestionUtc, CloudUtc: value.CloudUtc, Rows: value.Rows };
        }
        clearTimeout(active.timer);
        active.resolve({ clockOffsetMs: message.clockOffsetMs, clockRoundTripMs: message.clockRoundTripMs, verification });
        active = null;
      } catch (error) {
        fail(error instanceof Error ? error : new Error("Invalid Retail worker response."));
      }
    });
  }
  return {
    send(table, rows) {
      if (active) return Promise.reject(new Error("A Retail publication is already in flight."));
      if (!child) launch();
      const process = child;
      if (!process) return Promise.reject(new Error("Retail Entra worker did not start."));
      return new Promise<Receipt>((resolveReceipt, reject) => {
        const id = randomUUID();
        const timer = setTimeout(() => {
          fail(new Error("Retail Entra publication timed out; its events remain queued."));
          process.kill();
        }, 90_000);
        active = { id, resolve: resolveReceipt, reject, timer };
        process.stdin.write(JSON.stringify({ id, table, rows }) + "\n", error => { if (error) fail(error); });
      });
    },
    close() { fail(new Error("Retail publisher stopped; pending events retained.")); child?.kill(); child = null; },
  };
}

export class RetailPublisher {
  private readonly db: DatabaseSync;
  private readonly send: Sender;
  private readonly now: () => number;
  private readonly maxRows: number;
  private readonly maxBytes = 32 * 1024 * 1024;
  private flushing: Promise<void> | null = null;
  private closed = false;
  private failures = 0;
  private retryAt = 0;
  private submittedRows = 0;
  private lastError: string | null = null;
  private lastAcknowledgedUtc: string | null = null;
  private lastVerifiedLocalMs: number | null = null;
  private verification: Verification | null = null;
  private clockOffsetMs: number | null = null;
  private clockRoundTripMs: number | null = null;

  constructor(path: string, send: Sender, options: { now?: () => number; maxRows?: number; journalMode?: "WAL" | "DELETE" } = {}) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.send = send;
    this.now = options.now ?? Date.now;
    this.maxRows = options.maxRows ?? 20_000;
    // App Service /home is a network share: WAL's shared-memory protocol is unsuitable there.
    this.db.exec(`PRAGMA journal_mode=${options.journalMode === "DELETE" ? "DELETE" : "WAL"}; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS outbox (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
 table_name TEXT NOT NULL, payload TEXT NOT NULL, bytes INTEGER NOT NULL);`);
  }

  private pending() {
    const row = this.db.prepare("SELECT count(*) AS rows,coalesce(sum(bytes),0) AS bytes FROM outbox").get();
    if (!row || typeof row.rows !== "number" || typeof row.bytes !== "number") throw new Error("Invalid Retail outbox statistics.");
    return { rows: row.rows, bytes: row.bytes };
  }

  canProduce(): boolean {
    const pending = this.pending();
    return pending.rows < this.maxRows - Math.min(100, Math.floor(this.maxRows / 10)) && pending.bytes < this.maxBytes - 1_048_576;
  }

  enqueue(table: Table, eventId: string, value: unknown): void {
    if (this.closed) throw new Error("Retail publisher is closed.");
    const payload = JSON.stringify(value);
    if (!payload) throw new Error("A Retail outbox record must be serializable.");
    const existing = this.db.prepare("SELECT payload,table_name FROM outbox WHERE event_id=?").get(eventId);
    if (existing) {
      if (existing.payload !== payload || existing.table_name !== table) throw new Error("Conflicting Retail event ID.");
      return;
    }
    const bytes = Buffer.byteLength(payload);
    const pending = this.pending();
    if (bytes > 64_000 || pending.rows >= this.maxRows || pending.bytes + bytes > this.maxBytes) {
      throw new Error("Retail durable outbox is full; source must pause instead of dropping events.");
    }
    this.db.prepare("INSERT INTO outbox(event_id,table_name,payload,bytes) VALUES(?,?,?,?)").run(eventId, table, payload, bytes);
  }

  /** One FULL-sync commit per bounded source batch, not one network fsync per event. */
  enqueueBatch(rows: { table: Table; eventId: string; value: unknown }[]): void {
    if (!rows.length) return;
    if (rows.length > 100) throw new Error("Retail source batch exceeds its safe limit.");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) this.enqueue(row.table, row.eventId, row.value);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  status() {
    const pending = this.pending();
    const freshCloudEvent = this.verification !== null &&
      Math.abs(Date.parse(this.verification.CloudUtc) - Date.parse(this.verification.LastEventUtc)) < 30_000;
    return {
      status: this.lastError ? "error" : freshCloudEvent && this.lastVerifiedLocalMs !== null && this.now() - this.lastVerifiedLocalMs < 30_000 ? "connected" : "connecting",
      pendingRows: pending.rows, pendingBytes: pending.bytes, submittedRows: this.submittedRows,
      sourcePaused: !this.canProduce(), lastError: this.lastError, retryAtUtc: this.retryAt ? new Date(this.retryAt).toISOString() : null,
      lastAcknowledgedUtc: this.lastAcknowledgedUtc, lastCloudVerification: this.verification,
      clockOffsetMs: this.clockOffsetMs, clockRoundTripMs: this.clockRoundTripMs,
      delivery: "at_least_once",
    };
  }

  async flush(): Promise<void> {
    if (this.closed || this.flushing || this.now() < this.retryAt) return;
    this.flushing = this.publish();
    try { await this.flushing; }
    finally { this.flushing = null; }
  }

  private async publish(): Promise<void> {
    try {
      const candidates = this.db.prepare("SELECT sequence,table_name,payload FROM outbox ORDER BY sequence LIMIT 100").all();
      if (!candidates.length) return;
      const table = candidates[0].table_name;
      if (table !== "RetailEvents" && table !== "RetailCatalog" && table !== "RetailStock") throw new Error("Invalid persisted Retail destination table.");
      const batch = candidates.filter(row => row.table_name === table);
      const rows = batch.map(row => {
        if (typeof row.payload !== "string") throw new Error("Invalid persisted Retail event.");
        const parsed: unknown = JSON.parse(row.payload);
        return parsed;
      });
      const result = await this.send(table, rows);
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const remove = this.db.prepare("DELETE FROM outbox WHERE sequence=?");
        for (const row of batch) {
          if (typeof row.sequence !== "number") throw new Error("Invalid Retail outbox sequence.");
          remove.run(row.sequence);
        }
        this.db.exec("COMMIT");
      } catch (error) { this.db.exec("ROLLBACK"); throw error; }
      this.submittedRows += batch.length;
      this.lastAcknowledgedUtc = new Date(this.now()).toISOString();
      this.clockOffsetMs = result.clockOffsetMs;
      this.clockRoundTripMs = result.clockRoundTripMs;
      if (result.verification) { this.verification = result.verification; this.lastVerifiedLocalMs = this.now(); }
      this.failures = 0;
      this.retryAt = 0;
      this.lastError = null;
    } catch (error) {
      this.failures++;
      this.retryAt = this.now() + Math.min(30_000, 1000 * 2 ** Math.min(this.failures - 1, 5));
      this.lastError = error instanceof Error ? error.message : "Retail publication failed; pending rows retained.";
      console.error(JSON.stringify({ event: "retail_publication_failed", error: this.lastError, retryAtUtc: new Date(this.retryAt).toISOString() }));
    }
  }

  async close() { this.closed = true; await this.flushing; this.db.close(); }
}
