import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

export type Scenario = "normal" | "traffic_spike" | "promotion" | "stockout" | "checkout_failure" | "lille_campaign";
export type Channel = "Store" | "Web";
export type Product = { sku: string; name: string; category: string; unitGrossCents: number; taxBasisPoints: number };
export type QuoteLine = { sku: string; quantity: number; unitGrossCents: number; taxBasisPoints: number; discountBasisPoints: number };
export type SaleLine = QuoteLine & { listGrossCents: number; discountCents: number; grossCents: number; taxCents: number; netCents: number };
export type Cart = { id: string; createdAtMs: number; status: "active" | "checkout" | "completed" | "abandoned"; lines: QuoteLine[] };
export type RetailEvent = {
  eventId: string; timestamp: string; eventType: string; channel: Channel; storeId: string;
  cartId: string | null; receiptId: string | null; currency: "EUR"; scenario: Scenario;
  scenarioVersion: number; grossCents: number; netCents: number; taxCents: number;
  discountCents: number; cartValueCents: number; lineItems: SaleLine[]; reason: string | null;
};

export const products: readonly Product[] = [
  { sku: "SKU001", name: "Casque audio", category: "Audio", unitGrossCents: 5990, taxBasisPoints: 2000 },
  { sku: "SKU002", name: "Lampe de bureau", category: "Maison", unitGrossCents: 3490, taxBasisPoints: 2000 },
  { sku: "SKU003", name: "T-shirt coton", category: "Mode", unitGrossCents: 1990, taxBasisPoints: 2000 },
  { sku: "SKU004", name: "Sac week-end", category: "Mode", unitGrossCents: 6990, taxBasisPoints: 2000 },
  { sku: "SKU005", name: "Bougie parfumee", category: "Maison", unitGrossCents: 1590, taxBasisPoints: 2000 },
  { sku: "SKU006", name: "Gourde isotherme", category: "Accessoires", unitGrossCents: 2490, taxBasisPoints: 2000 },
];
export const stores = [
  { id: "PAR", name: "Paris Centre", latitude: 48.8566, longitude: 2.3522 },
  { id: "LYO", name: "Lyon Confluence", latitude: 45.7640, longitude: 4.8357 },
  { id: "LIL", name: "Lille Centre", latitude: 50.6292, longitude: 3.0573 },
] as const;
export const scenarios: readonly Scenario[] = ["normal", "traffic_spike", "promotion", "stockout", "checkout_failure", "lille_campaign"];
const stockTarget = 10_000;
const stockReorderPoint = 100;

export function calculateLine(line: QuoteLine): SaleLine {
  const { quantity, unitGrossCents, taxBasisPoints, discountBasisPoints } = line;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99 ||
      !Number.isSafeInteger(unitGrossCents) || unitGrossCents < 0 || unitGrossCents > 1_000_000 ||
      !Number.isSafeInteger(taxBasisPoints) || taxBasisPoints < 0 || taxBasisPoints > 10_000 ||
      !Number.isSafeInteger(discountBasisPoints) || discountBasisPoints < 0 || discountBasisPoints > 10_000) {
    throw new RangeError("Invalid quantity, price, tax or discount.");
  }
  const listGrossCents = quantity * unitGrossCents;
  const discountCents = Math.round(listGrossCents * discountBasisPoints / 10_000);
  const grossCents = listGrossCents - discountCents;
  const taxCents = Math.round(grossCents * taxBasisPoints / (10_000 + taxBasisPoints));
  return { ...line, listGrossCents, discountCents, grossCents, taxCents, netCents: grossCents - taxCents };
}

export class RetailSimulator {
  readonly runId = randomUUID();
  readonly events = new EventEmitter();
  readonly startedAtMs: number;
  private readonly random: () => number;
  private readonly clock: () => number;
  private readonly history: RetailEvent[] = [];
  private readonly carts = new Map<string, Cart>();
  private readonly inventory = new Map<string, number>();
  private sequence = 0;
  private scenario: Scenario = "normal";
  private scenarioVersion = 0;
  private readonly approvals = new Map<string, { version: number; action: "restore_checkout"; expiresMs: number }>();

  constructor(options: { random?: () => number; clock?: () => number } = {}) {
    this.random = options.random ?? Math.random;
    this.clock = options.clock ?? Date.now;
    this.startedAtMs = this.clock();
    for (const storeId of [...stores.map(s => s.id), "WEB"]) {
      for (const product of products) this.inventory.set(`${storeId}:${product.sku}`, stockTarget);
    }
  }

