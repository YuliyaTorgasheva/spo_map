"""Обогащение colleges.json полями мониторинга + справочник УГС + блок аналитики для readme."""
from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).parent
DATA = ROOT / "data"
MAIN_2025 = Path(r"C:\Users\yuliy\Education_Projects\miccedu_parse\monitor_spo_2025_main.csv")

MONITOR_COLS = {
    "region_title": "region_title",
    "ведомственная принадлежность": "department",
    "учредитель(и)": "founder",
    "специфика организации в части реализации программ СПО": "org_profile",
    "целевая направленность потенциального работодателя выпускников": "employer_target",
    "filials_list": "filials_list",
    "main_organization": "main_organization",
    "link": "monitoring_url",
}


def org_id_from_link(link: str) -> str:
    m = re.search(r"id=(\d+)", str(link or ""))
    return m.group(1) if m else ""




def write_json(path: Path, obj, indent=None):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=indent), encoding="utf-8")
    try:
        tmp.replace(path)
    except PermissionError:
        path.unlink(missing_ok=True)
        tmp.replace(path)


def update_muni_index(geo, ugs_rows: list[dict]):
    t_ugs = defaultdict(set)
    for r in ugs_rows:
        if r.get("org_id") and r.get("ugs_code"):
            t_ugs[str(r["territory_id"])].add(r["ugs_code"])

    neighbors = json.loads((DATA / "territory_neighbors.json").read_text(encoding="utf-8"))

    def uniq(tid, zone):
        own = set(t_ugs.get(tid, set()))
        for n in neighbors.get(tid, {}).get(zone, []):
            own |= t_ugs.get(str(n), set())
        return len(own)

    changed_ugs = 0
    changed_idx = 0
    for f in geo["features"]:
        p = f["properties"]
        tid = str(p["territory_id"])
        new_ugs = len(t_ugs.get(tid, set()))
        daily = uniq(tid, "daily")
        weekend = uniq(tid, "weekend")
        monthly = uniq(tid, "monthly")
        if p.get("ugs_count") != new_ugs:
            changed_ugs += 1
        if p.get("index") != daily:
            changed_idx += 1
        p["ugs_count"] = new_ugs
        p["unique_profiles_daily"] = daily
        p["unique_profiles_weekend"] = weekend
        p["unique_profiles_monthly"] = monthly
        p["index"] = daily
        p["unique_profiles_0_50"] = daily
        p["unique_profiles_51_100"] = weekend
        p["unique_profiles_101_400"] = monthly
    return geo, changed_ugs, changed_idx


def load_colleges() -> list[dict]:
    return json.loads((DATA / "colleges.json").read_text(encoding="utf-8"))


def enrich_colleges(colleges: list[dict]) -> list[dict]:
    if not MAIN_2025.is_file():
        print("WARN: нет файла мониторинга:", MAIN_2025)
        return colleges

    main = pd.read_csv(MAIN_2025, dtype=str, encoding="utf-8-sig")
    main["org_id"] = main["link"].map(org_id_from_link)
    pick = ["org_id"] + [c for c in MONITOR_COLS if c in main.columns]
    main = main[pick].drop_duplicates("org_id")
    rename = {k: v for k, v in MONITOR_COLS.items() if k in main.columns}
    main = main.rename(columns=rename)

    by_org = {r["org_id"]: r for r in colleges}
    merged = []
    for row in colleges:
        oid = str(row.get("org_id", ""))
        extra = main.loc[main["org_id"] == oid]
        if len(extra):
            for col in rename.values():
                val = extra.iloc[0].get(col)
                if pd.notna(val) and str(val).strip() not in ("", "nan"):
                    row[col] = str(val).strip()
        if row.get("link_x") and not row.get("monitoring_url"):
            row["monitoring_url"] = row["link_x"]
        merged.append(row)
    return merged


def build_ugs_catalog(colleges: list[dict], ugs_rows: list[dict], geo) -> list[dict]:
    tid_region = {
        str(f["properties"]["territory_id"]): f["properties"].get("region_name", "—")
        for f in geo["features"]
    }

    org_region = {str(c["org_id"]): tid_region.get(str(c.get("territory_id")), "—") for c in colleges if c.get("org_id")}

    ugs_meta: dict[str, dict] = {}
    regions_by_ugs: dict[str, set] = defaultdict(set)
    colleges_by_ugs: dict[str, set] = defaultdict(set)
    orgs_by_ugs: dict[str, set] = defaultdict(set)

    for u in ugs_rows:
        code = u.get("ugs_code")
        if not code or not u.get("org_id"):
            continue
        name = u.get("ugs_name") or code
        if code not in ugs_meta:
            ugs_meta[code] = {"ugs_code": code, "ugs_name": name}
        oid = str(u["org_id"])
        orgs_by_ugs[code].add(oid)
        reg = org_region.get(oid)
        if reg and reg != "—":
            regions_by_ugs[code].add(reg)
        tid = str(u.get("territory_id", ""))
        if tid in tid_region:
            regions_by_ugs[code].add(tid_region[tid])

    total_regions = len({r for r in tid_region.values() if r and r != "—"})
    catalog = []
    for code, meta in sorted(ugs_meta.items(), key=lambda x: x[1]["ugs_name"]):
        reg_n = len(regions_by_ugs[code])
        catalog.append(
            {
                **meta,
                "colleges_count": len(orgs_by_ugs[code]),
                "regions_count": reg_n,
                "regions_share_pct": round(100 * reg_n / total_regions, 1) if total_regions else 0,
            }
        )
    catalog.sort(key=lambda x: (-x["regions_count"], x["ugs_name"]))
    return catalog


