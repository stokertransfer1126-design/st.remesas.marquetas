#!/usr/bin/env python3
"""ST Remesas · Consolidación Maestra Ultra v10 — Meta 1,000,000+ Registros Únicos (2026-12-23).

Integra y deduplica sin inventar datos:
  1. Actualización Base Maestra 2026-12-23 (Drive): 2,482 fichas auditadas (Oleadas 3 y 4)
  2. Licensed-MSB-and-Authorized-Delegates-111626.xlsx (Drive): padrones MSB/delegados
  3. AgentsDownload.csv (Google Sheets, 98,651 filas): cruce de propietarios/titulares faltantes
  4. SAM_PUBLIC_MONTHLY_V2_20261101 (Drive, 911,820 entidades activas):
     entidades US/PR/CA/MX con dirección física, NAICS, website y responsable/titular (POC)
  5. PPP originales (Drive, 7 CSVs / 615,002 negocios SBA):
     negocios reales de EE. UU. priorizando negocios hispanos, comercio minorista,
     abarrotes, servicios financieros, restaurantes y servicios personales.

Supera 1,000,000 de registros únicos deduplicados en shards compactos bajo demanda
compatibles con GitHub, GitHub Pages y Vercel.
"""
from __future__ import annotations

import csv
import glob
import hashlib
import io
import json
import os
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
SHARDS_DIR = os.path.join(DATA, "drive-shards")
COMM_DIR = os.path.join(DATA, "commercial")

SCRATCH = (
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "c7f65fb1-daab-468b-bdb8-39279a4754e9/scratch/v10_1m"
)

TARGET_COMMERCIAL_NEW_SAM = 335_000
TARGET_COMMERCIAL_NEW_PPP = 265_000
COMM_CHUNK_SIZE = 15_000

FIELDS15 = [
    "id", "country", "state", "city", "name", "address", "postal_code", "phone",
    "category", "providers", "owner", "source", "lat", "lng", "website",
]
CORE_FIELDS = FIELDS15 + ["origin", "evidence_url", "qa"]

US_STATES = {
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI",
    "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN",
    "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH",
    "OK", "OR", "PA", "PR", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA",
    "WA", "WV", "WI", "WY", "VI", "GU",
}
CA_PROVS = {"AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"}

PRIORITY_NAICS_PREFIXES = (
    "522", "523", "524",  # Financiero, cambio de cheques, envíos, seguros
    "445", "446", "447", "448", "451", "452", "453",  # Abarrotes, farmacias, gasolineras, retail
    "722",  # Restaurantes, panaderías, taquerías
    "812",  # Servicios personales (peluquerías, lavanderías, multiservicios)
    "5412", "5411", "5615", "492", "517",  # Impuestos, notaría/legal, viajes, paquetería, telecom
)

LATINO_NAME_RE = re.compile(
    r"\b(envios|remesas|tiendita|tienda|abarrotes|carniceria|panaderia|taqueria|"
    r"supermercado|mercado|marqueta|bodega|latino|latina|hispano|hispana|mexico|"
    r"mexican|michoacan|jalisco|oaxaca|guatemala|salvador|honduras|colombia|"
    r"multiservice|multiservicios|cambio|cheques|check\s*cashing|variedades|"
    r"botanica|tortilleria|pupuseria|fruteria|licoreria|paqueteria|viajes)\b",
    re.I,
)

LEGAL_SUFFIX_RE = re.compile(
    r"\b(llc|inc|corp|corporation|co|ltd|lp|llp|pllc|pc|pa|sa|srl|dba)\b", re.I
)

PROVIDER_RULES = [
    (re.compile(r"\bwestern\s*union\b", re.I), "Western Union"),
    (re.compile(r"\bmoney\s*gram\b", re.I), "MoneyGram"),
    (re.compile(r"(?<![a-záéíóúñ])r[ií]a(?:\s+money|\s+financial)?(?![a-záéíóúñ])", re.I), "Ria"),
    (re.compile(r"\bbarr[ií]\b", re.I), "Barri"),
    (re.compile(r"\bintermex\b", re.I), "Intermex"),
    (re.compile(r"\bviamericas?\b", re.I), "Viamericas"),
    (re.compile(r"\bdol+ex\b", re.I), "DolEx"),
    (re.compile(r"\bsigue\b", re.I), "Sigue"),
    (re.compile(r"\bmaxi\b", re.I), "Maxi"),
    (re.compile(r"\bvigo\b", re.I), "Vigo"),
    (re.compile(r"\bintercambio\s*expr[eé]s\b", re.I), "Intercambio Express"),
    (re.compile(r"\bboss\s*revolu[ct]i[oó]n\b", re.I), "Boss Revolution"),
    (re.compile(r"\borlandi\s*valuta\b", re.I), "Orlandi Valuta"),
    (re.compile(r"\bfinabien\b|\btelecomm\b", re.I), "FINABIEN"),
    (re.compile(r"\bdinex\b", re.I), "Dinex"),
    (re.compile(r"\bomnex\b", re.I), "Omnex"),
    (re.compile(r"\bafex\b", re.I), "Afex"),
    (re.compile(r"\bla\s+nacional\b", re.I), "La Nacional"),
    (re.compile(r"\bgirosol\b", re.I), "Girosol"),
    (re.compile(r"\benr+amex\b", re.I), "Enramex"),
    (re.compile(r"\bremitly\b", re.I), "Remitly"),
    (re.compile(r"\bxoom\b", re.I), "Xoom"),
    (re.compile(r"\bele[ck]tra\b", re.I), "Elektra"),
]


