#!/usr/bin/env python3
"""ST Remesas · Consolidación y Organización Maestra Ultra v9 (2026-12-17).

Expande, enriquece y reorganiza la Base Maestra completa integrando sin duplicados:
  1. Drive (2026-12-16): ST_Remesas_OSM_CANDIDATOS_2026-12-15.csv (61 candidatos OSM con GPS)
  2. Drive (Auditoria CSV): CANDIDATOS_CONSOLIDADOS.csv (5,151), EVIDENCIA_TAVILY.csv, REMESAS_EVIDENCIA_DIRECTA.csv
  3. Drive (Lotes adicionales):
     - BASE_GOBIERNO_CANADA_GEOJSON.geojson (70 puntos con GPS y teléfono)
     - ST_REMESAS_CANADA_MAMA_LYCHA_2026-11-28.zip (tiendas latinas Canadá)
     - ST_REMESAS_FINTRAC_CANADA_AUDITADO_2026-11-28.zip (FINTRAC completo)
     - ST_REMESAS_SAM_CANDIDATOS_2026-11.zip (B_ALTA, C_MEDIA, D_CADENA_REVISAR)
     - arkansas_ubicaciones_auditadas.csv (5,005 ubicaciones AR)
     - Ampliacion_remesas_USA_20261004.zip (base_total + nuevos_negocios)
  4. GitHub (`sanestoker1126-lab/st-locations-@main`):
     - master-contacts.json (14,188 contactos verificados)
     - locations.json (4,499 ubicaciones verificadas)
     - historical-document-contacts.json (494 cooperativas/contactos históricos PR/US)
  5. Reorganización integral de TODA la Base Maestra (core + tier1 + todos los shards):
     - Categorías normalizadas en español profesional
     - Proveedores/remesadoras estandarizados y deduplicados
     - Ordenamiento por puntaje de calidad (Propietario + Teléfono + Remesadoras + GPS primero)
"""
from __future__ import annotations

import argparse
import csv
import glob
import hashlib
import io
import json
import os
import re
import unicodedata
import zipfile
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
SHARDS_DIR = os.path.join(DATA, "drive-shards")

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
    (re.compile(r"\bpangea\b", re.I), "Pangea"),
    (re.compile(r"\btransferwise\b|\bwise\b", re.I), "Wise"),
    (re.compile(r"\buniteller\b", re.I), "UniTeller"),
    (re.compile(r"\btransnetwork\b", re.I), "TransNetwork"),
    (re.compile(r"\bbts\b", re.I), "BTS"),
]

CA_PROV_MAP = {
    "ONTARIO": "ON", "QUEBEC": "QC", "QUÉBEC": "QC", "BRITISH COLUMBIA": "BC",
    "ALBERTA": "AB", "MANITOBA": "MB", "SASKATCHEWAN": "SK", "NOVA SCOTIA": "NS",
    "NEW BRUNSWICK": "NB", "NEWFOUNDLAND AND LABRADOR": "NL",
    "PRINCE EDWARD ISLAND": "PE", "NORTHWEST TERRITORIES": "NT",
    "YUKON": "YT", "NUNAVUT": "NU",
}

US_STATE_MAP = {
    "ALABAMA": "AL", "ALASKA": "AK", "ARIZONA": "AZ", "ARKANSAS": "AR",
    "CALIFORNIA": "CA", "COLORADO": "CO", "CONNECTICUT": "CT", "DELAWARE": "DE",
    "DISTRICT OF COLUMBIA": "DC", "FLORIDA": "FL", "GEORGIA": "GA", "HAWAII": "HI",
    "IDAHO": "ID", "ILLINOIS": "IL", "INDIANA": "IN", "IOWA": "IA", "KANSAS": "KS",
    "KENTUCKY": "KY", "LOUISIANA": "LA", "MAINE": "ME", "MARYLAND": "MD",
    "MASSACHUSETTS": "MA", "MICHIGAN": "MI", "MINNESOTA": "MN", "MISSISSIPPI": "MS",
    "MISSOURI": "MO", "MONTANA": "MT", "NEBRASKA": "NE", "NEVADA": "NV",
    "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
    "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", "OHIO": "OH", "OKLAHOMA": "OK",
    "OREGON": "OR", "PENNSYLVANIA": "PA", "PUERTO RICO": "PR", "RHODE ISLAND": "RI",
    "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", "TENNESSEE": "TN", "TEXAS": "TX",
    "UTAH": "UT", "VERMONT": "VT", "VIRGINIA": "VA", "WASHINGTON": "WA",
    "WEST VIRGINIA": "WV", "WISCONSIN": "WI", "WYOMING": "WY",
}


