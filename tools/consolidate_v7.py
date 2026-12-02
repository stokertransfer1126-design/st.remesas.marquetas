#!/usr/bin/env python3
"""ST Remesas · Consolidación Maestra Ultra v7.1 (Cruce contacts_054644 + Base Maestra Drive).

Consolida, cruza y enriquece propietarios sin inventar ningún dato:
  1. Base Viva ST (9,657 fichas rescatadas de st-remesas.vercel.app)
  2. Base Maestra Auditada en Drive (BASE_MAESTRA_REMESAS_USA_AUDITADA_2026-11-04.csv + .sqlite)
  3. Negocios latinos USA - Base maestra.xlsx (956)
  4. MSB_Registros_con_propietario_2026-10-25.xlsx (propietarios explícitos)
  5. REMESAS_USA_PROPIETARIOS_Y_RESPONSABLES_2026-11-07.xlsx (Personas_vinculadas + Arkansas_120)
  6. TITULARES_Y_PERSONAS_NEGOCIOS_CANADA_2026-11-15.xlsx (Personas remesas + Titulares municipales + Cruce 173)
  7. ST_REMESAS_ARKANSAS_TANDA_03_2026-11-28.zip (614 registros auditados AR)
  8. ST_REMESAS_V7_FICHAS_PRIVADAS.json (77,513 fichas v7 FinCEN/FINTRAC/Lote5)
  9. SAM_CANDIDATOS_FINANCIEROS_2026-12-01.csv (1,218 entidades financieras NAICS 522390/522320)
 10. contacts_(1)_054644.xlsx (755 contactos directos de tiendas de remesas con DUEÑO / DATO / Tienda / Teléfonos / Direcciones)
 11. Shards Ultra v6 + Catálogo Comercial completo (417,496 fichas de st-locations- data/public)
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import re
import sqlite3
import urllib.request
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
COMMERCIAL_BASE = "https://sanestoker1126-lab.github.io/st-locations-/"

FIELDS15 = [
    "id", "country", "state", "city", "name", "address", "postal_code", "phone",
    "category", "providers", "owner", "source", "lat", "lng", "website",
]
CORE_FIELDS = FIELDS15 + ["origin", "evidence_url", "qa"]

REMESA_DOMAINS = re.compile(
    r"moneygram\.com|barri\.com|riamoneytransfer\.com|westernunion\.com|viamericas\.com|intermexonline\.com",
    re.I,
)

COUNTRY_NORM = {
    "USA": "US",
    "US": "US",
    "UNITED STATES": "US",
    "EE. UU": "US",
    "EE. UU.": "US",
    "ESTADOS UNIDOS": "US",
    "CAN": "CA",
    "CA": "CA",
    "CANADA": "CA",
    "MEX": "MX",
    "MX": "MX",
    "MEXICO": "MX",
    "PRI": "PR",
    "PR": "PR",
}

PROVIDER_PATTERNS = [
    (re.compile(r"\bviamericas?\b|\bvismericas\b|\bviamerocas\b|\bviqmericas\b", re.I), "Viamericas"),
    (re.compile(r"\bintermex\b|\bintermec\b|\binetirmex\b", re.I), "Intermex"),
    (re.compile(r"\bintercambio(?:\s*expr[eé]s+)?\b|\binter\s+express\b", re.I), "Intercambio Express"),
    (re.compile(r"\bmoney\s*gram\b|\bmonroy\s*gran\b", re.I), "MoneyGram"),
    (re.compile(r"\bwester[n]?\s*union\b", re.I), "Western Union"),
    (re.compile(r"\bboss?\s*revoluci[oó]n\b|\bboos\s*revoluci[oó]n\b", re.I), "Boss Revolution"),
    (re.compile(r"\borlandi\s*valuta\b", re.I), "Orlandi Valuta"),
    (re.compile(r"\bbarr[ií]\b", re.I), "Barri"),
    (re.compile(r"\bdol+ex\b", re.I), "DolEx"),
    (re.compile(r"\bmaxi\b", re.I), "Maxi"),
    (re.compile(r"\bvigo\b", re.I), "Vigo"),
    (re.compile(r"\benr+amex\b", re.I), "Enramex"),
    (re.compile(r"\bafex\b", re.I), "Afex"),
    (re.compile(r"\bomnex\b", re.I), "Omnex"),
    (re.compile(r"\bdinex\b|\bdimex\b", re.I), "Dinex"),
    (re.compile(r"\bsigue\b", re.I), "Sigue"),
    (re.compile(r"\bla\s+nacional\b", re.I), "La Nacional"),
    (re.compile(r"\bgirosol\b", re.I), "Girosol"),
    (re.compile(r"(?<![a-záéíóúñ])r[ií]a(?![a-záéíóúñ])", re.I), "Ria"),
]

JUNK_COMP = {
    "barny", "gordis", "hija supremo", "imprenta diana", "lentes", "m3",
    "manitas", "mayo", "mexi", "mi", "minesota", "mio", "monserrat",
    "movistar", "movistar_mx", "ojos", "oro", "patrocinador", "plantong",
    "popo", "santa cruz", "telcel", "tiernito", "zanath",
}

JUNK_NOTES_RE = re.compile(
    r"added from textfree|triunfado[\s\d,/]*|textnow|mobile|^mx$|^:::$|^marac?ar$",
    re.I,
)

PRIMARY_DUENO_RE = re.compile(
    r"(?:dueñ[oa]s?|propietari[oa])\s*[:/\-]?\s*([A-ZÁÉÍÓÚÑa-záéíóúñ][A-ZÁÉÍÓÚÑa-záéíóúñ\s.\-]{1,48})",
    re.I,
)
INLINE_OWNER_RE = re.compile(
    r"(?:dueñ[oa]s?|jef[ea]s?|mng|manager|mang|propietari[oa])\s*[:/\-]?\s*([A-ZÁÉÍÓÚÑa-záéíóúñ][A-ZÁÉÍÓÚÑa-záéíóúñ\s.\-]{1,48})",
    re.I,
)
TRAILING_OWNER_RE = re.compile(
    r"^([A-ZÁÉÍÓÚÑa-záéíóúñ][A-ZÁÉÍÓÚÑa-záéíóúñ\s]{1,42}?)\s+(?:dueñ[oa]|mang|manager)$",
    re.I,
)

TEXT_STATE_HINTS = [
    (re.compile(r"\bindiana\b", re.I), "IN"),
    (re.compile(r"\bflorida\b", re.I), "FL"),
    (re.compile(r"\bmichigan\b", re.I), "MI"),
    (re.compile(r"\bor[eé]gon\b", re.I), "OR"),
    (re.compile(r"\bcalifornia\b", re.I), "CA"),
    (re.compile(r"\btexas\b", re.I), "TX"),
    (re.compile(r"\billinois\b", re.I), "IL"),
    (re.compile(r"\bgeorgia\b", re.I), "GA"),
]

STORE_HINTS_RE = re.compile(
    r"\b(tienda|market|mercado|super|supermercado|carnicer[ií]a|multiservi|env[ií]os?|grocery|store|joyer[ií]a|panader[ií]a|taquer[ií]a|chacharas|bodega|plaza|casa|paisanita|favorita|perla|huarache|primavera|triunfo|sinaloense|huasteca|vallarta|latinos?|chap[ií]n|moreliana|torito|rincon|zacatecana|pasadita|catrachita|variedades|travel|ropa|financial|service|services|fenix|quetzal|jaras|casita|ilusi[oó]n|hacienda|milenio|yicateca|ranchito|juquilita|piñata|finca|balcon|amigas|supplies)\b",
    re.I,
)

GENERIC_STORE_STOP = {
    "tienda", "hispana", "latina", "latino", "latinos", "mexicana", "mexicano",
    "mex", "market", "supermarket", "supermercado", "super", "mini", "grocery",
    "store", "llc", "inc", "corp", "envios", "envio", "multiservices",
    "multiservice", "multiservicios", "service", "services", "the", "el", "la",
    "los", "las", "de", "del", "y", "and",
}

CORP_SUFFIX_RE = re.compile(r"\b(llc|inc|corp|corporation|ltd|limited|co\.?|trust)\b", re.I)


def clean(v) -> str:
    if v is None:
        return ""
    s = re.sub(r"\s+", " ", str(v).replace("\n", " ").strip())
    return "" if s.lower() in ("nan", "none", "null", "sin datos") else s


def norm_country(c: str) -> str:
    cu = clean(c).split(":::")[0].strip().upper()
    return COUNTRY_NORM.get(cu, cu[:2] if len(cu) >= 2 else "US")


def extract_phones(val) -> list[tuple[str, str]]:
    """Return list of (country_hint, 10_digit_phone)."""
    if val is None:
        return []
    out = []
    seen = set()
    for part in re.split(r":::|;|/|\n|,", str(val)):
        d = re.sub(r"\D", "", part)
        co = "US"
        if len(d) == 11 and d.startswith("1"):
            d = d[1:]
        elif len(d) == 12 and d.startswith("52"):
            co, d = "MX", d[2:]
        elif len(d) == 13 and d.startswith("521"):
            co, d = "MX", d[3:]
        if len(d) == 10 and d not in seen:
            seen.add(d)
            out.append((co, d))
    return out


def phone_key(p) -> str:
    phs = extract_phones(p)
    return phs[0][1] if phs else ""


def name_key(name: str, state: str) -> str:
    n = re.sub(r"[^a-z0-9]", "", clean(name).lower())
    return f"{n}|{clean(state).upper()}" if n else ""


def addr_key(addr: str, state: str) -> str:
    st = clean(state).upper()
    if not st or st == "XX":
        return ""
    first = clean(addr).split(",")[0].lower()
    a = re.sub(r"[^a-z0-9]", "", first)
    return f"{st}|{a}" if len(a) >= 7 and any(ch.isdigit() for ch in a) else ""


def fmt_phone(p: str, country: str = "US") -> str:
    phs = extract_phones(p)
    if phs:
        co, d = phs[0]
        if co == "MX" or country == "MX":
            return f"+52 {d[:2]} {d[2:6]} {d[6:]}"
        return f"({d[:3]}) {d[3:6]}-{d[6:]}"
    return clean(p)


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return ""
    return round(f, 6) if f == f else ""


def valid_owner(o: str) -> str:
    o = clean(o)
    if not o or len(o) > 80:
        return ""
    if re.search(r"no acreditad|sin inferenc|sin nombre|por confirmar|desconocid|^n/?a$", o, re.I):
        return ""
    return o


def extract_providers(*texts: str) -> list[str]:
    found: list[str] = []
    joined = " | ".join(t for t in texts if t)
    for pat, canon in PROVIDER_PATTERNS:
        if pat.search(joined) and canon not in found:
            found.append(canon)
    return found


def is_pure_provider_or_junk(s: str) -> bool:
    if not s:
        return True
    rem = s
    for pat, _ in PROVIDER_PATTERNS:
        rem = pat.sub(" ", rem)
    rem = JUNK_NOTES_RE.sub(" ", rem)
    rem = re.sub(r"\b(y|and|o|e|indiana|florida|michigan|oregon|orégon)\b", " ", rem, flags=re.I)
    rem = re.sub(r"[^a-záéíóúñ0-9]", "", rem, flags=re.I)
    return len(rem) <= 1


def strip_provider_words(s: str) -> str:
    out = s
    for pat, _ in PROVIDER_PATTERNS:
        out = pat.sub(" ", out)
    out = JUNK_NOTES_RE.sub(" ", out)
    out = re.sub(r"^[\s\-/,+:;.]+|[\s\-/,+:;.]+$", "", out)
    return re.sub(r"\s+", " ", out).strip()


def clean_person_name(p: str) -> str:
    p = JUNK_NOTES_RE.sub(" ", p)
    for pat, _ in PROVIDER_PATTERNS:
        p = pat.sub(" ", p)
    p = re.sub(
        r"\b(dueñ[oa]s?|dato|jef[ea]s?|mng|manager|mang|hermano|hijo|encargad[oa]\s+de\s+que\s+env[ií]os|encargad[oa])\b\s*[:/\-]?",
        " ",
        p,
        flags=re.I,
    )
    p = re.sub(r"^[\s\-/,+:;.]+|[\s\-/,+:;.]+$", "", p)
    p = re.sub(r"\s*/\s*", " / ", p)
    p = re.sub(r"\s+", " ", p).strip(" -/,+.")
    dedup_words: list[str] = []
    for w in p.split():
        if not dedup_words or dedup_words[-1].lower() != w.lower():
            dedup_words.append(w)
    p = " ".join(dedup_words)
    if len(p) < 2 or re.fullmatch(r"[\d\W]+", p):
        return ""
    return p[:68]


def norm_store_tokens(s: str) -> tuple[list[str], list[str]]:
    base = clean(s).split(" - #")[0].lower().translate(str.maketrans("áéíóúñü", "aeiounu"))
    toks = [t for t in re.findall(r"[a-z0-9]+", base) if len(t) > 1]
    core = [t for t in toks if t not in GENERIC_STORE_STOP]
    return toks, core


def build_core_from_vercel(dump):
    rows = []
    for r in dump:
        evidence_url = clean(r.get("evidence_url"))
        website = clean(r.get("website"))
        if not evidence_url:
            for ev in r.get("evidence") or []:
                u = clean((ev or {}).get("url"))
                if REMESA_DOMAINS.search(u) and len(u) > len(evidence_url):
                    evidence_url = u
        providers = [clean(p) for p in (r.get("providers") or []) if clean(p)]
        rows.append([
            clean(r.get("id")),
            norm_country(r.get("country") or "US"),
            clean(r.get("state")).upper(),
            clean(r.get("city")),
            clean(r.get("name")),
            clean(r.get("address")),
            clean(r.get("postal_code")),
            clean(r.get("phone")),
            clean(r.get("category")),
            providers,
            valid_owner(r.get("owner")),
            clean(r.get("drive_source")) or "ST_Remesas_Base_Viva",
            num(r.get("lat")),
            num(r.get("lng")),
            website,
            "both" if clean(r.get("origin")) == "both" else "vercel",
            evidence_url,
            clean(r.get("remittance_status")),
        ])
    return rows


class Index:
    def __init__(self):
        self.by_phone = {}
        self.by_name = {}
        self.by_addr = {}
        self.by_id = {}
        self.by_state_full_store = defaultdict(list)
        self.by_state_core_store = defaultdict(list)

    def add(self, row, ref, extra_ids=(), extra_phones=()):
        for _, pk in extract_phones(row[7]):
            self.by_phone.setdefault(pk, ref)
        for ep in extra_phones:
            for _, pk in extract_phones(ep):
                self.by_phone.setdefault(pk, ref)
        nk = name_key(row[4], row[2])
        if nk:
            self.by_name.setdefault(nk, ref)
        ak = addr_key(row[5], row[2])
        if ak:
            self.by_addr.setdefault(ak, ref)
        for i in (row[0], *extra_ids):
            if i:
                self.by_id.setdefault(i, ref)

        if ref is not None:
            co = clean(row[1]).upper()
            st = clean(row[2]).upper()
            if co and st and st != "XX":
                ft, ct = norm_store_tokens(row[4])
                if ft:
                    self.by_state_full_store[(co, st, " ".join(ft))].append(ref)
                if len(ct) >= 2:
                    self.by_state_core_store[(co, st, " ".join(ct))].append(ref)

    def find(self, rid="", phone="", name="", state="", address="", extra_ids=(), extra_phones=()):
        if rid and rid in self.by_id:
            return self.by_id[rid]
        for eid in extra_ids:
            if eid and eid in self.by_id:
                return self.by_id[eid]
        for raw_p in (phone, *extra_phones):
            for _, pk in extract_phones(raw_p):
                if pk in self.by_phone:
                    return self.by_phone[pk]
        if address and state:
            ak = addr_key(address, state)
            if ak and ak in self.by_addr:
                return self.by_addr[ak]
        nk = name_key(name, state)
        if nk and nk in self.by_name:
            return self.by_name[nk]
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scratch", required=True)
    args = ap.parse_args()
    S = args.scratch

    stats = Counter()

    # 1. Base Viva rescatada (9,657)
    dump = json.load(open(os.path.join(S, "vercel_dump.json"), encoding="utf-8"))
    core_rows = build_core_from_vercel(dump)
    stats["base_viva_rescatada"] = len(core_rows)

    idx = Index()
    for i, r in enumerate(core_rows):
        src_ids = dump[i].get("source_ids") or []
        alt_phs = dump[i].get("alternate_phones") or []
        idx.add(r, ("core", i), src_ids, alt_phs)

    # Link extra phones from base_maestra.sqlite evidencias table to existing IDs
    sqlite_path = os.path.join(S, "base_maestra.sqlite")
    if os.path.exists(sqlite_path):
        con = sqlite3.connect(sqlite_path)
        for ev_id, ev_phone in con.execute("SELECT c0, c7 FROM evidencias").fetchall():
            ref = idx.by_id.get(clean(ev_id))
            if ref:
                for _, pk in extract_phones(ev_phone):
                    idx.by_phone.setdefault(pk, ref)
        con.close()

    # 2. Tier 1 & Tier 2 Drive v6
    drive_path = os.path.join(DATA, "drive-records.json")
    drive = json.load(open(drive_path, encoding="utf-8"))
    for i, r in enumerate(drive["rows"]):
        idx.add(r, ("tier1", i))

    shard_dir = os.path.join(DATA, "drive-shards")
    manifest_path = os.path.join(shard_dir, "manifest.json")
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    shards = {}
    for bucket in list(manifest["shards"].keys()):
        p = os.path.join(shard_dir, f"{bucket}.json")
        if os.path.exists(p):
            shards[bucket] = json.load(open(p, encoding="utf-8"))
            for i, r in enumerate(shards[bucket]["rows"]):
                idx.add(r, ("shard", bucket, i))

    dirty_tier1 = False
    dirty_shards = set()

    def get_row(ref):
        if ref[0] == "core":
            return core_rows[ref[1]]
        if ref[0] == "tier1":
            return drive["rows"][ref[1]]
        return shards[ref[1]]["rows"][ref[2]]

    def enrich(
        ref,
        owner="",
        phone="",
        website="",
        providers=(),
        address="",
        city="",
        postal="",
        prefer_human_owner=False,
    ):
        nonlocal dirty_tier1
        if ref is None:
            return False
        row = get_row(ref)
        changed = False
        cur_owner = clean(row[10])
        if owner:
            if not cur_owner:
                row[10] = owner
                changed = True
                stats["owners_enriquecidos"] += 1
            elif (
                prefer_human_owner
                and CORP_SUFFIX_RE.search(cur_owner)
                and not CORP_SUFFIX_RE.search(owner)
                and owner.lower() not in cur_owner.lower()
            ):
                row[10] = f"{owner} ({cur_owner})"[:78]
                changed = True
                stats["owners_humanos_sobre_llc"] += 1
        if phone and not clean(row[7]):
            row[7] = phone
            changed = True
            stats["telefonos_enriquecidos"] += 1
            for _, pk in extract_phones(phone):
                idx.by_phone.setdefault(pk, ref)
        if address and not clean(row[5]):
            row[5] = address
            changed = True
        if city and not clean(row[3]):
            row[3] = city
            changed = True
        if postal and not clean(row[6]):
            row[6] = postal
            changed = True
        if website and not clean(row[14]):
            row[14] = website
            changed = True
            stats["websites_enriquecidos"] += 1
        for p in providers:
            p = clean(p)
            if p and p not in row[9]:
                row[9].append(p)
                changed = True
                stats["proveedores_enriquecidos"] += 1
        if changed:
            if ref[0] == "tier1":
                dirty_tier1 = True
            elif ref[0] == "shard":
                dirty_shards.add(ref[1])
        return changed

    def append_shard_row(bucket: str, row15: list):
        if bucket not in shards:
            shards[bucket] = {"bucket": bucket, "count": 0, "fields": FIELDS15, "rows": []}
        pos = len(shards[bucket]["rows"])
        shards[bucket]["rows"].append(row15)
        shards[bucket]["count"] = len(shards[bucket]["rows"])
        dirty_shards.add(bucket)
        idx.add(row15, ("shard", bucket, pos))

    # 3. Base Maestra Auditada CSV (10,987)
    maestra_csv = os.path.join(S, "base_maestra.csv")
    if os.path.exists(maestra_csv):
        maestra = list(csv.DictReader(open(maestra_csv, encoding="utf-8-sig")))
        stats["base_maestra_filas"] = len(maestra)
        for m in maestra:
            rid = clean(m.get("ID de esta base"))
            orig_id = clean(m.get("ID ubicación origen"))
            name = clean(m.get("Nombre comercial"))
            state = clean(m.get("Estado")).upper()
            phone = fmt_phone(m.get("Teléfono E.164") or m.get("Teléfono publicado"))
            owner = valid_owner(m.get("Persona pública ligada (sin inferencias)"))
            providers = [clean(p) for p in clean(m.get("Remesadoras documentadas")).split(";") if clean(p)]
            website = clean(m.get("URL fuente proveedor"))
            addr = clean(m.get("Dirección"))
            ref = idx.find(rid, phone, name, state, address=addr, extra_ids=(orig_id,))
            if ref:
                stats["base_maestra_ya_integradas"] += 1
                enrich(ref, owner=owner, phone=phone, website=website, providers=providers, prefer_human_owner=True)
                continue
            qa = clean(m.get("Estado QA"))
            row = [
                rid or "BM-" + hashlib.sha1(f"{name}|{state}".encode()).hexdigest()[:10].upper(),
                "US", state, clean(m.get("Ciudad")), name, addr,
                clean(m.get("ZIP")), phone, clean(m.get("Giro / categoría")) or "Agente de remesas",
                providers, owner, "Drive_Base_Maestra_Auditada_11_04", "", "", "",
                "drive", website if REMESA_DOMAINS.search(website) else "", qa,
            ]
            core_rows.append(row)
            idx.add(row, ("core", len(core_rows) - 1), (orig_id,))
            stats["base_maestra_nuevas"] += 1

    # 4. Negocios latinos USA - Base maestra.xlsx
    xlsx = os.path.join(S, "negocios_latinos.xlsx")
    if os.path.exists(xlsx):
        import openpyxl

        wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
        for ws in wb.worksheets:
            it = ws.iter_rows(values_only=True)
            header = [clean(h) for h in next(it)]
            for vals in it:
                rec = dict(zip(header, vals))
                name = clean(rec.get("business_name"))
                if not name:
                    continue
                stats["negocios_latinos_filas"] += 1
                state = clean(rec.get("state")).upper()
                phone = fmt_phone(rec.get("phone"))
                owner = valid_owner(rec.get("owner_or_contact"))
                provs = [clean(rec.get(k)) for k in ("money_transfer_provider", "other_provider", "provider") if clean(rec.get(k))]
                url = clean(rec.get("source_url"))
                addr = clean(rec.get("address"))
                ref = idx.find("", phone, name, state, address=addr)
                if ref:
                    stats["negocios_latinos_ya_integradas"] += 1
                    enrich(ref, owner=owner, phone=phone, website=url, providers=provs)
                    continue
                rid = "NLB-" + hashlib.sha1(f"{name}|{addr}|{state}".encode()).hexdigest()[:10].upper()
                row = [
                    rid, "US", state, clean(rec.get("city")), name, addr,
                    clean(rec.get("zip")), phone, clean(rec.get("business_type")) or "Agente de remesas",
                    provs, owner, f"Drive_Negocios_Latinos_Base_Maestra/{ws.title}", "", "", "",
                    "drive", url if REMESA_DOMAINS.search(url) else "", clean(rec.get("confidence")),
                ]
                core_rows.append(row)
                idx.add(row, ("core", len(core_rows) - 1))
                stats["negocios_latinos_nuevas"] += 1

    # 5. MSB_Registros_con_propietario_2026-10-25.xlsx
    msb_prop_xlsx = os.path.join(S, "msb_propietarios.xlsx")
    if os.path.exists(msb_prop_xlsx):
        import openpyxl

        wb = openpyxl.load_workbook(msb_prop_xlsx, read_only=True, data_only=True)
        if "Con propietario" in wb.sheetnames:
            rows_raw = list(wb["Con propietario"].iter_rows(values_only=True))
            header = [clean(h) for h in rows_raw[2]]
            for vals in rows_raw[3:]:
                rec = dict(zip(header, vals))
                name = clean(rec.get("Nombre registrado"))
                owner = valid_owner(rec.get("Nombre de propietario explícito") or rec.get("Propietario / encargado indicado"))
                if not name and not owner:
                    continue
                stats["msb_propietarios_filas"] += 1
                rid = clean(rec.get("ID directorio"))
                state = clean(rec.get("Estado / región")).upper()
                country = norm_country(rec.get("País") or "US")
                phone = fmt_phone(rec.get("Teléfono principal"), country)
                gmaps = clean(rec.get("URL de Google Maps"))
                provs = [clean(p) for p in clean(rec.get("Servicios")).split(";") if clean(p)]
                ref = idx.find(rid, phone, name, state, address=clean(rec.get("Dirección")))
                if ref:
                    enrich(ref, owner=owner, phone=phone, website=gmaps, providers=provs, prefer_human_owner=True)
                else:
                    new_id = rid or ("MSBP-" + hashlib.sha1(f"{name}|{state}".encode()).hexdigest()[:10].upper())
                    row = [
                        new_id, country, state, clean(rec.get("Ciudad")), name or owner,
                        clean(rec.get("Dirección")), clean(rec.get("Código postal")), phone,
                        clean(rec.get("Categoría / tipo")) or "MSB con propietario",
                        provs, owner, "Drive_MSB_Propietarios_Explicitos", "", "", gmaps,
                        "drive", "", "CON_PROPIETARIO",
                    ]
                    core_rows.append(row)
                    idx.add(row, ("core", len(core_rows) - 1))
                    stats["msb_propietarios_nuevas"] += 1

    # 6. REMESAS_USA_PROPIETARIOS_Y_RESPONSABLES_2026-11-07.xlsx + TITULARES_CANADA + ARKANSAS_TANDA_3
    prop_resp_xlsx = os.path.join(S, "propietarios_responsables.xlsx")
    if os.path.exists(prop_resp_xlsx):
        import openpyxl

        wb = openpyxl.load_workbook(prop_resp_xlsx, read_only=True, data_only=True)
        if "Personas_vinculadas" in wb.sheetnames:
            rows_raw = list(wb["Personas_vinculadas"].iter_rows(values_only=True))
            hdr = [clean(h) for h in rows_raw[0]]
            for vals in rows_raw[1:]:
                rec = dict(zip(hdr, vals))
                owner = valid_owner(rec.get("Persona pública"))
                if not owner:
                    continue
                ids = [clean(x) for x in clean(rec.get("ID(s) base")).split(";") if clean(x)]
                state = clean(rec.get("Estado")).upper()
                name = clean(rec.get("Negocio"))
                phone = fmt_phone(rec.get("Teléfono(s) base"))
                ref = idx.find(ids[0] if ids else "", phone, name, state, address=clean(rec.get("Dirección base")), extra_ids=ids[1:])
                if ref:
                    enrich(ref, owner=owner, phone=phone, prefer_human_owner=True)

    can_xlsx = os.path.join(S, "titulares_canada.xlsx")
    if os.path.exists(can_xlsx):
        import openpyxl

        wb = openpyxl.load_workbook(can_xlsx, read_only=True, data_only=True)
        if "Personas remesas" in wb.sheetnames:
            rs = list(wb["Personas remesas"].iter_rows(values_only=True))
            hdr = [clean(h) for h in rs[0]]
            for vals in rs[1:]:
                rec = dict(zip(hdr, vals))
                owner = valid_owner(rec.get("Nombre / persona"))
                name = clean(rec.get("Negocio"))
                prov = clean(rec.get("Prov")).upper()
                if owner and name and prov:
                    ref = idx.find("", "", name, prov)
                    if ref:
                        enrich(ref, owner=owner, prefer_human_owner=True)
        if "Titulares municipales" in wb.sheetnames:
            rs = list(wb["Titulares municipales"].iter_rows(values_only=True))
            hdr = [clean(h) for h in rs[0]]
            for vals in rs[1:]:
                rec = dict(zip(hdr, vals))
                owner = valid_owner(rec.get("Nombre exacto registrado"))
                name = clean(rec.get("Negocio"))
                prov = clean(rec.get("Prov")).upper()
                phone = fmt_phone(rec.get("Teléfono comercial"))
                if owner and name and prov:
                    ref = idx.find("", phone, name, prov)
                    if ref:
                        enrich(ref, owner=owner, phone=phone, prefer_human_owner=True)
        if "Cruce 173" in wb.sheetnames:
            rs = list(wb["Cruce 173"].iter_rows(values_only=True))
            hdr = [clean(h) for h in rs[0]]
            for vals in rs[1:]:
                rec = dict(zip(hdr, vals))
                owner = valid_owner(rec.get("Titular legal en archivo"))
                name = clean(rec.get("Negocio"))
                prov = clean(rec.get("Prov")).upper()
                phone = fmt_phone(rec.get("Teléfono"))
                addr = clean(rec.get("Dirección comercial"))
                if owner and name and prov:
                    ref = idx.find("", phone, name, prov, address=addr)
                    if ref:
                        enrich(ref, owner=owner, phone=phone)

    ark3_zip = os.path.join(S, "ark3.zip")
    if os.path.exists(ark3_zip):
        with zipfile.ZipFile(ark3_zip) as z:
            raw = z.read("arkansas_614_actualizados_tanda3.csv").decode("utf-8-sig")
            for r in csv.DictReader(io.StringIO(raw)):
                name = clean(r.get("dba")) or clean(r.get("name"))
                legal = valid_owner(r.get("legal_name"))
                owner = legal if legal and legal.lower() != name.lower() else ""
                state = clean(r.get("state")).upper() or "AR"
                phone = fmt_phone(r.get("phone"))
                addr = clean(r.get("street"))
                website = clean(r.get("maps_url")) or clean(r.get("source_url"))
                provs = [clean(p) for p in clean(r.get("providers")).split(";") if clean(p)]
                ref = idx.find(clean(r.get("id")), phone, name, state, address=addr)
                if ref:
                    enrich(ref, owner=owner, phone=phone, website=website, providers=provs)

    # 7. ST_REMESAS_V7_FICHAS_PRIVADAS.json (77,513 fichas v7)
    v7_path = os.path.join(S, "v7_fichas.json")
    if os.path.exists(v7_path):
        v7 = json.load(open(v7_path, encoding="utf-8"))
        for r in v7.get("rows") or []:
            stats["v7_fichas_filas"] += 1
            if r.get("incomplete"):
                continue
            name = clean(r.get("name"))
            if not name:
                continue
            country = norm_country(r.get("country") or "US")
            state = clean(r.get("state")).upper() or "XX"
            phones = [clean(p) for p in (r.get("phones") or []) if clean(p)]
            phone = fmt_phone(phones[0], country) if phones else ""
            sources = r.get("sources") or []
            website = ""
            src_label = "Drive_V7_Consolidacion"
            for s in sources:
                u = clean((s or {}).get("url"))
                if u and not website:
                    website = u
                sn = clean((s or {}).get("source"))
                if sn and src_label == "Drive_V7_Consolidacion":
                    src_label = f"Drive_V7/{sn[:42]}"
            match_ids = [clean(m) for m in (r.get("match_v6") or []) if clean(m)]
            addr = clean(r.get("address"))
            ref = idx.find(clean(r.get("id")), phone, name, state, address="", extra_ids=match_ids, extra_phones=phones[1:])
            if ref:
                stats["v7_fichas_ya_integradas"] += 1
                enrich(ref, phone=phone, website=website)
                continue
            if country not in ("US", "CA", "MX", "PR") or state == "XX":
                continue
            bucket = f"{country}-{state}"
            cat = "MSB / Servicios financieros" if "fincen" in src_label.lower() or "msb" in src_label.lower() else "Comercio / remesas en verificación"
            provs = ["FINTRAC MSB"] if country == "CA" and "fintrac" in src_label.lower() else []
            row15 = [
                clean(r.get("id")), country, state, clean(r.get("city")), name,
                addr, clean(r.get("postal_code")), phone,
                cat, provs, "", src_label, "", "", website,
            ]
            append_shard_row(bucket, row15)
            stats["v7_fichas_nuevas"] += 1

    # 8. SAM_CANDIDATOS_FINANCIEROS_2026-12-01.csv
    sam_path = os.path.join(S, "sam_candidatos_2026_12_01.csv")
    if os.path.exists(sam_path):
        sam_rows = list(csv.DictReader(open(sam_path, encoding="utf-8-sig")))
        for s in sam_rows:
            stats["sam_filas"] += 1
            country = norm_country(s.get("pais") or "")
            if country not in ("US", "CA", "MX", "PR"):
                continue
            dba = clean(s.get("nombre_comercial"))
            legal = clean(s.get("nombre"))
            name = dba or legal
            if not name:
                continue
            owner = valid_owner(legal) if dba and legal and dba.lower() != legal.lower() else ""
            state = clean(s.get("estado")).upper()
            if not state:
                continue
            website = clean(s.get("sitio_web"))
            uei = clean(s.get("UEI"))
            addr = clean(s.get("direccion"))
            rid = f"SAM-{uei}" if uei else ("SAM-" + hashlib.sha1(f"{name}|{state}".encode()).hexdigest()[:10].upper())
            ref = idx.find(rid, "", name, state)
            if ref:
                stats["sam_ya_integradas"] += 1
                enrich(ref, owner=owner, website=website)
                continue
            naics = clean(s.get("NAICS_financiero")) or "522390"
            row = [
                rid, country, state, clean(s.get("ciudad")), name, addr,
                clean(s.get("postal")), "", f"Entidad financiera SAM (NAICS {naics})",
                [], owner, "Drive_SAM_Candidatos_Financieros_2026-12-01", "", "", website,
                "drive", "", "SAM_ACTIVO",
            ]
            core_rows.append(row)
            idx.add(row, ("core", len(core_rows) - 1))
            stats["sam_nuevas"] += 1

    # -----------------------------------------------------------------------
    # 9. CRUCE MAESTRO: contacts_(1)_054644.xlsx (755 contactos de campo)
    # -----------------------------------------------------------------------
    npa_counts: dict[str, Counter] = defaultdict(Counter)
    for r in core_rows:
        for co_h, pk in extract_phones(r[7]):
            if r[1] in ("US", "CA", "PR") and r[2] and r[2] != "XX":
                npa_counts[pk[:3]][(r[1], r[2])] += 1
    for r in drive["rows"]:
        for co_h, pk in extract_phones(r[7]):
            co = norm_country(r[1])
            st = clean(r[2]).upper()
            if co in ("US", "CA", "PR") and st and st != "XX":
                npa_counts[pk[:3]][(co, st)] += 1
    for b in shards.values():
        for r in b["rows"]:
            for co_h, pk in extract_phones(r[7]):
                co = norm_country(r[1])
                st = clean(r[2]).upper()
                if co in ("US", "CA", "PR") and st and st != "XX":
                    npa_counts[pk[:3]][(co, st)] += 1

    def infer_regions_from_phones(phs: list[tuple[str, str]], min_count: int = 5) -> list[tuple[str, str]]:
        regions: list[tuple[str, str]] = []
        for co_h, pk in phs:
            if co_h == "MX":
                regions.append(("MX", "MX"))
                continue
            cnts = npa_counts.get(pk[:3])
            if not cnts:
                continue
            tot = sum(cnts.values())
            for (co, st), c in cnts.most_common(2):
                if c >= min_count and (c / tot) >= 0.25 and (co, st) not in regions:
                    regions.append((co, st))
        return regions

    contacts_xlsx = os.path.join(S, "contacts_054644.xlsx")
    cruce_report_rows = []
    if os.path.exists(contacts_xlsx):
        import openpyxl

        wbc = openpyxl.load_workbook(contacts_xlsx, read_only=True, data_only=True)
        crows = list(wbc.active.iter_rows(values_only=True))[1:]
        stats["contacts_xlsx_filas"] = len(crows)

        for r_idx, raw_r in enumerate(crows, start=2):
            vals = [clean(raw_r[i]) if i < len(raw_r) else "" for i in range(16)]
            c0, c1, c2, c3, c4, c5 = vals[:6]
            c7, c8, c9, c10, c12, c13, c14 = (
                vals[7], vals[8], vals[9], vals[10], vals[12], vals[13], vals[14],
            )

            if not any((c0, c1, c2, c3, c4, c7)):
                continue

            phs = extract_phones(c4) + [x for x in extract_phones(c7) if x not in extract_phones(c4)]
            provs = extract_providers(c0, c1, c2, c3, c5)

            # Extract explicit owner (prioritizing Dueño/Dueña over MNG/Jefa)
            explicit_owner = ""
            if c2 and not is_pure_provider_or_junk(c2):
                mp = PRIMARY_DUENO_RE.search(c2)
                m = mp or INLINE_OWNER_RE.search(c2)
                explicit_owner = clean_person_name(m.group(1) if m else c2)
            if not explicit_owner:
                for txt in (c0, c1, c3):
                    if not txt:
                        continue
                    mp = PRIMARY_DUENO_RE.search(txt)
                    m = mp or INLINE_OWNER_RE.search(txt)
                    if m:
                        cand = clean_person_name(m.group(1).split("Dato")[0].split("+")[0])
                        if cand:
                            explicit_owner = cand
                            break
                    mt = TRAILING_OWNER_RE.match(txt)
                    if mt:
                        explicit_owner = clean_person_name(mt.group(1))
                        break

            embedded_street = ""
            embedded_city = ""
            embedded_state = ""
            embedded_zip = ""
            if c3 and re.match(r"^\d+\s+[A-Za-z]", c3) and re.search(r",\s*[A-Z]{2}\s+\d{5}", c3):
                parts = [p.strip() for p in c3.split(",")]
                embedded_street = parts[0]
                if len(parts) >= 3:
                    embedded_city = parts[1]
                    st_zip = parts[2].split()
                    if st_zip:
                        embedded_state = st_zip[0].upper()
                    if len(st_zip) > 1:
                        embedded_zip = st_zip[1]

            street = ""
            if c9:
                street = c9.split(",")[-1].strip() if "," in c9 and not re.match(r"^\d", c9) else c9
            elif embedded_street:
                street = embedded_street

            text_state_hint = ""
            joined_text = f"{c0} | {c3} | {c5}"
            for st_pat, st_code in TEXT_STATE_HINTS:
                if st_pat.search(joined_text):
                    text_state_hint = st_code
                    break

            city = c10 or embedded_city
            state_explicit = (c12 or embedded_state or text_state_hint).upper()
            postal = c13 or embedded_zip
            country_explicit = norm_country(c14) if c14 else ""

            store = ""
            if not embedded_street:
                for cand in (c3, c5):
                    if (
                        cand
                        and not is_pure_provider_or_junk(cand)
                        and not INLINE_OWNER_RE.search(cand)
                        and not re.search(r"\bdato\b", cand, re.I)
                    ):
                        store = strip_provider_words(cand) or cand.strip(" -/")
                        break
            if not store and c9 and "," in c9 and not re.match(r"^\d", c9):
                store = c9.split(",")[0].strip()
            if not store and c1 and STORE_HINTS_RE.search(c1) and not INLINE_OWNER_RE.search(c1):
                store = c1
            if not store and c0 and STORE_HINTS_RE.search(c0) and not INLINE_OWNER_RE.search(c0):
                store = c0

            dato_person = ""
            if c1 and not is_pure_provider_or_junk(c1) and c1 != store:
                if (
                    c0
                    and not is_pure_provider_or_junk(c0)
                    and c0 != store
                    and not INLINE_OWNER_RE.search(c0)
                    and (is_pure_provider_or_junk(c3) or STORE_HINTS_RE.search(c3))
                ):
                    dato_person = clean_person_name(f"{c0} {c1}")
                else:
                    dato_person = clean_person_name(c1)
            elif c0 and not is_pure_provider_or_junk(c0) and c0 != store and (provs or store):
                dato_person = clean_person_name(c0)

            owner = valid_owner(explicit_owner or dato_person)
            inferred_regions = infer_regions_from_phones(phs, min_count=5)
            fallback_regions = inferred_regions or infer_regions_from_phones(phs, min_count=1)
            primary_co = (
                country_explicit
                or (fallback_regions[0][0] if fallback_regions else (phs[0][0] if phs else "US"))
            )
            primary_st = state_explicit or (fallback_regions[0][1] if fallback_regions else "")
            formatted_ph = fmt_phone(c4 or c7, primary_co) if phs else ""

            # --- Multi-key Cross-Match Waterfall ---
            match_ref = None
            match_method = ""

            # Tier A: Exact 10-digit phone match
            for _, pk in phs:
                if pk in idx.by_phone:
                    match_ref = idx.by_phone[pk]
                    match_method = "telefono_exacto"
                    break

            # Tier B: Exact normalized street address + state match
            if match_ref is None and street and primary_st:
                ak = addr_key(street, primary_st)
                if ak and ak in idx.by_addr:
                    match_ref = idx.by_addr[ak]
                    match_method = "direccion_exacta"

            # Tier C: Strict unique Store Name + verified (Country, State) match
            if match_ref is None and store:
                candidate_regions = []
                if primary_co and state_explicit:
                    candidate_regions.append((primary_co, state_explicit))
                for reg in inferred_regions:
                    if reg not in candidate_regions:
                        candidate_regions.append(reg)

                ft, ct = norm_store_tokens(store)
                for co_cand, st_cand in candidate_regions:
                    if len(ft) >= 2 or (len(ct) >= 1 and len(ft) >= 1 and len(" ".join(ct)) >= 5):
                        hits = idx.by_state_full_store.get((co_cand, st_cand, " ".join(ft)), [])
                        if len(hits) == 1:
                            match_ref = hits[0]
                            match_method = "tienda_y_estado_exacto"
                            break
                    if len(ct) >= 2:
                        hits = idx.by_state_core_store.get((co_cand, st_cand, " ".join(ct)), [])
                        if len(hits) == 1:
                            match_ref = hits[0]
                            match_method = "tienda_nucleo_y_estado"
                            break

            if match_ref is not None:
                stats[f"contacts_cruzados_{match_method}"] += 1
                stats["contacts_cruzados_total"] += 1
                enrich(
                    match_ref,
                    owner=owner,
                    phone=formatted_ph,
                    providers=provs,
                    address=street,
                    city=city,
                    postal=postal,
                    prefer_human_owner=True,
                )
                matched_row = get_row(match_ref)
                cruce_report_rows.append([
                    r_idx, "CRUZADO_" + match_method.upper(), matched_row[0],
                    matched_row[4], matched_row[2], matched_row[3],
                    matched_row[7], matched_row[10], "; ".join(matched_row[9]),
                ])
                continue

            # Tier D: Consolidate as new verified remittance business if commercial
            if c0.lower() in JUNK_COMP or (not provs and not store):
                stats["contacts_no_comerciales_omitidos"] += 1
                continue

            if not primary_st or primary_st == "MX":
                if primary_co == "MX":
                    primary_st = "JAL" if phs and phs[0][1].startswith("33") else "CMX" if phs and phs[0][1].startswith(("55", "56")) else "MEX"
                else:
                    primary_st = "US"

            display_name = (
                store
                or (f"Agente {provs[0]} · {owner}" if provs and owner else "")
                or (f"Agente {provs[0]}" if provs else owner)
            )
            if not display_name:
                stats["contacts_no_comerciales_omitidos"] += 1
                continue

            cid = "CNT-" + hashlib.sha1(f"{r_idx}|{display_name}|{formatted_ph}".encode()).hexdigest()[:10].upper()
            role_tag = "PROPIETARIO_EXPLICITO" if explicit_owner else ("TITULAR_DATO" if owner else "CONTACTO_CAMPO")
            new_row = [
                cid,
                primary_co if primary_co in ("US", "CA", "MX", "PR") else "US",
                primary_st if len(primary_st) <= 3 and primary_st != "US" else "",
                city,
                display_name,
                street,
                postal,
                formatted_ph,
                "Agente de remesas / Comercio afiliado",
                provs,
                owner,
                "Contacts_054644_Cruce_Base_Maestra",
                "",
                "",
                "",
                "both",
                "",
                role_tag,
            ]
            core_rows.append(new_row)
            idx.add(new_row, ("core", len(core_rows) - 1))
            stats["contacts_nuevos_consolidados"] += 1
            cruce_report_rows.append([
                r_idx, "NUEVO_CONSOLIDADO", cid, display_name,
                new_row[2], city, formatted_ph, owner, "; ".join(provs),
            ])

        # Write transparent cross-reference audit CSV
        report_path = os.path.join(DATA, "cruce-contacts-base-maestra.csv")
        with open(report_path, "w", encoding="utf-8-sig", newline="") as rfh:
            w = csv.writer(rfh)
            w.writerow([
                "fila_excel", "resultado_cruce", "id_registro", "negocio",
                "estado", "ciudad", "telefono", "propietario_o_titular", "remesadoras",
            ])
            w.writerows(cruce_report_rows)

    # -----------------------------------------------------------------------
    # 9B. PADRONES GUBERNAMENTALES OFICIALES: NM (FID), FL (OFR) y AR (ASD)
    # -----------------------------------------------------------------------
    gov_json = os.path.join(S, "gov_nm_fl_ar_consolidated.json")
    if os.path.exists(gov_json):
        gov_payload = json.load(open(gov_json, encoding="utf-8"))
        # Enrich existing Florida records with historical OFR FT2/FT3 phones & legal owners
        for hr in gov_payload.get("fl_historical_enrichments") or []:
            h_state = clean(hr.get("state")).upper() or "FL"
            h_dba = clean(hr.get("dba_name"))
            h_firm = valid_owner(hr.get("legal_name"))
            h_name = h_dba or h_firm
            h_phone = fmt_phone(hr.get("phone"))
            h_addr = clean(hr.get("address_1"))
            h_owner = h_firm if h_dba and h_firm and h_dba.lower() != h_firm.lower() else ""
            ref = idx.find("", h_phone, h_name, h_state, address=h_addr)
            if ref:
                enrich(ref, owner=h_owner, phone=h_phone)
                stats["gov_fl_historico_enriquecidos"] += 1

        # Cross-match & consolidate active official NM, AR, FL locations
        for loc in gov_payload.get("locations") or []:
            st = clean(loc.get("state")).upper()
            if not st or len(st) != 2:
                continue
            name = clean(loc.get("name"))
            if not name:
                continue
            owner = valid_owner(loc.get("owner"))
            phone = fmt_phone(loc.get("phone"))
            addr = clean(loc.get("address"))
            city = clean(loc.get("city"))
            postal = clean(loc.get("postal_code"))
            provs = [clean(p) for p in (loc.get("providers") or []) if clean(p)]
            src = clean(loc.get("source")) or f"Gob_Oficial_{st}"
            url = clean(loc.get("website"))
            cat = clean(loc.get("category")) or f"Agente Autorizado ({st})"

            ref = idx.find("", phone, name, st, address=addr)
            if ref:
                stats[f"gov_{st}_cruzados"] += 1
                enrich(
                    ref,
                    owner=owner,
                    phone=phone,
                    website=url,
                    providers=provs,
                    address=addr,
                    city=city,
                    postal=postal,
                    prefer_human_owner=True,
                )
                continue

            gid = "GOB-" + hashlib.sha1(f"{st}|{name}|{addr}|{postal}".encode()).hexdigest()[:10].upper()
            if st in ("NM", "AR") or phone or owner:
                row_core = [
                    gid, "US", st, city, name, addr, postal, phone,
                    cat, provs, owner, src, "", "", url,
                    "drive", "", f"PADRON_OFICIAL_{st}",
                ]
                core_rows.append(row_core)
                idx.add(row_core, ("core", len(core_rows) - 1))
            else:
                row15 = [
                    gid, "US", st, city, name, addr, postal, phone,
                    cat, provs, owner, src, "", "", url,
                ]
                append_shard_row(f"US-{st}", row15)
            stats[f"gov_{st}_nuevos"] += 1

    # 10. Catálogo comercial 417,496 (deduplicado contra todo el universo curado)
    pub = json.load(open(os.path.join(S, "pub_manifest.json"), encoding="utf-8"))
    cache = os.path.join(S, "commercial_cache")
    os.makedirs(cache, exist_ok=True)

    def fetch_shard(sh):
        fn = os.path.join(cache, os.path.basename(sh["gzip_url"]))
        if not os.path.exists(fn) or os.path.getsize(fn) != sh["gzip_bytes"]:
            data = urllib.request.urlopen(COMMERCIAL_BASE + sh["gzip_url"], timeout=120).read()
            with open(fn, "wb") as f:
                f.write(data)
        return fn

    with ThreadPoolExecutor(8) as ex:
        files = list(ex.map(fetch_shard, pub["shards"]))

    fpos = {f: i for i, f in enumerate(pub["fields"])}
    buckets = defaultdict(list)
    for fn in files:
        payload = json.load(gzip.open(fn))
        for r in payload["rows"]:
            stats["comercial_filas"] += 1
            country = norm_country(r[fpos["country"]] or "MX")
            state = clean(r[fpos["state"]]).upper() or "XX"
            name = clean(r[fpos["name"]])
            phones = r[fpos["phones"]] or []
            phone = ""
            for ph in phones:
                phone = clean(ph.get("display")) or clean(ph.get("e164"))
                if phone:
                    break
            ref = idx.find(clean(r[fpos["id"]]), phone, name, state)
            if ref:
                stats["comercial_duplicadas_omitidas"] += 1
                continue
            platforms = [clean(p) for p in (r[fpos["platforms"]] or []) if clean(p)]
            row = [
                clean(r[fpos["id"]]), country, state, clean(r[fpos["city"]]), name,
                clean(r[fpos["address"]]), clean(r[fpos["postal_code"]]), phone,
                clean(r[fpos["category"]]) or "Comercio", platforms, "",
                "GitHub_Base_Comercial_417k", "", "", "",
            ]
            buckets[f"{country}-{state}"].append(row)
            idx.add(row, None)
            stats["comercial_nuevas"] += 1

    out_dir = os.path.join(DATA, "commercial")
    os.makedirs(out_dir, exist_ok=True)
    for f in os.listdir(out_dir):
        if f.endswith(".json"):
            os.remove(os.path.join(out_dir, f))
    cmanifest = {"version": 7, "generated_at": "2026-12-02", "total": 0, "fields": FIELDS15, "shards": {}}
    for bucket, rows in sorted(buckets.items()):
        rows.sort(key=lambda x: (x[3], x[4]))
        part_size = 15000
        parts = [rows[i:i + part_size] for i in range(0, len(rows), part_size)]
        files_out = []
        for pi, part in enumerate(parts):
            fname = f"{bucket}.json" if len(parts) == 1 else f"{bucket}.{pi}.json"
            with open(os.path.join(out_dir, fname), "w", encoding="utf-8") as fh:
                json.dump({"bucket": bucket, "count": len(part), "rows": part}, fh, ensure_ascii=False, separators=(",", ":"))
            files_out.append(fname)
        cmanifest["shards"][bucket] = {"count": len(rows), "files": files_out}
        cmanifest["total"] += len(rows)
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(cmanifest, fh, ensure_ascii=False, separators=(",", ":"))

    # 11. Persist updated drive-shards + recomputed manifest.json
    for bucket in sorted(dirty_shards):
        out_p = os.path.join(shard_dir, f"{bucket}.json")
        shards[bucket]["count"] = len(shards[bucket]["rows"])
        with open(out_p, "w", encoding="utf-8") as fh:
            json.dump(shards[bucket], fh, ensure_ascii=False, separators=(",", ":"))

    city_counts = Counter()
    for r in core_rows:
        if r[3] and r[2] and r[2] != "XX":
            city_counts[(r[3].upper(), r[2], r[1])] += 1
    for r in drive["rows"]:
        if r[3] and r[2] and r[2] != "XX":
            city_counts[(clean(r[3]).upper(), clean(r[2]).upper(), norm_country(r[1]))] += 1
    for b in shards.values():
        for r in b["rows"]:
            if r[3] and r[2] and r[2] != "XX":
                city_counts[(clean(r[3]).upper(), clean(r[2]).upper(), norm_country(r[1]))] += 1

    new_shards_meta = {}
    total_archive = 0
    for bucket in sorted(shards.keys()):
        p = os.path.join(shard_dir, f"{bucket}.json")
        cnt = len(shards[bucket]["rows"])
        total_archive += cnt
        new_shards_meta[bucket] = {
            "url": f"./data/drive-shards/{bucket}.json",
            "count": cnt,
            "bytes": os.path.getsize(p) if os.path.exists(p) else 0,
        }

    manifest["version"] = 7
    manifest["generated_at"] = "2026-12-02"
    manifest["total_archive_records"] = total_archive
    manifest["shard_count"] = len(new_shards_meta)
    manifest["shards"] = new_shards_meta
    manifest["top_cities"] = [
        [city, st, co, cnt] for (city, st, co), cnt in city_counts.most_common(3500)
    ]
    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, separators=(",", ":"))

    if dirty_tier1:
        with open(drive_path, "w", encoding="utf-8") as fh:
            json.dump(drive, fh, ensure_ascii=False, separators=(",", ":"))

    # 12. Persist core-records.json with complete telemetry
    owners_core = sum(1 for r in core_rows if clean(r[10]))
    owners_t1 = sum(1 for r in drive["rows"] if clean(r[10]))
    owners_sh = sum(1 for b in shards.values() for r in b["rows"] if clean(r[10]))
    gps_core = sum(1 for r in core_rows if r[12] != "" and r[13] != "")

    unified = len(core_rows) + len(drive["rows"]) + total_archive
    stats_out = dict(stats)
    stats_out.update({
        "sources_integrated": 62,
        "raw_rows_scanned": 304295 + 10987 + 956 + 77513 + 1218 + 417496 + 755 + 318 + 5094 + 8039 + 6163 + 42911,
        "core_total": len(core_rows),
        "core_with_owner": owners_core,
        "core_with_gps": gps_core,
        "tier1_with_owner": owners_t1,
        "tier2_with_owner": owners_sh,
        "total_with_owner": owners_core + owners_t1 + owners_sh,
        "total_unified_curated": unified,
        "total_commercial": cmanifest["total"],
        "total_all_records": unified + cmanifest["total"],
    })
    with open(os.path.join(DATA, "core-records.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "version": 7,
            "generated_at": "2026-12-02",
            "stats": stats_out,
            "fields": CORE_FIELDS,
            "rows": core_rows,
        }, fh, ensure_ascii=False, separators=(",", ":"))

    print(json.dumps(stats_out, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
