import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuration, authorized, isPublicPresentationRequest } from "../cloud-config.ts";
import { CloudState } from "../cloud-state.ts";
import { cloudSender } from "../cloud-sender.ts";
import { RetailPublisher } from "../publisher.ts";
import { DatabaseSync } from "node:sqlite";
import { CloudFilePublisher } from "../cloud-file-publisher.ts";

const tenant = "00000000-0000-4000-8000-000000000001";
const oid = "11111111-1111-4111-8111-111111111111";
const env = { RETAIL_HOSTING: "azure", RETAIL_TENANT_ID: tenant, RETAIL_ALLOWED_USER_OID: oid,
  RETAIL_WORKSPACE_ID: "00000000-0000-4000-8000-000000000002",
  RETAIL_CAPACITY_ID: "00000000-0000-4000-8000-000000000003",
  RETAIL_IDENTITY_OID: oid, RETAIL_PUBLIC_ORIGIN: "https://retail.example.com",
  RETAIL_DATA_DIR: "/home/retail-simulator", IDENTITY_ENDPOINT: "http://127.0.0.1/identity",
  IDENTITY_HEADER: "not-a-real-identity-header", RETAIL_EVENTSTREAM_CONNECTION: "not-a-real-connection" };

test("Azure configuration fails closed; local behavior remains loopback", () => {
  assert.equal(configuration({}).host, "127.0.0.1");
  assert.throws(() => configuration({ WEBSITE_SITE_NAME: "retail" }));
  assert.throws(() => configuration({ ...env, RETAIL_DATA_DIR: "./runtime" }));
  assert.throws(() => configuration({ ...env, RETAIL_ALLOWED_USER_OID: "" }));
  assert.equal(configuration(env).host, "0.0.0.0");
});

test("Protected cloud routes require the exact Entra tenant and operator object ID", () => {
  const config = configuration(env);
  const header = (tid: string, user: string) => ({ "x-ms-client-principal": Buffer.from(JSON.stringify({
    auth_typ: "aad", claims: [{ typ: "tid", val: tid }, { typ: "oid", val: user }],
  })).toString("base64") });
  assert.equal(authorized({}, config), false);
  assert.equal(authorized({ "x-ms-client-principal": "bad" }, config), false);
  assert.equal(authorized(header(tenant, oid), config), true);
  assert.equal(authorized(header(oid, oid), config), false);
  assert.equal(authorized(header(tenant, tenant), config), false);
});

test("Only the two exact presentation paths allow anonymous GET and HEAD requests", () => {
  for (const path of [
    "/labs/Track-1-Retail-Fabric-Snowflake.html",
    "/labs/Track-1-Retail-Fabric-Snowflake-EN.html",
  ]) {
    assert.equal(isPublicPresentationRequest("GET", path), true);
    assert.equal(isPublicPresentationRequest("HEAD", path), true);
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS", undefined]) {
      assert.equal(isPublicPresentationRequest(method, path), false);
    }
  }
  for (const path of [
    "/", "/api/state", "/api/raw", "/api/events", "/labs/", "/labs/not-public.html",
    "/labs/Track-1-Retail-Fabric-Snowflake.html/anything",
    "/labs/%54rack-1-Retail-Fabric-Snowflake.html",
    "/labs/Track-1-Retail-Fabric-Snowflake.html%2f..%2fapi%2fstate",
  ]) {
    assert.equal(isPublicPresentationRequest("GET", path), false);
  }
});

test("Optional local rollback journal retains exact pending records on reopening", async () => {
  const dir = mkdtempSync(join(tmpdir(), "retail-cloud-journal-"));
  const path = join(dir, "outbox.sqlite");
  const sender = async () => ({ clockOffsetMs: 0, clockRoundTripMs: 1, verification: null });
  const first = new RetailPublisher(path, sender, { journalMode: "DELETE" });
  first.enqueue("RetailEvents", oid, { eventId: oid, timestamp: "2026-11-16T14:00:00Z" });
  assert.throws(() => first.enqueueBatch([
    { table: "RetailEvents", eventId: tenant, value: { eventId: tenant } },
    { table: "RetailEvents", eventId: oid, value: { eventId: oid, conflicting: true } },
  ]));
  assert.equal(first.status().pendingRows, 1, "A conflicting batch must roll back every new row.");
  await first.close();
  const db = new DatabaseSync(path);
  assert.equal(db.prepare("PRAGMA journal_mode").get()?.journal_mode, "delete");
  assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  db.close();
  const reopened = new RetailPublisher(path, sender, { journalMode: "DELETE" });
  assert.equal(reopened.status().pendingRows, 1);
  await reopened.flush();
  assert.equal(reopened.status().pendingRows, 0);
  await reopened.close();
  rmSync(dir, { recursive: true, force: true });
});

