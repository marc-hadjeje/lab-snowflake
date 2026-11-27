import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, relative, extname, isAbsolute } from "node:path";
import { RetailSimulator, scenarios, stores, products, type RetailEvent, type Scenario } from "./simulation.ts";
import { entraSender, RetailPublisher } from "./publisher.ts";
import { SourceControl, type RawRow } from "./source-control.ts";
import { authorized, configuration, isPublicPresentationRequest } from "./cloud-config.ts";
import { cloudSender } from "./cloud-sender.ts";
import { CloudState } from "./cloud-state.ts";
import { CloudFilePublisher } from "./cloud-file-publisher.ts";

const config = configuration();
const { port, host } = config;
const dist = resolve(import.meta.dirname, "frontend", "dist");
const deploymentPath = resolve(import.meta.dirname, "deployment.public.json");
let deployment = JSON.parse(await readFile(deploymentPath, "utf8"));
let deploymentError: string | null = null;
const deploymentTimer = setInterval(() => {
  void readFile(deploymentPath, "utf8").then(text => {
    const updated = JSON.parse(text);
    if (updated.tenantId !== deployment.tenantId || updated.workspaceId !== deployment.workspaceId ||
        updated.workspaceName !== "wks_retail_live" || updated.syntheticDataOnly !== true) {
      throw new Error("Retail deployment identity changed; refusing the new manifest.");
    }
    deployment = updated;
    deploymentError = null;
  }).catch(error => {
    deploymentError = error instanceof Error ? error.message : "Retail deployment manifest reload failed.";
    console.error(JSON.stringify({ event: "retail_manifest_reload_failed", error: deploymentError }));
  });
}, 5000);
const simulator = new RetailSimulator();
const source = new SourceControl();
const control = config.cloud ? new CloudState(resolve(config.dataDir, "control.json")) : null;
const intent = control?.read();
if (intent && intent.scenario !== "normal") simulator.setScenario(intent.scenario);
const sender = config.cloud ? cloudSender(deployment) : entraSender();
const publisher = config.cloud ? new CloudFilePublisher(resolve(config.dataDir, "outbox-files"), sender.send, Date.now,
  () => control?.ownsLease() ?? false)
  : new RetailPublisher(resolve(config.dataDir, "retail-outbox.sqlite"), sender.send);
