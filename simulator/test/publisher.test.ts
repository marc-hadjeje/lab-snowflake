import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RetailPublisher, type Sender } from "../publisher.ts";

const accepted = { clockOffsetMs: -2300, clockRoundTripMs: 200, verification: null };

test("unacknowledged events survive publisher restart and are deleted only after acknowledgement", async () => {
  const directory = mkdtempSync(join(tmpdir(), "retail-outbox-"));
  const path = join(directory, "outbox.sqlite");
  let publisher = new RetailPublisher(path, async () => accepted);
  try {
    publisher.enqueue("RetailEvents", "receipt-1", { eventId: "receipt-1", grossCents: 1590 });
    await publisher.close();
    const batches: unknown[][] = [];
    publisher = new RetailPublisher(path, async (_table, rows) => { batches.push(rows); return accepted; });
    assert.equal(publisher.status().pendingRows, 1);
    await publisher.flush();
    assert.deepEqual(batches, [[{ eventId: "receipt-1", grossCents: 1590 }]]);
    assert.equal(publisher.status().pendingRows, 0);
    assert.equal(publisher.status().status, "connecting", "An HTTP acknowledgement alone must not claim query-visible data");
  } finally { await publisher.close(); unlinkSync(path); rmdirSync(directory); }
});

test("failed sends retain the exact event for retry and reject conflicting source IDs", async () => {
  let now = 100_000;
  let attempts = 0;
  const rowsSeen: unknown[][] = [];
  const send: Sender = async (_table, rows) => {
    attempts++;
    rowsSeen.push(rows);
    if (attempts === 1) throw new Error("Transient Eventhouse outage");
    return { ...accepted, verification: { Rows: 1, LastEventUtc: "2026-11-11T18:00:00Z",
      LastSourceUtc: "2026-11-11T18:00:02.300Z", LastIngestionUtc: "2026-11-11T18:00:01Z", CloudUtc: "2026-11-11T18:00:01Z" } };
  };
  const publisher = new RetailPublisher(":memory:", send, { now: () => now });
  try {
    publisher.enqueue("RetailEvents", "a", { grossCents: 5990 });
    publisher.enqueue("RetailEvents", "a", { grossCents: 5990 });
    assert.throws(() => publisher.enqueue("RetailEvents", "a", { grossCents: 1 }), /Conflicting/);
    await publisher.flush();
    assert.equal(publisher.status().pendingRows, 1);
    assert.equal(publisher.status().status, "error");
    await publisher.flush();
    assert.equal(attempts, 1);
    now += 1000;
    await publisher.flush();
    assert.deepEqual(rowsSeen[0], rowsSeen[1]);
    assert.equal(publisher.status().pendingRows, 0);
    assert.equal(publisher.status().status, "connected");
    now += 30_001;
    assert.equal(publisher.status().status, "connecting", "Old cloud verification must expire");
  } finally { await publisher.close(); }
});

test("bounded outbox backpressures the source without dropping queued events", async () => {
  const publisher = new RetailPublisher(":memory:", async () => accepted, { maxRows: 2 });
  try {
    publisher.enqueue("RetailEvents", "a", { value: 1 });
    publisher.enqueue("RetailEvents", "b", { value: 2 });
    assert.equal(publisher.canProduce(), false);
    assert.throws(() => publisher.enqueue("RetailEvents", "c", { value: 3 }), /outbox is full/);
    assert.equal(publisher.status().pendingRows, 2);
    await publisher.flush();
    assert.equal(publisher.canProduce(), true);
  } finally { await publisher.close(); }
});

test("fresh query of stale cloud rows does not claim live delivery or retry an accepted batch", async () => {
  const publisher = new RetailPublisher(":memory:", async () => ({
    ...accepted,
    verification: { Rows: 133, LastEventUtc: "2026-11-12T23:30:00Z",
      LastSourceUtc: "2026-11-12T23:30:00Z", LastIngestionUtc: "2026-11-12T23:30:01Z",
      CloudUtc: "2026-11-13T00:02:00Z" },
  }));
  try {
    publisher.enqueue("RetailEvents", "new", { eventId: "new" });
    await publisher.flush();
    assert.equal(publisher.status().status, "connecting");
    assert.equal(publisher.status().pendingRows, 0);
    assert.equal(publisher.status().submittedRows, 1);
    assert.equal(publisher.status().lastError, null);
  } finally { await publisher.close(); }
});