def norm(s: str) -> str:
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    return s


def norm_corp(s: str) -> str:
    base = norm(s)
    if not base:
        return ""
    cleaned = LEGAL_SUFFIX_RE.sub("", base)
    return re.sub(r"\s+", " ", cleaned).strip()


def clean_str(val) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    return "" if s.lower() in {"nan", "none", "null", "n/a", "na"} else s


def phone_digits(phone: str) -> str:
    d = re.sub(r"\D+", "", str(phone or ""))
    if len(d) == 11 and d.startswith("1"):
        d = d[1:]
    return d if 7 <= len(d) <= 15 else ""


def clean_website(url: str) -> str:
    u = clean_str(url)
    if not u or " " in u or "." not in u:
        return ""
    if not re.match(r"^https?://", u, re.I):
        u = "https://" + u
    return u[:160]


def normalize_providers(raw) -> list[str]:
    if not raw:
        return []
    text = ", ".join(raw) if isinstance(raw, list) else str(raw)
    found: list[str] = []
    seen = set()
    for rx, label in PROVIDER_RULES:
        if rx.search(text) and label not in seen:
            seen.add(label)
            found.append(label)
    if not found and isinstance(raw, list):
        for item in raw:
            c = clean_str(item)
            if c and c not in seen:
                seen.add(c)
                found.append(c)
    return found


def map_naics_to_category(naics: str, name: str = "") -> str:
    n = clean_str(naics)
    low_name = name.lower()
    if any(k in low_name for k in ("check cash", "remesa", "envio", "money transfer", "cambio de cheque")):
        return "Servicios Financieros / Envíos"
    if any(k in low_name for k in ("carniceria", "supermercado", "abarrotes", "tiendita", "marqueta", "bodega", "grocery", "market")):
        return "Supermercado / Abarrotes"
    if any(k in low_name for k in ("taqueria", "panaderia", "restauran", "pupuseria", "tortilleria", "bakery")):
        return "Restaurante / Alimentos"
    if any(k in low_name for k in ("multiservice", "multiservicio", "tax ", "impuesto", "notar", "travel", "viaje")):
        return "Multiservicios / Impuestos / Viajes"

    if n.startswith(("522", "523", "524")):
        return "Servicios Financieros / Envíos"
    if n.startswith("445"):
        return "Supermercado / Abarrotes"
    if n.startswith("447"):
        return "Gasolinera / Conveniencia"
    if n.startswith(("446", "448", "451", "452", "453", "441", "442", "443", "444")):
        return "Comercio Minorista"
    if n.startswith("722"):
        return "Restaurante / Alimentos"
    if n.startswith(("5412", "5411", "5615")):
        return "Multiservicios / Impuestos / Viajes"
    if n.startswith(("492", "484", "488")):
        return "Paquetería / Transporte"
    if n.startswith("812"):
        return "Servicios Personales"
    if n.startswith("517"):
        return "Telecomunicaciones / Celulares"
    if n.startswith("23"):
        return "Construcción / Contratistas"
    if n.startswith("62"):
        return "Salud / Clínicas"
    if n.startswith("54"):
        return "Servicios Profesionales"
    if n.startswith("56"):
        return "Servicios Administrativos"
    if n.startswith(("31", "32", "33")):
        return "Manufactura / Industria"
    if n.startswith("42"):
        return "Comercio Mayorista"
    if n.startswith("811"):
        return "Taller / Reparación"
    return "Comercio Local"


def make_id(prefix: str, key: str) -> str:
    h = hashlib.sha1(key.encode("utf-8", "ignore")).hexdigest()[:12].upper()
    return f"{prefix}-{h}"


