"""BINA read-only extract. Dry run unless --publish. Only private Gestelit Storage is writable."""
import datetime as dt
import gzip
import hashlib
import json
import os
import re
import sys
from collections import defaultdict
from zoneinfo import ZoneInfo
import pymssql
import requests

BUCKET = "bina-procurement-v1"
# No SELECT *, free-form internal notes, contact, bank, tax or account data.
DOCS = {
    "requests": (
        "Bakasha",
        "MisparBakasha",
        "TarikBakasha",
        "TarikAspaka due, MisparTovin linked",
    ),
    "orders": (
        "Tovin",
        "MisparTovin",
        "TarikTovin",
        "TarikAspaka due, MisparHeshbonitSapak linked",
    ),
    "delivery": (
        "TMSapak",
        "MisparTMSapak",
        "TarikTMSapak",
        "MisparTovin linked, MisparHeshbonitSapak invoice",
    ),
    "invoices": (
        "HeshSapak",
        "MisparHeshSapak",
        "Tarik",
        "MisparTovin linked,MatbeaMatah currency, MisparYevu importRef, MisparReshumon customs, TarikReshumon customsDate, Mam vat",
    ),
    "credits": ("ZikSapak", "MisparZikSapak", "TarikZikSapak", "MatbeaMatah currency"),
    "returns": (
        "HakzaraSapak",
        "MisparHakzaraSapak",
        "TarikHakzara",
        "MisparTMSapak linked",
    ),
    "proforma": ("ProfSapak", "MisparProfSapak", "Tarik", "MisparTovin linked"),
    "imports": (
        "Yevu",
        "MisparYevu",
        "TarikYevu",
        "Asmakta ref, MisparReshumon customs, TarikReshumon customsDate,"
        + ",".join(
            f"Pratim_{i}, SahMhir_{i}, SahMat_{i}, SahSahr_{i}, AhozMe_{i}"
            for i in range(12)
        ),
    ),
}
EXTRA = {
    "importOrders": """MisparTovin doc,ShnatAvoda yr,TarikTovin d,TarikAspaka due,KodSapak vendor,ShemSapak name,
       MisparHeshbonitSapak invoice,Status state,Hearot priceNotes FROM dbo.TovinRashi
       WHERE LTRIM(RTRIM(Koteret)) = N'ייבוא'""",
    "vendors": "KodSapak id,ShemSapak name,KvoSapak category,EngMedina country,IrSapak city FROM dbo.Sapakim",
    "stock": """KodParit id,TeorParit label,KvoParit category,YhidatMidaRechisha unit,NihulMlay managed,
      KamutBeMlay stock,KamutMuzmanMeSapak ordered,NekodatHazmana minimum,TarikRechishaAharon lastBuy,
      SapakRechishaAharon vendor FROM dbo.paritim""",
    "warehouses": "RecordId id,KodParit item,IdFormZtables warehouse,Kamut qty FROM dbo.MlayMahsanim",
    "links": "RecordID id,SugRashi kind,RecIDRashi line,SugKashur otherKind,RecIDKashur otherLine FROM dbo.TovinKshurim",
    "freight": """RecordID id,kodsapak vendor,TarikRishum created,Status state,MisparShtar bill,MisparBakasha request,
       MisparHeshMeshaleah invoice,TarikHeshMehsaleah invoiceDate,TarikMeshoar eta,TarikBafoal arrival,YevuaYami sea FROM dbo.YevuTovin""",
    "shipments": """RecordID id,RecIdTik fileId,Sug kind,MisparTo doc,ShnatTo yr,TarikRishum created,MisparProforma proforma,
       TarikYezia departure,TarikYeziaBafoal actualDeparture,MisparHeshYevu invoice,Status state FROM dbo.YevuTovinNig""",
    "costs": "RecordID id,MiparYevu fileId,MisparHeshSapak doc,ShantHeshSapak yr,KodParit item,ErechMlay amount,Shar fx,IDFromNigrar line FROM dbo.YevuAluyot",
    "tariffs": "recordID id,KodSapak vendor,KodParit item,TarikIdkun updated,"
    + ",".join(
        f"AdKamut_{i},MhirSale_{i},AvorYehidotSale_{i},MatbeaSale_{i}" for i in range(8)
    )
    + " FROM dbo.MhironSapak",
    "movements": "RecordID id,KodParit item,Tarik d,SugTnua kind,SugMismah docType,MisparMismah doc,Kamut qty,Mahsan warehouse FROM dbo.TnuotMlay",
    "allocations": "RecordID id,KodParit item,Tarik d,MisparAvoda job,Kamut qty,Mahsan warehouse FROM dbo.DFMlay",
}


