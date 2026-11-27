import test from "node:test";
import assert from "node:assert/strict";
import { SourceControl } from "../source-control.ts";

test("the demo starts paused and explicitly resumes and pauses", () => {
  const source = new SourceControl();
  assert.equal(source.isRunning(), false);
  source.setRunning(true);
  assert.equal(source.snapshot().running, true);
  source.setRunning(false);
  assert.equal(source.isRunning(), false);
});

test("raw rows preserve the exact source payload and a bounded replay with monotonic sequences", () => {
  const source = new SourceControl();
  const original = { eventId: "source-1", lineItems: [{ sku: "SKU001", quantity: 2 }] };
  source.record("RetailEvents", original);
  original.lineItems[0].quantity = 99;
  assert.deepEqual(source.recent()[0].record, { eventId: "source-1", lineItems: [{ sku: "SKU001", quantity: 2 }] });
  let observed = 0;
  source.events.on("row", () => observed++);
  for (let i = 0; i < 310; i++) source.record("RetailStock", { availableQuantity: i });
  assert.equal(observed, 310);
  assert.equal(source.recent().length, 300);
  assert.equal(source.recent()[0].sequence, 12);
  assert.equal(source.snapshot().generatedRows, 311);
});