  private emit(fields: Partial<RetailEvent> & Pick<RetailEvent, "eventType" | "channel" | "storeId">): RetailEvent {
    const event: RetailEvent = {
      eventId: randomUUID(), timestamp: new Date(this.clock()).toISOString(),
      cartId: null, receiptId: null, currency: "EUR",
      scenario: this.scenario, scenarioVersion: this.scenarioVersion, grossCents: 0, netCents: 0,
      taxCents: 0, discountCents: 0, cartValueCents: 0, lineItems: [], reason: null, ...fields,
    };
    this.history.push(event);
    if (this.history.length > 20_000) this.history.splice(0, this.history.length - 20_000);
    this.events.emit("event", event);
    return event;
  }

  availableStock(storeId: string, sku: string): number {
    if (!this.inventory.has(`${storeId}:${sku}`)) throw new Error("Unknown store or product.");
    if (this.scenario === "stockout" && storeId === "WEB" && sku === "SKU001") return 0;
    return this.inventory.get(`${storeId}:${sku}`)!;
  }

  setScenario(scenario: Scenario): void {
    if (!scenarios.includes(scenario)) throw new Error("Unknown scenario.");
    this.scenario = scenario;
    this.scenarioVersion++;
    this.approvals.clear();
    this.emit({ eventType: "ScenarioChanged", channel: "Web", storeId: "WEB", reason: scenario === "lille_campaign"
      ? "Synthetic lab rule: national 10% promotion; generated LIL demand for SKU001 and SKU004 reduced by 80%. No stock or payment incident."
      : "Presenter control" });
  }

  quote(sku: string, quantity = 1): QuoteLine {
    const product = products.find(p => p.sku === sku);
    if (!product) throw new Error("Unknown product.");
    const line = { sku, quantity, unitGrossCents: product.unitGrossCents, taxBasisPoints: product.taxBasisPoints,
      discountBasisPoints: this.scenario === "promotion" || this.scenario === "lille_campaign" ? 1000 : 0 };
    calculateLine(line);
    return line;
  }

  openCart(lines: QuoteLine[]): string {
    if (!lines.length) throw new Error("An initial cart must contain a line.");
    const cart: Cart = { id: randomUUID(), createdAtMs: this.clock(), status: "active",
      lines: lines.map(line => {
        calculateLine(line);
        if (!products.some(p => p.sku === line.sku)) throw new Error("Unknown product.");
        return { ...line };
      }) };
    this.carts.set(cart.id, cart);
    this.emit({ eventType: "CartOpened", channel: "Web", storeId: "WEB", cartId: cart.id });
    this.emitCartLines(cart, "ItemAdded");
    return cart.id;
  }

  private emitCartLines(cart: Cart, eventType: string): void {
    const lineItems = cart.lines.map(calculateLine);
    this.emit({ eventType, channel: "Web", storeId: "WEB", cartId: cart.id, lineItems,
      cartValueCents: lineItems.reduce((sum, line) => sum + line.grossCents, 0) });
  }

  private requireCart(id: string): Cart {
    const cart = this.carts.get(id);
    if (!cart || (cart.status !== "active" && cart.status !== "checkout")) {
      throw new Error("Cart is absent or already finalized.");
    }
    return cart;
  }

