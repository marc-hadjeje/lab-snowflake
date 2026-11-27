import test from "node:test";
import assert from "node:assert/strict";
import { RetailSimulator, calculateLine } from "../simulation.ts";

test("receipt lines reconcile cents, rounded tax, discounts and the header", () => {
  const sim = new RetailSimulator();
  sim.setScenario("promotion");
  const sale = sim.sellInStore("PAR", [sim.quote("SKU001", 2), sim.quote("SKU002", 1)]);
  assert.equal(sale.grossCents, sale.netCents + sale.taxCents);
  assert.equal(sale.grossCents, sale.lineItems.reduce((sum, line) => sum + line.grossCents, 0));
  assert.equal(sale.discountCents, 1547);
  assert.equal(calculateLine({ sku: "test", quantity: 1, unitGrossCents: 5, taxBasisPoints: 2000, discountBasisPoints: 0 }).taxCents, 1);
  assert.throws(() => calculateLine({ ...sim.quote("SKU001"), quantity: 0 }), RangeError);
});

test("web checkout produces exactly one correlated sale and no second stock deduction", () => {
  const sim = new RetailSimulator();
  const id = sim.openCart([sim.quote("SKU001", 2)]);
  const sale = sim.checkout(id);
  assert.equal(sale.cartId, id);
  assert.equal(sale.channel, "Web");
  assert.equal(sim.availableStock("WEB", "SKU001"), 9998);
  assert.throws(() => sim.checkout(id), /finalized/);
  assert.equal(sim.snapshot().metrics.orders, 1);
  assert.equal(sim.snapshot().metrics.revenueCents, sale.grossCents);
  assert.equal(sim.availableStock("WEB", "SKU001"), 9998);
});

test("stock validation aggregates repeated SKUs and never partially deducts a failed basket", () => {
  const sim = new RetailSimulator();
  sim.setScenario("stockout");
  const id = sim.openCart([sim.quote("SKU002", 2), sim.quote("SKU001")]);
  assert.throws(() => sim.checkout(id), /Insufficient stock/);
  assert.equal(sim.availableStock("WEB", "SKU002"), 10_000);
  assert.equal(sim.snapshot().metrics.orders, 0);
  const repeated = sim.openCart(Array.from({ length: 102 }, () => sim.quote("SKU003", 99)));
  assert.throws(() => sim.checkout(repeated), /Insufficient stock/);
  assert.equal(sim.availableStock("WEB", "SKU003"), 10_000);
});

test("long-running traffic replenishes depleted web and store stock without inventing sales", () => {
  const sim = new RetailSimulator({ random: () => 0.999 });
  const lines = Array.from({ length: 101 }, () => sim.quote("SKU001", 99));
  sim.checkout(sim.openCart(lines));
  sim.sellInStore("PAR", lines);
  assert.equal(sim.availableStock("WEB", "SKU001"), 1);
  assert.equal(sim.availableStock("PAR", "SKU001"), 1);
  const before = sim.snapshot().metrics;
  const replenishments: string[] = [];
  sim.events.on("event", event => {
    if (event.eventType === "StockReplenished") replenishments.push(event.reason);
  });
  sim.tick();
  assert.equal(sim.availableStock("WEB", "SKU001"), 10_000);
  assert.equal(sim.availableStock("PAR", "SKU001"), 10_000);
  assert.equal(sim.snapshot().metrics.orders, before.orders);
  assert.equal(sim.snapshot().metrics.revenueCents, before.revenueCents);
  assert.equal(sim.snapshot().metrics.paymentFailures, 0);
  assert.equal(replenishments.length, 2);
  assert.ok(replenishments.every(reason => reason.includes("+9999 units")));
  sim.tick();
  assert.equal(replenishments.length, 2);
  sim.checkout(sim.openCart([sim.quote("SKU001", 2)]));
  assert.equal(sim.availableStock("WEB", "SKU001"), 9998);
});

test("replenishment preserves the deliberate web stockout and resumes after scenario restoration", () => {
  const sim = new RetailSimulator({ random: () => 0.999 });
  for (const sku of ["SKU001", "SKU002"]) {
    sim.checkout(sim.openCart(Array.from({ length: 101 }, () => sim.quote(sku, 99))));
  }
  sim.setScenario("stockout");
  sim.tick();
  assert.equal(sim.availableStock("WEB", "SKU001"), 0);
  assert.equal(sim.availableStock("WEB", "SKU002"), 10_000);
  assert.throws(() => sim.checkout(sim.openCart([sim.quote("SKU001")])), /Insufficient stock/);
  sim.setScenario("normal");
  sim.tick();
  assert.equal(sim.availableStock("WEB", "SKU001"), 10_000);
  assert.equal(sim.checkout(sim.openCart([sim.quote("SKU001")])).eventType, "SaleCompleted");
});

