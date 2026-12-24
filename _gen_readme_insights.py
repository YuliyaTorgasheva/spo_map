"""One-off: regional accessibility insights for readme.md"""
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).parent
geo = json.loads((ROOT / "data/municipalities.geojson").read_text(encoding="utf-8"))
ugs = json.loads((ROOT / "data/ugs.json").read_text(encoding="utf-8"))
neighbors = json.loads((ROOT / "data/territory_neighbors.json").read_text(encoding="utf-8"))


def muni_index(p):
    return float(p.get("index") or p.get("unique_profiles_daily") or p.get("unique_profiles_0_50") or 0)


def muni_pop(p):
    v = p.get("population_15_25")
    try:
        v = float(v)
        return v if v > 0 else 0
    except (TypeError, ValueError):
        return 0


catalog = {}
for u in ugs:
    code = u.get("ugs_code")
    if not code:
        continue
    if code not in catalog:
        catalog[code] = u.get("ugs_name") or code

tid_region = {}
for f in geo["features"]:
    tid_region[str(f["properties"]["territory_id"])] = f["properties"].get("region_name", "—")

region_ugs = defaultdict(set)
for u in ugs:
    if not u.get("org_id") or not u.get("ugs_code"):
        continue
    r = tid_region.get(str(u["territory_id"]))
    if r:
        region_ugs[r].add(u["ugs_code"])

ugs_region_count = defaultdict(int)
for codes in region_ugs.values():
    for c in codes:
        ugs_region_count[c] += 1

by_region = defaultdict(lambda: {"munis": [], "pop": 0, "popw": []})
all_indices = []
for f in geo["features"]:
    p = f["properties"]
    r = p.get("region_name", "—")
    pop = muni_pop(p)
    idx = muni_index(p)
    by_region[r]["munis"].append(p)
    by_region[r]["pop"] += pop
    if pop > 0:
        by_region[r]["popw"].append((pop, idx))
    all_indices.append(idx)

all_indices.sort()
nat_q25 = all_indices[len(all_indices) // 4]
nat_q75 = all_indices[(3 * len(all_indices)) // 4]
total_regions = len(by_region)

regions_out = []
for name, data in by_region.items():
    popw = data["popw"]
    indices = [x[1] for x in popw] or [0]
    s = sorted(indices)
    q25 = s[len(s) // 4]
    pop_low = sum(pop for pop, idx in popw if idx <= q25)
    muni_low = sum(1 for p in data["munis"] if muni_index(p) <= nat_q25)
    muni_high = sum(1 for p in data["munis"] if muni_index(p) >= nat_q75)
    muni_zero = sum(1 for p in data["munis"] if muni_index(p) <= 0)
    offered = region_ugs.get(name, set())
    missing = [(catalog[c], ugs_region_count[c]) for c in catalog if c not in offered]
    missing.sort(key=lambda x: -x[1])
    pop_zero = sum(pop for pop, idx in popw if idx <= 0)
    regions_out.append(
        {
            "name": name,
            "pop": data["pop"],
            "share_low": 100 * pop_low / data["pop"] if data["pop"] else 0,
            "median": s[len(s) // 2],
            "ugs_offered": len(offered),
            "ugs_missing": len(missing),
            "muni_low_pct": 100 * muni_low / len(data["munis"]),
            "muni_high_pct": 100 * muni_high / len(data["munis"]),
            "muni_zero": muni_zero,
            "pop_zero_pct": 100 * pop_zero / data["pop"] if data["pop"] else 0,
            "top_missing": missing[:5],
        }
    )

low_access = sorted(regions_out, key=lambda x: -x["share_low"])[:8]
high_access = sorted(regions_out, key=lambda x: (x["share_low"], -x["median"]))[:8]
ugs_deficit = sorted(regions_out, key=lambda x: -x["ugs_missing"])[:8]
zero_munis = sorted(regions_out, key=lambda x: -x["muni_zero"])[:8]
common_ugs = sorted(ugs_region_count.items(), key=lambda x: -x[1])[:10]
rare_ugs = sorted(ugs_region_count.items(), key=lambda x: x[1])[:10]

out = []
out.append(f"Пороги по стране: нижний квартиль index (daily) = {nat_q25:.0f}, верхний = {nat_q75:.0f}.")
out.append(f"Субъектов РФ в выборке: {total_regions}. Уникальных УГС в каталоге: {len(catalog)}.")
out.append("")
out.append("### Кластеры низкой доступности (территории)")
out.append("Регионы с наибольшей долей молодёжи 15–25 в МО нижнего квартиля index внутри региона:")
for r in low_access:
    out.append(
        f"- **{r['name']}** — {r['share_low']:.1f}% населения 15–25; "
        f"медианный index {r['median']:.0f}; {r['muni_zero']} МО без профилей в зоне daily."
    )
out.append("")
out.append("### Кластеры высокой доступности (территории)")
out.append("Регионы с наименьшей долей населения в зоне низкой доступности и высоким медианным index:")
for r in high_access:
    out.append(
        f"- **{r['name']}** — {r['share_low']:.1f}% в зоне низкой доступности; "
        f"медианный index {r['median']:.0f}; представлено {r['ugs_offered']} УГС."
    )
out.append("")
out.append("### Наибольшие дефициты по УГС (субъекты)")
out.append("Субъекты, где больше всего УГС из национального перечня не представлены колледжами:")
for r in ugs_deficit:
    examples = ", ".join(f"«{n}» ({cnt} рег.)" for n, cnt in r["top_missing"][:3])
    out.append(
        f"- **{r['name']}** — нет {r['ugs_missing']} из {len(catalog)} УГС; "
        f"типичные пробелы: {examples}."
    )
out.append("")
out.append("### УГС: массовые и редкие")
out.append("**Наиболее распространённые** (есть колледжи почти во всех регионах):")
for c, n in common_ugs:
    out.append(f"- {catalog[c]} — {n}/{total_regions} субъектов ({100 * n / total_regions:.0f}%)")
out.append("")
out.append("**Наиболее редкие** (узкая географическая ниша):")
for c, n in rare_ugs:
    out.append(f"- {catalog[c]} — {n}/{total_regions} субъектов ({100 * n / total_regions:.0f}%)")
out.append("")
out.append("### МО без доступных профилей в зоне daily")
for r in zero_munis:
    if r["muni_zero"] == 0:
        continue
    out.append(
        f"- **{r['name']}** — {r['muni_zero']} МО с index=0 "
        f"({r['pop_zero_pct']:.1f}% молодёжи 15–25)."
    )

print("\n".join(out))
