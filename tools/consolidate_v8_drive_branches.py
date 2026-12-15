#!/usr/bin/env python3
"""ST Remesas · Consolidación Maestra Ultra v8 (2026-12-15).

Integra de forma reproducible y sin duplicados los nuevos lotes auditados de
Google Drive y ramas de GitHub sobre la Base Maestra v7:
  1. Drive (2026-12-15): ST_Remesas_v2_consolidado_final_2026-12-15.json (2,849 fichas auditadas V2)
  2. Drive (2026-12-07): Cortes Paisa Envíos 01–07:
     - Corte 01: CA_FINTRAC_transferencias.json, MX_JAL_COL_sucursales.json, US_AR_delegados.json
     - Corte 02: FINABIEN_MX_32_entidades.json (32 estados de México con GPS)
     - Corte 03: Tienditas_sin_coincidencia.json
     - Corte 04 / 05 / 07: Registros verificados independientes (KY, WA, CA-ON)
  3. GitHub rama `sanestoker1126-lab/st-locations-@data/ingesta-remesas-usa-20261106`:
     - arkansas_candidatos_2026-11-07.csv + para_validar-*.jsonl + biblioteca_adicional
"""
from __future__ import annotations

import argparse
import csv
import glob
import hashlib
import json
import os
import re
import unicodedata
import zipfile
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
SHARDS_DIR = os.path.join(DATA, "drive-shards")

FIELDS15 = [
    "id", "country", "state", "city", "name", "address", "postal_code", "phone",
    "category", "providers", "owner", "source", "lat", "lng", "website",
]
CORE_FIELDS = FIELDS15 + ["origin", "evidence_url", "qa"]

MX_STATE_MAP = {
    "AGS": "AGU", "AGU": "AGU", "AGUASCALIENTES": "AGU",
    "BC": "BCN", "BCN": "BCN", "BAJA CALIFORNIA": "BCN",
    "BCS": "BCS", "BAJA CALIFORNIA SUR": "BCS",
    "CAM": "CAM", "CAMPECHE": "CAM",
    "CHIS": "CHP", "CHP": "CHP", "CHIAPAS": "CHP",
    "CHIH": "CHH", "CHH": "CHH", "CHIHUAHUA": "CHH",
    "CDMX": "CMX", "CMX": "CMX", "DF": "CMX", "CIUDAD DE MEXICO": "CMX",
    "COAH": "COA", "COA": "COA", "COAHUILA": "COA",
    "COL": "COL", "COLIMA": "COL",
    "DGO": "DUR", "DUR": "DUR", "DURANGO": "DUR",
    "GTO": "GUA", "GUA": "GUA", "GUANAJUATO": "GUA",
    "GRO": "GRO", "GUERRERO": "GRO",
    "HGO": "HID", "HID": "HID", "HIDALGO": "HID",
    "JAL": "JAL", "JALISCO": "JAL",
    "MEX": "MEX", "EDOMEX": "MEX", "ESTADO DE MEXICO": "MEX",
    "MICH": "MIC", "MIC": "MIC", "MICHOACAN": "MIC",
    "MOR": "MOR", "MORELOS": "MOR",
    "NAY": "NAY", "NAYARIT": "NAY",
    "NL": "NLE", "NLE": "NLE", "NUEVO LEON": "NLE",
    "OAX": "OAX", "OAXACA": "OAX",
    "PUE": "PUE", "PUEBLA": "PUE",
    "QRO": "QUE", "QUE": "QUE", "QUERETARO": "QUE",
    "QROO": "ROO", "ROO": "ROO", "QUINTANA ROO": "ROO",
    "SLP": "SLP", "SAN LUIS POTOSI": "SLP",
    "SIN": "SIN", "SINALOA": "SIN",
    "SON": "SON", "SONORA": "SON",
    "TAB": "TAB", "TABASCO": "TAB",
    "TAMP": "TAM", "TAM": "TAM", "TAMPS": "TAM", "TAMAULIPAS": "TAM",
    "TLAX": "TLA", "TLA": "TLA", "TLAXCALA": "TLA",
    "VER": "VER", "VERACRUZ": "VER",
    "YUC": "YUC", "YUCATAN": "YUC",
    "ZAC": "ZAC", "ZACATECAS": "ZAC",
}


