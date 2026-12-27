"""Read-only BINA quote reader. Publish immutable compressed partitions, then switch the manifest."""
import datetime as dt
import gzip
import hashlib
import json
import os
import sys
from collections import defaultdict

import pymssql
import requests

BUCKET = "sales-bina-quotes"
BLOCK = 2000
HEADERS = """
SELECT h.MisparDFHatsa num, h.TarikKabala issued, h.Kodlako code, h.ShemLako customer,
 h.Koteret title, h.Soken rep, h.Kamut qty, h.MhirLako price, h.MatbeaMismah currency,
 h.MhirMatbea currency_text, l.ShemLako card
FROM dbo.DFHatsRashi h LEFT JOIN dbo.Lakohot l ON h.Kodlako=l.KodLako
WHERE ISNULL(h.Classified,0)=0 AND h.MisparDFHatsa BETWEEN %s AND %s ORDER BY h.MisparDFHatsa
"""
PARTS = """
SELECT MisparRashi num, ShemAvoda title, Kamut qty, Godel size, Amudim pages, Zevaim colors
FROM dbo.DFHatsNigrar WHERE MisparRashi BETWEEN %s AND %s ORDER BY MisparRashi, MisparAvoda
"""
GENERAL = """
SELECT h.MisparHatsa num, h.TarikHatsa issued, h.KodLako code, h.ShemLako customer,
 h.Koteret title, h.Soken rep, NULL qty, h.SahSofi price, h.MatbeaMismah currency,
 NULL currency_text, l.ShemLako card
FROM dbo.HatsaotRashi h LEFT JOIN dbo.Lakohot l ON h.KodLako=l.KodLako ORDER BY h.MisparHatsa
"""
ITEMS = """
SELECT KodSug num, TeorParit title, Kamut qty, NULL size, NULL pages, NULL colors
FROM dbo.HatsaotNigrar WHERE SugReshuma=14 ORDER BY KodSug, LineNumber, RecordID
"""
CRM = """
SELECT DISTINCT m.MisparKashur num, p.RecordId crm, p.PoneShem customer
FROM dbo.MismahimKshurim m JOIN dbo.pniot p ON p.RecordId=m.MisparRashi
WHERE m.SugRashi=35 AND m.SugKashur=6 ORDER BY num,crm
"""


def clean(value):
    return " ".join(str(value or "").split())


def positive(n):
    return float(n) if n and n > 0 else None


def extract(db, start, end, general=False):
    def read(sql, params=()):
        with db.cursor() as cur:
            cur.execute("SET LOCK_TIMEOUT 2500")
            cur.execute(sql + " OPTION (MAXDOP 1)", params)
            return cur.fetchall()

    parts = defaultdict(list)
    links = defaultdict(list)
    args = () if general else (start, end)
    if not general:
        for r in read(CRM):
            links[r["num"]].append([r["crm"], clean(r["customer"])])
    for r in read(ITEMS if general else PARTS, args):
        parts[r["num"]].append(dict(title=clean(r["title"]), quantity=positive(r["qty"]),
                                   size=clean(r["size"]), pages=positive(r["pages"]), colors=positive(r["colors"])))
    groups = defaultdict(list)
    seen = set()
    for r in read(GENERAL if general else HEADERS, args):
        n = r["num"]
        if n in seen:
            raise ValueError("duplicate quote key")
        seen.add(n)
        name = clean(r["customer"])
        card = clean(r["card"])
        shared = r["code"] in (50319, 518358, 520871) or "הצעות מחיר" in card or "הצעות לדיגיטל" in card
        # Never grant card access to a quote whose name disagrees with its master record.
        code = r["code"] if not shared and name and name == card else None
        date = r["issued"]
        currency = clean(r["currency_text"])
        groups["general" if general else str(n // BLOCK)].append(dict(
            id=("sales-" if general else "print-") + str(n), number=n,
            date=date.date().isoformat() if date and date.year > 1900 else None,
            customer=name, code=code, rep=clean(r["rep"]) if shared else "",
            title=clean(r["title"]), quantity=positive(r["qty"]), price=positive(r["price"]),
            currency=currency or None, parts=parts[n], crm=links[n]))
    return groups


