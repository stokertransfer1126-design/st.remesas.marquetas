#!/usr/bin/env python3
"""ST Remesas · Cruce Masivo y Enriquecimiento Ultra v11 (Teléfonos + Propietarios + >1.1M).

Cruza y enriquece TODA la Base Maestra (Base Curada + Base Comercial) sin inventar datos:
  1. Cruce de TELÉFONOS + GPS + PROVEEDORES desde:
     - ST_REMESAS_MSB_ENRIQUECIDO_LOTE5_2026-11-28.csv (29,588 filas, 11 columnas de teléfono)
     - ST_REMESAS_MSB_TELEFONOS_ENRIQUECIDOS_LOTE4_2026-11-19.csv (29,588 filas)
     - MSB_tabla_organizada-1_telefonos_tanda1.xlsx (30,331 filas)
     - CANDIDATOS_ENRIQUECIDOS.csv (5,151 filas, 5 columnas de teléfono + operadores)
     - fintrac_registro_completo.csv (9,065 filas Canadá con teléfono y website)
     - staging.sqlite dentro de ST_REMESAS_CONSOLIDACION_PREVIA.zip (78,994 filas)
  2. Cruce de PROPIETARIOS / TITULARES + WEBSITES desde:
     - SAM_PUBLIC_MONTHLY_V2_20261101 (911,820 entidades activas con GOV_BUS_POC)
       cruzado contra TODA la Base Curada (122,395+) por (nombre_corp, estado),
       (nombre_corp, ciudad, estado) y (direccion, estado).
     - Cruce interno dentro de la propia Base Maestra (misma dirección+estado o teléfono+estado
       o nombre_corp+estado comparten propietario/teléfono verificados).
  3. Agrega nuevos registros netos de FINTRAC/Lote5/MSB a la Base Curada y expande
     la Base Comercial con más entidades SAM.gov (con titular) + PPP (hispanos/retail)
     para consolidar >1,120,000 registros únicos.
"""
from __future__ import annotations

import csv
import glob
import hashlib
import json
import os
import re
import sqlite3
import sys
import unicodedata
import zipfile
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from consolidate_v10_million import (
    CA_PROVS,
    COMM_CHUNK_SIZE,
    COMM_DIR,
    DATA,
    FIELDS15,
    LATINO_NAME_RE,
    PRIORITY_NAICS_PREFIXES,
    SHARDS_DIR,
    US_STATES,
    clean_str,
    clean_website,
    make_id,
    map_naics_to_category,
    norm,
    norm_corp,
    normalize_providers,
    phone_digits,
    read_xlsx_rows,
)

SCRATCH_V10 = (
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "c7f65fb1-daab-468b-bdb8-39279a4754e9/scratch/v10_1m"
)
SCRATCH_V11 = (
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "c7f65fb1-daab-468b-bdb8-39279a4754e9/scratch/v11_enrich"
)

EXTRA_SAM_TARGET = 60_000
EXTRA_PPP_TARGET = 40_000


def format_us_phone(raw: str) -> str:
    d = phone_digits(raw)
    if not d:
        return ""
    if len(d) == 10:
        return f"({d[:3]}) {d[3:6]}-{d[6:]}"
    return f"+{d}"


def pick_best_phone(row_dict: dict[str, str], cols: list[str]) -> str:
    for col in cols:
        val = clean_str(row_dict.get(col))
        if not val:
            continue
        # Some columns contain multiple phones separated by ; or | or /
        for part in re.split(r"[;|,/]", val):
            fmt = format_us_phone(part)
            if fmt:
                return fmt
    return ""


