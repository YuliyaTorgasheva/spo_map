# -*- coding: utf-8 -*-
import json
from pathlib import Path

p = Path(r"C:\Users\yuliy\Education_Projects\edu_database\spo_map_project\spo_miccedu_dadata_akkred_sber.ipynb")
out_dir = Path(r"C:\Users\yuliy\Education_Projects\edu_database\spo_map_project\spo_map\_nb_extract")
out_dir.mkdir(exist_ok=True)

nb = json.loads(p.read_text(encoding="utf-8"))

# Write each cell source separately
index_lines = []
for i, c in enumerate(nb["cells"]):
    src = "".join(c.get("source", []))
    ctype = c["cell_type"]
    fname = out_dir / f"cell_{i:03d}_{ctype}.txt"
    fname.write_text(src, encoding="utf-8")
    first = src.strip().splitlines()[0][:150] if src.strip() else "(empty)"
    index_lines.append(f"{i:03d}\t{ctype}\t{len(src)}\t{first}")

(out_dir / "INDEX.txt").write_text("\n".join(index_lines), encoding="utf-8")

# Search keywords across all sources
keywords = [
    "качель",
    "аккредит",
    "мониторинг",
    "choose_oktmo",
    "fallback",
    "handed",
    "oktmo",
    "ugs",
    "neighbor",
    "connections_around",
    "distance_category",
    "colleges.json",
    "geojson",
    "SberIndex",
    "sber",
    "рекод",
    "recode",
    "42",
    "/42",
    "spo_fallback",
    "unmatched",
    "to_json",
    "to_file",
    "to_csv",
    "to_excel",
    "read_csv",
    "read_excel",
    "read_parquet",
]

hits = []
for i, c in enumerate(nb["cells"]):
    src = "".join(c.get("source", []))
    low = src.lower()
    for kw in keywords:
        if kw.lower() in low or kw in src:
            # find line contexts
            for li, line in enumerate(src.splitlines()):
                if kw.lower() in line.lower() or kw in line:
                    hits.append(f"cell {i:03d} L{li+1}: [{kw}] {line.strip()[:200]}")

(out_dir / "KEYWORD_HITS.txt").write_text("\n".join(hits), encoding="utf-8")

# Also dump short outputs (text/plain only, truncated) for important cells
out_summaries = []
for i, c in enumerate(nb["cells"]):
    if c["cell_type"] != "code":
        continue
    parts = []
    for o in c.get("outputs", []):
        if o.get("output_type") == "stream":
            text = "".join(o.get("text", []))
            parts.append(f"STREAM:\n{text[:2000]}")
        elif o.get("output_type") in ("execute_result", "display_data"):
            data = o.get("data", {})
            if "text/plain" in data:
                plain = "".join(data["text/plain"]) if isinstance(data["text/plain"], list) else data["text/plain"]
                parts.append(f"PLAIN:\n{plain[:3000]}")
            # skip huge html
        elif o.get("output_type") == "error":
            parts.append(f"ERROR: {o.get('ename')}: {o.get('evalue')}")
    if parts:
        out_summaries.append(f"===== CELL {i} =====\n" + "\n---\n".join(parts))

(out_dir / "OUTPUTS_SHORT.txt").write_text("\n\n".join(out_summaries), encoding="utf-8")
print("done", len(nb["cells"]), "cells")
print("hits", len(hits))