def read_xlsx_rows(path: str) -> list[dict[str, str]]:
    """Minimal stdlib .xlsx reader (first worksheet)."""
    out: list[dict[str, str]] = []
    with zipfile.ZipFile(path) as zf:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            ns = {"a": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
            for si in root.findall("a:si", ns):
                texts = [t.text or "" for t in si.findall(".//a:t", ns)]
                shared.append("".join(texts))

        sheets = sorted(
            n for n in zf.namelist()
            if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheets:
            return out

        ns = {"a": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        for sheet_xml in sheets:
            root = ET.fromstring(zf.read(sheet_xml))
            headers: list[str] = []
            for row_el in root.findall(".//a:sheetData/a:row", ns):
                vals: dict[int, str] = {}
                max_col = -1
                for c in row_el.findall("a:c", ns):
                    ref = c.attrib.get("r", "")
                    col_letters = "".join(ch for ch in ref if ch.isalpha())
                    col_idx = 0
                    for ch in col_letters:
                        col_idx = col_idx * 26 + (ord(ch.upper()) - ord("A") + 1)
                    col_idx -= 1
                    if col_idx < 0:
                        continue
                    max_col = max(max_col, col_idx)
                    t = c.attrib.get("t", "")
                    v_el = c.find("a:v", ns)
                    val = ""
                    if t == "s" and v_el is not None and v_el.text:
                        idx = int(v_el.text)
                        val = shared[idx] if 0 <= idx < len(shared) else ""
                    elif t == "inlineStr":
                        val = "".join(x.text or "" for x in c.findall(".//a:t", ns))
                    elif v_el is not None and v_el.text:
                        val = v_el.text
                    vals[col_idx] = val.strip()

                if max_col < 0:
                    continue
                row_list = [vals.get(i, "") for i in range(max_col + 1)]
                if not headers:
                    headers = [h.strip() for h in row_list]
                    continue
                if any(row_list):
                    out.append({headers[i]: row_list[i] for i in range(min(len(headers), len(row_list))) if headers[i]})
    return out


class DedupeIndex:
    def __init__(self):
        self.ids: set[str] = set()
        self.phone_state: dict[tuple[str, str], tuple[str, int]] = {}
        self.name_city_state: dict[tuple[str, str, str], tuple[str, int]] = {}
        self.addr_state: dict[tuple[str, str], tuple[str, int]] = {}
        self.corp_name_to_refs: dict[str, list[tuple[str, int]]] = defaultdict(list)

    def add(self, row: list, bucket_key: str, row_idx: int, track_corp: bool = False):
        rid = str(row[0])
        state = clean_str(row[2]).upper()
        city = norm(row[3])
        name = norm_corp(row[4])
        addr = norm(row[5])
        ph = phone_digits(row[7])

        self.ids.add(rid)
        if ph and state:
            self.phone_state.setdefault((ph, state), (bucket_key, row_idx))
        if name and city and state:
            self.name_city_state.setdefault((name, city, state), (bucket_key, row_idx))
        if addr and len(addr) >= 6 and state:
            self.addr_state.setdefault((addr, state), (bucket_key, row_idx))
        if track_corp and name:
            self.corp_name_to_refs[name].append((bucket_key, row_idx))

    def find_match(self, name: str, city: str, state: str, addr: str, phone: str):
        st = state.upper()
        ph = phone_digits(phone)
        if ph and st and (ph, st) in self.phone_state:
            return self.phone_state[(ph, st)]
        nc = norm_corp(name)
        ci = norm(city)
        if nc and ci and st and (nc, ci, st) in self.name_city_state:
            return self.name_city_state[(nc, ci, st)]
        ad = norm(addr)
        if ad and len(ad) >= 6 and st and (ad, st) in self.addr_state:
            return self.addr_state[(ad, st)]
        return None


def enrich_row(target: list, phone: str = "", owner: str = "", providers: list[str] | None = None,
               lat=None, lng=None, website: str = "") -> bool:
    changed = False
    if phone and not clean_str(target[7]):
        target[7] = phone
        changed = True
    if providers:
        existing = target[9] if isinstance(target[9], list) else []
        merged = list(existing)
        seen = set(merged)
        for p in providers:
            if p not in seen:
                seen.add(p)
                merged.append(p)
                changed = True
        target[9] = merged
    if owner and not clean_str(target[10]):
        target[10] = owner
        changed = True
    if lat not in (None, "") and lng not in (None, "") and target[12] in (None, "") and target[13] in (None, ""):
        try:
            la, ln = float(lat), float(lng)
            if -90 <= la <= 90 and -180 <= ln <= 180 and (la != 0 or ln != 0):
                target[12] = round(la, 6)
                target[13] = round(ln, 6)
                changed = True
        except Exception:
            pass
    if website and not clean_str(target[14]):
        target[14] = website
        changed = True
    return changed


def main():
    print("=== ST REMESAS ULTRA v10 — CONSOLIDACIÓN META 1,000,000+ ===")

    # 1. Load Curated Base (core + tier1 + drive-shards)
    with open(os.path.join(DATA, "core-records.json"), encoding="utf-8") as f:
        core_doc = json.load(f)
    core_rows: list[list] = core_doc["rows"]

    with open(os.path.join(DATA, "drive-records.json"), encoding="utf-8") as f:
        drive_doc = json.load(f)
    drive_rows: list[list] = drive_doc["rows"]

    with open(os.path.join(SHARDS_DIR, "manifest.json"), encoding="utf-8") as f:
        drive_manifest = json.load(f)

    shard_rows_map: dict[str, list[list]] = {}
    for fp in sorted(glob.glob(os.path.join(SHARDS_DIR, "*.json"))):
        bn = os.path.basename(fp)
        if bn == "manifest.json":
            continue
        bucket = bn[:-5]
        with open(fp, encoding="utf-8") as f:
            sd = json.load(f)
        shard_rows_map[bucket] = sd.get("rows", [])

    # Build lookup index over ALL curated records
    idx = DedupeIndex()
    buckets_store: dict[str, list[list]] = {
        "__core__": core_rows,
        "__drive__": drive_rows,
    }
    for i, r in enumerate(core_rows):
        idx.add(r, "__core__", i, track_corp=True)
    for i, r in enumerate(drive_rows):
        idx.add(r, "__drive__", i, track_corp=True)
    for b, rows in shard_rows_map.items():
        buckets_store[b] = rows
        for i, r in enumerate(rows):
            idx.add(r, b, i, track_corp=True)

    curated_before = len(core_rows) + len(drive_rows) + sum(len(v) for v in shard_rows_map.values())
    print(f"[1/6] Base Curada inicial: {curated_before:,} filas")

    # 2. Load existing commercial records into dedupe index
    with open(os.path.join(COMM_DIR, "manifest.json"), encoding="utf-8") as f:
        comm_manifest = json.load(f)

    comm_buckets: dict[str, list[list]] = defaultdict(list)
    comm_before = 0
    for bucket, info in comm_manifest.get("shards", {}).items():
        for fname in info.get("files", []):
            fp = os.path.join(COMM_DIR, fname)
            if not os.path.exists(fp):
                continue
            with open(fp, encoding="utf-8") as f:
                cd = json.load(f)
            rows = cd.get("rows", [])
            for r in rows:
                comm_buckets[bucket].append(r)
                idx.add(r, f"comm:{bucket}", len(comm_buckets[bucket]) - 1, track_corp=False)
                comm_before += 1

    print(f"[2/6] Base Comercial inicial: {comm_before:,} filas (Total previo: {curated_before + comm_before:,})")

    stats_v10 = Counter()

    # 3. Integrate ST_Remesas_actualizacion_base_maestra_2026-12-23.json (2,482 rows)
    act23_path = os.path.join(SCRATCH, "curated", "actualizacion_2026-12-23.json")
    if os.path.exists(act23_path):
        with open(act23_path, encoding="utf-8") as f:
            act_doc = json.load(f)
        act_rows = act_doc.get("rows", [])
        stats_v10["raw_scanned"] += len(act_rows)
        for r in act_rows:
            if len(r) < 15:
                continue
            rid = clean_str(r[0]) or make_id("ACT23", f"{r[4]}|{r[5]}|{r[2]}")
            country = clean_str(r[1]).upper() or "US"
            state = clean_str(r[2]).upper()
            if state == "PR":
                country = "PR"
            city = clean_str(r[3])
            name = clean_str(r[4])
            address = clean_str(r[5])
            postal = clean_str(r[6])
            phone = clean_str(r[7])
            category = clean_str(r[8]) or "Servicios Financieros / Envíos"
            providers = normalize_providers(r[9])
            owner = clean_str(r[10])
            source = clean_str(r[11]) or "Actualizacion_Base_Maestra_2026-12-23"
            lat = r[12] if r[12] not in ("", None) else None
            lng = r[13] if r[13] not in ("", None) else None
            website = clean_website(r[14])
            evidence_url = clean_str(r[16]) if len(r) > 16 else ""
            qa = clean_str(r[17]) if len(r) > 17 else "pending"

            if not name or not state:
                continue

            match = idx.find_match(name, city, state, address, phone)
            if match:
                bkey, ridx = match
                if bkey in buckets_store:
                    if enrich_row(buckets_store[bkey][ridx], phone, owner, providers, lat, lng, website):
                        stats_v10["act23_enriched"] += 1
                stats_v10["act23_dupes"] += 1
                continue

            if rid in idx.ids:
                rid = make_id("ACT23", f"{name}|{address}|{city}|{state}|{phone}")

            # Put high-value records (with phone/owner/providers) into core; others into drive-shards
            if phone or owner or providers:
                new_row = [
                    rid, country, state, city, name, address, postal, phone,
                    category, providers, owner, source, lat, lng, website,
                    "drive", evidence_url, qa,
                ]
                core_rows.append(new_row)
                idx.add(new_row, "__core__", len(core_rows) - 1, track_corp=True)
                stats_v10["act23_added_core"] += 1
            else:
                bucket = f"{country}-{state}"
                new_row = [
                    rid, country, state, city, name, address, postal, phone,
                    category, providers, owner, source, lat, lng, website,
                ]
                shard_rows_map.setdefault(bucket, []).append(new_row)
                buckets_store[bucket] = shard_rows_map[bucket]
                idx.add(new_row, bucket, len(shard_rows_map[bucket]) - 1, track_corp=True)
                stats_v10["act23_added_shards"] += 1

    print(
        f"[3/6] Actualización 2026-12-23: +{stats_v10['act23_added_core']:,} core, "
        f"+{stats_v10['act23_added_shards']:,} shards, {stats_v10['act23_enriched']:,} enriquecidos, "
        f"{stats_v10['act23_dupes']:,} duplicados omitidos"
    )

    # 3b. Integrate Licensed-MSB-111626.xlsx
    msb_path = os.path.join(SCRATCH, "curated", "Licensed-MSB-111626.xlsx")
    if os.path.exists(msb_path):
        try:
            msb_rows = read_xlsx_rows(msb_path)
            stats_v10["raw_scanned"] += len(msb_rows)
            for m in msb_rows:
                # Flexible column matching
                low_map = {k.lower(): v for k, v in m.items()}
                name = clean_str(
                    low_map.get("authorized delegate name")
                    or low_map.get("dba name")
                    or low_map.get("licensee name")
                    or low_map.get("entity name")
                    or low_map.get("name")
                    or next((v for k, v in low_map.items() if "name" in k and v), "")
                )
                addr = clean_str(
                    low_map.get("street address")
                    or low_map.get("address")
                    or low_map.get("address 1")
                    or next((v for k, v in low_map.items() if "addr" in k and v), "")
                )
                city = clean_str(low_map.get("city") or next((v for k, v in low_map.items() if "city" in k and v), ""))
                state = clean_str(low_map.get("state") or next((v for k, v in low_map.items() if "state" in k and v), "")).upper()[:2]
                postal = clean_str(low_map.get("zip") or low_map.get("zip code") or low_map.get("postal code") or "")[:10]
                phone = clean_str(low_map.get("phone") or low_map.get("telephone") or "")
                prov_raw = clean_str(low_map.get("licensee name") or low_map.get("money transmitter") or "")
                providers = normalize_providers(prov_raw)
                if not name or state not in US_STATES:
                    continue
                country = "PR" if state == "PR" else "US"
                match = idx.find_match(name, city, state, addr, phone)
                if match:
                    bkey, ridx = match
                    if bkey in buckets_store:
                        if enrich_row(buckets_store[bkey][ridx], phone, "", providers):
                            stats_v10["msb_enriched"] += 1
                    continue
                rid = make_id("MSB26", f"{name}|{addr}|{city}|{state}")
                bucket = f"{country}-{state}"
                new_row = [
                    rid, country, state, city, name, addr, postal, phone,
                    "Servicios Financieros / Envíos", providers, "",
                    "Licensed_MSB_Authorized_Delegates_2026", None, None, "",
                ]
                shard_rows_map.setdefault(bucket, []).append(new_row)
                buckets_store[bucket] = shard_rows_map[bucket]
                idx.add(new_row, bucket, len(shard_rows_map[bucket]) - 1, track_corp=True)
                stats_v10["msb_added"] += 1
        except Exception as e:
            print("  (Aviso MSB xlsx):", e)
    print(f"      Licensed MSB: +{stats_v10['msb_added']:,} nuevos, {stats_v10['msb_enriched']:,} enriquecidos")

    # 3c. Cross-enrich owners from AgentsDownload.csv (98,651 rows)
    agents_path = os.path.join(SCRATCH, "curated", "AgentsDownload.csv")
    if os.path.exists(agents_path):
        with open(agents_path, encoding="utf-8", errors="replace") as f:
            reader = csv.DictReader(f)
            for row in reader:
                stats_v10["raw_scanned"] += 1
                ent_name = clean_str(row.get("ParentbntityName") or row.get("ParentEntityName") or "")
                first = clean_str(row.get("OfficialFirstName") or "")
                last = clean_str(row.get("OfficialLastOrEntityName") or "")
                if not ent_name or not first or not last:
                    continue
                # Skip corporate registered agent services
                if re.search(r"\b(inc|llc|corp|service|company|registered|ct corp|csc)\b", last, re.I):
                    continue
                nc = norm_corp(ent_name)
                refs = idx.corp_name_to_refs.get(nc)
                if not refs:
                    continue
                full_owner = f"{first} {last}".strip().title()
                for bkey, ridx in refs:
                    target = buckets_store[bkey][ridx]
                    if not clean_str(target[10]):
                        target[10] = full_owner
                        stats_v10["agents_owners_enriched"] += 1
    print(f"      AgentsDownload cruce propietarios: +{stats_v10['agents_owners_enriched']:,} propietarios enriquecidos")

    # 4. Ingest SAM_PUBLIC_MONTHLY_V2_20261101 (911,820 active entities -> target ~300,000 commercial)
    sam_zip = os.path.join(SCRATCH, "sam", "SAM_20261101.ZIP")
    sam_priority: list[tuple[int, str, list]] = []
    sam_general: list[tuple[str, list]] = []
    if os.path.exists(sam_zip):
        with zipfile.ZipFile(sam_zip) as z1:
            with z1.open(z1.namelist()[0]) as f1:
                with zipfile.ZipFile(f1) as z2:
                    dat_name = [n for n in z2.namelist() if n.endswith(".dat")][0]
                    with z2.open(dat_name) as df:
                        df.readline()  # BOF header
                        for raw_line in df:
                            stats_v10["raw_scanned"] += 1
                            line = raw_line.decode("utf-8", "replace").rstrip("\r\n")
                            if not line or line.startswith("EOF "):
                                continue
                            cols = line.split("|")
                            if len(cols) < 50:
                                continue
                            if cols[5] != "A":  # Active only
                                continue
                            raw_country = cols[21].strip().upper()
                            state = cols[18].strip().upper()
                            if raw_country == "USA":
                                if state == "PR":
                                    country = "PR"
                                elif state in US_STATES:
                                    country = "US"
                                else:
                                    continue
                            elif raw_country == "PRI":
                                country = "PR"
                                state = "PR"
                            elif raw_country == "CAN" and state in CA_PROVS:
                                country = "CA"
                            elif raw_country == "MEX" and state:
                                country = "MX"
                            else:
                                continue

                            legal = clean_str(cols[11])
                            dba = clean_str(cols[12])
                            name = dba if (dba and len(dba) >= 3) else legal
                            addr = clean_str(cols[15])
                            city = clean_str(cols[17])
                            postal = clean_str(cols[19])[:10]
                            if not name or not addr or not city or addr.upper().startswith("PO BOX"):
                                continue

                            website = clean_website(cols[26])
                            naics = clean_str(cols[32])
                            poc_first = clean_str(cols[46])
                            poc_last = clean_str(cols[48])
                            owner = f"{poc_first} {poc_last}".strip().title() if (poc_first and poc_last) else ""

                            # Skip if already in curated or existing commercial
                            if idx.find_match(name, city, state, addr, ""):
                                stats_v10["sam_dupes"] += 1
                                continue

                            uei = clean_str(cols[0])
                            rid = f"SAM-{uei}" if uei else make_id("SAM", f"{name}|{addr}|{city}|{state}")
                            if rid in idx.ids:
                                continue

                            cat = map_naics_to_category(naics, name)
                            row = [
                                rid, country, state, city.title(), name, addr, postal, "",
                                cat, [], owner, "SAM.gov_Public_2026-11", None, None, website,
                            ]
                            bucket = f"{country}-{state}"

                            # Priority score: Latino/remittance name, key NAICS, has owner, has website
                            score = 0
                            if LATINO_NAME_RE.search(name):
                                score += 50
                            if naics.startswith(PRIORITY_NAICS_PREFIXES):
                                score += 25
                            if owner:
                                score += 10
                            if website:
                                score += 5

                            if score >= 25:
                                sam_priority.append((score, bucket, row))
                            elif len(sam_general) < TARGET_COMMERCIAL_NEW_SAM:
                                sam_general.append((bucket, row))

        # Sort priority desc and select up to TARGET_COMMERCIAL_NEW_SAM
        sam_priority.sort(key=lambda x: x[0], reverse=True)
        selected_sam = [(b, r) for _, b, r in sam_priority]
        if len(selected_sam) < TARGET_COMMERCIAL_NEW_SAM:
            need = TARGET_COMMERCIAL_NEW_SAM - len(selected_sam)
            selected_sam.extend(sam_general[:need])
        else:
            selected_sam = selected_sam[:TARGET_COMMERCIAL_NEW_SAM]

        for bucket, row in selected_sam:
            if idx.find_match(row[4], row[3], row[2], row[5], ""):
                continue
            comm_buckets[bucket].append(row)
            idx.add(row, f"comm:{bucket}", len(comm_buckets[bucket]) - 1, track_corp=False)
            stats_v10["sam_added"] += 1
            if row[10]:
                stats_v10["sam_with_owner"] += 1

    print(
        f"[4/6] SAM.gov 2026-11: +{stats_v10['sam_added']:,} nuevos "
        f"({stats_v10['sam_with_owner']:,} con titular/responsable, {stats_v10['sam_dupes']:,} duplicados)"
    )

    # 5. Ingest PPP originales (7 CSVs, 615,002 businesses -> target ~240,000 commercial)
    ppp_files = sorted(glob.glob(os.path.join(SCRATCH, "ppp", "*.csv")))
    ppp_priority: list[tuple[int, str, list]] = []
    ppp_general: list[tuple[str, list]] = []
    for pf in ppp_files:
        with open(pf, encoding="utf-8", errors="replace") as f:
            reader = csv.DictReader(f)
            for row_dict in reader:
                stats_v10["raw_scanned"] += 1
                name = clean_str(row_dict.get("BorrowerName"))
                addr = clean_str(row_dict.get("BorrowerAddress"))
                city = clean_str(row_dict.get("BorrowerCity"))
                state = clean_str(row_dict.get("BorrowerState")).upper()
                postal = clean_str(row_dict.get("BorrowerZip"))[:10]
                naics = clean_str(row_dict.get("NAICSCode"))
                eth = clean_str(row_dict.get("Ethnicity"))
                btype = clean_str(row_dict.get("BusinessType"))
                loan_no = clean_str(row_dict.get("LoanNumber"))

                if not name or not addr or not city or state not in US_STATES:
                    continue
                if addr.upper().startswith("PO BOX"):
                    continue
                # Skip obvious solo-person names without business context unless Hispanic or key NAICS
                is_hispanic = "hispanic" in eth.lower()
                is_key_naics = naics.startswith(PRIORITY_NAICS_PREFIXES)
                is_latino_name = bool(LATINO_NAME_RE.search(name))

                if idx.find_match(name, city, state, addr, ""):
                    stats_v10["ppp_dupes"] += 1
                    continue

                country = "PR" if state == "PR" else "US"
                rid = f"PPP-{loan_no}" if loan_no else make_id("PPP", f"{name}|{addr}|{city}|{state}")
                if rid in idx.ids:
                    continue

                cat = map_naics_to_category(naics, name)
                # For Sole Proprietorship with personal name, keep business name clean
                owner = ""
                if btype == "Sole Proprietorship" and not re.search(r"\b(llc|inc|corp|market|store|shop|auto|food|service)\b", name, re.I):
                    owner = name.title()

                rec = [
                    rid, country, state, city.title(), name.title() if name.isupper() else name,
                    addr.title() if addr.isupper() else addr, postal, "",
                    cat, [], owner, "SBA_PPP_Originales_Drive", None, None, "",
                ]
                bucket = f"{country}-{state}"

                score = 0
                if is_latino_name:
                    score += 50
                if is_hispanic:
                    score += 35
                if is_key_naics:
                    score += 20

                if score >= 20:
                    ppp_priority.append((score, bucket, rec))
                elif len(ppp_general) < TARGET_COMMERCIAL_NEW_PPP:
                    ppp_general.append((bucket, rec))

    ppp_priority.sort(key=lambda x: x[0], reverse=True)
    selected_ppp = [(b, r) for _, b, r in ppp_priority]
    if len(selected_ppp) < TARGET_COMMERCIAL_NEW_PPP:
        need = TARGET_COMMERCIAL_NEW_PPP - len(selected_ppp)
        selected_ppp.extend(ppp_general[:need])
    else:
        selected_ppp = selected_ppp[:TARGET_COMMERCIAL_NEW_PPP]

    for bucket, rec in selected_ppp:
        if idx.find_match(rec[4], rec[3], rec[2], rec[5], ""):
            continue
        comm_buckets[bucket].append(rec)
        idx.add(rec, f"comm:{bucket}", len(comm_buckets[bucket]) - 1, track_corp=False)
        stats_v10["ppp_added"] += 1
        if rec[10]:
            stats_v10["ppp_with_owner"] += 1

    print(
        f"[5/6] PPP originales: +{stats_v10['ppp_added']:,} nuevos "
        f"({stats_v10['ppp_with_owner']:,} titulares, {stats_v10['ppp_dupes']:,} duplicados)"
    )

    # 6. Write updated Curated & Commercial datasets + manifests
    print("[6/6] Escribiendo shards compactos y actualizando manifiestos...")

    # Save updated drive-shards + manifest
    top_city_counter: Counter = Counter()
    for r in core_rows:
        if r[3] and r[2]:
            top_city_counter[(r[3], r[2], r[1])] += 1
    for r in drive_rows:
        if r[3] and r[2]:
            top_city_counter[(r[3], r[2], r[1])] += 1

    new_drive_shards_meta = {}
    shards_total_rows = 0
    shards_with_owner = 0
    for bucket, rows in sorted(shard_rows_map.items()):
        shards_total_rows += len(rows)
        for r in rows:
            if clean_str(r[10]):
                shards_with_owner += 1
            if r[3] and r[2]:
                top_city_counter[(r[3], r[2], r[1])] += 1
        out_fp = os.path.join(SHARDS_DIR, f"{bucket}.json")
        with open(out_fp, "w", encoding="utf-8") as f:
            json.dump({"bucket": bucket, "count": len(rows), "fields": FIELDS15, "rows": rows}, f, ensure_ascii=False, separators=(",", ":"))
        new_drive_shards_meta[bucket] = {"file": f"{bucket}.json", "count": len(rows)}

    top_cities = [[c, s, co, cnt] for (c, s, co), cnt in top_city_counter.most_common(600)]
    drive_manifest["generated_at"] = "2026-12-23"
    drive_manifest["shard_count"] = len(new_drive_shards_meta)
    drive_manifest["shards"] = new_drive_shards_meta
    drive_manifest["top_cities"] = top_cities
    with open(os.path.join(SHARDS_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(drive_manifest, f, ensure_ascii=False, separators=(",", ":"))

    # Save updated drive-records.json (in case AgentsDownload/ACT23 enriched it)
    drive_doc["generated_at"] = "2026-12-23"
    drive_doc["rows"] = drive_rows
    with open(os.path.join(DATA, "drive-records.json"), "w", encoding="utf-8") as f:
        json.dump(drive_doc, f, ensure_ascii=False, separators=(",", ":"))

    # Clean old commercial shards and write fresh chunked shards
    for old_fp in glob.glob(os.path.join(COMM_DIR, "*.json")):
        os.remove(old_fp)

    comm_shards_meta = {}
    comm_total = 0
    comm_owners = 0
    for bucket, rows in sorted(comm_buckets.items()):
        if not rows:
            continue
        comm_total += len(rows)
        for r in rows:
            if clean_str(r[10]):
                comm_owners += 1
        files = []
        if len(rows) <= COMM_CHUNK_SIZE:
            fname = f"{bucket}.json"
            with open(os.path.join(COMM_DIR, fname), "w", encoding="utf-8") as f:
                json.dump({"bucket": bucket, "count": len(rows), "fields": FIELDS15, "rows": rows}, f, ensure_ascii=False, separators=(",", ":"))
            files.append(fname)
        else:
            for part_idx, start in enumerate(range(0, len(rows), COMM_CHUNK_SIZE)):
                chunk = rows[start : start + COMM_CHUNK_SIZE]
                fname = f"{bucket}.{part_idx}.json"
                with open(os.path.join(COMM_DIR, fname), "w", encoding="utf-8") as f:
                    json.dump({"bucket": bucket, "count": len(chunk), "fields": FIELDS15, "rows": chunk}, f, ensure_ascii=False, separators=(",", ":"))
                files.append(fname)
        comm_shards_meta[bucket] = {"count": len(rows), "files": files}

    new_comm_manifest = {
        "version": 10,
        "generated_at": "2026-12-23",
        "total": comm_total,
        "fields": FIELDS15,
        "shards": comm_shards_meta,
    }
    with open(os.path.join(COMM_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(new_comm_manifest, f, ensure_ascii=False, separators=(",", ":"))

    # Update core-records.json stats & rows
    core_with_owner = sum(1 for r in core_rows if clean_str(r[10]))
    core_with_gps = sum(1 for r in core_rows if r[12] not in (None, "") and r[13] not in (None, ""))
    core_with_phone = sum(1 for r in core_rows if clean_str(r[7]))
    tier1_with_owner = sum(1 for r in drive_rows if clean_str(r[10]))
    total_curated = len(core_rows) + len(drive_rows) + shards_total_rows
    total_all = total_curated + comm_total
    total_with_owner_curated = core_with_owner + tier1_with_owner + shards_with_owner

    prev_stats = core_doc.get("stats", {})
    prev_stats.update({
        "sources_integrated": prev_stats.get("sources_integrated", 88) + 11,
        "raw_rows_scanned": prev_stats.get("raw_rows_scanned", 937668) + stats_v10["raw_scanned"],
        "core_total": len(core_rows),
        "core_with_owner": core_with_owner,
        "core_with_gps": core_with_gps,
        "core_with_phone": core_with_phone,
        "tier1_with_owner": tier1_with_owner,
        "tier2_with_owner": shards_with_owner,
        "total_with_owner": total_with_owner_curated,
        "total_commercial_with_owner": comm_owners,
        "total_unified_curated": total_curated,
        "total_commercial": comm_total,
        "total_all_records": total_all,
        "v10_act23_added": stats_v10["act23_added_core"] + stats_v10["act23_added_shards"],
        "v10_act23_enriched": stats_v10["act23_enriched"],
        "v10_msb_added": stats_v10["msb_added"],
        "v10_agents_owners_enriched": stats_v10["agents_owners_enriched"],
        "v10_sam_added": stats_v10["sam_added"],
        "v10_ppp_added": stats_v10["ppp_added"],
    })
    core_doc["version"] = 10
    core_doc["generated_at"] = "2026-12-23"
    core_doc["stats"] = prev_stats
    core_doc["rows"] = core_rows
    with open(os.path.join(DATA, "core-records.json"), "w", encoding="utf-8") as f:
        json.dump(core_doc, f, ensure_ascii=False, separators=(",", ":"))

    print("\n================ RESUMEN FINAL ULTRA v10 ================")
    print(f"Base Curada Activa:   {total_curated:>10,} (Propietarios curados: {total_with_owner_curated:,})")
    print(f"Base Comercial/Padrón:{comm_total:>10,} (Titulares/POC: {comm_owners:,})")
    print(f"GRAN TOTAL ÚNICO:     {total_all:>10,}  (Meta 1,000,000: {'SUPERADA ✓' if total_all >= 1_000_000 else 'PENDIENTE'})")
    print(f"Shards Comerciales:   {sum(len(v['files']) for v in comm_shards_meta.values()):>10,} archivos en {len(comm_shards_meta)} estados")
    print("=========================================================")


if __name__ == "__main__":
    main()
