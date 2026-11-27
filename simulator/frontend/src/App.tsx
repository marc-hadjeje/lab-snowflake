import { useEffect, useRef, useState } from "react";
import { Activity, BarChart3, Database, Radio, ReceiptText, ShieldCheck, ShoppingCart, Sparkles, Store, Zap } from "lucide-react";
import { liveSchema, proposalSchema, rawRowSchema, type LiveState, type Proposal, type Scenario, type RawRow } from "./protocol";
import { SalesMap } from "./SalesMap";
import { t, formatters, locale, useLanguage, setLanguage } from "./i18n";


const money = (cents: number) => formatters().money.format(cents / 100);
const percent = (value: number | null) => value === null ? "—" : `${formatters().decimal.format(value)} %`;
const scenarioLabels: Record<Scenario, [string, string]> = {
  normal: ["Commerce nominal", "Flux magasins et parcours web habituels."],
  traffic_spike: ["Pic de trafic", "Affluence multipliée, tickets et paniers accélérés."],
  promotion: ["Promotion −10 %", "Remises réelles sur les nouveaux articles."],
  lille_campaign: ["Campagne Lille", "Promotion −10 % nationale ; demande réduite à Lille sur les casques et les sacs. Scénario synthétique."],
  stockout: ["Rupture web", "SKU001 indisponible sur le canal e-commerce."],
  checkout_failure: ["Incident paiement", "Forte hausse des rejets de paiement simulés."],
};
const pageNames = { raw: "Données brutes", live: "Temps réel", simulator: "Simulateur", decisions: "Agents & actions", comparison: "Comparer" };
type Page = keyof typeof pageNames;
type Point = { at: number; store: number; web: number };
const icons = { raw: Database, live: Activity, simulator: ShoppingCart, decisions: Sparkles, comparison: BarChart3 };
const comparisons = [
  { icon: Radio, title: "Real-Time Dashboard", urlKey: "dashboardUrl", detail: "Interrogation native de l'Eventhouse, actualisation de la page et lecture des événements récents." },
  { icon: BarChart3, title: "Power BI DirectQuery", urlKey: "directQueryReportUrl", detail: "Les visuels interrogent la source. La cadence d'actualisation et la capacité s'ajoutent à la latence d'ingestion." },
  { icon: Database, title: "Power BI Import", urlKey: "importReportUrl", detail: "Une copie des données au dernier rafraîchissement du modèle : actualiser les visuels ne recharge pas cette copie." },
] as const;

function currentPage(): Page {
  const hash = window.location.hash.slice(1);
  return Object.hasOwn(pageNames, hash) ? hash as Page : "live";
}

async function post(path: string, value: unknown): Promise<unknown> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
  const text = await response.text();
  const result: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
      ? result.error : t("Erreur HTTP {0}", [response.status]);
    throw new Error(message);
  }
  return result;
}

function Chart({ points }: { points: Point[] }) {
  const max = Math.max(100, ...points.flatMap(p => [p.store, p.web]));
  const path = (key: "store" | "web") => points.map((point, index) =>
    `${index === 0 ? "M" : "L"}${20 + index / Math.max(1, points.length - 1) * 700},${175 - point[key] / max * 145}`).join(" ");
  return <svg className="chart" viewBox="0 0 760 205" role="img" aria-label={t("Évolution du chiffre d'affaires des magasins et du web, fenêtre glissante de 60 secondes")}>
    {[30, 78, 126, 175].map(y => <line key={y} x1="20" x2="720" y1={y} y2={y} stroke="var(--cp-border)" strokeDasharray="3 5" />)}
    <text x="20" y="18" fill="var(--cp-text-soft)" fontSize="10">{money(max)}</text>
    <path d={path("store")} fill="none" stroke="var(--cp-accent)" strokeWidth="3" strokeLinejoin="round" />
    <path d={path("web")} fill="none" stroke="var(--cp-link)" strokeWidth="2.5" strokeLinejoin="round" />
    <text x="20" y="200" fill="var(--cp-text-soft)" fontSize="10">{t("Observations locales depuis l'ouverture")}</text>
    <text x="660" y="200" fill="var(--cp-text-soft)" fontSize="10">{t("Maintenant")}</text>
  </svg>;
}