def publish(db, url, key, full=False):
    session = requests.Session()
    session.headers.update({"apikey": key, "authorization": "Bearer " + key})
    base = url + "/storage/v1"
    def request(method, path, **kwargs):
        response = session.request(method, base + path, timeout=45, allow_redirects=False, **kwargs)
        if not 200 <= response.status_code < 300:
            raise RuntimeError("Storage status " + str(response.status_code))
        return response

    buckets = request("GET", "/bucket").json()
    bucket = next((b for b in buckets if b["id"] == BUCKET), None)
    if not bucket:
        request("POST", "/bucket", json={"id": BUCKET, "name": BUCKET, "public": False})
    if request("GET", "/bucket/" + BUCKET).json()["public"] is not False:
        raise RuntimeError("private storage required")
    path = "/object/" + BUCKET + "/"
    exists = request("POST", "/object/list/" + BUCKET, json={"prefix": "", "search": "index.json"}).json()
    old = request("GET", path + "index.json").json() if exists else {}
    previous = old.get("files", {})
    now = dt.datetime.now(dt.timezone.utc)
    full = full or not previous or (now - dt.datetime.fromisoformat(old["full"])).days >= 1
    start = 0 if full else max(0, (old["max"] // BLOCK - 1) * BLOCK)
    with db.cursor() as cur:
        cur.execute("SELECT MAX(MisparDFHatsa) n FROM dbo.DFHatsRashi OPTION (MAXDOP 1)")
        end = cur.fetchone()["n"]
    if not end or end < old.get("max", 0):
        raise ValueError("source regressed")
    groups = {}
    # Keep individual result sets bounded and avoid re-reading the archive every hour.
    for lo in range(start, end + 1, BLOCK * 5):
        groups.update(extract(db, lo, min(lo + BLOCK * 5 - 1, end)))
    groups.update(extract(db, 0, 0, True))
    if not groups.get("general") or not any(q["number"] == end for q in groups[str(end // BLOCK)]):
        raise ValueError("incomplete read")
    files = {k: v for k, v in previous.items() if k != "general" and int(k)*BLOCK < start}
    changed = 0
    for k, rows in groups.items():
        data = gzip.compress(json.dumps(rows, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode(), mtime=0)
        sha = hashlib.sha256(data).hexdigest()
        if previous.get(k, {}).get("sha") != sha:
            request("POST", path + sha + ".gz", data=data, headers={"Content-Type": "application/octet-stream", "x-upsert": "true"})
            changed += 1
        files[k] = {"sha": sha, "count": len(rows)}
    count = sum(x["count"] for x in files.values())
    if count < old.get("count", 0) * 0.99:
        raise ValueError("unexpected coverage loss")
    index = dict(files=files, count=count, max=end, synced=now.isoformat(), full=now.isoformat() if full else old["full"])
    request("POST", path + "index.json", json=index, headers={"x-upsert": "true", "cache-control": "max-age=0"})
    print(json.dumps({"count": count, "changed": changed, "full": full, "synced": index["synced"]}))


if __name__ == "__main__":
    env = os.environ
    if env["BINA_SQL_USER"].lower() != "bina_readonly":
        raise ValueError("BINA read-only account required")
    with pymssql.connect(server=env["BINA_SQL_SERVER"], database=env["BINA_SQL_DB"],
                         user=env["BINA_SQL_USER"], password=env["BINA_SQL_PASSWORD"],
                         charset="UTF-8", login_timeout=6, timeout=40, as_dict=True, autocommit=True) as db:
        publish(db, env["NEXT_PUBLIC_SUPABASE_URL"], env["SUPABASE_SERVICE_ROLE_KEY"], "--full" in sys.argv)
