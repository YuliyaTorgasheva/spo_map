"""Расчёт вкладки «Регионы: анализ» и статичные графики для документа.

Запускать после выгрузки 3d (готовые JSON в spo_map/data).
В браузере ничего не пересчитывается — вкладка читает regions_analysis.json.

Пример:
    python regions_analysis.py
    python regions_analysis.py --data-dir data --charts-dir ../working_data/regions_report
"""
from __future__ import annotations

import argparse
import csv
import json
import math
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_DATA = ROOT / "data"
DEFAULT_CHARTS = ROOT.parent / "working_data" / "regions_report"
DEFAULT_CSV = ROOT.parent / "working_data" / "accessibility_by_region.csv"

BLUE = "#0C54A0"
ACCENT = "#0058E5"
WARN = "#AD0043"
GOLD = "#D6A419"
DARK = "#002C71"
LIGHT = "#E6EDF5"
GRAY = "#808080"
GRID = "#DADADA"
BG = "#F5F7FA"
GRADE_COLORS = {"poor": WARN, "mid": GOLD, "good": ACCENT, "excel": BLUE}
QUINTILE_COLORS = [WARN, GOLD, ACCENT, "#3d7ab8", LIGHT]


def has_org(row: dict) -> bool:
    oid = row.get("org_id")
    if oid is None:
        return False
    s = str(oid).strip()
    return s not in ("", "null", "nan", "None")


def muni_index(p: dict) -> float:
    for key in ("index", "unique_profiles_daily", "unique_profiles_0_50"):
        v = p.get(key)
        if v is None or v == "":
            continue
        try:
            return float(v)
        except (TypeError, ValueError):
            continue
    return 0.0


def muni_pop(p: dict) -> float:
    try:
        v = float(p.get("population_15_25") or 0)
    except (TypeError, ValueError):
        return 0.0
    return v if math.isfinite(v) and v > 0 else 0.0


def index_grade(idx: float) -> str:
    if idx < 10:
        return "poor"
    if idx <= 20:
        return "mid"
    if idx <= 30:
        return "good"
    return "excel"


