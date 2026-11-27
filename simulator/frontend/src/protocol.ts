import { z } from "zod";

const cents = z.number().int().nonnegative();
const line = z.object({
  sku: z.string(), quantity: z.number().int().positive(), unitGrossCents: cents, grossCents: cents,
  netCents: cents, taxCents: cents, discountCents: cents,
});
const event = z.object({
  eventId: z.string(), timestamp: z.string(), eventType: z.string(), channel: z.enum(["Store", "Web"]),
  storeId: z.string(), cartId: z.string().nullable(), receiptId: z.string().nullable(),
  grossCents: cents, netCents: cents, taxCents: cents, discountCents: cents,
  lineItems: z.array(line), reason: z.string().nullable(),
});
export const liveSchema = z.object({
  emittedAt: z.string(), runId: z.string(),
  sourceControl: z.object({ running: z.boolean(), generatedRows: cents, hosting: z.enum(["AzureAppService", "local"]).optional() }),
  deployment: z.object({ dashboardUrl: z.string().url().nullable(), directQueryReportUrl: z.string().url().nullable(),
    importReportUrl: z.string().url().nullable(), dataAgentUrl: z.string().url().nullable(),
    eventstreamUrl: z.string().url().optional(), ingestionPath: z.string() }),
  deploymentError: z.string().nullable(),
  fabricIngestion: z.object({ status: z.enum(["connecting", "connected", "error"]), pendingRows: cents,
    submittedRows: cents, sourcePaused: z.boolean(), lastError: z.string().nullable(),
    clockOffsetMs: z.number().nullable(), clockRoundTripMs: z.number().nullable(),
    lastCloudVerification: z.object({ LastEventUtc: z.string(), LastSourceUtc: z.string(),
      LastIngestionUtc: z.string(), CloudUtc: z.string(), Rows: cents }).nullable() }),
  scenario: z.enum(["normal", "traffic_spike", "promotion", "stockout", "checkout_failure", "lille_campaign"]),
  metrics: z.object({
    revenueCents: cents, orders: cents, averageBasketCents: cents, storeRevenueCents: cents,
    webRevenueCents: cents, activeCarts: cents, abandonedCarts: cents, paymentFailures: cents,
    conversionPercent: z.number().min(0).max(100).nullable(),
    paymentFailurePercent: z.number().min(0).max(100).nullable(), eventsPerSecond: z.number().nonnegative(),
  }),
  receipts: z.array(event), events: z.array(event),
  productSales: z.array(z.object({
    sku: z.string(), quantity: cents, orders: cents, revenueCents: cents, discountCents: cents,
    storeRevenueCents: cents, webRevenueCents: cents,
    byStore: z.array(z.object({ storeId: z.string(), quantity: cents, orders: cents, revenueCents: cents, discountCents: cents })),
  })),
  carts: z.array(z.object({ id: z.string(), status: z.string(), valueCents: cents,
    lines: z.array(z.object({ name: z.string(), quantity: z.number().int().positive() })) })),
  stores: z.array(z.object({ id: z.string(), name: z.string(), orders: cents, revenueCents: cents,
    latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })),
  catalog: z.array(z.object({ sku: z.string(), name: z.string(), category: z.string(), unitGrossCents: cents, webStock: cents })),
});
export type LiveState = z.infer<typeof liveSchema>;
export type Scenario = LiveState["scenario"];
export const proposalSchema = z.object({ token: z.string(), action: z.literal("restore_checkout"),
  version: z.number().int(), expiresUtc: z.string(), source: z.literal("deterministic_simulator_rule"),
  requiresHumanApproval: z.literal(true) });
export type Proposal = z.infer<typeof proposalSchema>;
export const rawRowSchema = z.object({
  sequence: z.number().int().positive(), table: z.enum(["RetailEvents", "RetailCatalog", "RetailStock"]),
  queuedAtUtc: z.string(), record: z.record(z.string(), z.unknown()),
});
export type RawRow = z.infer<typeof rawRowSchema>;