test("human approvals are single-use, expire and cannot survive a scenario change", () => {
  let now = 0;
  const sim = new RetailSimulator({ clock: () => now });
  sim.setScenario("checkout_failure");
  const first = sim.proposeCheckoutRestoration();
  sim.approve(first.token);
  assert.equal(sim.snapshot().scenario, "normal");
  assert.throws(() => sim.approve(first.token), /stale/);
  sim.setScenario("checkout_failure");
  const expired = sim.proposeCheckoutRestoration();
  now += 120_000;
  assert.throws(() => sim.approve(expired.token), /expired/);
  const stale = sim.proposeCheckoutRestoration();
  sim.setScenario("stockout");
  assert.throws(() => sim.approve(stale.token), /stale/);
});

test("live synthetic traffic produces coherent receipts and web cart outcomes without fabricated metrics", () => {
  let seed = 42;
  let now = 0;
  const sim = new RetailSimulator({ clock: () => now, random: () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32;
  } });
  for (let tick = 0; tick < 200; tick++) { now += 400; sim.tick(); }
  const snapshot = sim.snapshot();
  assert.ok(snapshot.metrics.orders > 20);
  assert.ok(snapshot.metrics.storeRevenueCents > 0);
  assert.ok(snapshot.metrics.webRevenueCents > 0);
  assert.equal(snapshot.metrics.revenueCents, snapshot.metrics.storeRevenueCents + snapshot.metrics.webRevenueCents);
  assert.ok(snapshot.metrics.conversionPercent! > 0 && snapshot.metrics.conversionPercent! <= 100);
  for (const sale of snapshot.receipts) assert.equal(sale.grossCents, sale.netCents + sale.taxCents);
});

test("product statistics count completed sale lines, distinct orders and actual discounted cents", () => {
  const sim = new RetailSimulator();
  sim.setScenario("promotion");
  const storeSale = sim.sellInStore("PAR", [sim.quote("SKU001", 2), sim.quote("SKU001"), sim.quote("SKU002")]);
  const webSale = sim.checkout(sim.openCart([sim.quote("SKU001", 2)]));
  sim.openCart([sim.quote("SKU001", 9)]);
  sim.abandon(sim.openCart([sim.quote("SKU001", 7)]), "customer_exit");
  const snapshot = sim.snapshot();
  const audio = snapshot.productSales.find(product => product.sku === "SKU001")!;
  assert.equal(audio.quantity, 5);
  assert.equal(audio.orders, 2);
  assert.equal(audio.revenueCents, 26955);
  assert.equal(audio.discountCents, 2995);
  assert.equal(audio.storeRevenueCents, 16173);
  assert.equal(audio.webRevenueCents, webSale.grossCents);
  assert.deepEqual(audio.byStore.find(store => store.storeId === "PAR"),
    { storeId: "PAR", quantity: 3, orders: 1, revenueCents: 16173, discountCents: 1797 });
  assert.deepEqual(audio.byStore.find(store => store.storeId === "WEB"),
    { storeId: "WEB", quantity: 2, orders: 1, revenueCents: 10782, discountCents: 1198 });
  assert.equal(audio.byStore.find(store => store.storeId === "LYO")!.orders, 0);
  assert.equal(snapshot.productSales.reduce((sum, product) => sum + product.revenueCents, 0), storeSale.grossCents + webSale.grossCents);
  assert.ok(snapshot.productSales.every(product => product.revenueCents === product.storeRevenueCents + product.webRevenueCents));
  assert.equal(snapshot.productSales.find(product => product.sku === "SKU006")!.quantity, 0);
});

test("product statistics use the entire 60-second window, not the latest displayed receipts", () => {
  let now = 0;
  const sim = new RetailSimulator({ clock: () => now });
  for (let index = 0; index < 20; index++) sim.sellInStore("PAR", [sim.quote("SKU003")]);
  now = 59_999;
  let snapshot = sim.snapshot();
  assert.equal(snapshot.receipts.length, 14);
  assert.equal(snapshot.productSales.find(product => product.sku === "SKU003")!.orders, 20);
  now = 60_000;
  snapshot = sim.snapshot();
  assert.equal(snapshot.productSales.find(product => product.sku === "SKU003")!.revenueCents, 0);
  assert.equal(snapshot.productSales.find(product => product.sku === "SKU003")!.quantity, 0);
  assert.equal(snapshot.metrics.orders, 0);
  assert.ok(snapshot.productSales.every(product => product.byStore.every(store => store.orders === 0)));
});