def clean(val) -> str:
    if val is None:
        return ""
    s = re.sub(r"\s+", " ", str(val).replace("\n", " ").strip())
    return "" if s.lower() in ("nan", "none", "null", "n/a", "sin datos") else s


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


def format_us_phone(p) -> str:
    raw = clean(p)
    d = norm_phone_digits(raw)
    if len(d) == 10:
        return f"({d[:3]}) {d[3:6]}-{d[6:]}"
    return raw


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


def norm_mx_state(st: str) -> str:
    key = norm(st).upper()
    return MX_STATE_MAP.get(key, key[:3] if key else "XX")


def parse_providers(val) -> list[str]:
    if isinstance(val, list):
        raw = [clean(x) for x in val]
    elif isinstance(val, str):
        raw = [clean(x) for x in re.split(r"[,;/|]+", val)]
    else:
        raw = []
    out = []
    seen = set()
    for p in raw:
        if not p or re.match(r"^(no identificado|por confirmar|ninguno|n/?a)$", p, re.I):
            continue
        p = re.sub(r"\s*\(tercero\)\s*$", "", p, flags=re.I).strip()
        if p and p.lower() not in seen:
            seen.add(p.lower())
            out.append(p)
    return out


def make_id(prefix: str, key: str) -> str:
    h = hashlib.sha1(key.encode("utf-8")).hexdigest()[:10].upper()
    return f"{prefix}-{h}"


