import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Sender } from "./publisher.ts";

type Table = "RetailEvents" | "RetailCatalog" | "RetailStock";
type Entry = { sequence: number; eventId: string; table: Table; payload: string };
type Pending = Entry & { file: string; bytes: number };
type Receipt = Awaited<ReturnType<Sender>>;

/** SMB-safe journal: immutable new batches and atomic replacement on acknowledgement. */
export class CloudFilePublisher {
  private readonly rows = new Map<string, Pending>();
  private sequence = 0;
  private bytes = 0;
  private flushing: Promise<void> | null = null;
  private closed = false;
  private failures = 0;
  private retryAt = 0;
  private submittedRows = 0;
  private lastError: string | null = null;
  private lastAcknowledgedUtc: string | null = null;
  private verifiedAt = 0;
  private receipt: Receipt | null = null;
  private readonly dir: string;
  private readonly send: Sender;
  private readonly now: () => number;
  private readonly writable: () => boolean;

  constructor(dir: string, send: Sender, now = Date.now, writable: () => boolean = () => true) {
    this.dir = dir; this.send = send; this.now = now; this.writable = writable;
    mkdirSync(dir, { recursive: true });
    this.synchronize();
  }
  synchronize() {
    if (this.flushing) throw new Error("Cannot acquire source storage while a publication is in flight.");
    this.rows.clear(); this.bytes = 0; this.sequence = 0;
    const dir = this.dir;
    for (const file of readdirSync(dir).filter(n => n.endsWith(".json")).sort()) {
      const document = JSON.parse(readFileSync(join(dir, file), "utf8"));
      if (document.version !== 1 || !Array.isArray(document.items) || !document.items.length || document.items.length > 100) {
        throw new Error("Invalid durable cloud outbox batch; refusing to generate.");
      }
      for (const row of document.items) {
        if (!Number.isSafeInteger(row.sequence) || row.sequence < 1 || typeof row.eventId !== "string" ||
            typeof row.payload !== "string" || !["RetailEvents", "RetailStock", "RetailCatalog"].includes(row.table) ||
            this.rows.has(row.eventId)) throw new Error("Invalid/conflicting durable cloud source ID.");
        JSON.parse(row.payload);
        const bytes = Buffer.byteLength(row.payload);
        this.rows.set(row.eventId, { ...row, file, bytes });
        this.bytes += bytes;
        this.sequence = Math.max(this.sequence, row.sequence);
      }
    }
  }

  private persist(file: string, items: Entry[]) {
    if (!this.writable()) throw new Error("Cloud source lease lost; pending records retained.");
    const target = join(this.dir, file);
    if (!items.length) { if (existsSync(target)) unlinkSync(target); return; }
    const temporary = target + "." + randomUUID() + ".tmp";
    const fd = openSync(temporary, "wx", 0o600);
    try { writeFileSync(fd, JSON.stringify({ version: 1, items })); fsyncSync(fd); }
    finally { closeSync(fd); }
    renameSync(temporary, target);
  }

  canProduce() { return this.rows.size < 19_900 && this.bytes < 31 * 1024 * 1024; }
  enqueue(table: Table, eventId: string, value: unknown) { this.enqueueBatch([{ table, eventId, value }]); }
  enqueueBatch(input: { table: Table; eventId: string; value: unknown }[]) {
    if (this.closed) throw new Error("Cloud publisher closed.");
    if (!input.length) return;
    if (input.length > 100) throw new Error("Cloud source batch too large.");
    const additions = new Map<string, Entry>();
    let bytes = 0;
    for (const row of input) {
      const payload = JSON.stringify(row.value);
      if (!payload) throw new Error("Cloud source payload must be serializable.");
      const existing = this.rows.get(row.eventId) ?? additions.get(row.eventId);
      if (existing) {
        if (existing.payload !== payload || existing.table !== row.table) throw new Error("Conflicting Retail event ID.");
        continue;
      }
      const size = Buffer.byteLength(payload);
      if (size > 64_000) throw new Error("Cloud source row too large.");
      bytes += size;
      additions.set(row.eventId, { sequence: this.sequence + additions.size + 1, eventId: row.eventId, table: row.table, payload });
    }
    if (!additions.size) return;
    if (this.rows.size + additions.size > 20_000 || this.bytes + bytes > 32 * 1024 * 1024) throw new Error("Cloud outbox full; source must pause.");
    const items = [...additions.values()];
    const file = `${String(items[0].sequence).padStart(16, "0")}-${randomUUID()}.json`;
    this.persist(file, items);
    for (const item of items) this.rows.set(item.eventId, { ...item, file, bytes: Buffer.byteLength(item.payload) });
    this.bytes += bytes;
    this.sequence = items.at(-1)!.sequence;
  }

  status() {
    const proof = this.receipt?.verification ?? null;
    const fresh = proof && Math.abs(Date.parse(proof.CloudUtc) - Date.parse(proof.LastEventUtc)) < 30_000 && this.now() - this.verifiedAt < 30_000;
    return { status: this.lastError ? "error" : fresh ? "connected" : "connecting", pendingRows: this.rows.size,
      pendingBytes: this.bytes, submittedRows: this.submittedRows, sourcePaused: !this.canProduce(), lastError: this.lastError,
      retryAtUtc: this.retryAt ? new Date(this.retryAt).toISOString() : null, lastAcknowledgedUtc: this.lastAcknowledgedUtc,
      lastCloudVerification: proof, clockOffsetMs: this.receipt?.clockOffsetMs ?? null,
      clockRoundTripMs: this.receipt?.clockRoundTripMs ?? null, delivery: "at_least_once" };
  }
  async flush() {
    if (this.closed || this.flushing || this.now() < this.retryAt) return;
    this.flushing = this.publish();
    try { await this.flushing; } finally { this.flushing = null; }
  }
  private async publish() {
    try {
      const candidates = [...this.rows.values()].sort((a, b) => a.sequence - b.sequence).slice(0, 100);
      if (!candidates.length) return;
      const table = candidates[0].table;
      const batch = candidates.filter(r => r.table === table);
      const receipt = await this.send(table, batch.map(r => JSON.parse(r.payload)));
      if (!this.writable()) throw new Error("Cloud source lease lost; publication may be retried by its next owner.");
      const acknowledged = new Set(batch.map(r => r.eventId));
      for (const file of new Set(batch.map(r => r.file))) {
        const remaining = [...this.rows.values()].filter(r => r.file === file && !acknowledged.has(r.eventId))
          .map(({ sequence, eventId, table: target, payload }) => ({ sequence, eventId, table: target, payload }));
        this.persist(file, remaining);
        for (const row of batch.filter(r => r.file === file)) { this.rows.delete(row.eventId); this.bytes -= row.bytes; }
      }
      this.submittedRows += batch.length;
      this.lastAcknowledgedUtc = new Date(this.now()).toISOString();
      this.receipt = { ...receipt, verification: receipt.verification ?? this.receipt?.verification ?? null };
      if (receipt.verification) this.verifiedAt = this.now();
      this.failures = 0; this.retryAt = 0; this.lastError = null;
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : "Cloud delivery failed; pending batches retained.";
      this.retryAt = this.now() + Math.min(30_000, 1000 * 2 ** Math.min(this.failures++, 5));
      console.error(JSON.stringify({ event: "retail_publication_failed", error: this.lastError }));
    }
  }
  async close() { this.closed = true; await this.flushing; }
}