def build_readme_insights(geo, ugs_rows) -> str:
    """Reuse logic from _gen_readme_insights.py inline."""
    from collections import defaultdict as dd

    def muni_index(p):
        return float(p.get("index") or p.get("unique_profiles_daily") or p.get("unique_profiles_0_50") or 0)

    def muni_pop(p):
        try:
            v = float(p.get("population_15_25") or 0)
            return v if v > 0 else 0
        except (TypeError, ValueError):
            return 0

    catalog = {}
    for u in ugs_rows:
        code = u.get("ugs_code")
        if code and code not in catalog:
            catalog[code] = u.get("ugs_name") or code

    tid_region = {str(f["properties"]["territory_id"]): f["properties"].get("region_name", "—") for f in geo["features"]}
    region_ugs = dd(set)
    for u in ugs_rows:
        if not u.get("org_id") or not u.get("ugs_code"):
            continue
        r = tid_region.get(str(u["territory_id"]))
        if r:
            region_ugs[r].add(u["ugs_code"])

    ugs_region_count = dd(int)
    for codes in region_ugs.values():
        for c in codes:
            ugs_region_count[c] += 1

    by_region = dd(lambda: {"munis": [], "pop": 0, "popw": []})
    for f in geo["features"]:
        p = f["properties"]
        r = p.get("region_name", "—")
        pop = muni_pop(p)
        idx = muni_index(p)
        by_region[r]["munis"].append(p)
        by_region[r]["pop"] += pop
        if pop > 0:
            by_region[r]["popw"].append((pop, idx))

    total_regions = len(by_region)
    regions_out = []
    for name, data in by_region.items():
        popw = data["popw"]
        indices = [x[1] for x in popw] or [0]
        s = sorted(indices)
        q25 = s[len(s) // 4] if s else 0
        pop_low = sum(pop for pop, idx in popw if idx <= q25)
        offered = region_ugs.get(name, set())
        missing = sorted(
            [(catalog[c], ugs_region_count[c]) for c in catalog if c not in offered],
            key=lambda x: -x[1],
        )
        regions_out.append(
            {
                "name": name,
                "share_low": 100 * pop_low / data["pop"] if data["pop"] else 0,
                "median": s[len(s) // 2],
                "ugs_missing": len(missing),
                "top_missing": missing[:3],
            }
        )

    low = sorted(regions_out, key=lambda x: -x["share_low"])[:8]
    high = sorted(regions_out, key=lambda x: (x["share_low"], -x["median"]))[:8]
    deficit = sorted(regions_out, key=lambda x: -x["ugs_missing"])[:8]
    common = sorted(ugs_region_count.items(), key=lambda x: -x[1])[:10]
    rare = sorted(ugs_region_count.items(), key=lambda x: x[1])[:10]

    lines = [
        "## Сводная аналитика (автогенерация по данным карты)",
        "",
        f"Субъектов РФ: **{total_regions}**. Уникальных УГС: **{len(catalog)}**. "
        "Низкая доступность — нижний квартиль `index` (УГС в зоне daily, ≤50 км по автодорогам) внутри региона.",
        "",
        "### Кластеры низкой доступности",
        "",
    ]
    for r in low:
        ex = ", ".join(f"«{n}»" for n, _ in r["top_missing"][:2])
        lines.append(
            f"- **{r['name']}** — {r['share_low']:.1f}% молодёжи 15–25 в зоне низкой доступности; "
            f"медиана index {r['median']:.0f}. Типичные пробелы по УГС: {ex or '—'}."
        )
    lines += ["", "### Кластеры высокой доступности", ""]
    for r in high:
        lines.append(
            f"- **{r['name']}** — {r['share_low']:.1f}% в зоне низкой доступности; медиана index {r['median']:.0f}."
        )
    lines += ["", "### Наибольшие дефициты по УГС (субъекты)", ""]
    for r in deficit:
        ex = ", ".join(f"«{n}» ({cnt} рег.)" for n, cnt in r["top_missing"])
        lines.append(f"- **{r['name']}** — нет {r['ugs_missing']} из {len(catalog)} УГС; примеры: {ex}.")
    lines += ["", "### УГС: массовые и редкие", "", "**Распространённые:**"]
    for c, n in common:
        lines.append(f"- {catalog[c]} — {n}/{total_regions} субъектов ({100 * n / total_regions:.0f}%)")
    lines += ["", "**Редкие:**"]
    for c, n in rare:
        lines.append(f"- {catalog[c]} — {n}/{total_regions} субъектов ({100 * n / total_regions:.0f}%)")
    lines.append("")
    return "\n".join(lines)


def main():
    colleges = load_colleges()
    colleges = enrich_colleges(colleges)
    (DATA / "colleges.json").write_text(
        json.dumps(colleges, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("colleges.json:", len(colleges), "записей, поля мониторинга добавлены")

    ugs_rows = json.loads((DATA / "ugs.json").read_text(encoding="utf-8"))
    geo = json.loads((DATA / "municipalities.geojson").read_text(encoding="utf-8"))
    geo, n_ugs, n_idx = update_muni_index(geo, ugs_rows)
    print("МО с изменением ugs_count:", n_ugs, "; index:", n_idx)
    write_json(DATA / "ugs.json", ugs_rows, indent=2)
    write_json(DATA / "municipalities.geojson", geo)
    catalog = build_ugs_catalog(colleges, ugs_rows, geo)
    (DATA / "ugs_catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("ugs_catalog.json:", len(catalog), "УГС")

    insights = build_readme_insights(geo, ugs_rows)
    (ROOT / "_readme_insights_snippet.md").write_text(insights, encoding="utf-8")
    print("сниппет аналитики:", ROOT / "_readme_insights_snippet.md")


if __name__ == "__main__":
    main()