test("Atomic cloud file batches retain exact IDs across restart and reject conflicting batches", async () => {
  const dir = mkdtempSync(join(tmpdir(), "retail-file-outbox-"));
  const delivered: unknown[] = [];
  const send = async (_table: unknown, rows: unknown[]) => {
    delivered.push(...rows);
    return { clockOffsetMs: 0, clockRoundTripMs: 1, verification: null };
  };
  const first = new CloudFilePublisher(dir, send);
  const value = { eventId: oid, runId: tenant, timestamp: "2026-11-16T14:00:00Z" };
  first.enqueue("RetailEvents", oid, value);
  assert.throws(() => first.enqueueBatch([
    { table: "RetailEvents", eventId: tenant, value: { eventId: tenant } },
    { table: "RetailEvents", eventId: oid, value: { eventId: oid, changed: true } },
  ]));
  assert.equal(first.status().pendingRows, 1);
  await first.close();
  const second = new CloudFilePublisher(dir, send);
  assert.equal(second.status().pendingRows, 1);
  await second.flush();
  assert.deepEqual(delivered, [value]);
  assert.equal(second.status().pendingRows, 0);
  await second.close();
  const third = new CloudFilePublisher(dir, send);
  assert.equal(third.status().pendingRows, 0);
  await third.close();
  rmSync(dir, { recursive: true, force: true });
});

test("Durable running/scenario intent survives reopening; overlapping sources cannot hold lease", () => {
  const dir = mkdtempSync(join(tmpdir(), "retail-cloud-"));
  const path = join(dir, "control.sqlite");
  const first = new CloudState(path);
  const second = new CloudState(path);
  try {
    assert.deepEqual(first.read(), { running: false, scenario: "normal" });
    first.save(true, "promotion");
    assert.equal(first.ownsLease(1_000), true);
    assert.equal(second.ownsLease(1_001), false);
    assert.equal(second.ownsLease(31_001), true);
    assert.equal(first.ownsLease(31_002), false);
    assert.deepEqual(second.read(), { running: true, scenario: "promotion" });
  } finally { first.close(); second.close(); }
  const reopened = new CloudState(path);
  assert.deepEqual(reopened.read(), { running: true, scenario: "promotion" });
  reopened.close();
  rmSync(dir, { recursive: true, force: true });
});

test("Cloud sender rejects an unconfigured or mismatched workspace/capacity before sending", () => {
  const manifest = JSON.parse(readFileSync(new URL("../deployment.example.json", import.meta.url), "utf8"));
  for (const invalid of [
    { ...env, RETAIL_WORKSPACE_ID: "" },
    { ...env, RETAIL_WORKSPACE_ID: oid },
    { ...env, RETAIL_CAPACITY_ID: "" },
  ]) {
    assert.throws(() => cloudSender(manifest, invalid), /destination identity guard failed/);
  }
});

test("Cloud sender uses MI, validates ownership, calibrates clock, and only submits to Eventstream", async () => {
  const manifest = JSON.parse(readFileSync(new URL("../deployment.example.json", import.meta.url), "utf8"));
  const endpoint = manifest.eventstream;
  const config = { ...env, RETAIL_EVENTSTREAM_CONNECTION:
    `Endpoint=sb://${endpoint.fullyQualifiedNamespace}/;SharedAccessKeyName=source;SharedAccessKey=fake-test-key;EntityPath=${endpoint.eventHubName}` };
  const original = globalThis.fetch;
  const calls: { url: string; init?: RequestInit }[] = [];
  const claims = { tid: tenant, oid, exp: Math.floor(Date.now() / 1000) + 3600 };
  globalThis.fetch = async (input, init) => {
    const url = String(input); calls.push({ url, init });
    const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.startsWith(config.IDENTITY_ENDPOINT)) return response({ access_token: `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig` });
    if (url.endsWith("/" + manifest.workspaceId)) return response({ displayName: "wks_retail_live", capacityId: config.RETAIL_CAPACITY_ID });
    if (url.includes("/kqlDatabases/")) return response({ id: manifest.databaseId, properties: {
      queryServiceUri: manifest.queryServiceUri, parentEventhouseItemId: manifest.eventhouseId, databaseName: manifest.databaseName,
    } });
    if (url.includes("/eventstreams/")) return response({ displayName: "RetailLiveEvents" });
    if (url.endsWith("/messages")) return response({}, 201);
    if (url.endsWith("/v1/rest/query")) {
      const body = JSON.parse(String(init?.body));
      const now = new Date(Date.now() + 5000).toISOString();
      const row = body.csl.startsWith("print") ? { CloudUtc: now } : {
        LastEventUtc: now, LastSourceUtc: new Date().toISOString(), LastIngestionUtc: now, Rows: 2, CloudUtc: now };
      return response({ Tables: [{ Columns: Object.keys(row).map(ColumnName => ({ ColumnName })), Rows: [Object.values(row)] }] });
    }
    throw new Error("Unexpected outbound request.");
  };
  const sender = cloudSender(manifest, config);
  try {
    const originalRow = { eventId: oid, runId: oid, timestamp: new Date().toISOString() };
    const receipt = await sender.send("RetailEvents", [originalRow]);
    assert.ok(receipt.clockOffsetMs > 4000 && receipt.clockOffsetMs < 6000);
    assert.equal(receipt.verification?.Rows, 2);
    assert.equal(calls.some(c => c.url.includes("/rest/ingest/")), false);
    const submission = calls.find(c => c.url.endsWith("/messages"))!;
    const payload = JSON.parse(JSON.parse(String(submission.init?.body))[0].Body).payload;
    assert.equal(payload.eventId, originalRow.eventId);
    assert.equal(payload.sourceTimestamp, originalRow.timestamp);
    assert.notEqual(payload.timestamp, originalRow.timestamp);
    for (const call of calls.filter(c => c.url.startsWith("https://api.fabric.microsoft.com"))) {
      assert.ok((call.init?.headers as Record<string, string>)["x-ms-fabric-skill"]);
    }
  } finally { sender.close(); globalThis.fetch = original; }
});