def clean(val) -> str:
    if val is None:
        return ""
    s = re.sub(r"\s+", " ", str(val).replace("\n", " ").strip())
    return "" if s.lower() in ("nan", "none", "null", "n/a", "sin datos", "false") else s


def norm(s: str) -> str:
    s = clean(s).lower()
    if not s:
        return ""
    s = unicodedata.normalize("NFD", s)
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def norm_addr(a: str) -> str:
    s = norm(a)
    s = re.sub(r"\b(suite|ste|unit|apt|bldg|local|loc|num|no)\b.*$", "", s).strip()
    return s


def norm_phone_digits(p) -> str:
    d = re.sub(r"\D", "", str(p or ""))
    if len(d) == 11 and d.startswith("1"):
        d = d[1:]
    return d if len(d) == 10 else ""


def format_phone(p, country="US") -> str:
    raw = clean(p)
    d = norm_phone_digits(raw)
    if len(d) == 10 and country in ("US", "CA", "PR"):
        return f"({d[:3]}) {d[3:6]}-{d[6:]}"
    return raw


def norm_country(c: str) -> str:
    u = clean(c).upper()
    if u in ("USA", "US", "UNITED STATES", "EE. UU.", "EE. UU", "ESTADOS UNIDOS"):
        return "US"
    if u in ("CA", "CAN", "CANADA", "CANADÁ"):
        return "CA"
    if u in ("MX", "MEX", "MEXICO", "MÉXICO"):
        return "MX"
    if u in ("PR", "PRI", "PUERTO RICO"):
        return "PR"
    return u[:2] if len(u) >= 2 else "US"


def norm_state(st: str, country: str) -> str:
    u = clean(st).upper()
    if not u:
        return ""
    if country == "PR":
        return "PR"
    if u in US_STATE_MAP:
        return US_STATE_MAP[u]
    if u in CA_PROV_MAP:
        return CA_PROV_MAP[u]
    if country == "MX":
        return u[:3]
    return u[:2] if len(u) >= 2 else u


def parse_coords(lat, lng) -> tuple[str, str]:
    try:
        if lat in (None, "", False) or lng in (None, "", False):
            return "", ""
        la = float(lat)
        ln = float(lng)
        if abs(la) <= 90 and abs(ln) <= 180 and (abs(la) >= 0.0001 or abs(ln) >= 0.0001):
            return f"{la:.6f}", f"{ln:.6f}"
    except (TypeError, ValueError):
        pass
    return "", ""


def standardize_providers(val) -> list[str]:
    if isinstance(val, list):
        chunks = [clean(x) for x in val]
    elif isinstance(val, str):
        chunks = [clean(x) for x in re.split(r"[,;/|]+", val)]
    else:
        chunks = []

    out = []
    seen = set()
    for ch in chunks:
        if not ch or re.match(r"^(no identificado|por confirmar|ninguno|n/?a|money_transfer)$", ch, re.I):
            continue
        matched = False
        for pat, label in PROVIDER_RULES:
            if pat.search(ch):
                if label.lower() not in seen:
                    seen.add(label.lower())
                    out.append(label)
                matched = True
        if not matched:
            cleaned = re.sub(r"\s*\(tercero\)\s*$", "", ch, flags=re.I).strip()
            # Avoid dumping long legal descriptions into provider chips
            if cleaned and len(cleaned) <= 36 and cleaned.lower() not in seen:
                seen.add(cleaned.lower())
                out.append(cleaned)
    return out


def normalize_category(raw_cat: str, name: str = "", source: str = "") -> str:
    text = f"{clean(raw_cat)} {clean(name)} {clean(source)}".lower()
    if "finabien" in text or "telecomm" in text:
        return "Sucursal FINABIEN · Remesas"
    if "fintrac" in text:
        return "MSB Registrado FINTRAC"
    if any(k in text for k in ("delegado", "fid ", "ofr ", "asd arkansas", "regulado")):
        return "Delegado Oficial Regulado"
    if any(k in text for k in ("carnicer", "supermercado", "supermarket", "meat market", "fruter", "produce")):
        return "Supermercado / Carnicería"
    if any(k in text for k in ("tienda", "abarrot", "grocery", "mercadito", "mercado", "bodega", "mini market", "minimarket", "latina", "mexicana", "hispan", "chapin", "centroameric")):
        return "Tienda Mexicana / Latina"
    if any(k in text for k in ("multiserv", "multi service", "envios", "envíos", "paqueter", "travel", "notar", "tax", "impuesto", "seguro")):
        return "Multiservicios / Envíos"
    if any(k in text for k in ("cambio de cheque", "check cash", "empeno", "empeño", "pawn", "casa de cambio", "currency", "prestamo", "préstamo")):
        return "Casa de Cambio / Cheques"
    if any(k in text for k in ("panader", "bakery", "taquer", "tortiller", "restaur", "paleter", "botan", "variedad", "joyer", "ropa", "zapater")):
        return "Panadería / Taquería / Variedades"
    if any(k in text for k in ("cooperativa", "credit union", "financiera", "banco")):
        return "Cooperativa / Financiera"
    if any(k in text for k in ("remesa", "money_transfer", "money transfer", "msb", "fincen", "giro", "transfer")):
        return "Agente de Remesas / MSB"
    return "Comercio Latino Regional"


