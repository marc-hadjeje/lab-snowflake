import { createHmac } from "node:crypto";
import type { Sender } from "./publisher.ts";

type Manifest = {
  tenantId: string; workspaceId: string; workspaceName: string; syntheticDataOnly: boolean;
  queryServiceUri: string; databaseName: string; databaseId: string; eventhouseId: string;
  eventstreamId: string; ingestionPath: string;
  eventstream: { fullyQualifiedNamespace: string; eventHubName: string };
};
type Json = Record<string, any>; // REST payloads validated at their boundary below.
const FABRIC = "https://api.fabric.microsoft.com";
const KUSTO = "https://kusto.kusto.windows.net";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Native Node cloud worker. No CLI, user tokens, Python or DPAPI in Azure. */
export function cloudSender(manifest: Manifest, env: NodeJS.ProcessEnv = process.env): { send: Sender; close: () => void } {
  if (manifest.tenantId !== env.RETAIL_TENANT_ID || !uuid.test(env.RETAIL_WORKSPACE_ID ?? "") ||
      manifest.workspaceId !== env.RETAIL_WORKSPACE_ID || !uuid.test(env.RETAIL_CAPACITY_ID ?? "") ||
      manifest.workspaceName !== "wks_retail_live" || !manifest.syntheticDataOnly ||
      manifest.ingestionPath !== "EventstreamToEventhouse") throw new Error("Cloud Retail destination identity guard failed.");
  const fields = Object.fromEntries((env.RETAIL_EVENTSTREAM_CONNECTION ?? "").split(";").filter(Boolean).map(part => {
    const i = part.indexOf("="); return [part.slice(0, i), part.slice(i + 1)];
  }));
  const { fullyQualifiedNamespace: namespace, eventHubName: hub } = manifest.eventstream;
  if (!namespace.endsWith(".servicebus.windows.net") || !/^[a-z0-9_]+$/i.test(hub) ||
      fields.Endpoint?.replace(/\/$/, "") !== `sb://${namespace}` || fields.EntityPath !== hub ||
      !fields.SharedAccessKey || !fields.SharedAccessKeyName) throw new Error("Cloud Eventstream sender credential does not match the approved source.");
  const uri = `https://${namespace}/${hub}`;
  const tokens = new Map<string, { value: string; expires: number }>();
  const lifecycle = new AbortController();
  let initialized = false;
  let offset = 0, roundTrip = 0, calibratedAt = 0, verifiedAt = 0;
  async function http(url: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(25_000)]) });
    } catch { throw new Error("Retail cloud service unreachable; durable outbox retained."); }
  }
  async function token(resource: string): Promise<string> {
    const cached = tokens.get(resource);
    if (cached && Date.now() < cached.expires) return cached.value;
    const url = new URL(env.IDENTITY_ENDPOINT!);
    url.searchParams.set("api-version", "2019-08-01");
    url.searchParams.set("resource", resource);
    const response = await http(url.href, { headers: { "X-IDENTITY-HEADER": env.IDENTITY_HEADER! } });
    if (!response.ok) throw new Error(`Retail managed identity unavailable (HTTP ${response.status}).`);
    const result = await response.json() as Json;
    if (typeof result.access_token !== "string") throw new Error("Managed identity token missing.");
    const claims = JSON.parse(Buffer.from(result.access_token.split(".")[1], "base64url").toString("utf8"));
    if (claims.tid !== manifest.tenantId || claims.oid !== env.RETAIL_IDENTITY_OID ||
        claims.exp * 1000 < Date.now() + 120_000) throw new Error("Managed identity tenant/principal guard failed.");
    tokens.set(resource, { value: result.access_token, expires: claims.exp * 1000 - 120_000 });
    return result.access_token;
  }
  async function api(url: string, resource: string, body?: unknown): Promise<Json> {
    const response = await http(url, { method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${await token(resource)}`, "Content-Type": "application/json",
        ...(resource === FABRIC ? { "x-ms-fabric-skill": url.includes("/eventstreams/") ? "eventstream-cli" : "eventhouse-cli" } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!response.ok) {
      if (response.status === 401) tokens.delete(resource);
      throw new Error(`Retail ${resource === FABRIC ? "Fabric metadata" : "Eventhouse query"} failed (HTTP ${response.status}); durable outbox retained.`);
    }
    return await response.json() as Json;
  }
  async function query(csl: string): Promise<Json[]> {
    const result = await api(`${manifest.queryServiceUri}/v1/rest/query`, KUSTO, { db: manifest.databaseName, csl });
    if (result.Exceptions || !Array.isArray(result.Tables) || !result.Tables.length) throw new Error("Invalid cloud query response.");
    for (const table of result.Tables) {
      if (!Array.isArray(table.Columns) || !Array.isArray(table.Rows)) throw new Error("Invalid cloud query table.");
      for (const values of table.Rows) {
        if (!Array.isArray(values)) throw new Error("Partial cloud query failure.");
        const row = Object.fromEntries(table.Columns.map((c: Json, i: number) => [c.ColumnName, values[i]]));
        if (typeof row.Severity === "number" && row.Severity <= 2) throw new Error("Partial cloud query failure.");
      }
    }
    const table = result.Tables[0];
    return table.Rows.map((row: unknown[]) => Object.fromEntries(table.Columns.map((c: Json, i: number) => [c.ColumnName, row[i]])));
  }
  async function initialize() {
    const workspace = await api(`${FABRIC}/v1/workspaces/${manifest.workspaceId}`, FABRIC);
    if (workspace.displayName !== manifest.workspaceName || workspace.capacityId !== env.RETAIL_CAPACITY_ID) {
      throw new Error("Retail cloud workspace/capacity guard failed.");
    }
    const database = await api(`${FABRIC}/v1/workspaces/${manifest.workspaceId}/kqlDatabases/${manifest.databaseId}`, FABRIC);
    if (database.properties?.queryServiceUri?.replace(/\/$/, "") !== manifest.queryServiceUri ||
        database.properties?.parentEventhouseItemId !== manifest.eventhouseId ||
        (database.properties?.databaseName ?? database.id) !== manifest.databaseName) throw new Error("Cloud Retail database ownership guard failed.");
    const stream = await api(`${FABRIC}/v1/workspaces/${manifest.workspaceId}/eventstreams/${manifest.eventstreamId}`, FABRIC);
    if (stream.displayName !== "RetailLiveEvents") throw new Error("Cloud Retail Eventstream guard failed.");
    initialized = true;
  }
  return {
    async send(table, sourceRows) {
      if (!["RetailEvents", "RetailCatalog", "RetailStock"].includes(table) || sourceRows.length < 1 || sourceRows.length > 100) {
        throw new Error("Invalid Retail cloud batch.");
      }
      if (!initialized) await initialize();
      if (!calibratedAt || Date.now() - calibratedAt > 60_000) {
        await token(KUSTO);
        const before = Date.now();
        const clock = await query("print CloudUtc=now()");
        const after = Date.now();
        const cloud = Date.parse(clock[0]?.CloudUtc);
        if (!Number.isFinite(cloud)) throw new Error("Invalid Eventhouse clock.");
        offset = cloud - (before + after) / 2;
        roundTrip = after - before;
        calibratedAt = after;
      }
      const rows = sourceRows.map(value => {
        const row = { ...value as Json };
        if (table !== "RetailCatalog") {
          const timestamp = Date.parse(row.timestamp);
          if (!Number.isFinite(timestamp)) throw new Error("Invalid source timestamp.");
          if (table === "RetailEvents") Object.assign(row, { sourceTimestamp: row.timestamp, clockOffsetMs: offset });
          row.timestamp = new Date(timestamp + offset).toISOString();
        }
        return row;
      });
      const payload = JSON.stringify(rows.map(row => ({ Body: JSON.stringify({ kind: table, payload: row }) })));
      if (Buffer.byteLength(payload) > 900_000) throw new Error("Cloud Retail Eventstream batch too large.");
      const expiry = String(Math.floor(Date.now() / 1000) + 900);
      const signature = createHmac("sha256", fields.SharedAccessKey).update(`${encodeURIComponent(uri.toLowerCase())}\n${expiry}`).digest("base64");
      const sas = `SharedAccessSignature sr=${encodeURIComponent(uri.toLowerCase())}&sig=${encodeURIComponent(signature)}&se=${expiry}&skn=${encodeURIComponent(fields.SharedAccessKeyName)}`;
      const response = await http(`${uri}/messages`, { method: "POST", headers: {
        Authorization: sas, "Content-Type": "application/vnd.microsoft.servicebus.json" }, body: payload });
      if (response.status !== 201) throw new Error(`Retail Eventstream rejected publication (HTTP ${response.status}); outbox retained.`);
      let verification = null;
      if (table === "RetailEvents" && Date.now() - verifiedAt > 10_000) {
        const runId = rows.at(-1)!.runId;
        if (typeof runId !== "string" || !uuid.test(runId)) throw new Error("Invalid source run ID.");
        const proof = (await query(`set query_results_cache_max_age=time(0s);
RetailEvents | where Timestamp > ago(1d) and RunId == '${runId}'
| summarize arg_max(Timestamp, SourceTimestamp), LastIngestionUtc=max(ingestion_time()), Rows=count_distinct(EventId)
| project LastEventUtc=Timestamp, LastSourceUtc=SourceTimestamp, LastIngestionUtc, Rows, CloudUtc=now()`))[0];
        if (proof?.Rows > 0) {
          if (!["LastEventUtc", "LastSourceUtc", "LastIngestionUtc", "CloudUtc"].every(key => typeof proof[key] === "string" && Number.isFinite(Date.parse(proof[key])))) {
            throw new Error("Invalid cloud ingestion verification.");
          }
          verification = { LastEventUtc: proof.LastEventUtc as string, LastSourceUtc: proof.LastSourceUtc as string,
            LastIngestionUtc: proof.LastIngestionUtc as string, CloudUtc: proof.CloudUtc as string, Rows: proof.Rows as number };
        }
        verifiedAt = Date.now();
      }
      return { clockOffsetMs: offset, clockRoundTripMs: roundTrip, verification };
    },
    close() { lifecycle.abort(); tokens.clear(); },
  };
}