test("map locations reconcile with product revenue and quantities for each store", () => {
  const sim = new RetailSimulator();
  sim.sellInStore("PAR", [sim.quote("SKU003", 2)]);
  sim.sellInStore("LYO", [sim.quote("SKU003"), sim.quote("SKU006", 3)]);
  sim.sellInStore("LIL", [sim.quote("SKU004", 2)]);
  sim.checkout(sim.openCart([sim.quote("SKU001")]));
  const snapshot = sim.snapshot();
  for (const store of snapshot.stores) {
    const productRevenue = snapshot.productSales.reduce((sum, product) =>
      sum + product.byStore.find(location => location.storeId === store.id)!.revenueCents, 0);
    assert.equal(productRevenue, store.revenueCents);
    assert.ok(store.latitude > 41 && store.latitude < 52);
    assert.ok(store.longitude > -6 && store.longitude < 10);
  }
  assert.equal(snapshot.productSales.find(product => product.sku === "SKU003")!.quantity, 3);
  assert.equal(snapshot.productSales.find(product => product.sku === "SKU003")!.orders, 2);
});

test("Lille campaign applies the national discount and keeps the existing promotion independent", () => {
  const sim = new RetailSimulator();
  sim.setScenario("lille_campaign");
  for (const site of ["PAR", "LYO", "LIL"]) {
    const sale = sim.sellInStore(site, [sim.quote("SKU001", 2), sim.quote("SKU004")]);
    assert.equal(sale.scenario, "lille_campaign");
    assert.ok(sale.lineItems.every(line => line.discountBasisPoints === 1000));
    assert.equal(sale.grossCents, sale.netCents + sale.taxCents);
  }
  const web = sim.checkout(sim.openCart([sim.quote("SKU001")]));
  assert.equal(web.discountCents, 599);
  assert.equal(sim.availableStock("LIL", "SKU001"), 9998);
  assert.equal(sim.snapshot().metrics.paymentFailures, 0);
  sim.setScenario("normal");
  assert.equal(sim.quote("SKU001").discountBasisPoints, 0);
  sim.setScenario("promotion");
  assert.equal(sim.quote("SKU001").discountBasisPoints, 1000);
});

test("Lille campaign reduces only targeted generated demand and sends real coherent sale events", () => {
  function run(scenario: "promotion" | "lille_campaign") {
    let seed = 41, now = 0;
    const quantities = new Map<string, number>();
    let invalid = 0, sales = 0, scenarioReason = "";
    const sim = new RetailSimulator({ clock: () => now, random: () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 2 ** 32;
    } });
    sim.events.on("event", event => {
      if (event.eventType === "ScenarioChanged") scenarioReason = event.reason;
      if (event.eventType !== "SaleCompleted") return;
      sales++;
      if (!event.lineItems.length || event.grossCents !== event.netCents + event.taxCents) invalid++;
      for (const line of event.lineItems) {
        assert.equal(line.discountBasisPoints, 1000);
        const key = `${event.storeId}:${line.sku}`;
        quantities.set(key, (quantities.get(key) ?? 0) + line.quantity);
      }
    });
    sim.setScenario(scenario);
    for (let tick = 0; tick < 1500; tick++) { now += 400; sim.tick(); }
    return { quantities, invalid, sales, scenarioReason };
  }
  const original = run("promotion"), campaign = run("lille_campaign");
  assert.ok(campaign.sales > 1000);
  assert.equal(campaign.invalid, 0);
  assert.match(campaign.scenarioReason, /LIL.*SKU001.*SKU004.*80%/);
  for (const sku of ["SKU001", "SKU004"]) {
    assert.ok(campaign.quantities.get(`LIL:${sku}`)! < original.quantities.get(`LIL:${sku}`)! * 0.35);
  }
  for (const site of ["PAR", "LYO", "WEB"]) {
    for (const sku of ["SKU001", "SKU004"]) {
      const ratio = campaign.quantities.get(`${site}:${sku}`)! / original.quantities.get(`${site}:${sku}`)!;
      assert.ok(ratio > 0.7 && ratio < 1.3, `${site}:${sku}: ${ratio}`);
    }
  }
  for (const sku of ["SKU002", "SKU003", "SKU005", "SKU006"]) {
    const ratio = campaign.quantities.get(`LIL:${sku}`)! / original.quantities.get(`LIL:${sku}`)!;
    assert.ok(ratio > 0.7 && ratio < 1.3, `LIL:${sku}: ${ratio}`);
  }
});