def enrich_row(existing: list, cand: list) -> bool:
    """Enrich missing fields on an existing 15- or 18-col row without overwriting valid data."""
    changed = False
    # phone (idx 7)
    if not clean(existing[7]) and clean(cand[7]):
        existing[7] = cand[7]
        changed = True
    # providers (idx 9)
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
    # owner (idx 10)
    if not clean(existing[10]) and clean(cand[10]):
        existing[10] = cand[10]
        changed = True
    # lat/lng (idx 12, 13)
    if (not clean(existing[12]) or not clean(existing[13])) and clean(cand[12]) and clean(cand[13]):
        existing[12] = cand[12]
        existing[13] = cand[13]
        changed = True
    # website (idx 14)
    if not clean(existing[14]) and clean(cand[14]):
        existing[14] = cand[14]
        changed = True
    # evidence_url (idx 16 on core rows)
    if len(existing) > 16 and len(cand) > 16 and not clean(existing[16]) and clean(cand[16]):
        existing[16] = cand[16]
        changed = True
    return changed


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True, help="Path to downloaded Drive & branch files")
    args = parser.parse_args()
    scratch = args.scratch

    # 1. Load existing core, tier1, and all tier2 shards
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

    # Build lookup indexes pointing to actual row lists so we can enrich in-place
    by_id: dict[str, list] = {}
    by_phone_name: dict[tuple[str, str, str], list] = {}
    by_phone_state: dict[tuple[str, str], list] = {}
    by_name_city_state: dict[tuple[str, str, str, str], list] = {}
    by_addr_state: dict[tuple[str, str, str], list] = {}

    def register_row(r: list) -> None:
        rid = clean(r[0])
        co = clean(r[1]).upper()
        st = clean(r[2]).upper()
        ci = norm(r[3])
        nm = norm(r[4])
        ad = norm_addr(r[5])
        ph = norm_phone_digits(r[7])
        if rid:
            by_id[rid] = r
        if ph and st:
            by_phone_state.setdefault((ph, st), r)
            if nm:
                by_phone_name.setdefault((ph, st, nm), r)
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

    def add_to_shard(row15: list) -> None:
        co = clean(row15[1]).upper() or "US"
        st = clean(row15[2]).upper() or "XX"
        bucket = f"{co}-{st}"
        if bucket not in shard_docs:
            shard_docs[bucket] = {"bucket": bucket, "count": 0, "rows": []}
        shard_docs[bucket]["rows"].append(row15)
        shard_docs[bucket]["count"] = len(shard_docs[bucket]["rows"])
        modified_shards.add(bucket)
        register_row(row15)

    # ------------------------------------------------------------------
    # 2. Integrate ST_Remesas_v2_consolidado_final_2026-12-15.json (2,849)
    #    Already strictly audited against production; we still check exact id
    #    and exact (phone, state, name) to avoid duplicating or enrich in-place.
    # ------------------------------------------------------------------
    v2_path = os.path.join(scratch, "ST_Remesas_v2_consolidado_final_2026-12-15.json")
    if os.path.exists(v2_path):
        v2_doc = json.load(open(v2_path, encoding="utf-8"))
        for raw in v2_doc.get("rows", []):
            stats["v2_scanned"] += 1
            rid = clean(raw[0])
            co = clean(raw[1]).upper() or "US"
            st = clean(raw[2]).upper()
            ci = clean(raw[3])
            nm = clean(raw[4])
            ad = clean(raw[5])
            zp = clean(raw[6])
            ph = format_us_phone(raw[7])
            cat = clean(raw[8]) or "Agente de remesas"
            provs = parse_providers(raw[9])
            owner = clean(raw[10])
            src = clean(raw[11]) or "Expansion_V2_Independientes_2026-12-15"
            la, ln = parse_coords(raw[12], raw[13])
            web = clean(raw[14])
            ev = clean(raw[16]) if len(raw) > 16 else ""
            qa = clean(raw[17]) if len(raw) > 17 else "pending"

            row18 = [
                rid, co, st, ci, nm, ad, zp, ph, cat, provs, owner, src,
                la, ln, web, "drive", ev, qa,
            ]

            ph_d = norm_phone_digits(ph)
            match = (
                by_id.get(rid)
                or (by_phone_name.get((ph_d, st, norm(nm))) if ph_d and st and nm else None)
                or (by_phone_state.get((ph_d, st)) if ph_d and st else None)
            )
            if match is not None:
                stats["v2_matched_existing"] += 1
                if enrich_row(match, row18):
                    stats["v2_enriched_existing"] += 1
                continue

            core_rows.append(row18)
            register_row(row18)
            stats["v2_added_core"] += 1

    # ------------------------------------------------------------------
    # 3. Integrate Cortes Paisa Envíos 01–07 (Drive 2026-12-03..07)
    # ------------------------------------------------------------------
    cortes_dir = os.path.join(scratch, "cortes")

    # 3a. Corte 03, 04, 05, 07 verified independent stores -> core-records.json
    verified_corte_specs = [
        ("ST_Remesas_Corte_03_Tienditas_Nuevas_2026-12-03.zip", "Tienditas_sin_coincidencia.json", "Corte_03_Tienditas_2026-12-03"),
        ("ST_Remesas_Corte_04_2026-12-04.zip", "Registros_sin_coincidencia.json", "Corte_04_Verificadas_2026-12-04"),
        ("ST_Remesas_Corte_05_2026-12-04.zip", "Registros_sin_coincidencia.json", "Corte_05_Verificadas_2026-12-04"),
        ("ST_Remesas_Corte_07_2026-12-06.zip", "Altas_verificadas.json", "Corte_07_Verificadas_2026-12-06"),
    ]
    for zname, jname, src_label in verified_corte_specs:
        zp_file = os.path.join(cortes_dir, zname)
        if not os.path.exists(zp_file):
            continue
        with zipfile.ZipFile(zp_file) as z:
            items = json.loads(z.read(jname).decode("utf-8"))
        for obj in items:
            stats["cortes_indep_scanned"] += 1
            rid = clean(obj.get("id")) or make_id("CRT", f"{src_label}|{obj.get('nombre')}|{obj.get('ciudad')}")
            co = clean(obj.get("pais")).upper() or "US"
            st = clean(obj.get("estado") or obj.get("region")).upper()
            ci = clean(obj.get("ciudad"))
            nm = clean(obj.get("nombre"))
            ad = clean(obj.get("direccion_comercial") or obj.get("direccion"))
            zipc = clean(obj.get("cp"))
            ph = format_us_phone(obj.get("telefono_publicado") or obj.get("telefono_comercial"))
            cat = clean(obj.get("giro") or obj.get("servicio")) or "Tienda de remesas verificada"
            provs = parse_providers(obj.get("operadores_anunciados") or obj.get("operadores"))
            coords = obj.get("coordenadas") or obj.get("ubicacion_ficha_negocio")
            la, ln = "", ""
            if isinstance(coords, list) and len(coords) >= 2:
                la, ln = parse_coords(coords[0], coords[1])
            elif isinstance(coords, dict):
                la, ln = parse_coords(coords.get("lat") or coords.get("latitude"), coords.get("lng") or coords.get("lon") or coords.get("longitude"))
            ev = clean(
                obj.get("fuente_servicio_y_telefono")
                or obj.get("fuente_servicio_direccion_telefono")
                or obj.get("fuente_servicio")
                or obj.get("fuente_sucursal_y_telefono")
            )
            web = ev if ev.startswith("http") else ""
            row18 = [
                rid, co, st, ci, nm, ad, zipc, ph, cat, provs, "", src_label,
                la, ln, web, "drive", ev, "source_listed",
            ]
            ph_d = norm_phone_digits(ph)
            match = (
                by_id.get(rid)
                or (by_phone_state.get((ph_d, st)) if ph_d and st else None)
                or (by_name_city_state.get((co, st, norm(ci), norm(nm))) if nm and ci and st else None)
            )
            if match is not None:
                stats["cortes_indep_matched"] += 1
                if enrich_row(match, row18):
                    stats["cortes_indep_enriched"] += 1
                continue
            core_rows.append(row18)
            register_row(row18)
            stats["cortes_indep_added_core"] += 1

    # 3b. Corte 02: FINABIEN_MX_32_entidades.json -> MX-* shards
    corte02_zip = os.path.join(cortes_dir, "ST_Remesas_Corte_02_FINABIEN_2026-12-03.zip")
    if os.path.exists(corte02_zip):
        with zipfile.ZipFile(corte02_zip) as z:
            fin_items = json.loads(z.read("FINABIEN_MX_32_entidades.json").decode("utf-8"))
        for obj in fin_items:
            stats["finabien_scanned"] += 1
            if clean(obj.get("estado_en_localizador")).lower() == "deshabilitada":
                stats["finabien_skipped_disabled"] += 1
                continue
            rid = clean(obj.get("id")) or make_id("FIN", f"{obj.get('nombre')}|{obj.get('direccion')}")
            st = norm_mx_state(obj.get("estado") or "")
            ci = clean(obj.get("ciudad"))
            nm = clean(obj.get("nombre"))
            ad = clean(obj.get("direccion"))
            zipc = clean(obj.get("cp"))
            ph = clean(obj.get("telefono_publicado"))
            coords = obj.get("coordenadas")
            la, ln = ("", "")
            if isinstance(coords, list) and len(coords) >= 2:
                la, ln = parse_coords(coords[0], coords[1])
            web = clean(obj.get("fuente") or obj.get("fuente_servicio"))
            if not web.startswith("http"):
                web = "https://telecomm.gob.mx/"
            row15 = [
                rid, "MX", st, ci, nm, ad, zipc, ph,
                "Sucursal FINABIEN · Pago de Remesas",
                ["FINABIEN"],
                "",
                "Corte_02_FINABIEN_2026-12-03",
                la, ln, web,
            ]
            match = (
                by_id.get(rid)
                or (by_name_city_state.get(("MX", st, norm(ci), norm(nm))) if nm and ci and st else None)
                or (by_addr_state.get(("MX", st, norm_addr(ad))) if len(norm_addr(ad)) >= 6 else None)
            )
            if match is not None:
                stats["finabien_matched"] += 1
                if enrich_row(match, row15):
                    stats["finabien_enriched"] += 1
                continue
            add_to_shard(row15)
            stats["finabien_added_shards"] += 1

    # 3c. Corte 01: MX_JAL_COL_sucursales, CA_FINTRAC_transferencias, US_AR_delegados
    corte01_zip = os.path.join(cortes_dir, "ST_Remesas_Corte_01_2026-12-03.zip")
    if os.path.exists(corte01_zip):
        with zipfile.ZipFile(corte01_zip) as z:
            for jname, default_cat, src_label in [
                ("MX_JAL_COL_sucursales.json", "Sucursal pago de remesas MX", "Corte_01_MX_JAL_COL_2026-12-03"),
                ("CA_FINTRAC_transferencias.json", "MSB Registrado FINTRAC", "Corte_01_CA_FINTRAC_2026-12-03"),
                ("US_AR_delegados.json", "Delegado autorizado ASD Arkansas", "Corte_01_US_AR_ASD_2026-12-03"),
            ]:
                items = json.loads(z.read(jname).decode("utf-8"))
                for obj in items:
                    stats[f"corte01_{jname}_scanned"] += 1
                    if obj.get("cruce_catalogo") == "coincidencia_probable" or obj.get("ids_catalogo"):
                        # Try to enrich existing record if we have its id
                        for cid in (obj.get("ids_catalogo") or []):
                            ex = by_id.get(clean(cid))
                            if ex is not None:
                                ph_enr = format_us_phone(obj.get("telefono_comercial"))
                                prov_enr = parse_providers(obj.get("operadores"))
                                tmp = ["", "", "", "", "", "", "", ph_enr, "", prov_enr, "", "", "", "", clean(obj.get("sitio"))]
                                if enrich_row(ex, tmp):
                                    stats["corte01_enriched_existing"] += 1
                                break
                        stats[f"corte01_{jname}_already_catalog"] += 1
                        continue

                    rid = clean(obj.get("id")) or make_id("SR01", f"{jname}|{obj.get('nombre')}|{obj.get('direccion')}")
                    co = clean(obj.get("pais")).upper() or "US"
                    raw_st = clean(obj.get("region") or obj.get("estado"))
                    st = norm_mx_state(raw_st) if co == "MX" else raw_st.upper()
                    ci = clean(obj.get("ciudad"))
                    nm = clean(obj.get("nombre"))
                    ad = clean(obj.get("direccion"))
                    zipc = clean(obj.get("cp"))
                    ph = clean(obj.get("telefono_comercial"))
                    if co in ("US", "CA"):
                        ph = format_us_phone(ph)
                    provs = parse_providers(obj.get("operadores") or obj.get("servicios"))
                    web = clean(obj.get("sitio") or obj.get("evidencia"))
                    if not web.startswith("http"):
                        web = ""
                    row15 = [
                        rid, co, st, ci, nm, ad, zipc, ph, default_cat,
                        provs, "", src_label, "", "", web,
                    ]
                    ph_d = norm_phone_digits(ph)
                    match = (
                        by_id.get(rid)
                        or (by_phone_state.get((ph_d, st)) if ph_d and st else None)
                        or (by_name_city_state.get((co, st, norm(ci), norm(nm))) if nm and ci and st else None)
                        or (by_addr_state.get((co, st, norm_addr(ad))) if len(norm_addr(ad)) >= 6 else None)
                    )
                    if match is not None:
                        stats[f"corte01_{jname}_dedup"] += 1
                        if enrich_row(match, row15):
                            stats["corte01_enriched_existing"] += 1
                        continue
                    add_to_shard(row15)
                    stats[f"corte01_{jname}_added"] += 1

    # ------------------------------------------------------------------
    # 4. Integrate GitHub branch `data/ingesta-remesas-usa-20261106`
    # ------------------------------------------------------------------
    branch_dir = os.path.join(scratch, "branches")
    ar_csv = os.path.join(branch_dir, "arkansas_candidatos_2026-11-07.csv")
    if os.path.exists(ar_csv):
        for obj in csv.DictReader(open(ar_csv, encoding="utf-8-sig")):
            stats["branch_ar_scanned"] += 1
            rid = clean(obj.get("id"))
            st = clean(obj.get("state")).upper() or "AR"
            ci = clean(obj.get("city"))
            nm = clean(obj.get("name"))
            ad = clean(obj.get("address"))
            zipc = clean(obj.get("zip"))
            ph = format_us_phone(obj.get("phone"))
            provs = parse_providers(obj.get("providers"))
            ev = clean(obj.get("remittance_source") or obj.get("phone_source"))
            web = clean(obj.get("phone_source"))
            if not web.startswith("http"):
                web = ""
            row18 = [
                rid, "US", st, ci, nm, ad, zipc, ph,
                "Comercio latino / remesas", provs, "",
                "GitHub_Branch_Ingesta_AR_2026-11-07", "", "", web,
                "github", ev, "pending",
            ]
            ph_d = norm_phone_digits(ph)
            match = (
                by_id.get(rid)
                or (by_phone_state.get((ph_d, st)) if ph_d and st else None)
                or (by_name_city_state.get(("US", st, norm(ci), norm(nm))) if nm and ci and st else None)
                or (by_addr_state.get(("US", st, norm_addr(ad))) if len(norm_addr(ad)) >= 6 else None)
            )
            if match is not None:
                stats["branch_ar_matched"] += 1
                if enrich_row(match, row18):
                    stats["branch_enriched"] += 1
                continue
            core_rows.append(row18)
            register_row(row18)
            stats["branch_ar_added"] += 1

    for fp in sorted(glob.glob(os.path.join(branch_dir, "*.jsonl"))):
        for line in open(fp, encoding="utf-8"):
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            stats["branch_jsonl_scanned"] += 1
            nm = clean(obj.get("business_name") or obj.get("name"))
            st = clean(obj.get("state")).upper()
            ci = clean(obj.get("city"))
            ad = clean(obj.get("address"))
            zipc = clean(obj.get("postal_code"))
            ph = format_us_phone(obj.get("phone_e164") or obj.get("phone"))
            if not nm or not st:
                continue
            rid = clean(obj.get("original_library_id")) or make_id("GHB", f"{nm}|{ad}|{st}")
            provs = parse_providers(obj.get("providers_reported"))
            cat = clean(obj.get("category")) or "Agente de remesas"
            ev = clean(obj.get("provider_source_url") or obj.get("phone_source_url"))
            web = ev if ev.startswith("http") else ""
            row18 = [
                rid, "US", st, ci, nm, ad, zipc, ph, cat, provs, "",
                "GitHub_Branch_Ingesta_USA_2026-11-06", "", "", web,
                "github", ev, "pending",
            ]
            ph_d = norm_phone_digits(ph)
            match = (
                by_id.get(rid)
                or (by_phone_state.get((ph_d, st)) if ph_d and st else None)
                or (by_name_city_state.get(("US", st, norm(ci), norm(nm))) if nm and ci and st else None)
                or (by_addr_state.get(("US", st, norm_addr(ad))) if len(norm_addr(ad)) >= 6 else None)
            )
            if match is not None:
                stats["branch_jsonl_matched"] += 1
                if enrich_row(match, row18):
                    stats["branch_enriched"] += 1
                continue
            core_rows.append(row18)
            register_row(row18)
            stats["branch_jsonl_added"] += 1

    # ------------------------------------------------------------------
    # 5. Recalculate accurate stats, shard manifest, and top_cities
    # ------------------------------------------------------------------
    core_with_owner = sum(1 for r in core_rows if clean(r[10]))
    core_with_gps = sum(1 for r in core_rows if clean(r[12]) and clean(r[13]))
    tier1_with_owner = sum(1 for r in drive_rows if clean(r[10]))
    tier2_total = 0
    tier2_with_owner = 0

    city_counts: Counter[tuple[str, str, str]] = Counter()
    for r in core_rows:
        if clean(r[3]) and clean(r[2]):
            city_counts[(clean(r[3]), clean(r[2]).upper(), clean(r[1]).upper() or "US")] += 1
    for r in drive_rows:
        if clean(r[3]) and clean(r[2]):
            city_counts[(clean(r[3]), clean(r[2]).upper(), clean(r[1]).upper() or "US")] += 1

    manifest_shards: dict[str, dict] = {}
    for bucket in sorted(shard_docs.keys()):
        doc = shard_docs[bucket]
        rows = doc.get("rows", [])
        doc["count"] = len(rows)
        tier2_total += len(rows)
        tier2_with_owner += sum(1 for r in rows if clean(r[10]))
        manifest_shards[bucket] = {"file": f"{bucket}.json", "count": len(rows)}
        for r in rows:
            if clean(r[3]) and clean(r[2]):
                city_counts[(clean(r[3]), clean(r[2]).upper(), clean(r[1]).upper() or "US")] += 1

    total_curated = len(core_rows) + len(drive_rows) + tier2_total
    total_with_owner = core_with_owner + tier1_with_owner + tier2_with_owner

    commercial_manifest = json.load(open(os.path.join(DATA, "commercial", "manifest.json"), encoding="utf-8"))
    total_commercial = int(commercial_manifest.get("total", 403357))
    total_all = total_curated + total_commercial

    prev_stats = core_doc.get("stats", {})
    raw_scanned_delta = (
        stats["v2_scanned"]
        + stats["cortes_indep_scanned"]
        + stats["finabien_scanned"]
        + stats["corte01_MX_JAL_COL_sucursales.json_scanned"]
        + stats["corte01_CA_FINTRAC_transferencias.json_scanned"]
        + stats["corte01_US_AR_delegados.json_scanned"]
        + stats["branch_ar_scanned"]
        + stats["branch_jsonl_scanned"]
    )
    new_stats = dict(prev_stats)
    new_stats.update({
        "v8_v2_consolidado_added": stats["v2_added_core"],
        "v8_v2_consolidado_enriched": stats["v2_enriched_existing"],
        "v8_finabien_mx_added": stats["finabien_added_shards"],
        "v8_corte01_mx_jal_col_added": stats["corte01_MX_JAL_COL_sucursales.json_added"],
        "v8_corte01_ca_fintrac_added": stats["corte01_CA_FINTRAC_transferencias.json_added"],
        "v8_corte01_us_ar_added": stats["corte01_US_AR_delegados.json_added"],
        "v8_cortes_03_07_indep_added": stats["cortes_indep_added_core"],
        "v8_github_branches_added": stats["branch_ar_added"] + stats["branch_jsonl_added"],
        "v8_github_branches_enriched": stats["branch_enriched"],
        "sources_integrated": int(prev_stats.get("sources_integrated", 62)) + 10,
        "raw_rows_scanned": int(prev_stats.get("raw_rows_scanned", 875745)) + raw_scanned_delta,
        "core_total": len(core_rows),
        "core_with_owner": core_with_owner,
        "core_with_gps": core_with_gps,
        "tier1_with_owner": tier1_with_owner,
        "tier2_with_owner": tier2_with_owner,
        "total_with_owner": total_with_owner,
        "total_unified_curated": total_curated,
        "total_commercial": total_commercial,
        "total_all_records": total_all,
    })

    core_doc["version"] = 8
    core_doc["generated_at"] = "2026-12-15"
    core_doc["stats"] = new_stats
    core_doc["rows"] = core_rows

    # Write updated core-records.json
    with open(core_path, "w", encoding="utf-8") as f:
        json.dump(core_doc, f, ensure_ascii=False, separators=(",", ":"))

    # Write updated drive-records.json (in case any records were enriched in-place)
    drive_doc["generated_at"] = "2026-12-15"
    with open(drive_path, "w", encoding="utf-8") as f:
        json.dump(drive_doc, f, ensure_ascii=False, separators=(",", ":"))

    # Write all modified shards
    for bucket in sorted(shard_docs.keys()):
        fp = os.path.join(SHARDS_DIR, f"{bucket}.json")
        if bucket in modified_shards or not os.path.exists(fp):
            with open(fp, "w", encoding="utf-8") as f:
                json.dump(shard_docs[bucket], f, ensure_ascii=False, separators=(",", ":"))

    # Write updated manifest.json
    top_cities = [
        [city, st, co, cnt]
        for (city, st, co), cnt in city_counts.most_common(120)
        if st != "XX"
    ]
    manifest_doc = {
        "generated_at": "2026-12-15",
        "shard_count": len(manifest_shards),
        "total_tier2": tier2_total,
        "shards": manifest_shards,
        "top_cities": top_cities,
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest_doc, f, ensure_ascii=False, separators=(",", ":"))

    print("=== CONSOLIDACIÓN ULTRA v8 COMPLETADA ===")
    for k, v in sorted(stats.items()):
        print(f"  {k}: {v}")
    print(f"Core total: {len(core_rows)} (owners: {core_with_owner}, gps: {core_with_gps})")
    print(f"Tier 1 total: {len(drive_rows)} (owners: {tier1_with_owner})")
    print(f"Tier 2 total: {tier2_total} across {len(manifest_shards)} shards (owners: {tier2_with_owner})")
    print(f"Total curated: {total_curated} | Total with owner: {total_with_owner}")
    print(f"Total commercial: {total_commercial} | TOTAL UNIVERSE: {total_all}")


if __name__ == "__main__":
    main()