def js_median(sorted_vals: list[float]) -> float:
    """Как в regions.js: sorted[Math.floor(n / 2)]."""
    if not sorted_vals:
        return 0.0
    return sorted_vals[len(sorted_vals) // 2]


def neighbors_daily(entry) -> list[str]:
    if not entry:
        return []
    return [str(x) for x in (entry.get("daily") or entry.get("0-50") or [])]


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def build_analysis(geo: dict, ugs_rows: list, territory_neighbors: dict) -> dict:
    colleges_by_tid: dict[str, set[str]] = defaultdict(set)
    national_ugs: dict[str, str] = {}
    for u in ugs_rows:
        if not has_org(u):
            continue
        code = u.get("ugs_code")
        if not code:
            continue
        colleges_by_tid[str(u.get("territory_id"))].add(code)
        if code not in national_ugs:
            national_ugs[code] = u.get("ugs_name") or code

    tid_to_region: dict[str, str] = {}
    by_region: dict[str, dict] = {}
    mun_rows: list[dict] = []

    for f in geo["features"]:
        p = f["properties"]
        region = p.get("region_name") or "—"
        tid = str(p["territory_id"])
        tid_to_region[tid] = region
        if region not in by_region:
            by_region[region] = {"munis": [], "pop": 0.0, "indices": [], "pop_weights": []}
        pop = muni_pop(p)
        idx = muni_index(p)
        by_region[region]["munis"].append(p)
        by_region[region]["pop"] += pop
        by_region[region]["indices"].append(idx)
        if pop > 0:
            by_region[region]["pop_weights"].append({"pop": pop, "idx": idx})
        mun_rows.append(
            {
                "territory_id": tid,
                "region_name": region,
                "municipal_district_name_short": p.get("municipal_district_name_short"),
                "population_15_25": pop,
                "index": idx,
                "spo_count": p.get("spo_count") or 0,
            }
        )

    region_ugs_offered: dict[str, set[str]] = defaultdict(set)
    for u in ugs_rows:
        if not has_org(u) or not u.get("ugs_code"):
            continue
        region = tid_to_region.get(str(u.get("territory_id")))
        if region:
            region_ugs_offered[region].add(u["ugs_code"])

    ugs_region_count: dict[str, int] = defaultdict(int)
    for codes in region_ugs_offered.values():
        for code in codes:
            ugs_region_count[code] += 1

    total_regions = len(by_region)
    regions = []

    for name, data in by_region.items():
        indices = data["indices"] or [0.0]
        sorted_idx = sorted(indices)
        median_idx = js_median(sorted_idx)
        grade = index_grade(median_idx)

        pop_low = 0.0
        hist_bins: dict[str, float] = {}
        for item in data["pop_weights"]:
            if item["idx"] < 10:
                pop_low += item["pop"]
        for p in data["munis"]:
            idx = muni_index(p)
            bin_start = min(40, int(math.floor(idx / 2.0) * 2))
            key = str(bin_start)
            hist_bins[key] = hist_bins.get(key, 0.0) + 1.0

        offered = region_ugs_offered.get(name, set())
        missing = []
        for code, ugs_name in national_ugs.items():
            if code in offered:
                continue
            n = ugs_region_count.get(code, 0)
            missing.append(
                {
                    "code": code,
                    "name": ugs_name,
                    "nationalRegions": n,
                    "nationalSharePct": (100.0 * n) / total_regions if total_regions else 0.0,
                }
            )
        missing.sort(key=lambda x: -x["nationalRegions"])

        reachable_union: set[str] = set()
        pop_no_daily = 0.0
        mun_low = 0
        for p in data["munis"]:
            tid = str(p["territory_id"])
            reach = set(colleges_by_tid.get(tid, set()))
            for nid in neighbors_daily(territory_neighbors.get(tid)):
                reach.update(colleges_by_tid.get(nid, set()))
            reachable_union.update(reach)
            pop = muni_pop(p)
            idx = muni_index(p)
            if pop > 0 and idx <= 0:
                pop_no_daily += pop
            if idx < 10:
                mun_low += 1

        pop = data["pop"]
        regions.append(
            {
                "name": name,
                "munCount": len(data["munis"]),
                "pop": pop,
                "sharePopLowAccessPct": (100.0 * pop_low) / pop if pop else 0.0,
                "popLowAccess": pop_low,
                "shareMunLowAccessPct": (100.0 * mun_low) / len(data["munis"]) if data["munis"] else 0.0,
                "medianIndex": median_idx,
                "indexGrade": grade,
                "q25Index": median_idx,
                "ugsOffered": len(offered),
                "ugsMissing": len(missing),
                "ugsReachableDaily": len(reachable_union),
                "popNoProfilesDailyPct": (100.0 * pop_no_daily) / pop if pop else 0.0,
                "histBins": hist_bins,
                "missingTop": missing[:20],
                "offeredCodes": sorted(offered),
            }
        )

    regions.sort(key=lambda r: (r["medianIndex"], r["name"]))

    rare_ugs = [
        {
            "code": code,
            "name": national_ugs.get(code, code),
            "n": n,
            "sharePct": (100.0 * n) / total_regions if total_regions else 0.0,
        }
        for code, n in sorted(ugs_region_count.items(), key=lambda kv: kv[1])
    ]

    return {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "nationalUgsCount": len(national_ugs),
        "totalRegions": total_regions,
        "rareUgs": rare_ugs[:8],
        "rareUgsAll": rare_ugs,
        "regions": regions,
        "munis": mun_rows,
        "meta": {
            "index": "уникальные УГС в зоне daily (свой МО + соседи ≤50 км по автодороге)",
            "low_access": "index < 10 (абсолютная шкала: до 10 плохо, 10–20 средне, 20–30 хорошо, выше 30 отлично)",
        },
    }


def setup_matplotlib():
    import matplotlib as mpl
    from matplotlib import font_manager as fm
    from matplotlib import pyplot as plt

    font_dirs = [
        Path(r"C:\Windows\Fonts"),
        Path.home() / "AppData" / "Local" / "Microsoft" / "Windows" / "Fonts",
        ROOT / "assets" / "fonts",
    ]
    for folder in font_dirs:
        if not folder.is_dir():
            continue
        for path in folder.glob("*[Mm]ontserrat*.ttf"):
            try:
                fm.fontManager.addfont(str(path))
            except Exception:
                pass

    families = {f.name for f in fm.fontManager.ttflist}
    if "Montserrat" in families:
        mpl.rcParams["font.family"] = "Montserrat"
    else:
        mpl.rcParams["font.family"] = "sans-serif"
        mpl.rcParams["font.sans-serif"] = ["Segoe UI", "Arial", "DejaVu Sans"]

    mpl.rcParams["axes.unicode_minus"] = False
    mpl.rcParams["axes.titlesize"] = 13
    mpl.rcParams["axes.labelsize"] = 12
    mpl.rcParams["xtick.labelsize"] = 11
    mpl.rcParams["ytick.labelsize"] = 11
    mpl.rcParams["figure.facecolor"] = "white"
    mpl.rcParams["axes.facecolor"] = "white"
    mpl.rcParams["axes.edgecolor"] = GRID
    mpl.rcParams["grid.color"] = GRID
    mpl.rcParams["grid.linewidth"] = 0.6
    mpl.rcParams["axes.titlecolor"] = DARK
    mpl.rcParams["text.color"] = "#333333"
    mpl.rcParams["axes.labelcolor"] = "#333333"
    return plt


def style_ax(ax, ygrid=True):
    ax.set_facecolor("white")
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color(GRID)
    ax.spines["bottom"].set_color(GRID)
    ax.tick_params(colors="#333333")
    if ygrid:
        ax.yaxis.grid(True)
        ax.set_axisbelow(True)
    ax.xaxis.grid(False)


def savefig(fig, path: Path, dpi=180):
    path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(path, dpi=dpi, bbox_inches="tight", facecolor="white")


def quintiles(munis: list[dict]):
    rows = [m for m in munis if m["population_15_25"] > 0]
    if len(rows) < 5:
        return None
    ranked = sorted(range(len(rows)), key=lambda i: (rows[i]["index"], i))
    labels = ["Q1 низкая", "Q2", "Q3", "Q4", "Q5 высокая"]
    pop = {lab: 0.0 for lab in labels}
    n = len(rows)
    for order, i in enumerate(ranked):
        q = min(4, int(order * 5 / n))
        pop[labels[q]] += rows[i]["population_15_25"]
    total = sum(pop.values()) or 1.0
    return {k: 100.0 * v / total for k, v in pop.items()}


def render_charts(analysis: dict, charts_dir: Path) -> None:
    plt = setup_matplotlib()
    regions = analysis["regions"]
    munis = analysis["munis"]
    rare = analysis.get("rareUgsAll") or analysis["rareUgs"]
    charts_dir.mkdir(parents=True, exist_ok=True)

    fig, axes = plt.subplots(2, 2, figsize=(14, 10))
    fig.suptitle("Доступность профилей СПО (автодорога, зона daily ≤50 км)", fontsize=14, fontweight="bold", color=DARK)

    ax = axes[0, 0]
    top = list(reversed(regions[:20]))
    ax.barh(
        [r["name"] for r in top],
        [r["medianIndex"] for r in top],
        color=[GRADE_COLORS.get(r.get("indexGrade") or index_grade(r["medianIndex"]), BLUE) for r in top],
    )
    ax.set_xlabel("Медианный index МО (daily)")
    ax.set_title("20 регионов с самым низким индексом")
    style_ax(ax, ygrid=False)
    ax.xaxis.grid(True)

    ax = axes[0, 1]
    qpop = quintiles(munis)
    if qpop:
        ax.bar(list(qpop.keys()), list(qpop.values()), color=QUINTILE_COLORS)
        ax.set_ylabel("Доля населения 15–25, %")
        ax.set_title("Квинтилы index (daily, автодорога)")
        ax.tick_params(axis="x", rotation=20)
        style_ax(ax)
    else:
        ax.text(0.5, 0.5, "недостаточно данных", ha="center", va="center")
        ax.set_axis_off()

    ax = axes[1, 0]
    sample = regions[:30]
    xs = [r["shareMunLowAccessPct"] for r in sample]
    ys = [r["sharePopLowAccessPct"] for r in sample]
    ax.scatter(xs, ys, s=30, c=BLUE, alpha=0.85, edgecolors="none")
    lim = max(max(xs, default=0), max(ys, default=0), 1) * 1.05
    ax.plot([0, lim], [0, lim], "--", color=GRAY, lw=1)
    ax.set_xlabel("Доля МО с низкой доступностью, %")
    ax.set_ylabel("Доля населения 15–25, %")
    ax.set_title("Концентрация молодёжи vs число МО (топ-30 регионов)")
    style_ax(ax)
    ax.xaxis.grid(True)

    ax = axes[1, 1]
    w = [m for m in munis if m["population_15_25"] > 0]
    ax.hist(
        [m["index"] for m in w],
        bins=30,
        weights=[m["population_15_25"] for m in w],
        color=BLUE,
        edgecolor="white",
    )
    ax.set_xlabel("index — профилей в зоне daily (≤50 км, автодорога)")
    ax.set_ylabel("Население 15–25 (взвеш.)")
    ax.set_title("Распределение доступности по населению")
    style_ax(ax)

    fig.tight_layout()
    savefig(fig, charts_dir / "00_overview.png")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(10, 8))
    top = list(reversed(regions[:20]))
    ax.barh(
        [r["name"] for r in top],
        [r["medianIndex"] for r in top],
        color=[GRADE_COLORS.get(r.get("indexGrade") or index_grade(r["medianIndex"]), BLUE) for r in top],
    )
    ax.set_xlabel("Медианный index МО (daily)")
    ax.set_title("20 регионов с самым низким индексом")
    style_ax(ax, ygrid=False)
    ax.xaxis.grid(True)
    savefig(fig, charts_dir / "01_top20_low_access.png")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(8, 5))
    if qpop:
        ax.bar(list(qpop.keys()), list(qpop.values()), color=QUINTILE_COLORS)
        ax.set_ylabel("Доля населения 15–25, %")
        ax.set_title("Население 15–25 по квинтилям index (daily)")
        ax.tick_params(axis="x", rotation=15)
        style_ax(ax)
    savefig(fig, charts_dir / "02_index_quintiles.png")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(8, 6))
    sample = regions[:30]
    ax.scatter(
        [r["shareMunLowAccessPct"] for r in sample],
        [r["sharePopLowAccessPct"] for r in sample],
        s=36,
        c=BLUE,
        alpha=0.85,
        edgecolors="none",
    )
    lim = max(
        max((r["shareMunLowAccessPct"] for r in sample), default=0),
        max((r["sharePopLowAccessPct"] for r in sample), default=0),
        1,
    ) * 1.05
    ax.plot([0, lim], [0, lim], "--", color=GRAY, lw=1)
    ax.set_xlabel("Доля МО с низкой доступностью, %")
    ax.set_ylabel("Доля населения 15–25, %")
    ax.set_title("Концентрация молодёжи vs доля МО (топ-30 регионов)")
    style_ax(ax)
    ax.xaxis.grid(True)
    savefig(fig, charts_dir / "03_mun_vs_pop_scatter.png")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.hist(
        [m["index"] for m in w],
        bins=30,
        weights=[m["population_15_25"] for m in w],
        color=BLUE,
        edgecolor="white",
    )
    ax.set_xlabel("index — уникальные УГС в зоне daily")
    ax.set_ylabel("Население 15–25")
    ax.set_title("Распределение доступности, взвешенное по молодёжи")
    style_ax(ax)
    savefig(fig, charts_dir / "04_index_hist_weighted.png")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(10, 6))
    rare12 = list(reversed(rare[:12]))
    ax.barh(
        [u["name"] if len(u["name"]) <= 48 else u["name"][:46] + "…" for u in rare12],
        [u["n"] for u in rare12],
        color=GOLD,
    )
    ax.set_xlabel("Число регионов, где УГС есть в колледже")
    ax.set_title("Редкие укрупнённые группы специальностей")
    style_ax(ax, ygrid=False)
    ax.xaxis.grid(True)
    savefig(fig, charts_dir / "05_rare_ugs.png")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(10, 8))
    miss = sorted(regions, key=lambda r: -r["ugsMissing"])[:20]
    miss = list(reversed(miss))
    ax.barh([r["name"] for r in miss], [r["ugsMissing"] for r in miss], color=WARN)
    ax.set_xlabel("Число УГС без колледжа в регионе")
    ax.set_title(f"Пробелы по УГС (из {analysis['nationalUgsCount']} по стране)")
    style_ax(ax, ygrid=False)
    ax.xaxis.grid(True)
    savefig(fig, charts_dir / "06_ugs_missing_top20.png")
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(10, 18))
    all_reg = list(reversed(regions))
    ax.barh([r["name"] for r in all_reg], [r["sharePopLowAccessPct"] for r in all_reg], color=BLUE)
    ax.set_xlabel("Доля населения 15–25 в МО с низкой доступностью, %")
    ax.set_title("Все регионы: молодёжь в зоне низкой доступности СПО")
    style_ax(ax, ygrid=False)
    ax.xaxis.grid(True)
    savefig(fig, charts_dir / "07_ranking_all_regions.png")
    plt.close(fig)


