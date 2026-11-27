import type { LiveState } from "./protocol";
import { t, formatters } from "./i18n";

// Natural Earth 1:110m, public domain; metropolitan France and Corsica.
// https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson
const outlines = [
  [[6.18632,49.463803],[6.65823,49.201958],[8.099279,49.017784],[7.593676,48.333019],[7.466759,47.620582],[7.192202,47.449766],[6.736571,47.541801],[6.768714,47.287708],[6.037389,46.725779],[6.022609,46.27299],[6.5001,46.429673],[6.843593,45.991147],[6.802355,45.70858],[7.096652,45.333099],[6.749955,45.028518],[7.007562,44.254767],[7.549596,44.127901],[7.435185,43.693845],[6.529245,43.128892],[4.556963,43.399651],[3.100411,43.075201],[2.985999,42.473015],[1.826793,42.343385],[0.701591,42.795734],[0.338047,42.579546],[-1.502771,43.034014],[-1.901351,43.422802],[-1.384225,44.02261],[-1.193798,46.014918],[-2.225724,47.064363],[-2.963276,47.570327],[-4.491555,47.954954],[-4.59235,48.68416],[-3.295814,48.901692],[-1.616511,48.644421],[-1.933494,49.776342],[-0.989469,49.347376],[1.338761,50.127173],[1.639001,50.946606],[2.513573,51.148506],[2.658422,50.796848],[3.123252,50.780363],[3.588184,50.378992],[4.286023,49.907497],[4.799222,49.985373],[5.674052,49.529484],[5.897759,49.442667],[6.18632,49.463803]],
  [[8.746009,42.628122],[9.390001,43.009985],[9.560016,42.152492],[9.229752,41.380007],[8.775723,41.583612],[8.544213,42.256517],[8.746009,42.628122]],
];

const money = (cents: number) => formatters().wholeMoney.format(cents / 100);
const project = (longitude: number, latitude: number) => [60 + (longitude + 5.2) * 34.7, 35 + (51.5 - latitude) * 50];
const paths = outlines.map(ring => ring.map(([longitude, latitude], index) => {
  const [x, y] = project(longitude, latitude);
  return `${index ? "L" : "M"}${x},${y}`;
}).join(" ") + " Z");

type Props = {
  stores: LiveState["stores"];
  webRevenueCents: number;
  selectedStore: string;
  onSelect: (storeId: string) => void;
};

export function SalesMap({ stores, webRevenueCents, selectedStore, onSelect }: Props) {
  const maxRevenue = Math.max(1, ...stores.map(store => store.revenueCents));
  const select = (storeId: string) => onSelect(selectedStore === storeId ? "all" : storeId);
  return <section className="card sales-map-card" aria-labelledby="sales-map-title">
    <div className="card-header"><div><h2 id="sales-map-title">{t("Carte des ventes en direct")}</h2><p className="small">{t("Magasins synthétiques · positions au centre des villes · ventes finalisées sur 60 secondes.")}</p></div>
      <button onClick={() => onSelect("all")} disabled={selectedStore === "all"}>{t("Tous les canaux")}</button></div>
    <div className="sales-map-layout">
      <svg className="sales-map" viewBox="0 0 660 570" role="group" aria-label={t("Carte interactive des ventes en France")}>
        <title>{t("Ventes par magasin : sélectionner une ville pour filtrer les statistiques produits")}</title>
        {[44, 46, 48, 50].map(latitude => <line key={latitude} className="map-grid" x1="20" x2="640" y1={project(0, latitude)[1]} y2={project(0, latitude)[1]} />)}
        {paths.map((path, index) => <path key={index} className="map-land" d={path} />)}
        <text className="map-country" x="195" y="350">FRANCE</text>
        <text className="map-water" x="40" y="420">{t("Atlantique")}</text>
        <text className="map-water" x="300" y="530">{t("Méditerranée")}</text>
        {stores.map(store => {
          const [x, y] = project(store.longitude, store.latitude);
          const radius = store.revenueCents ? 9 + 14 * Math.sqrt(store.revenueCents / maxRevenue) : 6;
          return <g key={store.id} transform={`translate(${x},${y})`} className={`map-marker ${selectedStore === store.id ? "selected" : ""}`}
            role="button" tabIndex={0} aria-pressed={selectedStore === store.id} aria-label={t("Filtrer les produits : {0}", [store.name])}
            onClick={() => select(store.id)} onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(store.id); }
            }}>
            <title>{store.name} : {store.orders}{t(" tickets, ")}{money(store.revenueCents)}{t(" TTC sur 60 secondes")}</title>
            <rect className="map-marker-hit" x="-32" y="-32" width="220" height="66" rx="8" />
            <circle className="map-marker-halo" r={radius + 7} />
            <circle className="map-marker-dot" r={radius} />
            <text className="map-city" x="34" y="-6">{store.name}</text>
            <text className="map-value" x="34" y="14">{money(store.revenueCents)} · {store.orders}{t(" tickets")}</text>
          </g>;
        })}
      </svg>
      <div className="map-location-list"><h3>{t("Explorer une zone")}</h3><p className="small">{t("Cliquez sur une ville ou utilisez les boutons. La sélection filtre les statistiques produits ci-dessous, pas les indicateurs globaux.")}</p>
        {stores.map(store => <button key={store.id} className={`map-location ${selectedStore === store.id ? "selected" : ""}`} aria-pressed={selectedStore === store.id} onClick={() => select(store.id)}>
          <strong>{store.name}</strong><span>{money(store.revenueCents)}{t(" TTC · ")}{store.orders}{t(" tickets")}</span></button>)}
        <button className={`map-location web-location ${selectedStore === "WEB" ? "selected" : ""}`} aria-pressed={selectedStore === "WEB"} onClick={() => select("WEB")}><strong>E-commerce</strong><span>{money(webRevenueCents)}{t(" TTC · canal web")}</span></button>
        <p className="small">{t("Le web reste hors carte : les commandes ne contiennent pas de localisation client. La taille des bulles varie avec le CA des magasins.")}</p>
        <p className="small">{t("Fond cartographique : Natural Earth, domaine public. Aucune requête vers un service de cartes externe.")}</p>
      </div>
    </div>
  </section>;
}
