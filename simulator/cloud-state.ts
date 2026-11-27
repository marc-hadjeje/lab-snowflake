import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { scenarios, type Scenario } from "./simulation.ts";

/** Atomic-file intent and exclusive-directory lease; no shared-memory/database locks on SMB. */
export class CloudState {
  private readonly owner = randomUUID();
  private readonly lease: string;
  private readonly path: string;
  private leasedUntil = 0;
  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.lease = join(dirname(path), "source.lease");
    if (!existsSync(path)) this.save(false, "normal");
  }
  private write(path: string, value: unknown) {
    const temporary = path + "." + randomUUID() + ".tmp";
    const fd = openSync(temporary, "wx", 0o600);
    try { writeFileSync(fd, JSON.stringify(value)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temporary, path);
  }
  read(): { running: boolean; scenario: Scenario } {
    const row = JSON.parse(readFileSync(this.path, "utf8"));
    if (typeof row.running !== "boolean" || !scenarios.includes(row.scenario)) throw new Error("Invalid durable operator intent.");
    return { running: row.running, scenario: row.scenario };
  }
  save(running: boolean, scenario: Scenario) { this.write(this.path, { running, scenario }); }
  ownsLease(now = Date.now()): boolean {
    if (now < this.leasedUntil) return true;
    // Serialize renewal AND takeover: a stale reader must not rename a successor's lease.
    // An abandoned claim deliberately fails closed until offline operator recovery.
    const claim = this.lease + ".claim";
    try { mkdirSync(claim); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw e;
    }
    try { return this.acquireOrRenew(now); }
    finally { rmSync(claim, { recursive: true }); }
  }
  private acquireOrRenew(now: number): boolean {
    const marker = join(this.lease, "owner.json");
    try { mkdirSync(this.lease); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let current;
      try { current = JSON.parse(readFileSync(marker, "utf8")); }
      catch {
        if (now < statSync(this.lease).mtimeMs + 30_000) return false;
        current = { expires: 0 };
      }
      if (current.owner !== this.owner) {
        if (typeof current.expires !== "number" || now <= current.expires) return false;
        const retired = this.lease + ".expired-" + randomUUID();
        try { renameSync(this.lease, retired); } catch { return false; }
        rmSync(retired, { recursive: true, force: true });
        try { mkdirSync(this.lease); } catch { return false; }
      }
    }
    this.write(marker, { owner: this.owner, expires: now + 30_000 });
    this.leasedUntil = now + 5000;
    return true;
  }
  close() {
    // Let the lease expire; deleting a directory after a non-atomic ownership check could remove a successor's lease.
    this.leasedUntil = 0;
  }
}