let desiredRunning = intent?.running ?? false;
let cloudLeaseAcquired = false;
function canWork() {
  const owns = !control || control.ownsLease();
  if (publisher instanceof CloudFilePublisher && owns && !cloudLeaseAcquired) {
    publisher.synchronize();
    cloudLeaseAcquired = true;
  }
  if (!owns) cloudLeaseAcquired = false;
  return owns;
}
function persistIntent() { control?.save(desiredRunning, simulator.snapshot().scenario); }
function enqueue(table: "RetailEvents" | "RetailCatalog" | "RetailStock", id: string, record: unknown) {
  publisher.enqueue(table, id, record);
  source.record(table, record);
}
type SourceBatch = { table: "RetailEvents" | "RetailCatalog" | "RetailStock"; eventId: string; value: unknown }[];
let tickBatch: SourceBatch | null = null;
function enqueueBatch(rows: SourceBatch) {
  publisher.enqueueBatch(rows);
  for (const row of rows) source.record(row.table, row.value);
}
function publishCatalog() {
  enqueueBatch(products.map(product => ({ table: "RetailCatalog", eventId: `${simulator.runId}:catalog:${product.sku}`, value: product })));
}
simulator.events.on("event", (event: RetailEvent) => {
  const value = { ...event, runId: simulator.runId };
  if (tickBatch) tickBatch.push({ table: "RetailEvents", eventId: event.eventId, value });
  else enqueue("RetailEvents", event.eventId, value);
});
let sourceStarted = false;
function publishStock() {
  if (!canWork() || !source.isRunning() || !publisher.canProduce()) return;
  const timestamp = new Date().toISOString();
  const scenario = simulator.snapshot().scenario;
  const rows: SourceBatch = [];
  for (const storeId of [...stores.map(store => store.id), "WEB"]) {
    for (const product of products) rows.push({ table: "RetailStock", eventId: `${simulator.runId}:${timestamp}:${storeId}:${product.sku}`,
      value: { timestamp, storeId, sku: product.sku, availableQuantity: simulator.availableStock(storeId, product.sku), scenario } });
  }
  enqueueBatch(rows);
}
const publicationTimer = setInterval(() => { if (canWork()) void publisher.flush(); }, 500);
const stockTimer = setInterval(publishStock, 5000);
const clients = new Set<ServerResponse>();
source.events.on("row", (row: RawRow) => {
  for (const client of clients) {
    if (client.destroyed || client.writableLength > 262_144) {
      clients.delete(client);
      client.end();
    } else client.write(`event: raw\ndata: ${JSON.stringify(row)}\n\n`);
  }
});
const origins = new Set([`http://${host}:${port}`, `http://localhost:${port}`, `http://${host}:5191`, "http://localhost:5191"]);
if (config.cloud) { origins.clear(); origins.add(config.origin!); }

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new HttpError(415, "JSON required.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += Buffer.byteLength(chunk);
    if (size > 16_384) throw new HttpError(413, "Request body too large.");
    chunks.push(Buffer.from(chunk));
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new HttpError(400, "Invalid JSON."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HttpError(400, "JSON object required.");
  return parsed as Record<string, unknown>;
}

function state() {
  const ingestion = publisher.status();
  return { ...simulator.snapshot(), deployment: config.cloud ? { ...deployment, queryAuthentication: "ManagedIdentity" } : deployment,
    deploymentError, sourceControl: { ...source.snapshot(),
    hosting: config.cloud ? "AzureAppService" : "local", desiredRunning,
    persistence: config.cloud ? "atomic_file_outbox_and_operator_intent; inventory_and_counters_reset_per_run" : "local" },
    fabricIngestion: { ...ingestion, authentication: config.cloud ? "ManagedIdentityQueryAndEventstreamSourceSAS" : deployment.ingestionAuthentication, path: deployment.ingestionPath },
    integrations: { localSource: !source.isRunning() ? "paused" : publisher.canProduce() ? "running" : "paused_backpressure",
      fabric: ingestion.status, dataAgent: "not_connected", foundryAgent: "not_connected" } };
}

const timer = setInterval(() => {
  const active = canWork();
  if (config.cloud) {
    source.setRunning(active && desiredRunning);
    if (source.isRunning() && !sourceStarted) {
      publishCatalog();
      sourceStarted = true;
      publishStock();
    }
  }
  if (active && source.isRunning() && publisher.canProduce()) {
    tickBatch = [];
    try { simulator.tick(); enqueueBatch(tickBatch); }
    finally { tickBatch = null; }
  }
  const snapshot = `event: state\ndata: ${JSON.stringify(state())}\n\n`;
  for (const client of clients) {
    if (client.destroyed || client.writableLength > 262_144) {
      clients.delete(client);
      client.end();
    } else {
      client.write(snapshot);
    }
  }
}, 400);

const server = createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  const pathname = new URL(request.url ?? "/", `http://${host}:${port}`).pathname;
  try {
    if (!isPublicPresentationRequest(request.method, pathname) && !authorized(request.headers, config)) {
      throw new HttpError(403, "Approved Microsoft Entra identity required.");
    }
    if (request.method === "GET" && pathname === "/api/state") return json(response, 200, state());
    if (request.method === "GET" && pathname === "/api/raw") return json(response, 200, { rows: source.recent() });
    if (request.method === "GET" && pathname === "/api/events") {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store",
        "Connection": "keep-alive", "X-Accel-Buffering": "no",
      });
      response.write(`event: state\ndata: ${JSON.stringify(state())}\n\n`);
      response.write(`event: rawSnapshot\ndata: ${JSON.stringify(source.recent())}\n\n`);
      clients.add(response);
      request.on("close", () => clients.delete(response));
      return;
    }
    if (request.method === "POST") {
      if ((config.cloud && !request.headers.origin) || (request.headers.origin && !origins.has(request.headers.origin))) throw new HttpError(403, "Untrusted origin.");
      if (!canWork()) throw new HttpError(503, "Another simulator process holds the source lease.");
      const input = await body(request);
      if (pathname === "/api/simulator") {
        if (typeof input.running !== "boolean") throw new HttpError(400, "A boolean running value is required.");
        if (input.running && !publisher.canProduce()) throw new HttpError(503, "Outbox full; restore ingestion before resuming.");
        desiredRunning = input.running;
        persistIntent();
        source.setRunning(input.running);
        if (input.running && !sourceStarted) {
          publishCatalog();
          sourceStarted = true;
          publishStock();
        }
        return json(response, 200, state());
      }
      if (!publisher.canProduce()) throw new HttpError(503, "Envoi Fabric en attente : source suspendue pour ne perdre aucun événement. Consulter l'état d'ingestion.");
      if (pathname === "/api/scenario") {
        if (typeof input.scenario !== "string" || !scenarios.includes(input.scenario as Scenario)) {
          throw new HttpError(400, "Unknown scenario.");
        }
        simulator.setScenario(input.scenario as Scenario);
        persistIntent();
        return json(response, 200, state());
      }
      if (pathname === "/api/proposals/restore-checkout") {
        return json(response, 200, { ...simulator.proposeCheckoutRestoration(),
          source: "deterministic_simulator_rule", requiresHumanApproval: true });
      }
      if (pathname === "/api/approve") {
        if (typeof input.token !== "string") throw new HttpError(400, "Approval token required.");
        simulator.approve(input.token);
        persistIntent();
        return json(response, 200, state());
      }
      if (pathname === "/api/agent") {
        throw new HttpError(503, "Agent Fabric/Foundry non connecte. Aucune reponse simulee ne sera presentee comme une reponse d'agent.");
      }
      throw new HttpError(404, "Unknown API route.");
    }
    if (pathname.startsWith("/api/")) throw new HttpError(404, "Unknown API route.");
    if (request.method !== "GET" && request.method !== "HEAD") throw new HttpError(405, "Method not allowed.");
    const file = resolve(dist, `.${decodeURIComponent(pathname === "/" ? "/index.html" : pathname)}`);
    const rel = relative(dist, file);
    if (rel.startsWith("..") || isAbsolute(rel)) throw new HttpError(403, "Invalid asset path.");
    const types: Record<string, string> = {
      ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
    };
    let data: Buffer;
    try { data = await readFile(file); }
    catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        throw new HttpError(404, "Frontend absent ou ressource inconnue. Construire frontend avant la presentation.");
      }
      throw error;
    }
    response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Unexpected retail server error.";
    console.error(JSON.stringify({ event: "request_failed", method: request.method, pathname, status, message }));
    if (!response.headersSent && !response.destroyed) json(response, status, { error: message });
    else response.end();
  }
});
server.requestTimeout = 10_000;
server.headersTimeout = 5_000;
server.listen(port, host, () => console.log(JSON.stringify({ event: "retail_source_ready", port, hosting: config.cloud ? "azure" : "local",
  runId: simulator.runId, desiredRunning, syntheticDataOnly: true })));
server.on("error", error => {
  console.error(error);
  clearInterval(timer); clearInterval(publicationTimer); clearInterval(stockTimer); clearInterval(deploymentTimer);
  sender.close();
  void publisher.close().catch(error => console.error(error));
  process.exitCode = 1;
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    clearInterval(timer);
    clearInterval(publicationTimer);
    clearInterval(stockTimer);
    clearInterval(deploymentTimer);
    sender.close();
    void publisher.close().then(() => control?.close()).catch(error => { console.error(error); process.exitCode = 1; });
    for (const client of clients) client.end();
    server.close();
  });
}