def write_csv(analysis: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fields = [
        "region_name",
        "mun_total",
        "pop_15_25",
        "pop_low_access",
        "share_pop_low_access_pct",
        "share_mun_low_access_pct",
        "median_index",
        "q25_index",
        "ugs_offered",
        "ugs_missing",
        "ugs_reachable_daily",
        "pop_no_profiles_daily_pct",
    ]
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for r in analysis["regions"]:
            w.writerow(
                {
                    "region_name": r["name"],
                    "mun_total": r["munCount"],
                    "pop_15_25": r["pop"],
                    "pop_low_access": r["popLowAccess"],
                    "share_pop_low_access_pct": r["sharePopLowAccessPct"],
                    "share_mun_low_access_pct": r["shareMunLowAccessPct"],
                    "median_index": r["medianIndex"],
                    "q25_index": r["q25Index"],
                    "ugs_offered": r["ugsOffered"],
                    "ugs_missing": r["ugsMissing"],
                    "ugs_reachable_daily": r["ugsReachableDaily"],
                    "pop_no_profiles_daily_pct": r["popNoProfilesDailyPct"],
                }
            )


def tab_payload(analysis: dict) -> dict:
    """То, что читает regions.js — без списка МО."""
    return {
        "generated_at": analysis["generated_at"],
        "nationalUgsCount": analysis["nationalUgsCount"],
        "totalRegions": analysis["totalRegions"],
        "rareUgs": analysis["rareUgs"],
        "regions": [{k: v for k, v in r.items()} for r in analysis["regions"]],
        "meta": analysis["meta"],
    }


def parse_args():
    p = argparse.ArgumentParser(description="Расчёт вкладки «Регионы: анализ» и графиков для документа")
    p.add_argument("--data-dir", type=Path, default=DEFAULT_DATA)
    p.add_argument("--out-json", type=Path, default=None)
    p.add_argument("--charts-dir", type=Path, default=DEFAULT_CHARTS)
    p.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    p.add_argument("--skip-charts", action="store_true")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    data_dir = args.data_dir
    geo_path = data_dir / "municipalities.geojson"
    ugs_path = data_dir / "ugs.json"
    nb_path = data_dir / "territory_neighbors.json"
    for path in (geo_path, ugs_path, nb_path):
        if not path.is_file():
            raise SystemExit(f"Нет файла (сначала выгрузка 3d): {path}")

    print("читаем", geo_path.name, ugs_path.name, nb_path.name)
    geo = load_json(geo_path)
    ugs_rows = load_json(ugs_path)
    neighbors = load_json(nb_path)

    analysis = build_analysis(geo, ugs_rows, neighbors)
    out_json = args.out_json or (data_dir / "regions_analysis.json")
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(
        json.dumps(tab_payload(analysis), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print("JSON вкладки:", out_json)

    if args.csv:
        write_csv(analysis, args.csv)
        print("CSV:", args.csv)

    if not args.skip_charts:
        render_charts(analysis, args.charts_dir)
        print("графики:", args.charts_dir)

    total_pop = sum(r["pop"] for r in analysis["regions"])
    total_low = sum(r["popLowAccess"] for r in analysis["regions"])
    share = (100.0 * total_low / total_pop) if total_pop else 0.0
    print(f"регионов: {analysis['totalRegions']}, УГС: {analysis['nationalUgsCount']}")
    print(f"по стране: {share:.1f}% молодёжи 15–25 в зоне низкой доступности")
    print("топ-5:")
    for r in analysis["regions"][:5]:
        print(f"  {r['name']}: {r['sharePopLowAccessPct']:.1f}%")


if __name__ == "__main__":
    main()