  private receipt(channel: Channel, storeId: string, quotes: QuoteLine[], cartId: string | null): RetailEvent {
    if (!quotes.length) throw new Error("A receipt must contain a line.");
    const lineItems = quotes.map(calculateLine);
    const quantities = new Map<string, number>();
    for (const line of lineItems) quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + line.quantity);
    for (const [sku, quantity] of quantities) {
      if (this.availableStock(storeId, sku) < quantity) throw new Error("Insufficient stock.");
    }
    for (const [sku, quantity] of quantities) {
      const key = `${storeId}:${sku}`;
      this.inventory.set(key, this.inventory.get(key)! - quantity);
    }
    this.sequence++;
    return this.emit({
      eventType: "SaleCompleted", channel, storeId, cartId,
      receiptId: `${storeId}-${this.runId.slice(0, 8)}-${String(this.sequence).padStart(6, "0")}`,
      lineItems, grossCents: lineItems.reduce((sum, line) => sum + line.grossCents, 0),
      netCents: lineItems.reduce((sum, line) => sum + line.netCents, 0),
      taxCents: lineItems.reduce((sum, line) => sum + line.taxCents, 0),
      discountCents: lineItems.reduce((sum, line) => sum + line.discountCents, 0),
    });
  }

  sellInStore(storeId: string, lines: QuoteLine[]): RetailEvent {
    if (!stores.some(store => store.id === storeId)) throw new Error("Unknown store.");
    return this.receipt("Store", storeId, lines, null);
  }

  checkout(id: string): RetailEvent {
    const cart = this.requireCart(id);
    const sale = this.receipt("Web", "WEB", cart.lines, id);
    cart.status = "completed";
    return sale;
  }

  abandon(id: string, reason: string): void {
    const cart = this.requireCart(id);
    cart.status = "abandoned";
    this.emit({ eventType: "CartAbandoned", channel: "Web", storeId: "WEB", cartId: id, reason });
  }

  tick(intervalMs = 400): void {
    for (const storeId of [...stores.map(store => store.id), "WEB"]) {
      for (const { sku } of products) {
        if (this.scenario === "stockout" && storeId === "WEB" && sku === "SKU001") continue;
        const key = `${storeId}:${sku}`;
        const quantity = this.inventory.get(key)!;
        if (quantity >= stockReorderPoint) continue;
        this.inventory.set(key, stockTarget);
        this.emit({
          eventType: "StockReplenished", channel: storeId === "WEB" ? "Web" : "Store", storeId,
          reason: `Synthetic replenishment: ${sku}, +${stockTarget - quantity} units (stock ${stockTarget})`,
        });
      }
    }
    const seconds = (this.clock() - this.startedAtMs) / 1000;
    const wave = 1 + 0.45 * Math.sin(seconds * Math.PI / 10);
    const multiplier = this.scenario === "traffic_spike" ? 3
      : this.scenario === "promotion" || this.scenario === "lille_campaign" ? 1.7 : 1;
    if (this.random() < 1 - Math.exp(-2.8 * wave * multiplier * intervalMs / 1000)) {
      const store = stores[Math.floor(this.random() * stores.length)]!;
      const lines = this.randomLines().filter(line => this.scenario !== "lille_campaign" || store.id !== "LIL" ||
        !["SKU001", "SKU004"].includes(line.sku) || this.random() >= 0.8);
      const quantities = new Map<string, number>();
      for (const line of lines) quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + line.quantity);
      if (lines.length && [...quantities].every(([sku, quantity]) => this.availableStock(store.id, sku) >= quantity)) {
        this.sellInStore(store.id, lines);
      }
    }
    if (this.random() < 1 - Math.exp(-2.2 * wave * multiplier * intervalMs / 1000)) {
      this.openCart(this.randomLines());
    }
    for (const cart of this.carts.values()) {
      if (cart.status === "completed" || cart.status === "abandoned") {
        if (this.clock() - cart.createdAtMs > 120_000) this.carts.delete(cart.id);
        continue;
      }
      if (this.clock() - cart.createdAtMs < 3500 || this.random() > 0.24) continue;
      if (cart.status === "active" && cart.lines.length > 1 && this.random() < 0.12) {
        cart.lines.pop();
        this.emitCartLines(cart, "ItemRemoved");
        continue;
      }
      if (cart.status === "active") {
        cart.status = "checkout";
        this.emit({ eventType: "CheckoutStarted", channel: "Web", storeId: "WEB", cartId: cart.id });
        continue;
      }
      const quantities = new Map<string, number>();
      for (const line of cart.lines) quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + line.quantity);
      if ([...quantities].some(([sku, quantity]) => this.availableStock("WEB", sku) < quantity)) {
        this.abandon(cart.id, "stockout");
      } else if (this.random() < (this.scenario === "checkout_failure" ? 0.78 : 0.015)) {
        this.emit({ eventType: "PaymentFailed", channel: "Web", storeId: "WEB", cartId: cart.id, reason: "Synthetic payment rejection" });
        this.abandon(cart.id, "payment_failed");
      } else if (this.random() < 0.16) {
        this.abandon(cart.id, "customer_exit");
      } else {
        this.checkout(cart.id);
      }
    }
  }

  private randomLines(): QuoteLine[] {
    return Array.from({ length: 1 + Math.floor(this.random() * 4) }, () => {
      const product = this.scenario === "stockout" && this.random() < 0.65
        ? products[0]! : products[Math.floor(this.random() * products.length)]!;
      return this.quote(product.sku, 1 + Math.floor(this.random() * 2));
    });
  }

  proposeCheckoutRestoration(): { token: string; action: "restore_checkout"; version: number; expiresUtc: string } {
    if (this.scenario !== "checkout_failure") throw new Error("Checkout restoration is not applicable.");
    const token = randomUUID();
    const expiresMs = this.clock() + 120_000;
    this.approvals.set(token, { version: this.scenarioVersion, action: "restore_checkout", expiresMs });
    return { token, action: "restore_checkout", version: this.scenarioVersion, expiresUtc: new Date(expiresMs).toISOString() };
  }

  approve(token: string): void {
    const proposal = this.approvals.get(token);
    if (!proposal || proposal.version !== this.scenarioVersion || proposal.expiresMs <= this.clock() ||
        this.scenario !== "checkout_failure") throw new Error("Approval is absent, expired, used or stale.");
    this.setScenario("normal");
    this.emit({ eventType: "ActionApproved", channel: "Web", storeId: "WEB", reason: "Human approved synthetic checkout restoration" });
  }

  snapshot() {
    const now = this.clock();
    const recent = this.history.filter(event => Date.parse(event.timestamp) > now - 60_000);
    const sales = recent.filter(event => event.eventType === "SaleCompleted");
    const webSales = sales.filter(event => event.channel === "Web");
    const abandoned = recent.filter(event => event.eventType === "CartAbandoned");
    const failed = recent.filter(event => event.eventType === "PaymentFailed");
    const finalized = webSales.length + abandoned.length;
    const revenue = sales.reduce((sum, sale) => sum + sale.grossCents, 0);
    const activeCarts = [...this.carts.values()].filter(cart => cart.status === "active" || cart.status === "checkout");
    const productSales = products.map(product => ({
      sku: product.sku, quantity: 0, orders: 0, revenueCents: 0, discountCents: 0,
      storeRevenueCents: 0, webRevenueCents: 0,
      byStore: [...stores.map(store => store.id), "WEB"].map(storeId => ({
        storeId, quantity: 0, orders: 0, revenueCents: 0, discountCents: 0,
      })),
    }));
    const salesBySku = new Map(productSales.map(product => [product.sku, product]));
    for (const sale of sales) {
      const orderedSkus = new Set<string>();
      for (const line of sale.lineItems) {
        const product = salesBySku.get(line.sku);
        if (!product) throw new Error("Sale contains an unknown product.");
        const location = product.byStore.find(store => store.storeId === sale.storeId);
        if (!location) throw new Error("Sale contains an unknown location.");
        location.quantity += line.quantity;
        location.revenueCents += line.grossCents;
        location.discountCents += line.discountCents;
        orderedSkus.add(line.sku);
      }
      for (const sku of orderedSkus) salesBySku.get(sku)!.byStore.find(store => store.storeId === sale.storeId)!.orders++;
    }
    for (const product of productSales) {
      for (const location of product.byStore) {
        product.quantity += location.quantity;
        product.orders += location.orders;
        product.revenueCents += location.revenueCents;
        product.discountCents += location.discountCents;
        if (location.storeId === "WEB") product.webRevenueCents += location.revenueCents;
        else product.storeRevenueCents += location.revenueCents;
      }
    }
    return {
      emittedAt: new Date(now).toISOString(), runId: this.runId, scenario: this.scenario,
      scenarioVersion: this.scenarioVersion, syntheticDataOnly: true, currency: "EUR" as const, windowSeconds: 60,
      metrics: {
        revenueCents: revenue, orders: sales.length, averageBasketCents: sales.length ? Math.round(revenue / sales.length) : 0,
        storeRevenueCents: sales.filter(event => event.channel === "Store").reduce((sum, sale) => sum + sale.grossCents, 0),
        webRevenueCents: webSales.reduce((sum, sale) => sum + sale.grossCents, 0),
        activeCarts: activeCarts.length, abandonedCarts: abandoned.length, paymentFailures: failed.length,
        conversionPercent: finalized ? 100 * webSales.length / finalized : null,
        paymentFailurePercent: failed.length + webSales.length ? 100 * failed.length / (failed.length + webSales.length) : null,
        eventsPerSecond: recent.length / Math.max(1, Math.min(60, (now - this.startedAtMs) / 1000)),
      },
      receipts: this.history.filter(event => event.eventType === "SaleCompleted").slice(-14).reverse(),
      productSales,
      carts: activeCarts.slice(-12).map(cart => ({
        id: cart.id, status: cart.status, createdUtc: new Date(cart.createdAtMs).toISOString(),
        lines: cart.lines.map(line => ({ ...line, name: products.find(p => p.sku === line.sku)!.name })),
        valueCents: cart.lines.map(calculateLine).reduce((sum, line) => sum + line.grossCents, 0),
      })),
      stores: stores.map(store => ({ ...store,
        orders: sales.filter(sale => sale.storeId === store.id).length,
        revenueCents: sales.filter(sale => sale.storeId === store.id).reduce((sum, sale) => sum + sale.grossCents, 0),
      })),
      catalog: products.map(product => ({ ...product, webStock: this.availableStock("WEB", product.sku) })),
      events: this.history.slice(-18).reverse(),
    };
  }
}
