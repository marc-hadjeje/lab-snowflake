import { EventEmitter } from "node:events";

type Table = "RetailEvents" | "RetailCatalog" | "RetailStock";
export type RawRow = { sequence: number; table: Table; queuedAtUtc: string; record: unknown };

export class SourceControl {
  readonly events = new EventEmitter();
  private running = false;
  private sequence = 0;
  private readonly rows: RawRow[] = [];

  setRunning(running: boolean) { this.running = running; }
  isRunning() { return this.running; }

  record(table: Table, record: unknown) {
    const row: RawRow = { sequence: ++this.sequence, table,
      queuedAtUtc: new Date().toISOString(), record: structuredClone(record) };
    this.rows.push(row);
    if (this.rows.length > 300) this.rows.shift();
    this.events.emit("row", row);
  }

  snapshot() { return { running: this.running, generatedRows: this.sequence }; }
  recent() { return this.rows.slice(); }
}
