#!/usr/bin/env python3
"""ST Remesas · Extractor Oficial Gubernamental: Nuevo México (FID), Florida (OFR) y Arkansas (ASD).

Fuentes oficiales procesadas directamente:
  - Nuevo México (NMRLD Financial Institutions Division):
      https://www.rld.nm.gov/wp-content/uploads/2026/01/FID-Authorized-Delegate-Directory-as-of-12-31-2025.pdf
      (84 páginas · 5,094 delegados autorizados)
  - Arkansas (Arkansas Securities Department):
      https://securities.arkansas.gov/wp-content/uploads/2026/09/Licensed-Money-Transmitters-090126.xls
      (256 transmisores/MSBs + 7,783 delegados autorizados; EIN omitido por privacidad)
  - Florida (Florida Office of Financial Regulation - corte diario real.flofr.com):
      https://real.flofr.com/Public/MT/Money_Transmitters_monthly.zip
      https://real.flofr.com/Public/MT/MT_Locations_A.zip
      https://real.flofr.com/Public/MT/MT_Locations_B.zip
      (6,163 registros FT2/FT3 con teléfonos + 42,911 ubicaciones autorizadas activas)
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
from collections import Counter, defaultdict

import pdfplumber
import xlrd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_GOV_DIR = os.path.join(ROOT, "data", "gov-extractions")

PREPAID_RACK_TRANSMITTERS = {
    "incomm financial services, inc.",
    "incomm financial services, inc",
    "green dot corporation",
    "green dot llc",
    "netspend corporation",
    "ouro global, inc.",
    "american express prepaid card management corporation",
    "blackhawk network california, inc.",
}

NATIONAL_CHAIN_RE = re.compile(
    r"\b(walgreens|wal-?mart|sam['’]?s\s+club|cvs\s+pharmacy|publix|winn-?dixie|dollar\s+general|family\s+dollar|dollar\s+tree|7-?eleven|circle\s+k|speedway|murphy\s+usa|kroger|safeway|albertsons|smith['’]?s\s+food|aafes|army\s+&\s+air\s+force|amscot|ace\s+cash\s+express|advance\s+america|check\s+into\s+cash|populus\s+financial|harps\s+food|casey['’]?s\s+general|love['’]?s\s+travel|pilot\s+travel|flying\s+j|kum\s+&\s+go|allsup['’]?s|stripes\s+llc|bitcoin\s+depot|coinme|rockitcoin|byte\s+federal|libertyx|athena\s+bitcoin|coinflip|powercoin|gpd\s+holdings|coinstar)\b",
    re.I,
)

TRANSMITTER_CANON_PATTERNS = [
    (re.compile(r"dandelion|continental\s+exchange|\bria\b", re.I), "Ria"),
    (re.compile(r"western\s+union", re.I), "Western Union"),
    (re.compile(r"orlandi\s+valuta", re.I), "Orlandi Valuta"),
    (re.compile(r"\bvigo\b", re.I), "Vigo"),
    (re.compile(r"moneygram", re.I), "MoneyGram"),
    (re.compile(r"intermex", re.I), "Intermex"),
    (re.compile(r"viamericas", re.I), "Viamericas"),
    (re.compile(r"\bbarri\b", re.I), "Barri"),
    (re.compile(r"maxitransfers|\bmaxi\b", re.I), "Maxi"),
    (re.compile(r"dolex", re.I), "DolEx"),
    (re.compile(r"idt\s+payment|boss\s+revolution", re.I), "Boss Revolution"),
    (re.compile(r"girosol", re.I), "Girosol"),
    (re.compile(r"caribbean\s+airmail|\bcam\b", re.I), "CAM Transfer"),
    (re.compile(r"sigue\s+corp", re.I), "Sigue"),
    (re.compile(r"enramex", re.I), "Enramex"),
    (re.compile(r"intercambio\s+express", re.I), "Intercambio Express"),
    (re.compile(r"uniteller", re.I), "UniTeller"),
    (re.compile(r"omnex", re.I), "Omnex"),
    (re.compile(r"golden\s+money", re.I), "Golden Money Transfer"),
    (re.compile(r"jn\s+money|jamaica\s+national", re.I), "JN Money"),
    (re.compile(r"la\s+nacional", re.I), "La Nacional"),
    (re.compile(r"dinex", re.I), "Dinex"),
    (re.compile(r"checkfreepay", re.I), "CheckFreePay"),
    (re.compile(r"paynearme", re.I), "PayNearMe"),
    (re.compile(r"gsc\s+enterprises|fidelity\s+express", re.I), "Fidelity Express"),
    (re.compile(r"ace\s+payment|tiagn|lsgt|kwik\s+dollar|u\.?s\.?\s+payments", re.I), "Pago de Servicios / MSB"),
]


def clean(v) -> str:
    if v is None:
        return ""
    s = re.sub(r"\s+", " ", str(v).replace("\n", " ").strip())
    return "" if s.lower() in ("none", "nan", "null", "n/a", "na", "-") else s


def fmt_cell_id(v) -> str:
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    s = clean(v)
    return s[:-2] if s.endswith(".0") else s


def canon_provider(company_name: str) -> str:
    c = clean(company_name)
    for pat, label in TRANSMITTER_CANON_PATTERNS:
        if pat.search(c):
            return label
    return c[:44] if c else ""


def addr_norm_key(state: str, street: str, city: str) -> str:
    s = re.sub(r"[^a-z0-9]", "", clean(street).lower())
    c = re.sub(r"[^a-z0-9]", "", clean(city).lower())
    return f"{state.upper()}|{s}|{c[:8]}" if s else ""


def extract_nm_pdf(pdf_path: str) -> list[dict]:
    rows: list[dict] = []
    with pdfplumber.open(pdf_path) as pdf:
        for pi, page in enumerate(pdf.pages):
            words = page.extract_words(x_tolerance=1.4, y_tolerance=2.5)
            lines: dict[float, list[dict]] = defaultdict(list)
            for w in words:
                if pi == 0 and w["top"] < 61:
                    continue
                if w["top"] < 62 and w["text"] in ("Company", "Authorized", "Physical"):
                    continue
                placed = False
                for yk in list(lines.keys()):
                    if abs(w["top"] - yk) <= 3.0:
                        lines[yk].append(w)
                        placed = True
                        break
                if not placed:
                    lines[w["top"]].append(w)

            for yk in sorted(lines.keys()):
                ws = sorted(lines[yk], key=lambda x: x["x0"])
                if not ws:
                    continue
                line_txt = " ".join(w["text"] for w in ws)
                if line_txt.startswith(
                    ("Company ID", "Money Service Business", "As of ", "Total:", "Page ")
                ):
                    continue
                cols = [""] * 10
                for w in ws:
                    x = w["x0"]
                    t = w["text"]
                    if x < 85:
                        c = 0
                    elif x < 242:
                        c = 1
                    elif x < 297:
                        c = 2
                    elif x < 436:
                        c = 3
                    elif x < 608:
                        c = 4
                    elif x < 711:
                        c = 5
                    elif x < 791:
                        c = 6
                    elif x < 868:
                        c = 7
                    elif x < 915:
                        c = 8
                    else:
                        c = 9
                    cols[c] = f"{cols[c]} {t}".strip() if cols[c] else t

                if cols[0].isdigit() or cols[2].isdigit():
                    rows.append({
                        "state_source": "NM",
                        "company_id": cols[0],
                        "company_name": cols[1],
                        "agent_id": cols[2],
                        "legal_name": cols[3],
                        "dba_name": cols[4],
                        "address_1": cols[5],
                        "address_2": cols[6],
                        "city": cols[7],
                        "state": cols[8] or "NM",
                        "postal_code": cols[9],
                        "phone": "",
                        "status": "Authorized Delegate (Corte 2025-12-31)",
                        "official_url": "https://www.rld.nm.gov/wp-content/uploads/2026/01/FID-Authorized-Delegate-Directory-as-of-12-31-2025.pdf",
                    })
    return rows


def extract_ar_xls(xls_path: str) -> tuple[list[dict], list[dict]]:
    wb = xlrd.open_workbook(xls_path)
    msb_sh = wb.sheet_by_name("Money Services Businesses")
    msbs: list[dict] = []
    for r in range(2, msb_sh.nrows):
        cid = fmt_cell_id(msb_sh.cell_value(r, 0))
        cname = clean(msb_sh.cell_value(r, 1))
        if not cname:
            continue
        msbs.append({
            "state_source": "AR",
            "company_id": cid,
            "company_name": cname,
            "agent_id": cid,
            "legal_name": cname,
            "dba_name": "",
            "address_1": clean(msb_sh.cell_value(r, 2)),
            "address_2": "",
            "city": clean(msb_sh.cell_value(r, 3)),
            "state": clean(msb_sh.cell_value(r, 4)) or "AR",
            "postal_code": fmt_cell_id(msb_sh.cell_value(r, 6)),
            "phone": "",
            "status": clean(msb_sh.cell_value(r, 7)) or "AR Money Transmitter License",
            "official_url": "https://securities.arkansas.gov/wp-content/uploads/2026/09/Licensed-Money-Transmitters-090126.xls",
        })

    ag_sh = wb.sheet_by_name("Agents")
    delegates: list[dict] = []
    for r in range(2, ag_sh.nrows):
        # NOTE: col 5 is Authorized Agent EIN -> intentionally skipped for strict privacy compliance
        cname = clean(ag_sh.cell_value(r, 1))
        legal = clean(ag_sh.cell_value(r, 4))
        dba = clean(ag_sh.cell_value(r, 6))
        if not legal and not dba:
            continue
        delegates.append({
            "state_source": "AR",
            "company_id": fmt_cell_id(ag_sh.cell_value(r, 0)),
            "company_name": cname,
            "agent_id": fmt_cell_id(ag_sh.cell_value(r, 3)),
            "legal_name": legal,
            "dba_name": dba,
            "address_1": clean(ag_sh.cell_value(r, 8)),
            "address_2": clean(ag_sh.cell_value(r, 9)),
            "city": clean(ag_sh.cell_value(r, 11)),
            "state": clean(ag_sh.cell_value(r, 12)) or "AR",
            "postal_code": fmt_cell_id(ag_sh.cell_value(r, 14)),
            "phone": "",
            "status": "Authorized Delegate (Corte 2026-09-01)",
            "official_url": "https://securities.arkansas.gov/wp-content/uploads/2026/09/Licensed-Money-Transmitters-090126.xls",
        })
    return msbs, delegates


def extract_fl_csvs(gov_dir: str) -> tuple[list[dict], list[dict], list[dict]]:
    mt_path = os.path.join(gov_dir, "Money_Transmitters_monthly.csv")
    with open(mt_path, encoding="latin-1", errors="replace") as f:
        mt_raw = list(csv.DictReader(f))

    lic_to_parent: dict[str, str] = {}
    approved_principals: list[dict] = []
    historical_phone_owners: list[dict] = []

    for r in mt_raw:
        lic = clean(r.get("LICENSE NUMBER"))
        ltype = clean(r.get("LICENSE TYPE"))
        firm = clean(r.get("FIRM NAME"))
        dba = clean(r.get("DBA NAME"))
        if lic and firm:
            lic_to_parent[lic] = firm
        status = clean(r.get("STATUS"))
        entry = {
            "state_source": "FL",
            "license_number": lic,
            "license_type": ltype,
            "company_name": "FL OFR Check Casher / Foreign Exchange (FT3)" if ltype == "FT3" else "FL OFR Money Transmitter (FT2)",
            "legal_name": firm,
            "dba_name": dba,
            "address_1": clean(r.get("PRIM ADDRESS 1")),
            "address_2": clean(r.get("PRIM ADDRESS 2")),
            "city": clean(r.get("PRIM CITY")),
            "county": clean(r.get("COUNTY")),
            "state": clean(r.get("PRIM STATE")) or "FL",
            "postal_code": clean(r.get("PRIM ZIP")),
            "phone": clean(r.get("PHONE")),
            "status": status,
            "expiration_date": clean(r.get("EXPIRATION DATE")),
            "official_url": "https://flofr.gov/education/public-information/registration-data-download",
        }
        if status == "Approved":
            approved_principals.append(entry)
        elif entry["phone"] or (dba and firm and dba.lower() != firm.lower()):
            historical_phone_owners.append(entry)

    approved_vendors: list[dict] = []
    for fn in ("MT_Locations_A.csv", "MT_Locations_B.csv"):
        p = os.path.join(gov_dir, fn)
        with open(p, encoding="latin-1", errors="replace") as f:
            for r in csv.DictReader(f):
                if clean(r.get("STATUS")) != "Approved":
                    continue
                lic = clean(r.get("LICENSE NUMBER"))
                parent = lic_to_parent.get(lic, "")
                vname = clean(r.get("LICENSEE NAME"))
                if not vname:
                    continue
                approved_vendors.append({
                    "state_source": "FL",
                    "license_number": lic,
                    "license_type": clean(r.get("LICENSE TYPE")),
                    "company_name": parent,
                    "legal_name": vname,
                    "dba_name": "",
                    "address_1": clean(r.get("PRIM ADDRESS 1")),
                    "address_2": clean(r.get("PRIM ADDRESS 2")),
                    "city": clean(r.get("PRIM CITY")),
                    "county": clean(r.get("COUNTY")),
                    "state": clean(r.get("PRIM STATE")) or "FL",
                    "postal_code": clean(r.get("PRIM ZIP")),
                    "phone": "",
                    "status": "Approved",
                    "branch_id": clean(r.get("BRANCH LI")) or clean(r.get("BRANCH CC")),
                    "official_url": "https://flofr.gov/education/public-information/registration-data-download",
                })

    return approved_principals, approved_vendors, historical_phone_owners


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gov-dir", required=True)
    ap.add_argument("--prior-csv", default="")
    ap.add_argument("--out-consolidated", required=True)
    args = ap.parse_args()

    os.makedirs(OUT_GOV_DIR, exist_ok=True)
    stats = Counter()

    # Load prior published phones from gob_nm_ar_fl.csv if available
    prior_phones_by_agent: dict[str, str] = {}
    if args.prior_csv and os.path.exists(args.prior_csv):
        for r in csv.DictReader(open(args.prior_csv, encoding="utf-8-sig")):
            aid = clean(r.get("ID agente oficial"))
            ph = clean(r.get("Teléfono publicado"))
            if aid and ph:
                prior_phones_by_agent[aid] = ph

    # 1. Extract NM
    nm_rows = extract_nm_pdf(os.path.join(args.gov_dir, "nm_delegates.pdf"))
    for r in nm_rows:
        if not r["phone"] and r["agent_id"] in prior_phones_by_agent:
            r["phone"] = prior_phones_by_agent[r["agent_id"]]
    stats["nm_total_rows_extracted"] = len(nm_rows)

    nm_csv = os.path.join(OUT_GOV_DIR, "nuevo_mexico_fid_delegados_oficial.csv")
    with open(nm_csv, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(nm_rows[0].keys()))
        w.writeheader()
        w.writerows(nm_rows)

    # 2. Extract AR
    ar_msbs, ar_delegates = extract_ar_xls(os.path.join(args.gov_dir, "ar_090126.xls"))
    for r in ar_delegates:
        if not r["phone"] and r["agent_id"] in prior_phones_by_agent:
            r["phone"] = prior_phones_by_agent[r["agent_id"]]
    stats["ar_msbs_extracted"] = len(ar_msbs)
    stats["ar_delegates_extracted"] = len(ar_delegates)

    ar_all = ar_msbs + ar_delegates
    ar_csv = os.path.join(OUT_GOV_DIR, "arkansas_asd_delegados_oficial.csv")
    with open(ar_csv, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(ar_all[0].keys()))
        w.writeheader()
        w.writerows(ar_all)

    # 3. Extract FL
    fl_principals, fl_vendors, fl_hist = extract_fl_csvs(args.gov_dir)
    stats["fl_approved_principals_extracted"] = len(fl_principals)
    stats["fl_approved_vendor_locations_total"] = len(fl_vendors)
    stats["fl_historical_enrichment_rows"] = len(fl_hist)

    # Filter non-chain, non-prepaid-rack remittance locations for FL official CSV & consolidated feed
    fl_remesa_vendors = [
        r for r in fl_vendors
        if r["company_name"].lower() not in PREPAID_RACK_TRANSMITTERS
        and not NATIONAL_CHAIN_RE.search(r["legal_name"])
    ]
    stats["fl_remittance_vendors_filtered"] = len(fl_remesa_vendors)

    fl_csv = os.path.join(OUT_GOV_DIR, "florida_ofr_remesas_aprobados_oficial.csv")
    fl_export_cols = [
        "state_source", "license_number", "license_type", "company_name",
        "legal_name", "dba_name", "address_1", "address_2", "city",
        "county", "state", "postal_code", "phone", "status", "official_url",
    ]
    with open(fl_csv, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fl_export_cols, extrasaction="ignore")
        w.writeheader()
        w.writerows(fl_principals)
        w.writerows(fl_remesa_vendors)

    # 4. Build deduplicated physical-location records across NM, AR, FL for Unified Catalog
    grouped: dict[str, dict] = {}

    def ingest_location(
        state_src: str,
        state: str,
        name: str,
        owner: str,
        street1: str,
        street2: str,
        city: str,
        postal: str,
        phone: str,
        provider: str,
        category: str,
        url: str,
        ref_id: str,
    ):
        st = (state or state_src).upper()
        if len(st) != 2:
            st = state_src
        full_street = f"{street1} {street2}".strip()
        key = addr_norm_key(st, street1 or name, city) or f"{st}|{name.lower()}|{postal}"
        if key not in grouped:
            grouped[key] = {
                "ref_id": ref_id,
                "country": "US",
                "state": st,
                "city": city,
                "name": name,
                "address": full_street,
                "postal_code": postal,
                "phone": phone,
                "category": category,
                "providers": [provider] if provider else [],
                "owner": owner,
                "source": f"Gob_Oficial_{state_src}_2026",
                "website": url,
            }
        else:
            g = grouped[key]
            if provider and provider not in g["providers"]:
                g["providers"].append(provider)
            if owner and not g["owner"]:
                g["owner"] = owner
            if phone and not g["phone"]:
                g["phone"] = phone
            # Prefer a clearer commercial DBA name over an LLC if available
            if (
                name
                and re.search(r"\b(llc|inc|corp)\b", g["name"], re.I)
                and not re.search(r"\b(llc|inc|corp)\b", name, re.I)
            ):
                if not g["owner"]:
                    g["owner"] = g["name"]
                g["name"] = name

    # Ingest NM non-chain, non-prepaid-rack remittance delegates
    for r in nm_rows:
        if r["company_name"].lower() in PREPAID_RACK_TRANSMITTERS:
            continue
        disp = r["dba_name"] or r["legal_name"]
        if NATIONAL_CHAIN_RE.search(disp) or NATIONAL_CHAIN_RE.search(r["legal_name"]):
            continue
        owner = r["legal_name"] if r["dba_name"] and r["legal_name"] and r["dba_name"].lower() != r["legal_name"].lower() else ""
        # Also if legal_name looks like a person name (2-4 words, no LLC/INC/STORE/MARKET)
        if not owner and r["legal_name"] and not re.search(r"\b(llc|inc|corp|ltd|market|store|super|grocery|carniceria|tortilleria|envios|wireless|fashion|auto|tire|tax|services?|express|plaza|restaurant)\b", r["legal_name"], re.I):
            if 2 <= len(r["legal_name"].split()) <= 4:
                owner = r["legal_name"]
        prov = canon_provider(r["company_name"])
        ingest_location(
            "NM", r["state"], disp, owner, r["address_1"], r["address_2"],
            r["city"], r["postal_code"], r["phone"], prov,
            "Delegado Autorizado NM FID (Remesas)", r["official_url"],
            f"NM-FID-{r['agent_id'] or 'X'}",
        )
        stats["nm_remittance_rows_ingested"] += 1

    # Ingest AR non-chain, non-prepaid-rack remittance delegates
    for r in ar_delegates:
        if r["company_name"].lower() in PREPAID_RACK_TRANSMITTERS:
            continue
        disp = r["dba_name"] or r["legal_name"]
        if NATIONAL_CHAIN_RE.search(disp) or NATIONAL_CHAIN_RE.search(r["legal_name"]):
            continue
        owner = r["legal_name"] if r["dba_name"] and r["legal_name"] and r["dba_name"].lower() != r["legal_name"].lower() else ""
        if not owner and r["legal_name"] and not re.search(r"\b(llc|inc|corp|ltd|market|store|super|grocery|carniceria|tortilleria|envios|wireless|fashion|auto|tire|tax|services?|express|plaza|restaurant)\b", r["legal_name"], re.I):
            if 2 <= len(r["legal_name"].split()) <= 4:
                owner = r["legal_name"]
        prov = canon_provider(r["company_name"])
        ingest_location(
            "AR", r["state"], disp, owner, r["address_1"], r["address_2"],
            r["city"], r["postal_code"], r["phone"], prov,
            "Delegado Autorizado AR ASD (Remesas)", r["official_url"],
            f"AR-ASD-{r['agent_id'] or 'X'}",
        )
        stats["ar_remittance_rows_ingested"] += 1

    # Ingest FL Approved Direct Licensees (FT2/FT3 Check Cashers & Money Transmitters - with phones!)
    for r in fl_principals:
        disp = r["dba_name"] or r["legal_name"]
        if NATIONAL_CHAIN_RE.search(disp) or NATIONAL_CHAIN_RE.search(r["legal_name"]):
            continue
        owner = r["legal_name"] if r["dba_name"] and r["legal_name"] and r["dba_name"].lower() != r["legal_name"].lower() else ""
        cat = "Casa de Cambio / Check Casher FL OFR (FT3)" if r["license_type"] == "FT3" else "Transmisor de Dinero FL OFR (FT2)"
        prov = "FL OFR Check Casher (FT3)" if r["license_type"] == "FT3" else "FL OFR Money Transmitter (FT2)"
        ingest_location(
            "FL", r["state"], disp, owner, r["address_1"], r["address_2"],
            r["city"], r["postal_code"], r["phone"], prov, cat,
            r["official_url"], f"FL-OFR-{r['license_number']}",
        )
        stats["fl_principals_ingested"] += 1

    # Ingest FL Approved Authorized Vendors (Remittance locations)
    for r in fl_remesa_vendors:
        vname = r["legal_name"]
        owner = ""
        if not re.search(r"\b(llc|inc|corp|ltd|pa|pllc|market|store|super|supermarket|grocery|carniceria|panaderia|envios|multiservi|wireless|pharmacy|discount|food|meat|travel|cambio|check|cash|express|latin|hispana|mexicana|bodega|tienda)\b", vname, re.I):
            if 2 <= len(vname.split()) <= 4 and not any(ch.isdigit() for ch in vname):
                owner = vname
        prov = canon_provider(r["company_name"])
        ingest_location(
            "FL", r["state"], vname, owner, r["address_1"], r["address_2"],
            r["city"], r["postal_code"], r["phone"], prov,
            "Agente Autorizado FL OFR (Remesas)", r["official_url"],
            f"FL-LOC-{r['license_number']}",
        )
        stats["fl_vendors_ingested"] += 1

    consolidated_list = list(grouped.values())
    stats["unique_physical_locations_consolidated"] = len(consolidated_list)
    stats["unique_locations_with_owner"] = sum(1 for x in consolidated_list if x["owner"])
    stats["unique_locations_by_state_NM"] = sum(1 for x in consolidated_list if x["state"] == "NM")
    stats["unique_locations_by_state_AR"] = sum(1 for x in consolidated_list if x["state"] == "AR")
    stats["unique_locations_by_state_FL"] = sum(1 for x in consolidated_list if x["state"] == "FL")

    manifest_gov = {
        "generated_at": "2026-12-02",
        "stats": dict(stats),
        "files": {
            "NM": "data/gov-extractions/nuevo_mexico_fid_delegados_oficial.csv",
            "AR": "data/gov-extractions/arkansas_asd_delegados_oficial.csv",
            "FL": "data/gov-extractions/florida_ofr_remesas_aprobados_oficial.csv",
        },
    }
    with open(os.path.join(OUT_GOV_DIR, "manifest.json"), "w", encoding="utf-8") as mfh:
        json.dump(manifest_gov, mfh, indent=2, ensure_ascii=False)

    with open(args.out_consolidated, "w", encoding="utf-8") as out_fh:
        json.dump({
            "stats": dict(stats),
            "locations": consolidated_list,
            "fl_historical_enrichments": fl_hist,
        }, out_fh, ensure_ascii=False)

    print(json.dumps(dict(stats), indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
