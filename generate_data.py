"""Generate reference data only. Never generates or publishes realtime sales."""

import argparse
import csv
import datetime as dt
import hashlib
import json
from pathlib import Path
import random

ROOT = Path(__file__).resolve().parent


def write_csv(name, fields, rows):
    with (ROOT / "data" / name).open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(fields)
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workshop-date", type=dt.date.fromisoformat, default=dt.date(2026, 12, 15))
    args = parser.parse_args()
    workshop = args.workshop_date
    start = workshop - dt.timedelta(days=365)
    reference = json.loads((ROOT / "simulator_reference.json").read_text(encoding="utf-8"))
    products = reference["products"]
    stores = [(s["id"], s["name"], "Store") for s in reference["stores"]]
    stores.append(("WEB", "Site e-commerce", "Web"))
    (ROOT / "data").mkdir(exist_ok=True)
    write_csv("dim_store.csv", ["STORE_ID", "STORE_NAME", "CHANNEL"], stores)
    write_csv("dim_product.csv", [
        "SKU", "PRODUCT_NAME", "CATEGORY", "UNIT_GROSS_CENTS", "TAX_BASIS_POINTS"
    ], [(p["sku"], p["name"], p["category"], p["unitGrossCents"], p["taxBasisPoints"])
        for p in products])
    rng = random.Random(20261215)
    history = []
    for offset in range(365):
        day = start + dt.timedelta(days=offset)
        for hour in range(24):
            for site, _, channel in stores:
                for p in products:
                    rate = reference["unitsPerMinute"]["normal"][f'{site}:{p["sku"]}']
                    units = max(1, round(rate * 60 * (1 + rng.randint(-10, 10) / 100)))
                    gross = units * p["unitGrossCents"]
                    tax = (gross + 3) // 6
                    history.append((
                        f"{day}T{hour:02d}:00:00Z", site, channel, p["sku"], units,
                        gross, gross - tax, tax, "EUR", "SYNTHETIC_REFERENCE"
                    ))
    write_csv("sales_history_hourly.csv", [
        "HOUR_START_UTC", "STORE_ID", "CHANNEL", "SKU", "QUANTITY",
        "GROSS_CENTS", "NET_CENTS", "TAX_CENTS", "CURRENCY", "DATA_KIND"
    ], history)
    targets = []
    for site, _, _ in stores:
        for p in products:
            rate = reference["unitsPerMinute"]["promotion"][f'{site}:{p["sku"]}']
            targets.append((
                "CAMP_LILLE_20261215", site, p["sku"], "EUR", f"{rate:.8f}", 1000,
                p["unitGrossCents"], "SYNTHETIC_LAB_TARGET"
            ))
    write_csv("sales_target_rate.csv", [
        "CAMPAIGN_ID", "STORE_ID", "SKU", "CURRENCY", "TARGET_UNITS_PER_MINUTE",
        "PLANNED_DISCOUNT_BPS", "UNIT_LIST_GROSS_CENTS", "DATA_KIND"
    ], targets)
    write_csv("campaign.csv", [
        "CAMPAIGN_ID", "CAMPAIGN_NAME", "WORKSHOP_DATE", "EXPECTED_SCENARIO", "BRIEF"
    ], [(
        "CAMP_LILLE_20261215", "Campagne Lille - lab temps reel", str(workshop),
        "lille_campaign",
        "Promotion nationale -10% sur SKU001 a SKU006 a PAR, LYO, LIL et WEB. "
        "Les objectifs incluent deja la remise. Le mode synthetique reduit de 80% "
        "la demande generee a LIL sur SKU001 et SKU004. Ce parametre du generateur "
        "n'est pas une preuve d'une cause commerciale reelle. Aucun incident de "
        "stock ou de paiement n'est introduit par ce mode."
    )])
    contract = {
        "version": "2.0-realtime", "workshop_date": str(workshop),
        "history_start_inclusive": str(start), "history_end_exclusive": str(workshop),
        "history_rows": len(history), "history_grain": "UTC hour + storeId + SKU",
        "source_sales": "Actual SaleCompleted events from the running Fabric simulator, never bundled fixtures.",
        "keys": {"storeId": ["PAR", "LYO", "LIL", "WEB"], "sku": [p["sku"] for p in products]},
        "timezone": "UTC", "currency": "EUR", "amount_unit": "integer cents",
        "target_basis": "30-minute seeded local promotion simulation; lab planning values, not live actuals.",
        "campaign_rule": "10% national discount; 80% reduction of generated LIL SKU001/SKU004 line demand.",
        "date_note": "Historical reference is synthetic; it can contain future dates relative to kit preparation.",
        "limitations": [
            "No realtime event, expected live revenue or prerecorded agent answer is included.",
            "The live outcome is stochastic: report observed figures, not a guaranteed euro shortfall.",
            "History is hourly aggregate, not a receipt export or actual prior-year business history.",
            "Tax is rounded at hourly reference grain; do not reconcile it against live per-line tax rounding.",
            "Realtime comparison requires an actual configured Snowflake read of Fabric/OneLake.",
        ],
    }
    (ROOT / "data_contract.json").write_text(json.dumps(contract, indent=2) + "\n", encoding="utf-8")
    files = sorted([* (ROOT / "data").glob("*.csv"), ROOT / "simulator_reference.json", ROOT / "data_contract.json"])
    manifest = {
        str(file.relative_to(ROOT)).replace("\\", "/"): {
            "sha256": hashlib.sha256(file.read_bytes()).hexdigest(), "bytes": file.stat().st_size
        } for file in files
    }
    (ROOT / "data_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"history_rows": len(history), "workshop_date": str(workshop), "realtime_sales_bundled": 0}))


if __name__ == "__main__":
    main()
