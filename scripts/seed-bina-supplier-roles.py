"""Classify known invoice suppliers in Gestelit. Insert only; preserve every existing decision."""
import gzip
import hashlib
import json
import os
import re
import sys
import requests

RAW = {
    "ספקי נייר",
    "ספק נייר",
    "הספקת נייר",
    "יבוא נייר",
    "ספקי צבע",
    "ספקי חומרי עזר",
    "דבק",
    "לכות",
    "ניילון",
    "גלילים",
    "ספקי פלטות וח. גרפיק",
    "אריזות קרטון",
    "ספקי אריזה",
    "ספירלות",
    "פלסטיקים",
    "סלילי ברזל\\גומיות",
    "גומיות",
    "ניילון שרינק",
    "סרט  קשירה",
}
SUB = {
    "בית דפוס",
    "כריכה קשה",
    "עבודות חוץ",
    "גרפיקה/בתי דפוס",
    "כריכיות",
    "כריכיה",
    "הדבקות/למינציות",
    "למינציות /מבלטים",
    "עיבוד שבבי חריטה",
    "כריכה בדבק חם",
    "שטנץ",
}
# Exact approved source identities: import-tagged purchase orders and overseas addresses or customs declarations.
OVERSEAS = {
    623605: "KORAB",
    623585: "LECTA",
    65138: "GOLDEN PAPER COMPANY LIMITED",
    623445: "COPAP INC",
}


def classify(v, local_vat, import_orders):
    code = v["id"]
    group = v.get("category", "").strip()
    foreign = (
        code in import_orders and OVERSEAS.get(code) == v.get("name", "").upper()
    ) or group == 'ספקי נייר  - חו"ל'
    if foreign or group in RAW:
        role = "raw_material"
    elif group in SUB or group in {
        "למינציה",
        "למינציה UV",
        "קפסולציה/למינציות",
        "למינציה שטנץ והדבקה",
    }:
        role = "subcontractor"
    elif group in {"שילוח ימי", "עמילות מכס", "שילוח בינלאומי"}:
        role = "import_forwarder"
    elif group in {
        "תחזוקת מכונות",
        "שירותי מחשב ותוכנה",
        "שירותים כלליים",
        "חשמל",
        "חשמל לתעשיה",
        "צרכי משרד",
        "קירור ומיזוג",
        "שירותי אחזקה",
        "שרות חשמל",
        "הובלה",
        "הובלות",
        "שליחים",
        "הובלות  ושליחויות",
        "מכונת שטיפה",
        "מלגזות",
        "מדחסים",
        "כלי עבודה",
        "עגלת משטחים",
    }:
        role = "other"
    else:
        return None
    origin = "unknown"
    if foreign:
        origin = "import"
    elif (
        local_vat
        and re.search("[א-ת]", v.get("city", ""))
        and code not in import_orders
        and group != "יבוא נייר"
    ):
        origin = "local"
    why = (
        "ספק נייר מחו״ל לפי קבוצת הספק או הזמנות יבוא בבינה"
        if foreign
        else "קבוצת ספק בבינה · " + group
    )
    if origin == "local":
        why += " · כתובת מקומית וחשבונית עם מע״מ"
    return dict(
        supplier_code=code,
        role=role,
        origin_region=origin,
        notes=why,
        updated_by="BINA procurement seed v1",
    )


if __name__ == "__main__":
    url = os.environ["NEXT_PUBLIC_SUPABASE_URL"]
    if url != "https://nuhbytocovtywdrgwgzk.supabase.co":
        raise ValueError("unexpected target")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    session = requests.Session()
    session.headers.update({"apikey": key, "Authorization": "Bearer " + key})

    def get(path):
        r = session.get(url + path, timeout=45, allow_redirects=False)
        r.raise_for_status()
        return r

    base = "/storage/v1/object/bina-procurement-v1/"
    meta = get(base + "index.json").json()

    def load(k):
        sha = meta["files"][k]["sha"]
        raw = get(base + sha + ".gz").content
        if hashlib.sha256(raw).hexdigest() != sha:
            raise ValueError("bad block")
        return json.loads(gzip.decompress(raw))

    year = meta["year"]
    active = set()
    vat = set()
    for yr in sorted(
        int(k.split("-")[1]) for k in meta["files"] if k.startswith("invoices-")
    ):
        for h in load("invoices-" + str(yr))["headers"]:
            active.add(h["vendor"])
            if (h.get("vat") or 0) > 0:
                vat.add(h["vendor"])
    orders = {h["vendor"] for h in load("importOrders")}
    active.update(orders)
    current = get("/rest/v1/supplier_roles?select=supplier_code&limit=2000").json()
    known = {v["supplier_code"] for v in current}
    rows = [
        x
        for v in load("vendors")
        if v["id"] in active - known and (x := classify(v, v["id"] in vat, orders))
    ]
    from collections import Counter

    print(
        "existing",
        len(known),
        "new",
        len(rows),
        "roles",
        Counter(x["role"] for x in rows),
        "source",
        Counter(x["origin_region"] for x in rows),
    )
    if "--apply" in sys.argv and rows:
        r = session.post(
            url
            + "/rest/v1/supplier_roles?on_conflict=supplier_code&select=supplier_code",
            json=rows,
            headers={"Prefer": "resolution=ignore-duplicates,return=representation"},
            timeout=30,
        )
        r.raise_for_status()
        print("inserted", len(r.json()))
