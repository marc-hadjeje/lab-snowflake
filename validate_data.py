"""Validate the distributed references locally; does not validate cloud connectivity."""

import csv
import datetime as dt
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def rows(name):
    with (ROOT / "data" / name).open(encoding="utf-8", newline="") as stream:
        yield from csv.DictReader(stream)


def check(condition, message):
    if not condition:
        raise ValueError(message)


def main():
    manifest = json.loads((ROOT / "data_manifest.json").read_text(encoding="utf-8"))
    for name, metadata in manifest.items():
        payload = ROOT.joinpath(*name.split("/")).read_bytes()
        check(hashlib.sha256(payload).hexdigest() == metadata["sha256"], "Checksum mismatch: " + name)
        check(len(payload) == metadata["bytes"], "File size mismatch: " + name)
    contract = json.loads((ROOT / "data_contract.json").read_text(encoding="utf-8"))
    reference = json.loads((ROOT / "simulator_reference.json").read_text(encoding="utf-8"))
    product_rows = list(rows("dim_product.csv"))
    stores = {row["STORE_ID"]: row for row in rows("dim_store.csv")}
    products = {row["SKU"]: row for row in product_rows}
    check(len(stores) == 4 and len(products) == 6, "Unexpected dimensions")
    for p in reference["products"]:
        check(int(products[p["sku"]]["UNIT_GROSS_CENTS"]) == p["unitGrossCents"], "Price mismatch")
        check(products[p["sku"]]["PRODUCT_NAME"] == p["name"], "Name mismatch")
    seen, days = set(), set()
    start = dt.date.fromisoformat(contract["history_start_inclusive"])
    end = dt.date.fromisoformat(contract["history_end_exclusive"])
    count = 0
    for row in rows("sales_history_hourly.csv"):
        stamp = dt.datetime.fromisoformat(row["HOUR_START_UTC"].replace("Z", "+00:00"))
        key = (row["HOUR_START_UTC"], row["STORE_ID"], row["SKU"])
        check(key not in seen, "Duplicate history grain")
        seen.add(key)
        days.add(stamp.date())
        check(start <= stamp.date() < end and stamp.minute == stamp.second == 0, "Invalid historical date")
        check(row["STORE_ID"] in stores and row["SKU"] in products, "Unknown historical key")
        check(row["CHANNEL"] == stores[row["STORE_ID"]]["CHANNEL"], "Channel mismatch")
        check(int(row["GROSS_CENTS"]) == int(row["NET_CENTS"]) + int(row["TAX_CENTS"]), "Amount mismatch")
        check(int(row["GROSS_CENTS"]) == int(row["QUANTITY"]) * int(products[row["SKU"]]["UNIT_GROSS_CENTS"]), "Price/volume mismatch")
        check(row["CURRENCY"] == "EUR" and row["DATA_KIND"] == "SYNTHETIC_REFERENCE", "Unlabelled reference")
        count += 1
    check(count == 210240 == contract["history_rows"] and len(days) == 365, "Incomplete history")
    target_rows = list(rows("sales_target_rate.csv"))
    targets = {(r["STORE_ID"], r["SKU"]) for r in target_rows}
    check(len(target_rows) == len(targets) == 24, "Invalid targets")
    for row in target_rows:
        check(row["STORE_ID"] in stores and row["SKU"] in products, "Unknown target key")
        check(float(row["TARGET_UNITS_PER_MINUTE"]) > 0 and int(row["PLANNED_DISCOUNT_BPS"]) == 1000, "Invalid target")
    check(not list(ROOT.rglob("*.ndjson")), "Realtime fixtures must not be bundled")
    campaign = list(rows("campaign.csv"))
    check(len(campaign) == 1 and campaign[0]["WORKSHOP_DATE"] == str(end), "Campaign date mismatch")
    check({r["CAMPAIGN_ID"] for r in target_rows} == {campaign[0]["CAMPAIGN_ID"]}, "Campaign key mismatch")
    for sku in ("SKU001", "SKU004"):
        ratio = reference["unitsPerMinute"]["lille_campaign"]["LIL:" + sku] / reference["unitsPerMinute"]["promotion"]["LIL:" + sku]
        check(0.1 < ratio < 0.35, "Targeted Lille mode was not calibrated correctly")
    print(json.dumps({"history_rows": count, "history_days": len(days), "target_rows": len(target_rows),
                      "workshop_date": str(end), "realtime_sales_bundled": 0, "failures": []}))


if __name__ == "__main__":
    main()