function App() {
  const language = useLanguage();
  const [page, setPage] = useState<Page>(currentPage);
  const [state, setState] = useState<LiveState | null>(null);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [latency, setLatency] = useState<number | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [selectedReceipt, setSelectedReceipt] = useState<LiveState["receipts"][number] | null>(null);
  const [productCategory, setProductCategory] = useState("all");
  const [productSort, setProductSort] = useState<"revenue" | "quantity">("revenue");
  const [selectedStore, setSelectedStore] = useState("all");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [rawRows, setRawRows] = useState<RawRow[]>([]);
  const [rawTable, setRawTable] = useState("all");
  const [selectedRaw, setSelectedRaw] = useState<RawRow | null>(null);
  const lastPoint = useRef(0);
  const sourceRun = useRef<string | null>(null);

  useEffect(() => {
    const onHash = () => setPage(currentPage());
    window.addEventListener("hashchange", onHash);
    const stream = new EventSource("/api/events");
    stream.addEventListener("state", event => {
      try {
        if (!(event instanceof MessageEvent) || typeof event.data !== "string") {
          throw new Error("Expected a text message from the retail source.");
        }
        const data = liveSchema.parse(JSON.parse(event.data));
        if (sourceRun.current !== data.runId) {
          sourceRun.current = data.runId;
          lastPoint.current = 0;
          setPoints([]);
          setProposal(null);
          setSelectedReceipt(null);
          setRawRows([]);
          setSelectedRaw(null);
        }
        setState(data);
        setLatency(Date.now() - Date.parse(data.emittedAt));
        setOnline(true);
        if (Date.now() - lastPoint.current >= 1000) {
          lastPoint.current = Date.now();
          setPoints(previous => [...previous.slice(-89), { at: lastPoint.current,
            store: data.metrics.storeRevenueCents, web: data.metrics.webRevenueCents }]);
        }
      } catch (issue) {
        console.error("Invalid retail live stream", issue);
        setError("Flux invalide : les données ne sont plus actualisées.");
        setOnline(false);
        stream.close();
      }
    });
    const invalidRaw = (issue: unknown) => {
      console.error("Invalid retail raw stream", issue);
      setError("Flux brut invalide : actualisation arrêtée.");
      setOnline(false);
      stream.close();
    };
    stream.addEventListener("rawSnapshot", event => {
      try {
        if (!(event instanceof MessageEvent) || typeof event.data !== "string") throw new Error("Invalid raw snapshot.");
        setRawRows(rawRowSchema.array().max(300).parse(JSON.parse(event.data)).reverse());
      } catch (issue) { invalidRaw(issue); }
    });
    stream.addEventListener("raw", event => {
      try {
        if (!(event instanceof MessageEvent) || typeof event.data !== "string") throw new Error("Invalid raw row.");
        const row = rawRowSchema.parse(JSON.parse(event.data));
        setRawRows(previous => [row, ...previous.filter(existing => existing.sequence !== row.sequence)].slice(0, 300));
      } catch (issue) { invalidRaw(issue); }
    });
    stream.onerror = () => setOnline(false);
    return () => { stream.close(); window.removeEventListener("hashchange", onHash); };
  }, []);

  async function command(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (issue) {
      console.error("Retail operation failed", issue);
      setError(issue instanceof Error ? issue.message : "L'action a échoué.");
    } finally { setBusy(false); }
  }

  const metrics = state?.metrics;
  const productRows = (state?.productSales ?? []).map(product => {
    const catalog = state?.catalog.find(item => item.sku === product.sku);
    const locations = product.byStore.filter(store => selectedStore === "all" || store.storeId === selectedStore);
    const totals = locations.reduce((sum, store) => ({
      quantity: sum.quantity + store.quantity, orders: sum.orders + store.orders,
      revenueCents: sum.revenueCents + store.revenueCents, discountCents: sum.discountCents + store.discountCents,
      storeRevenueCents: sum.storeRevenueCents + (store.storeId === "WEB" ? 0 : store.revenueCents),
      webRevenueCents: sum.webRevenueCents + (store.storeId === "WEB" ? store.revenueCents : 0),
    }), { quantity: 0, orders: 0, revenueCents: 0, discountCents: 0, storeRevenueCents: 0, webRevenueCents: 0 });
    return { ...product, ...totals, name: catalog?.name ?? product.sku, category: catalog?.category ?? "Non référencé" };
  }).filter(product => productCategory === "all" || product.category === productCategory)
    .sort((a, b) => (productSort === "quantity" ? b.quantity - a.quantity : b.revenueCents - a.revenueCents) || a.sku.localeCompare(b.sku));
  const productRevenue = productRows.reduce((sum, product) => sum + product.revenueCents, 0);
  const productQuantity = productRows.reduce((sum, product) => sum + product.quantity, 0);
  const productCategories = [...new Set(state?.catalog.map(product => product.category) ?? [])].sort();
  const selectedStoreName = selectedStore === "all" ? t("Tous les canaux")
    : selectedStore === "WEB" ? "E-commerce" : state?.stores.find(store => store.id === selectedStore)?.name ?? selectedStore;
  const ingestion = state?.fabricIngestion;
  const cloudSource = state?.sourceControl.hosting === "AzureAppService";
  const cloudProof = ingestion?.lastCloudVerification;
  const cloudDelayMs = cloudProof ? Date.parse(cloudProof.LastIngestionUtc) - Date.parse(cloudProof.LastEventUtc) : null;
  const cards = [
    { label: "Chiffre d'affaires", value: metrics ? money(metrics.revenueCents) : "—", caption: "TTC · ventes finalisées · 60 s", icon: BarChart3 },
    { label: "Tickets & commandes", value: metrics?.orders.toString() ?? "—", caption: "Magasins + web · 60 s", icon: ReceiptText },
    { label: "Panier moyen", value: metrics ? money(metrics.averageBasketCents) : "—", caption: "Ventes finalisées · 60 s", icon: ShoppingCart },
    { label: "Conversion web", value: metrics ? percent(metrics.conversionPercent) : "—", caption: "Paniers finalisés · 60 s", icon: Activity },
    { label: "Paniers en cours", value: metrics?.activeCarts.toString() ?? "—", caption: "Parcours web actifs maintenant", icon: Store },
    { label: "Échecs de paiement", value: metrics?.paymentFailures.toString() ?? "—", caption: "Rejets synthétiques · 60 s", icon: ShieldCheck },
  ];

  return <div className="shell">
    <header>
      <div className="language-switch" role="group" aria-label="Langue / Language">
        <button type="button" lang="fr" aria-label="Français" aria-pressed={language === "fr"} onClick={() => setLanguage("fr")}>FR</button>
        <button type="button" lang="en" aria-label="English" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>EN</button>
      </div>
      <div className="brand"><div className="brand-mark"><ShoppingCart size={23} /></div><div>Retail Live<small>{t("INTELLIGENCE OMNICANALE")}</small></div></div>
      <nav aria-label={t("Navigation principale")}>{(Object.keys(pageNames) as Page[]).map(key => {
        const Icon = icons[key];
        return <a key={key} href={`#${key}`} className={page === key ? "active" : ""} aria-current={page === key ? "page" : undefined}><Icon size={16} />{t(pageNames[key])}</a>;
      })}</nav>
      <span className={`badge ${online ? "live" : ""}`}>{online && <span className="live-dot" />}{online ? cloudSource ? t("SOURCE AZURE LIVE") : t("SOURCE LOCALE LIVE") : t("CONNEXION AU FLUX…")}</span>
    </header>
    <section className="hero">
      <div><div className="eyebrow">{t("Tickets de caisse × parcours e-commerce")}</div><h1>{page === "raw" ? t("Les données, avant les graphiques.") : page === "live" ? t("Le commerce se joue maintenant.") : page === "simulator" ? t("Un incident. Des effets visibles.") : page === "decisions" ? t("Du signal à la décision.") : t("Même source. Expériences distinctes.")}</h1>
        <p>{page === "live" ? t("Observez les ventes, les paniers et la conversion au rythme de chaque événement.") : t("Des données synthétiques cohérentes. Une démonstration isolée des projets existants.")}</p></div>
      <div className="badge"><Zap size={14} />{state ? t(scenarioLabels[state.scenario][0]) : t("Initialisation")}</div>
    </section>
    <section className="source-toolbar card" aria-label={t("Contrôle du simulateur")}>
      <div><strong>{state?.sourceControl.running ? t("Simulateur en cours") : t("Simulateur en pause")}</strong><p className="small">{t("Données synthétiques · la pause arrête la génération, pas l'envoi des événements déjà en file.")}</p></div>
      <button className="primary" disabled={busy || !online || state?.sourceControl.running} onClick={() => void command(async () => { liveSchema.parse(await post("/api/simulator", { running: true })); })}>{t("Démarrer le simulateur")}</button>
      <button disabled={busy || !online || !state?.sourceControl.running} onClick={() => void command(async () => { liveSchema.parse(await post("/api/simulator", { running: false })); })}>{t("Pause")}</button>
      <span className="badge" role="status">{state?.sourceControl.generatedRows ?? 0}{t(" lignes générées")}</span>
    </section>
    <div className="notice">{state?.deployment.ingestionPath === "EventstreamToEventhouse" ? t("Simulateur → Eventstream Fabric → RetailOperations.") : t("Simulateur → RetailOperations (ingestion directe).")} {ingestion?.status === "connected" ? t("Présence des événements vérifiée dans Eventhouse.") : ingestion?.status === "error" ? t("Envoi en erreur : événements conservés dans la file durable.") : t("En attente de vérification des événements dans Eventhouse.")}{t(" Les données brutes ci-dessous sont celles de la source ")}{cloudSource ? t("hébergée sur Azure App Service") : t("locale")}{t(", avant transformation ; les rapports natifs interrogent Fabric.")}</div>
    {ingestion?.lastError && <div role="alert" className="notice error">{ingestion.lastError}</div>}
    {ingestion?.sourcePaused && <div role="alert" className="notice error">{t("File d'envoi saturée : simulation suspendue pour ne perdre aucun événement.")}</div>}
    {state?.deploymentError && <div role="alert" className="notice error">{state.deploymentError}</div>}
    {!online && state && <div role="status" className="notice error">{t("Flux interrompu : reconnexion automatique en cours. Les dernières valeurs sont conservées et peuvent être anciennes.")}</div>}
    {error && <div className="notice error" role="alert">{t(error)}</div>}
    {page !== "raw" && <section className="kpis" aria-label={t("Indicateurs en direct")}>{cards.map(card => <div className="card" key={t(card.label)}>
      <div className="kpi-label"><card.icon size={15} />{t(card.label)}</div><div className="kpi-value">{card.value}</div><div className="kpi-caption">{t(card.caption)}</div>
    </div>)}</section>}

    {page === "raw" && <>
      <section className="card raw-source" aria-labelledby="raw-title">
        <div className="card-header"><div><h2 id="raw-title">{t("Événements bruts de la source")}</h2><p className="small">{t("Les 300 dernières lignes réellement mises en file. Cliquez sur une ligne pour figer son JSON complet, notamment les produits dans lineItems. Montants en centimes.")}</p></div>
          <label>{t("Flux")}<select aria-label={t("Filtrer le flux brut")} value={rawTable} onChange={event => setRawTable(event.target.value)}><option value="all">{t("Tous les flux")}</option><option value="RetailEvents">{t("Commandes et parcours")}</option><option value="RetailCatalog">{t("Catalogue produits")}</option><option value="RetailStock">{t("Stocks")}</option></select></label></div>
        <div className="raw-layout"><div className="raw-list" aria-label={t("Lignes brutes")}>
          {!rawRows.length && <p role="status">{t("Aucune donnée générée dans cette session. Cliquez sur « Démarrer le simulateur ».")}</p>}
          {rawRows.filter(row => rawTable === "all" || row.table === rawTable).map(row => <button className={`raw-line ${selectedRaw?.sequence === row.sequence ? "selected" : ""}`} key={row.sequence} onClick={() => setSelectedRaw(row)} aria-pressed={selectedRaw?.sequence === row.sequence}>
            <span>#{row.sequence} · {typeof row.record.eventType === "string" ? row.record.eventType : row.table}</span><small>{typeof row.record.storeId === "string" ? row.record.storeId : String(row.record.sku ?? "")} · {new Date(row.queuedAtUtc).toLocaleTimeString(locale())}</small>
          </button>)}
        </div><div className="raw-detail"><h3>{selectedRaw ? t("JSON source · {0} · #{1}", [selectedRaw.table, selectedRaw.sequence]) : t("Sélectionnez une ligne pour examiner son JSON")}</h3>
          <pre aria-label={t("JSON brut sélectionné")}>{selectedRaw ? JSON.stringify(selectedRaw.record, null, 2) : t("{\n  \"info\": \"En attente de votre sélection\"\n}")}</pre>
        </div></div>
      </section>
      <section className="card" style={{ marginTop: 20 }}><h2>{t("Suivre le chemin de cette donnée")}</h2><p className="small">{t("Source ")}{cloudSource ? "Azure" : t("locale")}{t(" → file durable → Eventstream → base KQL → analyses. Une ligne visible ici n'est pas, à elle seule, une preuve d'ingestion cloud.")}</p>
        <div className="source-links"><a href="/api/raw" target="_blank" rel="noopener noreferrer">{t("Ouvrir les données brutes JSON")}</a>{state?.deployment.eventstreamUrl && <a href={state.deployment.eventstreamUrl} target="_blank" rel="noopener noreferrer">{t("Ouvrir l'Eventstream Fabric")}</a>}
          {state?.deployment.dashboardUrl && <a href={state.deployment.dashboardUrl} target="_blank" rel="noopener noreferrer">{t("Ouvrir le dashboard KQL")}</a>}{state?.deployment.directQueryReportUrl && <a href={state.deployment.directQueryReportUrl} target="_blank" rel="noopener noreferrer">{t("Ouvrir le rapport Power BI")}</a>}</div>
        <p className="small">{t("File : ")}{ingestion?.pendingRows ?? 0}{t(" lignes · acquittées : ")}{ingestion?.submittedRows ?? 0}{t(" · dernier événement visible dans KQL : ")}{cloudProof?.LastEventUtc ?? "pas encore vérifié"}.</p>
      </section>
    </>}

    {page === "live" && <>
      <div className="grid">
        <section className="card"><div className="card-header"><div><h2>{t("Le pouls du commerce")}</h2><p className="small">{t("CA glissant 60 secondes, recalculé sur les vrais événements synthétiques.")}</p></div><Radio size={20} className="live" /></div>
          <Chart points={points} /><div className="legend"><span><i className="swatch" />{t("Magasins")}</span><span><i className="swatch web" />E-commerce</span></div></section>
        <section className="card"><div className="card-header"><h2>{t("Performance des canaux")}</h2><span className="badge">{t("60 SECONDES")}</span></div>
          {state?.stores.map(store => <div className="row" key={store.id}><div><strong>{store.name}</strong><p className="small">{store.orders}{t(" tickets de caisse")}</p></div><span className="amount">{money(store.revenueCents)}</span></div>)}
          <div className="row"><div><strong>E-commerce</strong><p className="small">{metrics?.activeCarts ?? 0}{t(" paniers actifs · ")}{metrics?.abandonedCarts ?? 0}{t(" abandons")}</p></div><span className="amount">{money(metrics?.webRevenueCents ?? 0)}</span></div>
        </section>
      </div>
      <SalesMap stores={state?.stores ?? []} webRevenueCents={metrics?.webRevenueCents ?? 0} selectedStore={selectedStore} onSelect={setSelectedStore} />
      <section className="card product-stats" aria-labelledby="product-stats-title">
        <div className="card-header"><div><h2 id="product-stats-title">{t("Produits vendus en direct")}</h2><p className="small">{t("Ventes finalisées sur 60 secondes · ")}{t(selectedStoreName)}{t(" · hors paniers non payés.")}</p></div>
          <div className="product-controls"><label>{t("Catégorie")}<select aria-label={t("Catégorie")} value={productCategory} onChange={event => setProductCategory(event.target.value)}><option value="all">{t("Toutes les catégories")}</option>{productCategories.map(category => <option key={category} value={category}>{category}</option>)}</select></label>
            <label>{t("Classement")}<select aria-label={t("Classement")} value={productSort} onChange={event => setProductSort(event.target.value === "quantity" ? "quantity" : "revenue")}><option value="revenue">{t("Chiffre d'affaires")}</option><option value="quantity">{t("Quantités vendues")}</option></select></label></div>
        </div>
        <div className="product-summary"><span><strong>{productQuantity}</strong>{t(" articles vendus")}</span><span><strong>{money(productRevenue)}</strong>{t(" de CA TTC")}{productCategory !== "all" ? t(" dans cette catégorie") : ""}</span><span className="badge" role="status">{t("PRODUITS · ")}{t(selectedStoreName)}</span><span className="badge">{t("FENÊTRE GLISSANTE · 60 S")}</span></div>
        <div className="product-table-scroll"><table className="product-table"><thead><tr><th scope="col">{t("Produit")}</th><th scope="col">{t("Quantité")}</th><th scope="col">{t("Tickets contenant le produit")}</th><th scope="col">{t("CA TTC après remise")}</th><th scope="col">{t("Magasins / web")}</th><th scope="col">{t("Part du CA affiché")}</th></tr></thead>
          <tbody>{productRows.map(product => <tr key={product.sku}><th scope="row"><strong>{product.name}</strong><span className="small">{product.sku} · {product.category}</span></th><td>{product.quantity}</td><td>{product.orders}</td>
            <td><strong>{money(product.revenueCents)}</strong><span className="small">{money(product.discountCents)}{t(" de remises")}</span></td><td><span>{money(product.storeRevenueCents)}</span><span className="small">{money(product.webRevenueCents)} web</span></td>
            <td><progress aria-label={t("Part du chiffre d'affaires de {0}", [product.name])} value={product.revenueCents} max={Math.max(1, productRevenue)} />{productRevenue ? percent(100 * product.revenueCents / productRevenue) : "—"}</td></tr>)}</tbody>
        </table></div>
        <p className="small">{t("Un ticket compte une fois par produit, même si ce SKU apparaît sur plusieurs lignes. Les quantités et montants additionnent toutes ses lignes.")}</p>
      </section>
      <div className="grid equal"><section className="card"><div className="card-header"><h2>{t("Les derniers tickets & leurs produits")}</h2><ReceiptText size={18} /></div>
        {selectedReceipt && <section className="selected-receipt" aria-label={t("Détail du ticket sélectionné")}>
          <div className="card-header"><div><h3>{t("Produits de la commande")}</h3><p className="receipt-id">{selectedReceipt.receiptId}</p><p className="small">{t("Ticket conservé à l'écran pour consultation · ")}{new Date(selectedReceipt.timestamp).toLocaleTimeString(locale())}</p></div><button onClick={() => setSelectedReceipt(null)}>{t("Fermer")}</button></div>
          <div className="receipt-lines">{selectedReceipt.lineItems.map((line, index) => <div className="row" key={`${line.sku}-${index}`}><div><strong>{state?.catalog.find(product => product.sku === line.sku)?.name ?? line.sku}</strong><p className="small">{line.sku} · {line.quantity} × {money(line.unitGrossCents)}{t(" TTC avant remise")}{line.discountCents > 0 ? t(" · remise {0}", [money(line.discountCents)]) : ""}</p></div><strong>{money(line.grossCents)}</strong></div>)}
            <div className="row"><span>{t("Total HT")}</span><span>{money(selectedReceipt.netCents)}</span></div><div className="row"><span>{t("TVA")}</span><span>{money(selectedReceipt.taxCents)}</span></div>
            <div className="row"><span>{t("Remise incluse")}</span><span>{money(selectedReceipt.discountCents)}</span></div><div className="row"><strong>{t("Total TTC payé")}</strong><strong>{money(selectedReceipt.grossCents)}</strong></div>
          </div>
        </section>}
        <div className="stack">{state?.receipts.slice(0, 6).map(receipt => <button className="receipt" key={receipt.eventId} onClick={() => setSelectedReceipt(receipt)} aria-label={t("Voir les produits du ticket {0}", [receipt.receiptId])} aria-pressed={selectedReceipt?.eventId === receipt.eventId}>
          <div className="receipt-head"><div><strong>{receipt.channel === "Web" ? t("Commande e-commerce") : state.stores.find(s => s.id === receipt.storeId)?.name}</strong><p className="receipt-id">{receipt.receiptId}</p></div><strong>{money(receipt.grossCents)}</strong></div>
          <p className="small">{receipt.lineItems.map(line => `${line.quantity} × ${state.catalog.find(product => product.sku === line.sku)?.name ?? line.sku}`).join(" · ")}</p>
          <span className="receipt-link">{t("Voir les produits, prix et remises")}</span>
        </button>)}</div></section>
        <section className="card"><div className="card-header"><h2>{t("Chaque événement compte")}</h2><span className="badge">{metrics?.eventsPerSecond.toFixed(1) ?? "—"} evt/s</span></div><div className="feed">{state?.events.map(event => <div className="row" key={event.eventId}>
          <div><strong>{event.eventType}</strong><p className="small">{event.storeId}{event.reason ? ` · ${event.reason}` : ""}</p></div><div><time>{new Date(event.timestamp).toLocaleTimeString(locale())}</time><div><span className="badge">{event.channel === "Web" ? "WEB" : t("CAISSE")}</span></div></div>
        </div>)}</div></section></div>
    </>}

    {page === "simulator" && <>
      <section><h2>{t("Choisissez le signal métier")}</h2><div className="scenarios">{(Object.keys(scenarioLabels) as Scenario[]).map(scenario => <button key={scenario} className={`scenario ${state?.scenario === scenario ? "selected" : ""}`} disabled={busy || !online}
        onClick={() => void command(async () => { await post("/api/scenario", { scenario }); })}><Zap size={19} /><strong>{t(scenarioLabels[scenario][0])}</strong><small>{t(scenarioLabels[scenario][1])}</small></button>)}</div></section>
      <div className="grid equal"><section className="card"><h2>{t("Paniers e-commerce en cours")}</h2>{state?.carts.map(cart => <div className="row" key={cart.id}><div><strong>{cart.status === "checkout" ? t("Paiement en cours") : t("Navigation & panier")}</strong><p className="small">{cart.lines.map(line => `${line.quantity} × ${line.name}`).join(" · ")}</p></div><span className="amount">{money(cart.valueCents)}</span></div>)}</section>
        <section className="card"><h2>{t("Catalogue & disponibilité web")}</h2>{state?.catalog.map(product => <div className="row" key={product.sku}><div><strong>{product.name}</strong><p className="small">{product.sku} · {product.category} · {money(product.unitGrossCents)}</p></div><span className={`badge ${product.webStock > 0 ? "live" : "error"}`}>{product.webStock > 0 ? t("{0} en stock", [product.webStock]) : t("RUPTURE")}</span></div>)}</section></div>
    </>}

    {page === "decisions" && <div className="grid equal">
      <section className="card"><div className="agent-heading"><div className="agent-icon"><Sparkles size={26} /></div><div><h2>{t("Agents Fabric & Foundry")}</h2><p className="small">{t("Interroger, expliquer, recommander — avec les sources.")}</p></div></div>
        <div className="notice">{state?.deployment.dataAgentUrl
          ? t("Agent Fabric publié et vérifié dans Fabric Apps. Les réponses sont calculées dans Fabric, pas dans le simulateur.")
          : t("Non configurés. Aucune réponse pré-écrite n'est présentée comme une réponse d'agent.")}</div>
        {[t("Pourquoi la conversion web baisse-t-elle alors que les magasins tiennent ?"), t("Quels produits et quels paniers sont touchés par la rupture ?"), t("Quelle action proposes-tu, et sur quels événements t'appuies-tu ?")].map(question => <div className="question" key={question}>{question}</div>)}
        {state?.deployment.dataAgentUrl
          ? <a href={state.deployment.dataAgentUrl} target="_blank" rel="noopener noreferrer" className="question primary" style={{ display: "inline-block", marginTop: 20 }}>{t("Ouvrir l'agent Retail dans Fabric Apps")}</a>
          : <button disabled style={{ marginTop: 20 }}>{t("Connexion à l'agent requise")}</button>}
        <p className="small">{t("Foundry reste une expérience distincte : aucun appel Foundry ni action automatique n'est exécuté depuis cette page.")}</p>
      </section>
      <section className="card"><div className="card-header"><h2>{t("Décider, puis observer")}</h2><ShieldCheck size={23} /></div>
        <p>{t("Le circuit d'approbation fonctionne déjà dans la simulation. La proposition ci-dessous est une ")}<strong>{t("règle déterministe")}</strong>{t(", pas une sortie de modèle.")}</p>
        {[["01", t("Détecter"), t("{0} rejets de paiement sur 60 secondes.", [metrics?.paymentFailures ?? 0])], ["02", t("Comprendre"), t("Taux d'échec des tentatives finalisées : {0}.", [metrics ? percent(metrics.paymentFailurePercent) : "—"])], ["03", t("Valider"), t("Aucune action du simulateur n'est appliquée sans votre approbation.")], ["04", t("Mesurer"), t("Revenez au temps réel : les nouveaux paiements reprennent, puis la fenêtre de 60 s se normalise.")]].map(([number, title, text]) => <div className="step" key={number}><span className="step-number">{number}</span><div><h3>{t(title)}</h3><p className="small">{t(text)}</p></div></div>)}
        <button className="primary" disabled={busy || state?.scenario !== "checkout_failure"} onClick={() => void command(async () => setProposal(proposalSchema.parse(await post("/api/proposals/restore-checkout", {}))))}>{t("Proposer la restauration du paiement")}</button>
        {state?.scenario !== "checkout_failure" && <p className="small">{t("Activez « Incident paiement » dans le simulateur pour jouer cette séquence.")}</p>}
      </section>
    </div>}

    {page === "comparison" && <>
      <div className="compare">{comparisons.map(card => {
        const url = state?.deployment[card.urlKey];
        return <section className="card" key={card.title}><card.icon size={30} /><div className="eyebrow">{t("Comparaison native")}</div><h2>{card.title}</h2><p>{t(card.detail)}</p>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{t("Ouvrir dans Fabric")}</a> : <span className="badge">{t("Non publié")}</span>}</section>;
      })}</div>
      <section className="card" style={{ marginTop: 20 }}><h2>{t("Ne pas confondre les horloges")}</h2><div className="row"><span>{t("Source locale → réception SSE, estimée")}</span><strong className="latency">{latency === null ? "—" : latency < 0 ? t("Horloges à vérifier") : `${latency} ms`}</strong></div>
        <div className="row"><span>{t("Dernier événement vérifié → ingestion Eventhouse, estimée")}</span><span>{cloudDelayMs === null ? t("En attente de preuve cloud") : cloudDelayMs < 0 ? t("Précision des horloges à vérifier ({0} ms)", [cloudDelayMs]) : t("{0} ms · horloge source compensée", [cloudDelayMs])}</span></div>
        <div className="row"><span>{t("File durable / lignes acquittées depuis le démarrage")}</span><span>{ingestion ? `${ingestion.pendingRows} / ${ingestion.submittedRows}` : "—"}</span></div>
        <div className="row"><span>{t("Correction source / aller-retour de calibration")}</span><span>{ingestion?.clockOffsetMs !== null && ingestion?.clockOffsetMs !== undefined ? `${Math.round(ingestion.clockOffsetMs)} ms / ${Math.round(ingestion.clockRoundTripMs ?? 0)} ms` : "—"}</span></div>
        <div className="row"><span>{t("Requête, rendu et rafraîchissement Power BI")}</span><span>{t("Non mesurés dans cette application")}</span></div><p className="small">{t("La latence cloud est un échantillon vérifié, pas un p95 ni une mesure du rendu. Aucun délai artificiel n'est ajouté. Cette page ne se substitue pas aux vrais rapports natifs.")}</p></section>
    </>}

    {proposal && <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="approval-title"><ShieldCheck size={30} className="live" /><h2 id="approval-title" style={{ marginTop: 16 }}>{t("Autoriser cette action ?")}</h2>
      <p>{t("Rétablir le paiement nominal dans le ")}<strong>{t("simulateur synthétique uniquement")}</strong>{t(". Aucun système de caisse ou site marchand réel n'est modifié.")}</p><p className="small">{t("Proposition déterministe · usage unique · valable jusqu'à ")}{new Date(proposal.expiresUtc).toLocaleTimeString(locale())}.</p>
      <div className="modal-actions"><button disabled={busy} onClick={() => setProposal(null)}>{t("Annuler")}</button><button className="primary" disabled={busy} onClick={() => void command(async () => { await post("/api/approve", { token: proposal.token }); setProposal(null); })}>{t("Approuver l'action")}</button></div></section></div>}
    <footer><span>{t("100 % synthétique · EUR · TVA et remises calculées au centime · aucun paiement réel")}</span><span>{t("Source ")}{online ? "active" : t("déconnectée")}{t(" · mise à jour ")}{state ? new Date(state.emittedAt).toLocaleTimeString(locale()) : t("en attente")} · Eventhouse {ingestion?.status ?? t("en attente")} · {state?.deployment.dataAgentUrl ? t("agent Fabric accessible") : t("agents non connectés")}</span></footer>
  </div>;
}

export default App;