def read(db, fields):
    with db.cursor() as c:
        c.execute("SELECT " + fields + " OPTION (MAXDOP 1)")
        for row in c:
            yield {
                k: v.date().isoformat()
                if isinstance(v, dt.datetime)
                else v.strip()
                if isinstance(v, str)
                else v
                for k, v in row.items()
                if v is not None
            }


def paper_prices(row):
    # Keep only structured facts. Neither the browser nor the AI gets free text from Hearot.
    notes = row.pop("priceNotes", "")
    prices = []
    for line in notes.splitlines():
        # A rate, freight charge or line-specific exception is not a paper price.
        if re.search(r"שער|הובלה|הובלות|ביטוח|עמיל|משלוח", line):
            continue
        if "סעיף" in line:
            row["priceReview"] = True
            continue
        matches = list(
            re.finditer(
                r"(?<![.,0-9])([0-9]{3,4}(?:[.][0-9]{1,2})?)\s*(דולר|[$]|USD|אירו|יורו|€|EUR|ש[\"״]ח|₪)",
                line,
                re.I,
            )
        )
        if len(matches) != 1:
            if len(matches) > 1:
                row["priceReview"] = True
            continue
        token = matches[0]
        currency = token[2].upper()
        if currency in ("₪", 'ש"ח', "ש״ח") and not re.search("טון|טונ", line):
            continue
        band = re.search(
            r"(\d{2,3})(?:\s*[-–]\s*(\d{2,3}))?\s*גר", line[: token.start()]
        )
        if not band and re.search(r"גרם|ג[״\"]ר|גר׳", line):
            row["priceReview"] = True
            continue
        prices.append(
            dict(
                price=float(token[1]),
                currency="USD"
                if currency in ("$", "דולר", "USD")
                else "EUR"
                if currency in ("אירו", "יורו", "€", "EUR")
                else "ILS",
                low=int(band[1]) if band else None,
                high=int(band[2] or band[1]) if band else None,
            )
        )
    row["prices"] = prices
    row["termsReview"] = bool(re.search("שחרור|שיחרור|משוחרר|הובל|%", notes))
    return row


def extract(db, year, full):
    for kind, (table, num, date, more) in DOCS.items():
        by_year = defaultdict(lambda: {"headers": [], "lines": []})
        where = "" if full else f" WHERE ShnatAvoda >= {year-1}"
        for h in read(
            db,
            f"{num} doc,ShnatAvoda yr,KodSapak vendor,ShemSapak name,{date} d,SahSofi total,MatbeaMismah base,Shar fx,{more} FROM dbo.{table}Rashi"
            + where,
        ):
            by_year[h.get("yr", 0)]["headers"].append(h)
        vendor = "" if kind in ("orders", "requests", "imports") else ",KodSapak vendor"
        if kind == "invoices":
            vendor += ",MisparTovin orderNo"
        fx = (
            "AlutYehida landedUnitCost,IDFromNigrar sourceLine"
            if kind == "imports"
            else "ErechMtbea fx"
        )
        for detail in read(
            db,
            f"""RecordID id,KodSug doc,ShnatAvoda yr,KodParit item,TeorParit label,Kamut qty,Yehida unit,
            Mhir price,Matbea currency,{fx},Sahacol amount,Hanaha discount{vendor} FROM dbo.{table}Nigrar"""
            + where,
        ):
            by_year[detail.get("yr", 0)]["lines"].append(detail)
        for yr, value in by_year.items():
            for rows in value.values():
                rows.sort(
                    key=lambda x: (x.get("doc", 0), x.get("vendor", 0), x.get("id", 0))
                )
            yield kind + "-" + str(yr), value
    for kind, fields in EXTRA.items():
        if kind in ("movements", "allocations") and not full:
            continue
        yield (
            kind,
            sorted(
                (
                    paper_prices(r) if kind == "importOrders" else r
                    for r in read(db, fields)
                ),
                key=lambda x: str(x["doc"] if kind == "importOrders" else x["id"]),
            ),
        )


