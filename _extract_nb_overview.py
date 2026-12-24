import json
from pathlib import Path

p = Path(r"C:\Users\yuliy\Education_Projects\edu_database\spo_map_project\spo_miccedu_dadata_akkred_sber.ipynb")
nb = json.loads(p.read_text(encoding="utf-8"))
print("cells:", len(nb["cells"]))
print("nbformat:", nb.get("nbformat"))
for i, c in enumerate(nb["cells"]):
    src = "".join(c.get("source", []))
    first = src.strip().splitlines()[0][:120] if src.strip() else "(empty)"
    n_out = len(c.get("outputs", []))
    out_chars = sum(len(json.dumps(o, ensure_ascii=False)) for o in c.get("outputs", []))
    ctype = c["cell_type"]
    print(f"{i:3d} | {ctype:8s} | src={len(src):6d} | outs={n_out:2d} chars={out_chars:8d} | {first}")