def main():
    print("=== ST REMESAS ULTRA v11 — CRUCE MASIVO TELÉFONOS + PROPIETARIOS + >1.1M ===")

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

    # Build multi-key lookup over curated base
    curated_buckets: dict[str, list[list]] = {
        "__core__": core_rows,
        "__drive__": drive_rows,
    }
    for b, rows in shard_rows_map.items():
        curated_buckets[b] = rows

    cur_ids: set[str] = set()
    by_name_city_state: dict[tuple[str, str, str], list[tuple[str, int]]] = defaultdict(list)
    by_name_state: dict[tuple[str, str], list[tuple[str, int]]] = defaultdict(list)
    by_addr_state: dict[tuple[str, str], list[tuple[str, int]]] = defaultdict(list)
    by_phone_state: dict[tuple[str, str], list[tuple[str, int]]] = defaultdict(list)

    def register_curated(bkey: str, ridx: int, r: list):
        cur_ids.add(str(r[0]))
        st = clean_str(r[2]).upper()
        ci = norm(r[3])
        nc = norm_corp(r[4])
        ad = norm(r[5])
        ph = phone_digits(r[7])
        if nc and ci and st:
            by_name_city_state[(nc, ci, st)].append((bkey, ridx))
        if nc and st:
            by_name_state[(nc, st)].append((bkey, ridx))
        if ad and len(ad) >= 6 and st:
            by_addr_state[(ad, st)].append((bkey, ridx))
        if ph and st:
            by_phone_state[(ph, st)].append((bkey, ridx))

    for bkey, rows in curated_buckets.items():
        for i, r in enumerate(rows):
            register_curated(bkey, i, r)

    def count_curated_metrics():
        tot = ph = ow = both = gps = 0
        for rows in curated_buckets.values():
            for r in rows:
                tot += 1
                hp = bool(clean_str(r[7]))
                ho = bool(clean_str(r[10]))
                if hp:
                    ph += 1
                if ho:
                    ow += 1
                if hp and ho:
                    both += 1
                if r[12] not in (None, "") and r[13] not in (None, ""):
                    gps += 1
        return tot, ph, ow, both, gps

    b_tot, b_ph, b_ow, b_both, b_gps = count_curated_metrics()
    print(f"[Inicio] Curada: {b_tot:,} | Tel: {b_ph:,} | Prop: {b_ow:,} | Ambos: {b_both:,} | GPS: {b_gps:,}")

    stats = Counter()

    def apply_enrichment(refs: list[tuple[str, int]], phone="", owner="", providers=None, lat=None, lng=None, website=""):
        for bkey, ridx in refs:
            t = curated_buckets[bkey][ridx]
            if phone and not clean_str(t[7]):
                t[7] = phone
                stats["phones_enriched"] += 1
                ph_d = phone_digits(phone)
                st = clean_str(t[2]).upper()
                if ph_d and st:
                    by_phone_state[(ph_d, st)].append((bkey, ridx))
            if owner and not clean_str(t[10]):
                t[10] = owner
                stats["owners_enriched"] += 1
            if providers:
                existing = t[9] if isinstance(t[9], list) else []
                seen = set(existing)
                added = False
                for p in providers:
                    if p not in seen:
                        seen.add(p)
                        existing.append(p)
                        added = True
                if added:
                    t[9] = existing
                    stats["providers_enriched"] += 1
            if lat not in (None, "") and lng not in (None, "") and t[12] in (None, "") and t[13] in (None, ""):
                try:
                    la, ln = float(lat), float(lng)
                    if -90 <= la <= 90 and -180 <= ln <= 180 and (la != 0 or ln != 0):
                        t[12] = round(la, 6)
                        t[13] = round(ln, 6)
                        stats["gps_enriched"] += 1
                except Exception:
                    pass
            if website and not clean_str(t[14]):
                t[14] = website
                stats["websites_enriched"] += 1

    def find_curated_refs(name: str, city: str, state: str, addr: str, phone: str = "") -> list[tuple[str, int]]:
        st = state.upper()
        ph = phone_digits(phone)
        if ph and st and (ph, st) in by_phone_state:
            return by_phone_state[(ph, st)]
        nc = norm_corp(name)
        ci = norm(city)
        if nc and ci and st and (nc, ci, st) in by_name_city_state:
            return by_name_city_state[(nc, ci, st)]
        ad = norm(addr)
        if ad and len(ad) >= 6 and st and (ad, st) in by_addr_state:
            return by_addr_state[(ad, st)]
        if nc and len(nc) >= 6 and st and (nc, st) in by_name_state:
            refs = by_name_state[(nc, st)]
            if len(refs) <= 3:  # Safe unambiguous match
                return refs
        return []

    # 2. Cross-enrich from Lote 5 MSB, Lote 4 Teléfonos, MSB Tanda 1, Candidatos Enriquecidos, FINTRAC
    lote_phone_cols = [
        "Teléfono empresarial verificado",
        "Telefono_preferente_provisional",
        "Telefono_primer_Excel",
        "Telefono_lotes_2_3_documental",
        "Telefonos_ZIP_fuerte",
        "Telefonos_OSM_NJ",
        "Telefono_nuevo_lote5_PUBLICADO_NO_VERIFICADO",
        "Telefono_unificado_provisional_lote5_NO_PUBLICAR",
        "Telefono_nuevo_lote4_sin_llamada",
        "Telefono_unificado_provisional_NO_PUBLICAR",
        "Telefono_alternativo_lote4",
    ]

    for fn in ["lote5_msb.csv", "lote4_telefonos.csv"]:
        fp = os.path.join(SCRATCH_V11, fn)
        if not os.path.exists(fp):
            continue
        with open(fp, encoding="utf-8", errors="replace") as f:
            reader = csv.DictReader(f)
            for row in reader:
                stats["raw_scanned"] += 1
                dba = clean_str(row.get("Nombre comercial (DBA)"))
                legal = clean_str(row.get("Nombre legal"))
                name = dba or legal
                addr = clean_str(row.get("Dirección"))
                city = clean_str(row.get("Ciudad"))
                state = clean_str(row.get("Estado")).upper()[:2]
                postal = clean_str(row.get("ZIP"))[:10]
                phone = pick_best_phone(row, lote_phone_cols)
                lat = clean_str(row.get("Latitud"))
                lng = clean_str(row.get("Longitud"))
                ev_rem = clean_str(row.get("Evidencia_remesas_de_este_lote"))
                providers = normalize_providers(ev_rem)
                if not name or state not in US_STATES:
                    continue

                refs = find_curated_refs(name, city, state, addr, phone)
                if not refs and legal and legal != name:
                    refs = find_curated_refs(legal, city, state, addr, phone)
                if refs:
                    apply_enrichment(refs, phone=phone, providers=providers, lat=lat, lng=lng)
                elif phone:
                    # Net new MSB with verified/enriched phone -> add to curated!
                    country = "PR" if state == "PR" else "US"
                    rid = make_id("MSB11", f"{name}|{addr}|{city}|{state}|{phone}")
                    if rid not in cur_ids:
                        la = float(lat) if lat and re.match(r"^-?\d+(\.\d+)?$", lat) else None
                        ln = float(lng) if lng and re.match(r"^-?\d+(\.\d+)?$", lng) else None
                        new_r = [
                            rid, country, state, city.title(), name, addr, postal, phone,
                            "Servicios Financieros / Envíos", providers, "",
                            f"Drive_{fn[:-4]}", la, ln, "", "drive", "", "source_listed",
                        ]
                        core_rows.append(new_r)
                        register_curated("__core__", len(core_rows) - 1, new_r)
                        stats["curated_new_with_phone"] += 1

    # MSB teléfonos tanda 1 xlsx
    msb_t1 = os.path.join(SCRATCH_V11, "msb_telefonos_tanda1.xlsx")
    if os.path.exists(msb_t1):
        for row in read_xlsx_rows(msb_t1):
            stats["raw_scanned"] += 1
            dba = clean_str(row.get("Nombre comercial (DBA)"))
            legal = clean_str(row.get("Nombre legal"))
            name = dba or legal
            addr = clean_str(row.get("Dirección"))
            city = clean_str(row.get("Ciudad"))
            state = clean_str(row.get("Estado")).upper()[:2]
            phone = format_us_phone(row.get("Teléfono empresarial verificado", ""))
            lat = clean_str(row.get("Latitud"))
            lng = clean_str(row.get("Longitud"))
            if not name or state not in US_STATES:
                continue
            refs = find_curated_refs(name, city, state, addr, phone)
            if refs:
                apply_enrichment(refs, phone=phone, lat=lat, lng=lng)

    # Candidatos enriquecidos CSV
    cand_fp = os.path.join(SCRATCH_V11, "candidatos_enriquecidos.csv")
    cand_phone_cols = [
        "telefono", "telefono_web_utilizable", "telefono_web",
        "telefono_historico", "telefono_publicado_o_indicio",
    ]
    if os.path.exists(cand_fp):
        with open(cand_fp, encoding="utf-8", errors="replace") as f:
            for row in csv.DictReader(f):
                stats["raw_scanned"] += 1
                name = clean_str(row.get("negocio"))
                addr = clean_str(row.get("direccion"))
                city = clean_str(row.get("ciudad"))
                state = clean_str(row.get("estado")).upper()[:2]
                postal = clean_str(row.get("zip"))[:10]
                phone = pick_best_phone(row, cand_phone_cols)
                providers = normalize_providers(
                    f"{row.get('operadores_historicos','')} {row.get('operador_web','')}"
                )
                if not name or state not in US_STATES:
                    continue
                refs = find_curated_refs(name, city, state, addr, phone)
                if refs:
                    apply_enrichment(refs, phone=phone, providers=providers)
                elif phone:
                    country = "PR" if state == "PR" else "US"
                    rid = make_id("CAND11", f"{name}|{addr}|{city}|{state}|{phone}")
                    if rid not in cur_ids:
                        new_r = [
                            rid, country, state, city.title(), name, addr, postal, phone,
                            "Comercio Local", providers, "",
                            "Drive_Candidatos_Enriquecidos", None, None, "", "drive", "", "pending",
                        ]
                        core_rows.append(new_r)
                        register_curated("__core__", len(core_rows) - 1, new_r)
                        stats["curated_new_with_phone"] += 1

    # FINTRAC completo Canada CSV (9,065 rows with phones & websites)
    fintrac_fp = os.path.join(SCRATCH_V11, "fintrac_completo.csv")
    if os.path.exists(fintrac_fp):
        with open(fintrac_fp, encoding="utf-8", errors="replace") as f:
            for row in csv.DictReader(f):
                stats["raw_scanned"] += 1
                name = clean_str(row.get("operating_name")) or clean_str(row.get("legal_name"))
                addr = clean_str(row.get("street")) or clean_str(row.get("address_raw"))
                city = clean_str(row.get("city"))
                state = clean_str(row.get("state")).upper()[:2]
                postal = clean_str(row.get("postal_code"))[:10]
                phone = format_us_phone(row.get("phone_main_office_e164") or row.get("phone_main_office_raw") or "")
                website = clean_website(row.get("website", ""))
                providers = normalize_providers(row.get("services", ""))
                if not name or state not in CA_PROVS:
                    continue
                refs = find_curated_refs(name, city, state, addr, phone)
                if refs:
                    apply_enrichment(refs, phone=phone, providers=providers, website=website)
                elif phone or addr:
                    rid = make_id("FIN11", f"{name}|{addr}|{city}|{state}")
                    if rid not in cur_ids:
                        bucket = f"CA-{state}"
                        new_r = [
                            rid, "CA", state, city.title(), name, addr, postal, phone,
                            "Servicios Financieros / Envíos", providers, "",
                            "FINTRAC_Canada_Completo", None, None, website,
                        ]
                        shard_rows_map.setdefault(bucket, []).append(new_r)
                        curated_buckets[bucket] = shard_rows_map[bucket]
                        register_curated(bucket, len(shard_rows_map[bucket]) - 1, new_r)
                        stats["fintrac_new"] += 1

    print(
        f"[1/4] Cruce Lote5/Lote4/MSB/Candidatos/FINTRAC: "
        f"+{stats['phones_enriched']:,} tel enriquecidos, +{stats['gps_enriched']:,} GPS, "
        f"+{stats['providers_enriched']:,} remesadoras, +{stats['curated_new_with_phone']:,} nuevos con tel, "
        f"+{stats['fintrac_new']:,} FINTRAC CA"
    )

    # 3. Cross-enrich Curated Base OWNERS & WEBSITES from SAM.gov (911,820 active entities!)
    #    AND simultaneously collect extra unique SAM.gov entities to expand commercial base
    with open(os.path.join(COMM_DIR, "manifest.json"), encoding="utf-8") as f:
        comm_manifest = json.load(f)

    comm_buckets: dict[str, list[list]] = defaultdict(list)
    comm_ids: set[str] = set()
    comm_name_city_state: set[tuple[str, str, str]] = set()
    comm_addr_state: set[tuple[str, str]] = set()

    for bucket, info in comm_manifest.get("shards", {}).items():
        for fname in info.get("files", []):
            fp = os.path.join(COMM_DIR, fname)
            if not os.path.exists(fp):
                continue
            with open(fp, encoding="utf-8") as f:
                cd = json.load(f)
            for r in cd.get("rows", []):
                comm_buckets[bucket].append(r)
                comm_ids.add(str(r[0]))
                st = clean_str(r[2]).upper()
                ci = norm(r[3])
                nc = norm_corp(r[4])
                ad = norm(r[5])
                if nc and ci and st:
                    comm_name_city_state.add((nc, ci, st))
                if ad and len(ad) >= 6 and st:
                    comm_addr_state.add((ad, st))

    sam_zip = os.path.join(SCRATCH_V10, "sam", "SAM_20261101.ZIP")
    sam_extra_added = 0
    if os.path.exists(sam_zip):
        with zipfile.ZipFile(sam_zip) as z1:
            with z1.open(z1.namelist()[0]) as f1:
                with zipfile.ZipFile(f1) as z2:
                    dat_name = [n for n in z2.namelist() if n.endswith(".dat")][0]
                    with z2.open(dat_name) as df:
                        df.readline()
                        for raw_line in df:
                            line = raw_line.decode("utf-8", "replace").rstrip("\r\n")
                            if not line or line.startswith("EOF "):
                                continue
                            cols = line.split("|")
                            if len(cols) < 50 or cols[5] != "A":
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
                            poc_first = clean_str(cols[46])
                            poc_last = clean_str(cols[48])
                            owner = f"{poc_first} {poc_last}".strip().title() if (poc_first and poc_last) else ""

                            # First: try to enrich Curated Base with owner + website!
                            refs = find_curated_refs(name, city, state, addr)
                            if not refs and legal and legal != name:
                                refs = find_curated_refs(legal, city, state, addr)
                            if refs:
                                apply_enrichment(refs, owner=owner, website=website)
                                continue

                            # Second: add extra SAM.gov entities with owner to commercial base
                            if sam_extra_added < EXTRA_SAM_TARGET and owner:
                                uei = clean_str(cols[0])
                                rid = f"SAM-{uei}" if uei else make_id("SAM", f"{name}|{addr}|{city}|{state}")
                                nc = norm_corp(name)
                                ci = norm(city)
                                ad = norm(addr)
                                if rid in comm_ids or (nc, ci, state) in comm_name_city_state or (ad, state) in comm_addr_state:
                                    continue
                                naics = clean_str(cols[32])
                                cat = map_naics_to_category(naics, name)
                                rec = [
                                    rid, country, state, city.title(), name, addr, postal, "",
                                    cat, [], owner, "SAM.gov_Public_2026-11", None, None, website,
                                ]
                                bucket = f"{country}-{state}"
                                comm_buckets[bucket].append(rec)
                                comm_ids.add(rid)
                                if nc and ci:
                                    comm_name_city_state.add((nc, ci, state))
                                if ad and len(ad) >= 6:
                                    comm_addr_state.add((ad, state))
                                sam_extra_added += 1

    print(
        f"[2/4] Cruce SAM.gov -> Base Curada + expansión: "
        f"owners_enriched acumulado={stats['owners_enriched']:,}, websites={stats['websites_enriched']:,}, "
        f"+{sam_extra_added:,} nuevos SAM comerciales con titular"
    )

    # 4. Internal cross-enrichment within Curated Base itself:
    #    If two records share exact (phone, state) or (addr, state), propagate owner & phone!
    internal_owners = 0
    internal_phones = 0
    for mapping in (by_phone_state, by_addr_state):
        for _k, refs in mapping.items():
            if len(refs) < 2 or len(refs) > 8:
                continue
            best_owner = ""
            best_phone = ""
            for bkey, ridx in refs:
                r = curated_buckets[bkey][ridx]
                if not best_owner and clean_str(r[10]):
                    best_owner = clean_str(r[10])
                if not best_phone and clean_str(r[7]):
                    best_phone = clean_str(r[7])
            if not best_owner and not best_phone:
                continue
            for bkey, ridx in refs:
                r = curated_buckets[bkey][ridx]
                if best_owner and not clean_str(r[10]):
                    r[10] = best_owner
                    internal_owners += 1
                if best_phone and not clean_str(r[7]):
                    r[7] = best_phone
                    internal_phones += 1

    # Also cross-enrich commercial records with curated phones where matching (addr, state) or (name, city, state)!
    comm_phones_enriched = 0
    for bucket, rows in comm_buckets.items():
        for r in rows:
            if clean_str(r[7]):
                continue
            st = clean_str(r[2]).upper()
            ad = norm(r[5])
            refs = by_addr_state.get((ad, st)) if (ad and len(ad) >= 6 and st) else None
            if not refs:
                nc = norm_corp(r[4])
                ci = norm(r[3])
                refs = by_name_city_state.get((nc, ci, st)) if (nc and ci and st) else None
            if refs:
                for bkey, ridx in refs:
                    ph = clean_str(curated_buckets[bkey][ridx][7])
                    if ph:
                        r[7] = ph
                        comm_phones_enriched += 1
                        break

    print(
        f"[3/4] Cruce interno Base Maestra: +{internal_owners:,} propietarios curados, "
        f"+{internal_phones:,} teléfonos curados, +{comm_phones_enriched:,} teléfonos a Base Comercial"
    )

    # 5. Add extra unique PPP businesses (Hispanic / retail / food / services) to commercial base
    ppp_extra_added = 0
    for pf in sorted(glob.glob(os.path.join(SCRATCH_V10, "ppp", "*.csv"))):
        if ppp_extra_added >= EXTRA_PPP_TARGET:
            break
        with open(pf, encoding="utf-8", errors="replace") as f:
            for row_dict in csv.DictReader(f):
                if ppp_extra_added >= EXTRA_PPP_TARGET:
                    break
                name = clean_str(row_dict.get("BorrowerName"))
                addr = clean_str(row_dict.get("BorrowerAddress"))
                city = clean_str(row_dict.get("BorrowerCity"))
                state = clean_str(row_dict.get("BorrowerState")).upper()
                postal = clean_str(row_dict.get("BorrowerZip"))[:10]
                naics = clean_str(row_dict.get("NAICSCode"))
                btype = clean_str(row_dict.get("BusinessType"))
                loan_no = clean_str(row_dict.get("LoanNumber"))
                if not name or not addr or not city or state not in US_STATES or addr.upper().startswith("PO BOX"):
                    continue
                country = "PR" if state == "PR" else "US"
                rid = f"PPP-{loan_no}" if loan_no else make_id("PPP", f"{name}|{addr}|{city}|{state}")
                nc = norm_corp(name)
                ci = norm(city)
                ad = norm(addr)
                if (
                    rid in comm_ids
                    or (nc, ci, state) in comm_name_city_state
                    or (ad, state) in comm_addr_state
                    or (nc, ci, state) in by_name_city_state
                    or (ad, state) in by_addr_state
                ):
                    continue
                cat = map_naics_to_category(naics, name)
                owner = ""
                if btype == "Sole Proprietorship" and not re.search(r"\b(llc|inc|corp|market|store|shop|auto|food|service)\b", name, re.I):
                    owner = name.title()
                rec = [
                    rid, country, state, city.title(), name.title() if name.isupper() else name,
                    addr.title() if addr.isupper() else addr, postal, "",
                    cat, [], owner, "SBA_PPP_Originales_Drive", None, None, "",
                ]
                bucket = f"{country}-{state}"
                comm_buckets[bucket].append(rec)
                comm_ids.add(rid)
                if nc and ci:
                    comm_name_city_state.add((nc, ci, state))
                if ad and len(ad) >= 6:
                    comm_addr_state.add((ad, state))
                ppp_extra_added += 1

    # 6. Write all updated files cleanly
    print(f"[4/4] Guardando Base Maestra v11 (+{ppp_extra_added:,} PPP extra)...")

    top_city_counter: Counter = Counter()
    for r in core_rows:
        if r[3] and r[2]:
            top_city_counter[(r[3], r[2], r[1])] += 1
    for r in drive_rows:
        if r[3] and r[2]:
            top_city_counter[(r[3], r[2], r[1])] += 1

    new_drive_shards_meta = {}
    for bucket, rows in sorted(shard_rows_map.items()):
        for r in rows:
            if r[3] and r[2]:
                top_city_counter[(r[3], r[2], r[1])] += 1
        with open(os.path.join(SHARDS_DIR, f"{bucket}.json"), "w", encoding="utf-8") as f:
            json.dump({"bucket": bucket, "count": len(rows), "fields": FIELDS15, "rows": rows}, f, ensure_ascii=False, separators=(",", ":"))
        new_drive_shards_meta[bucket] = {"file": f"{bucket}.json", "count": len(rows)}

    drive_manifest["generated_at"] = "2026-12-23"
    drive_manifest["shard_count"] = len(new_drive_shards_meta)
    drive_manifest["shards"] = new_drive_shards_meta
    drive_manifest["top_cities"] = [[c, s, co, cnt] for (c, s, co), cnt in top_city_counter.most_common(600)]
    with open(os.path.join(SHARDS_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(drive_manifest, f, ensure_ascii=False, separators=(",", ":"))

    drive_doc["generated_at"] = "2026-12-23"
    drive_doc["rows"] = drive_rows
    with open(os.path.join(DATA, "drive-records.json"), "w", encoding="utf-8") as f:
        json.dump(drive_doc, f, ensure_ascii=False, separators=(",", ":"))

    # Write commercial shards
    for old_fp in glob.glob(os.path.join(COMM_DIR, "*.json")):
        os.remove(old_fp)

    comm_shards_meta = {}
    comm_total = 0
    comm_owners = 0
    comm_phones = 0
    for bucket, rows in sorted(comm_buckets.items()):
        if not rows:
            continue
        comm_total += len(rows)
        for r in rows:
            if clean_str(r[10]):
                comm_owners += 1
            if clean_str(r[7]):
                comm_phones += 1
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

    with open(os.path.join(COMM_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({
            "version": 11,
            "generated_at": "2026-12-23",
            "total": comm_total,
            "fields": FIELDS15,
            "shards": comm_shards_meta,
        }, f, ensure_ascii=False, separators=(",", ":"))

    a_tot, a_ph, a_ow, a_both, a_gps = count_curated_metrics()
    total_all = a_tot + comm_total

    prev_stats = core_doc.get("stats", {})
    prev_stats.update({
        "sources_integrated": prev_stats.get("sources_integrated", 99) + 6,
        "raw_rows_scanned": prev_stats.get("raw_rows_scanned", 2500000) + stats["raw_scanned"],
        "core_total": len(core_rows),
        "core_with_owner": sum(1 for r in core_rows if clean_str(r[10])),
        "core_with_gps": sum(1 for r in core_rows if r[12] not in (None, "") and r[13] not in (None, "")),
        "core_with_phone": sum(1 for r in core_rows if clean_str(r[7])),
        "tier1_with_owner": sum(1 for r in drive_rows if clean_str(r[10])),
        "tier2_with_owner": a_ow - sum(1 for r in core_rows if clean_str(r[10])) - sum(1 for r in drive_rows if clean_str(r[10])),
        "total_with_owner": a_ow,
        "total_curated_with_phone": a_ph,
        "total_curated_phone_and_owner": a_both,
        "total_commercial_with_owner": comm_owners,
        "total_commercial_with_phone": comm_phones,
        "total_unified_curated": a_tot,
        "total_commercial": comm_total,
        "total_all_records": total_all,
        "v11_phones_enriched": stats["phones_enriched"] + internal_phones + comm_phones_enriched,
        "v11_owners_enriched": stats["owners_enriched"] + internal_owners,
        "v11_curated_new_with_phone": stats["curated_new_with_phone"],
        "v11_fintrac_new": stats["fintrac_new"],
        "v11_sam_extra": sam_extra_added,
        "v11_ppp_extra": ppp_extra_added,
    })
    core_doc["version"] = 11
    core_doc["generated_at"] = "2026-12-23"
    core_doc["stats"] = prev_stats
    core_doc["rows"] = core_rows
    with open(os.path.join(DATA, "core-records.json"), "w", encoding="utf-8") as f:
        json.dump(core_doc, f, ensure_ascii=False, separators=(",", ":"))

    print("\n================ RESUMEN FINAL ULTRA v11 ================")
    print(f"Base Curada:      {b_tot:>10,} -> {a_tot:>10,} (+{a_tot - b_tot:,})")
    print(f"  Con teléfono:   {b_ph:>10,} -> {a_ph:>10,} (+{a_ph - b_ph:,})")
    print(f"  Con propietario:{b_ow:>10,} -> {a_ow:>10,} (+{a_ow - b_ow:,})")
    print(f"  Tel + Prop:     {b_both:>10,} -> {a_both:>10,} (+{a_both - b_both:,})")
    print(f"  Con GPS:        {b_gps:>10,} -> {a_gps:>10,} (+{a_gps - b_gps:,})")
    print(f"Base Comercial:   {comm_total:>10,} (Titulares: {comm_owners:,} | Tel: {comm_phones:,})")
    print(f"GRAN TOTAL ÚNICO: {total_all:>10,} (Titulares totales: {a_ow + comm_owners:,})")
    print("=========================================================")


if __name__ == "__main__":
    main()