def run(db, publish, full, output=None):
    now = dt.datetime.now(dt.timezone.utc)
    year = now.astimezone(ZoneInfo("Asia/Jerusalem")).year
    old = {}
    if publish:
        url = os.environ["NEXT_PUBLIC_SUPABASE_URL"]
        key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
        assert url == "https://nuhbytocovtywdrgwgzk.supabase.co"
        session = requests.Session()
        session.headers.update({"apikey": key, "Authorization": "Bearer " + key})

        def call(method, path, **kwargs):
            r = session.request(
                method,
                url + "/storage/v1/" + path,
                timeout=60,
                allow_redirects=False,
                **kwargs,
            )
            if not 200 <= r.status_code < 300:
                raise RuntimeError(f"storage {r.status_code}: {path[:45]}")
            return r

        if not any(b["id"] == BUCKET for b in call("GET", "bucket").json()):
            call("POST", "bucket", json={"id": BUCKET, "name": BUCKET, "public": False})
        if call("GET", "bucket/" + BUCKET).json()["public"] is not False:
            raise RuntimeError("bucket must be private")
        prefix = "object/" + BUCKET + "/"
        if call(
            "POST", "object/list/" + BUCKET, json={"prefix": "", "search": "index.json"}
        ).json():
            old = call("GET", prefix + "index.json").json()
    full = (
        full
        or not old
        or (now - dt.datetime.fromisoformat(old["full"])).days >= 1
        or old.get("year") != year
    )
    previous = old.get("files", {})
    files = {
        k: v
        for k, v in previous.items()
        if not full
        and (
            k in ("movements", "allocations")
            or ("-" in k and int(k.split("-")[1]) < year - 1)
        )
    }
    changed = 0
    batches = extract(db, year, full)
    for k, rows in batches:
        data = gzip.compress(
            json.dumps(
                rows,
                ensure_ascii=False,
                allow_nan=False,
                default=str,
                separators=(",", ":"),
            ).encode(),
            compresslevel=5,
            mtime=0,
        )
        sha = hashlib.sha256(data).hexdigest()
        if output:
            (output / (k + ".gz")).write_bytes(data)
        if publish and previous.get(k, {}).get("sha") != sha:
            call(
                "POST",
                prefix + sha + ".gz",
                data=data,
                headers={
                    "Content-Type": "application/octet-stream",
                    "x-upsert": "true",
                },
            )
            if (
                hashlib.sha256(call("GET", prefix + sha + ".gz").content).hexdigest()
                != sha
            ):
                raise ValueError("verification failed")
            changed += 1
        files[k] = dict(
            sha=sha,
            rows=len(rows["lines"] if isinstance(rows, dict) else rows),
            headers=len(rows["headers"]) if isinstance(rows, dict) else 0,
        )
    stats = {
        kind: [
            sum(v[c] for k, v in files.items() if k.split("-")[0] == kind)
            for c in ("headers", "rows")
        ]
        for kind in [*DOCS, *EXTRA]
    }
    for k, v in previous.items():
        if any(
            files.get(k, {}).get(field, 0) < v[field] * 0.97
            for field in ("rows", "headers")
        ):
            raise ValueError("coverage drop: " + k)
    if any(
        not stats[k][1]
        for k in ("orders", "requests", "invoices", "delivery", "vendors", "stock")
    ):
        raise ValueError("missing source")
    index = dict(
        version=1,
        year=year,
        files=files,
        stats=stats,
        synced=now.isoformat(),
        full=now.isoformat() if full else old["full"],
    )
    if publish:
        call(
            "POST",
            prefix + "index.json",
            json=index,
            headers={"x-upsert": "true", "cache-control": "max-age=0"},
        )
    print(
        json.dumps(
            dict(
                published=publish, changed=changed, stats=stats, synced=index["synced"]
            )
        )
    )


if __name__ == "__main__":
    env = os.environ
    if (
        env["BINA_SQL_USER"].lower() != "bina_readonly"
        or env["BINA_SQL_DB"].lower() != "binaw1"
    ):
        raise ValueError("BINA read-only account required")
    with pymssql.connect(
        server=env["BINA_SQL_SERVER"],
        database=env["BINA_SQL_DB"],
        user=env["BINA_SQL_USER"],
        password=env["BINA_SQL_PASSWORD"],
        charset="UTF-8",
        login_timeout=8,
        timeout=45,
        as_dict=True,
        autocommit=True,
    ) as db:
        run(db, "--publish" in sys.argv, "--full" in sys.argv)