def make_id(prefix: str, key: str) -> str:
    h = hashlib.sha1(key.encode("utf-8")).hexdigest()[:10].upper()
    return f"{prefix}-{h}"


def quality_score(r: list) -> tuple:
    """Higher score first: documented owner > phone > verified providers > GPS > website."""
    has_owner = 1 if clean(r[10]) else 0
    has_phone = 1 if clean(r[7]) else 0
    provs = r[9] if isinstance(r[9], list) else []
    has_prov = 1 if len(provs) > 0 else 0
    has_gps = 1 if (clean(r[12]) and clean(r[13])) else 0
    has_web = 1 if clean(r[14]) else 0
    is_verified = 1 if (len(r) > 17 and clean(r[17]) == "source_listed") else 0
    score = (
        has_owner * 40
        + has_phone * 24
        + has_prov * 18
        + has_gps * 12
        + is_verified * 10
        + has_web * 4
    )
    return (-score, clean(r[1]), clean(r[2]), clean(r[4]).lower())


def enrich_row(existing: list, cand: list) -> bool:
    changed = False
    if not clean(existing[7]) and clean(cand[7]):
        existing[7] = cand[7]
        changed = True
    ex_prov = existing[9] if isinstance(existing[9], list) else []
    ca_prov = cand[9] if isinstance(cand[9], list) else []
    if ca_prov:
        merged = list(ex_prov)
        seen = {clean(x).lower() for x in merged}
        for p in ca_prov:
            if clean(p) and clean(p).lower() not in seen:
                merged.append(p)
                seen.add(clean(p).lower())
                changed = True
        existing[9] = merged
    if not clean(existing[10]) and clean(cand[10]):
        existing[10] = cand[10]
        changed = True
    if (not clean(existing[12]) or not clean(existing[13])) and clean(cand[12]) and clean(cand[13]):
        existing[12] = cand[12]
        existing[13] = cand[13]
        changed = True
    if not clean(existing[14]) and clean(cand[14]):
        existing[14] = cand[14]
        changed = True
    if len(existing) > 16 and len(cand) > 16 and not clean(existing[16]) and clean(cand[16]):
        existing[16] = cand[16]
        changed = True
    return changed


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True)
    args = parser.parse_args()
    scratch = args.scratch

    core_path = os.path.join(DATA, "core-records.json")
    drive_path = os.path.join(DATA, "drive-records.json")
    manifest_path = os.path.join(SHARDS_DIR, "manifest.json")

    core_doc = json.load(open(core_path, encoding="utf-8"))
    core_rows: list[list] = core_doc["rows"]

    drive_doc = json.load(open(drive_path, encoding="utf-8"))
    drive_rows: list[list] = drive_doc["rows"]

    shard_docs: dict[str, dict] = {}
    for fp in sorted(glob.glob(os.path.join(SHARDS_DIR, "*.json"))):
        base = os.path.basename(fp)
        if base == "manifest.json":
            continue
        bucket = base[:-5]
        shard_docs[bucket] = json.load(open(fp, encoding="utf-8"))

    by_id: dict[str, list] = {}
    by_phone_state: dict[tuple[str, str], list] = {}
    by_name_city_state: dict[tuple[str, str, str, str], list] = {}
    by_addr_state: dict[tuple[str, str, str], list] = {}

    def register_row(r: list) -> None:
        rid = clean(r[0])
        co = norm_country(r[1])
        st = norm_state(r[2], co)
        ci = norm(r[3])
        nm = norm(r[4])
        ad = norm_addr(r[5])
        ph = norm_phone_digits(r[7])
        if rid:
            by_id[rid] = r
        if ph and st:
            by_phone_state.setdefault((ph, st), r)
        if nm and ci and st:
            by_name_city_state.setdefault((co, st, ci, nm), r)
        if ad and st and len(ad) >= 6:
            by_addr_state.setdefault((co, st, ad), r)

    for r in core_rows:
        register_row(r)
    for r in drive_rows:
        register_row(r)
    for doc in shard_docs.values():
        for r in doc.get("rows", []):
            register_row(r)

    stats = Counter()
    modified_shards: set[str] = set()

    def add_candidate(
        rid: str,
        country: str,
        state: str,
        city: str,
        name: str,
        address: str,
        postal: str,
        phone: str,
        category: str,
        providers: list[str],
        owner: str,
        source: str,
        lat: str,
        lng: str,
        website: str,
        origin: str,
        evidence_url: str,
        qa: str,
        target: str,  # "core" or "shard"
        stat_key: str,
    ) -> None:
        stats[f"{stat_key}_scanned"] += 1
        co = norm_country(country)
        st = norm_state(state, co)
        nm = clean(name)
        ci = clean(city)
        ad = clean(address)
        zp = clean(postal)
        ph = format_phone(phone, co)
        if not nm or not st:
            stats[f"{stat_key}_skipped_incomplete"] += 1
            return

        provs = standardize_providers(providers)
        cat = normalize_category(category, nm, source)
        la, ln = parse_coords(lat, lng)
        web = clean(website)
        if web and not web.startswith("http"):
            web = ""
        ev = clean(evidence_url)
        ow = clean(owner)
        rid_c = clean(rid) or make_id("V9", f"{co}|{st}|{ci}|{nm}|{ad}")

        row18 = [rid_c, co, st, ci, nm, ad, zp, ph, cat, provs, ow, source, la, ln, web, origin, ev, qa]
        row15 = row18[:15]

        ph_d = norm_phone_digits(ph)
        match = (
            by_id.get(rid_c)
            or (by_phone_state.get((ph_d, st)) if ph_d and st else None)
            or (by_name_city_state.get((co, st, norm(ci), norm(nm))) if nm and ci and st else None)
            or (by_addr_state.get((co, st, norm_addr(ad))) if len(norm_addr(ad)) >= 6 else None)
        )
        if match is not None:
            stats[f"{stat_key}_matched"] += 1
            if enrich_row(match, row18):
                stats[f"{stat_key}_enriched"] += 1
                # mark shard dirty if match belongs to a shard
                mco = norm_country(match[1])
                mst = norm_state(match[2], mco)
                if f"{mco}-{mst}" in shard_docs:
                    modified_shards.add(f"{mco}-{mst}")
            return

        if target == "core":
            core_rows.append(row18)
            register_row(row18)
            stats[f"{stat_key}_added_core"] += 1
        else:
            bucket = f"{co}-{st}"
            if bucket not in shard_docs:
                shard_docs[bucket] = {"bucket": bucket, "count": 0, "rows": []}
            shard_docs[bucket]["rows"].append(row15)
            shard_docs[bucket]["count"] = len(shard_docs[bucket]["rows"])
            modified_shards.add(bucket)
            register_row(row15)
            stats[f"{stat_key}_added_shard"] += 1

    # ------------------------------------------------------------------
    # 1. Drive (2026-12-16): ST_Remesas_OSM_CANDIDATOS_2026-12-15.csv
    # ------------------------------------------------------------------
    osm_csv = os.path.join(scratch, "osm", "ST_Remesas_OSM_CANDIDATOS_2026-12-15.csv")
    if os.path.exists(osm_csv):
        for row in csv.DictReader(open(osm_csv, encoding="utf-8-sig", errors="replace")):
            provs = standardize_providers([row.get("brand"), row.get("operator"), row.get("remittance_evidence")])
            add_candidate(
                rid=f"OSM-{clean(row.get('osm_id'))}" if clean(row.get("osm_id")) else "",
                country=row.get("country") or "US",
                state=row.get("state") or "",
                city=row.get("city") or "",
                name=row.get("name") or "",
                address=row.get("address") or "",
                postal=row.get("postal_code") or "",
                phone=row.get("public_business_phone") or "",
                category=row.get("category") or "Agente de Remesas / MSB",
                providers=provs,
                owner="",
                source="OSM_Remesas_2026-12-15",
                lat=row.get("latitude") or "",
                lng=row.get("longitude") or "",
                website=row.get("website") or "",
                origin="drive",
                evidence_url=row.get("source_url") or "",
                qa="source_listed" if provs else "pending",
                target="core",
                stat_key="osm_2026_12_15",
            )

    # ------------------------------------------------------------------
    # 2. GitHub (sanestoker1126-lab/st-locations-@main)
    # ------------------------------------------------------------------
    gh_dir = os.path.join(scratch, "github")

    # 2a. locations.json (4,499 verified US records)
    loc_fp = os.path.join(gh_dir, "locations.json")
    if os.path.exists(loc_fp):
        for rec in json.load(open(loc_fp, encoding="utf-8")).get("records", []):
            profiles = rec.get("profiles") or {}
            web = profiles.get("website") if isinstance(profiles, dict) else ""
            add_candidate(
                rid=rec.get("id") or "",
                country=rec.get("country") or "US",
                state=rec.get("state") or "",
                city=rec.get("city") or "",
                name=rec.get("name") or "",
                address=rec.get("address") or "",
                postal=rec.get("postal_code") or "",
                phone=rec.get("phone") or "",
                category=rec.get("category") or "",
                providers=rec.get("providers") or [],
                owner="",
                source="GitHub_st_locations_verified",
                lat="",
                lng="",
                website=web or "",
                origin="github",
                evidence_url="",
                qa=rec.get("remittance_status") or "pending",
                target="core",
                stat_key="gh_locations",
            )

    # 2b. master-contacts.json (14,188 master contact records)
    mc_fp = os.path.join(gh_dir, "master-contacts.json")
    if os.path.exists(mc_fp):
        for rec in json.load(open(mc_fp, encoding="utf-8")).get("records", []):
            profiles = rec.get("profiles") or {}
            web = profiles.get("website") if isinstance(profiles, dict) else ""
            ph = rec.get("phone") or ""
            if not ph and isinstance(rec.get("phones"), list) and rec["phones"]:
                ph = rec["phones"][0].get("published_value") or rec["phones"][0].get("e164") or ""
            is_chain = bool(rec.get("chain_exclusion_reason") or rec.get("chain_group"))
            add_candidate(
                rid=rec.get("id") or "",
                country=rec.get("country") or "US",
                state=rec.get("state") or "",
                city=rec.get("city") or "",
                name=rec.get("name") or "",
                address=rec.get("address") or "",
                postal=rec.get("postal_code") or "",
                phone=ph,
                category=rec.get("category") or "",
                providers=rec.get("providers") or [],
                owner="",
                source="GitHub_master_contacts",
                lat="",
                lng="",
                website=web or "",
                origin="github",
                evidence_url="",
                qa=rec.get("remittance_status") or "pending",
                target="shard" if is_chain else "core",
                stat_key="gh_master_contacts",
            )

    # 2c. historical-document-contacts.json (494 PR/US contacts)
    hist_fp = os.path.join(gh_dir, "historical-document-contacts.json")
    if os.path.exists(hist_fp):
        for rec in json.load(open(hist_fp, encoding="utf-8")).get("records", []):
            ph = rec.get("phone") or ""
            if not ph and isinstance(rec.get("phones"), list) and rec["phones"]:
                ph = rec["phones"][0].get("published_value") or rec["phones"][0].get("e164") or ""
            add_candidate(
                rid=rec.get("id") or "",
                country=rec.get("country") or "PR",
                state=rec.get("state") or "PR",
                city=rec.get("city") or "",
                name=rec.get("name") or "",
                address=rec.get("address") or "",
                postal=rec.get("postal_code") or "",
                phone=ph,
                category=rec.get("category") or "Cooperativa / Financiera",
                providers=[],
                owner="",
                source="GitHub_historical_contacts",
                lat="",
                lng="",
                website=rec.get("source_url") or "",
                origin="github",
                evidence_url=rec.get("source_url") or "",
                qa="pending",
                target="shard",
                stat_key="gh_historical",
            )

    # ------------------------------------------------------------------
    # 3. Drive Auditoria CSV (CANDIDATOS_CONSOLIDADOS + EVIDENCIA_TAVILY + DIRECTA)
    # ------------------------------------------------------------------
    aud_dir = os.path.join(scratch, "auditoria")
    for fn, tgt, skey in [
        ("REMESAS_EVIDENCIA_DIRECTA.csv", "core", "aud_evidencia"),
        ("EVIDENCIA_TAVILY.csv", "core", "aud_tavily"),
        ("CANDIDATOS_CONSOLIDADOS.csv", "shard", "aud_candidatos"),
    ]:
        fp = os.path.join(aud_dir, fn)
        if not os.path.exists(fp):
            continue
        for row in csv.DictReader(open(fp, encoding="utf-8-sig", errors="replace")):
            ph = (
                clean(row.get("telefono"))
                or clean(row.get("telefono_web"))
                or clean(row.get("telefono_publicado_o_indicio"))
                or clean(row.get("telefono_historico"))
            )
            provs = standardize_providers([row.get("operadores_historicos"), row.get("operador_web")])
            prio = clean(row.get("prioridad")).upper()
            eff_target = "core" if (tgt == "core" or prio == "A_REVISION_URGENTE") else "shard"
            ev = clean(row.get("fuente_servicio_o_auxiliar") or row.get("fuente_telefono") or row.get("fuente_1"))
            add_candidate(
                rid=row.get("id_candidato") or "",
                country=row.get("pais") or "US",
                state=row.get("estado") or "",
                city=row.get("ciudad") or "",
                name=row.get("negocio") or "",
                address=row.get("direccion") or "",
                postal=row.get("zip") or "",
                phone=ph,
                category=row.get("giro_candidato") or "",
                providers=provs,
                owner="",
                source=f"Drive_Auditoria_{fn[:-4]}",
                lat="",
                lng="",
                website=ev if ev.startswith("http") else "",
                origin="drive",
                evidence_url=ev,
                qa="source_listed" if provs else "pending",
                target=eff_target,
                stat_key=skey,
            )

    # ------------------------------------------------------------------
    # 4. Drive Lotes adicionales (Canada GeoJSON, Mama Lycha, FINTRAC, SAM, AR, Ampliacion)
    # ------------------------------------------------------------------
    lotes_dir = os.path.join(scratch, "lotes")

    # 4a. BASE_GOBIERNO_CANADA_GEOJSON.geojson (70 official CA points with GPS)
    ca_geo = os.path.join(lotes_dir, "BASE_GOBIERNO_CANADA_GEOJSON.geojson")
    if os.path.exists(ca_geo):
        for feat in json.load(open(ca_geo, encoding="utf-8")).get("features", []):
            props = feat.get("properties") or {}
            coords = (feat.get("geometry") or {}).get("coordinates") or []
            ln, la = (coords[0], coords[1]) if len(coords) >= 2 else ("", "")
            add_candidate(
                rid=f"CAGOV-{clean(props.get('id_gobierno'))}" if clean(props.get("id_gobierno")) else "",
                country="CA",
                state=props.get("provincia") or "",
                city=props.get("ciudad") or "",
                name=props.get("nombre") or "",
                address=props.get("direccion") or "",
                postal="",
                phone=props.get("telefono") or "",
                category="MSB Registrado FINTRAC",
                providers=standardize_providers(props.get("servicio_remesas") or ""),
                owner="",
                source="Drive_Gobierno_Canada_GeoJSON",
                lat=str(la),
                lng=str(ln),
                website="",
                origin="drive",
                evidence_url="",
                qa="source_listed",
                target="core",
                stat_key="ca_geojson",
            )

    # 4b. arkansas_ubicaciones_auditadas.csv (5,005 AR locations)
    ar_fp = os.path.join(lotes_dir, "arkansas_ubicaciones_auditadas.csv")
    if os.path.exists(ar_fp):
        for row in csv.DictReader(open(ar_fp, encoding="utf-8-sig", errors="replace")):
            nm = clean(row.get("name")) or clean(row.get("dba")) or clean(row.get("legal_name"))
            provs = standardize_providers([row.get("eligible_providers"), row.get("providers")])
            is_lat = clean(row.get("latin_name_hint")).lower() == "true"
            add_candidate(
                rid=row.get("id") or "",
                country=row.get("country") or "US",
                state=row.get("state") or "AR",
                city=row.get("city") or "",
                name=nm,
                address=row.get("street") or "",
                postal=row.get("zip") or "",
                phone=row.get("phone") or "",
                category="Delegado Oficial Regulado",
                providers=provs,
                owner="",
                source="Drive_Arkansas_Auditadas_ASD",
                lat="",
                lng="",
                website=row.get("source_url") or "",
                origin="drive",
                evidence_url=row.get("address_evidence_url") or row.get("source_url") or "",
                qa="source_listed" if provs else "pending",
                target="core" if is_lat else "shard",
                stat_key="ar_auditadas",
            )

    # 4c. Zip archives in lotes
    zip_csv_specs = [
        ("ST_REMESAS_CANADA_MAMA_LYCHA_2026-11-28.zip", ["canada_candidatos_auditados.csv", "mama_lycha_canada.csv"], "CA", "core", "ca_mama_lycha"),
        ("ST_REMESAS_FINTRAC_CANADA_AUDITADO_2026-11-28.zip", ["fintrac_transferencias_canada.csv", "prioridad_indicio_comercial_latino.csv"], "CA", "shard", "ca_fintrac_zip"),
        ("ST_REMESAS_SAM_CANDIDATOS_2026-11.zip", ["B_ALTA.csv", "C_MEDIA.csv"], "US", "shard", "sam_zip"),
        ("Ampliacion_remesas_USA_20261004.zip", ["nuevos_negocios_20261004.csv", "base_total_20261004.csv"], "US", "shard", "ampliacion_zip"),
    ]
    for zname, csv_names, def_co, tgt, skey in zip_csv_specs:
        zfp = os.path.join(lotes_dir, zname)
        if not os.path.exists(zfp):
            continue
        with zipfile.ZipFile(zfp) as z:
            zfiles = set(z.namelist())
            for cn in csv_names:
                if cn not in zfiles:
                    continue
                text = z.read(cn).decode("utf-8-sig", errors="replace")
                for row in csv.DictReader(io.StringIO(text)):
                    nm = (
                        clean(row.get("name"))
                        or clean(row.get("nombre"))
                        or clean(row.get("negocio"))
                        or clean(row.get("Legal Name"))
                        or clean(row.get("Operating Name"))
                        or clean(row.get("LEGAL BUSINESS NAME"))
                        or clean(row.get("DBA NAME"))
                    )
                    st = (
                        clean(row.get("state"))
                        or clean(row.get("estado"))
                        or clean(row.get("province"))
                        or clean(row.get("provincia"))
                        or clean(row.get("PHYSICAL ADDRESS PROVINCE OR STATE"))
                    )
                    ci = (
                        clean(row.get("city"))
                        or clean(row.get("ciudad"))
                        or clean(row.get("PHYSICAL ADDRESS CITY"))
                    )
                    ad = (
                        clean(row.get("address"))
                        or clean(row.get("direccion"))
                        or clean(row.get("street"))
                        or clean(row.get("PHYSICAL ADDRESS LINE 1"))
                    )
                    zp = (
                        clean(row.get("postal_code"))
                        or clean(row.get("zip"))
                        or clean(row.get("cp"))
                        or clean(row.get("PHYSICAL ADDRESS ZIP/POSTAL CODE"))
                    )
                    ph = (
                        clean(row.get("phone"))
                        or clean(row.get("telefono"))
                        or clean(row.get("telefono_publicado"))
                    )
                    ow = clean(row.get("owner") or row.get("propietario") or row.get("titular"))
                    provs = standardize_providers([row.get("providers"), row.get("operadores"), row.get("remesadoras")])
                    co = clean(row.get("country") or row.get("pais")) or def_co
                    la = clean(row.get("lat") or row.get("latitude"))
                    ln = clean(row.get("lng") or row.get("lon") or row.get("longitude"))
                    web = clean(row.get("website") or row.get("source_url") or row.get("url"))
                    add_candidate(
                        rid=clean(row.get("id") or row.get("MSB Registration Number") or row.get("UEI")),
                        country=co,
                        state=st,
                        city=ci,
                        name=nm,
                        address=ad,
                        postal=zp,
                        phone=ph,
                        category=clean(row.get("category") or row.get("giro")),
                        providers=provs,
                        owner=ow,
                        source=f"Drive_{zname[:-4]}",
                        lat=la,
                        lng=ln,
                        website=web,
                        origin="drive",
                        evidence_url=web,
                        qa="source_listed" if provs else "pending",
                        target=tgt,
                        stat_key=skey,
                    )

    # ------------------------------------------------------------------
    # 5. Reorganize & Standardize ALL records across Core, Tier1, & Shards
    # ------------------------------------------------------------------
    def normalize_existing_row(r: list) -> None:
        r[1] = norm_country(r[1])
        r[2] = norm_state(r[2], r[1])
        r[7] = format_phone(r[7], r[1])
        r[8] = normalize_category(clean(r[8]), clean(r[4]), clean(r[11]))
        r[9] = standardize_providers(r[9])
        la, ln = parse_coords(r[12], r[13])
        r[12], r[13] = la, ln

    for r in core_rows:
        normalize_existing_row(r)
    core_rows.sort(key=quality_score)

    for r in drive_rows:
        normalize_existing_row(r)
    drive_rows.sort(key=quality_score)

    for bucket, doc in shard_docs.items():
        rows = doc.get("rows", [])
        for r in rows:
            normalize_existing_row(r)
        rows.sort(key=quality_score)
        doc["count"] = len(rows)

    # ------------------------------------------------------------------
    # 6. Recount Stats, Top Cities, and Write All Artifacts Cleanly
    # ------------------------------------------------------------------
    core_with_owner = sum(1 for r in core_rows if clean(r[10]))
    core_with_gps = sum(1 for r in core_rows if clean(r[12]) and clean(r[13]))
    core_with_phone = sum(1 for r in core_rows if clean(r[7]))
    tier1_with_owner = sum(1 for r in drive_rows if clean(r[10]))
    tier2_total = 0
    tier2_with_owner = 0

    city_counts: Counter[tuple[str, str, str]] = Counter()
    for r in core_rows:
        if clean(r[3]) and clean(r[2]):
            city_counts[(clean(r[3]), clean(r[2]), clean(r[1]))] += 1
    for r in drive_rows:
        if clean(r[3]) and clean(r[2]):
            city_counts[(clean(r[3]), clean(r[2]), clean(r[1]))] += 1

    manifest_shards: dict[str, dict] = {}
    for bucket in sorted(shard_docs.keys()):
        rows = shard_docs[bucket].get("rows", [])
        tier2_total += len(rows)
        tier2_with_owner += sum(1 for r in rows if clean(r[10]))
        manifest_shards[bucket] = {"file": f"{bucket}.json", "count": len(rows)}
        for r in rows:
            if clean(r[3]) and clean(r[2]):
                city_counts[(clean(r[3]), clean(r[2]), clean(r[1]))] += 1

    total_curated = len(core_rows) + len(drive_rows) + tier2_total
    total_with_owner = core_with_owner + tier1_with_owner + tier2_with_owner
    commercial_manifest = json.load(open(os.path.join(DATA, "commercial", "manifest.json"), encoding="utf-8"))
    total_commercial = int(commercial_manifest.get("total", 403357))
    total_all = total_curated + total_commercial

    total_added = sum(v for k, v in stats.items() if k.endswith(("_added_core", "_added_shard")))
    total_enriched = sum(v for k, v in stats.items() if k.endswith("_enriched"))
    total_scanned = sum(v for k, v in stats.items() if k.endswith("_scanned"))

    prev_stats = core_doc.get("stats", {})
    new_stats = dict(prev_stats)
    new_stats.update({
        "v9_net_new_added": total_added,
        "v9_existing_enriched": total_enriched,
        "v9_rows_scanned": total_scanned,
        "sources_integrated": int(prev_stats.get("sources_integrated", 72)) + 16,
        "raw_rows_scanned": int(prev_stats.get("raw_rows_scanned", 887922)) + total_scanned,
        "core_total": len(core_rows),
        "core_with_owner": core_with_owner,
        "core_with_gps": core_with_gps,
        "core_with_phone": core_with_phone,
        "tier1_with_owner": tier1_with_owner,
        "tier2_with_owner": tier2_with_owner,
        "total_with_owner": total_with_owner,
        "total_unified_curated": total_curated,
        "total_commercial": total_commercial,
        "total_all_records": total_all,
    })

    core_doc["version"] = 9
    core_doc["generated_at"] = "2026-12-17"
    core_doc["stats"] = new_stats
    core_doc["rows"] = core_rows

    with open(core_path, "w", encoding="utf-8") as f:
        json.dump(core_doc, f, ensure_ascii=False, separators=(",", ":"))

    drive_doc["generated_at"] = "2026-12-17"
    drive_doc["rows"] = drive_rows
    with open(drive_path, "w", encoding="utf-8") as f:
        json.dump(drive_doc, f, ensure_ascii=False, separators=(",", ":"))

    # Write ALL shards because every shard was normalized and quality-sorted
    for bucket in sorted(shard_docs.keys()):
        fp = os.path.join(SHARDS_DIR, f"{bucket}.json")
        with open(fp, "w", encoding="utf-8") as f:
            json.dump(shard_docs[bucket], f, ensure_ascii=False, separators=(",", ":"))

    top_cities = [
        [city, st, co, cnt]
        for (city, st, co), cnt in city_counts.most_common(120)
        if st != "XX"
    ]
    manifest_doc = {
        "generated_at": "2026-12-17",
        "shard_count": len(manifest_shards),
        "total_tier2": tier2_total,
        "shards": manifest_shards,
        "top_cities": top_cities,
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest_doc, f, ensure_ascii=False, separators=(",", ":"))

    print("=== CONSOLIDACIÓN Y ORGANIZACIÓN ULTRA v9 COMPLETADA ===")
    for k, v in sorted(stats.items()):
        if k.endswith(("_added_core", "_added_shard", "_enriched")):
            print(f"  {k}: {v}")
    print(f"TOTAL NET-NEW ADDED: +{total_added} | EXISTING ENRICHED: +{total_enriched} (from {total_scanned} scanned)")
    print(f"Core total: {len(core_rows)} (owners: {core_with_owner}, phones: {core_with_phone}, gps: {core_with_gps})")
    print(f"Tier 1 total: {len(drive_rows)} (owners: {tier1_with_owner})")
    print(f"Tier 2 total: {tier2_total} across {len(manifest_shards)} shards (owners: {tier2_with_owner})")
    print(f"TOTAL CURATED: {total_curated} | TOTAL WITH OWNER: {total_with_owner}")
    print(f"TOTAL UNIVERSE: {total_all}")


if __name__ == "__main__":
    main()
