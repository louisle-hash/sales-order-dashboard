"""Builds web/src/lib/i18n-en.json (Vietnamese -> English UI strings) from the old app's code in legacy/app.pretty.js.
The old app wrote every label as `vi ? "…" : "…"`, te("…","…"), pt(…) or {vi:"…", en:"…"}; this collects those pairs.
Template literals become patterns: ${…} placeholders are matched in order. Run: python3 web/scripts/build-i18n.py"""
import json, re, pathlib
root = pathlib.Path(__file__).resolve().parents[2]
s = (root / "legacy/app.pretty.js").read_text()
Q = r'"((?:[^"\\\n]|\\.)*)"'
exact = {}
def add(a, b):
    try: a, b = json.loads(f'"{a}"'), json.loads(f'"{b}"')
    except ValueError: return
    if a.strip() and a != b and re.search(r"[À-ỹ]", a): exact.setdefault(a, b)
for m in re.finditer(r'\?\s*' + Q + r'\s*:\s*' + Q, s): add(m.group(1), m.group(2))
for m in re.finditer(r'te\(\s*' + Q + r'\s*,\s*' + Q, s): add(m.group(1), m.group(2))
for m in re.finditer(r'pt\(\s*' + Q + r'\s*,\s*' + Q + r'\s*,\s*' + Q + r'\s*,\s*' + Q, s): add(m.group(1), m.group(2)); add(m.group(3), m.group(4))
for m in re.finditer(r'vi:\s*' + Q + r'\s*,\s*en:\s*' + Q, s): add(m.group(1), m.group(2))
# Locale pairs without Vietnamese accents that the filter above drops (checked by hand).
for a, b in {"vd: jm": "e.g. jm", "Forecast Sale 2026–2027": "Sales Forecast 2026–2027", "ACTUAL QTY 2026": "2026 ACTUAL QTY", "BOM MRP": "MRP BOM", "Theo Part Number": "By Part Number",
             "GROSS DEMAND THEO PART NUMBER": "GROSS DEMAND BY PART NUMBER", "Status ID 10, 20, 40": "Status IDs 10, 20, 40", "PO VALUE THEO CF-PART GROUP": "PO VALUE BY CF-PART GROUP",
             "Gom theo Part Number + UOM": "By Part Number + UOM", "Ra Forecast Part": "Calculate Part forecast", "Logo American Star": "American Star logo", "In": "Print",
             "Doanh thu Foam": "Foam revenue", "doanh thu": "of revenue", "Doanh thu": "Revenue", "Cao": "High", "Forecast theo Part Number": "Forecast by Part Number",
             "Kho": "Warehouse", "NCC": "Supplier", "Ongoing": "Ongoing orders", "Part Active": "active parts",
             "Mới phát triển": "Newly developed", "Đang tăng trưởng": "Growing", "Đang suy giảm": "Declining", "Ổn định": "Stable", "Khai tử": "Discontinued"}.items():
    exact.setdefault(a, b)
PH = re.compile(r'\$\{((?:[^{}]|\{[^{}]*\})*)\}')
patterns = []
for m in re.finditer(r'\?\s*`((?:[^`\\]|\\.)*)`\s*:\s*`((?:[^`\\]|\\.)*)`', s):
    vi, en = m.group(1), m.group(2)
    if not re.search(r"[À-ỹ]", vi): continue
    a, b = PH.findall(vi), PH.findall(en)
    if len(a) != len(b) or not a: continue
    parts = PH.split(vi)[::2]
    if not any(p.strip() for p in parts): continue
    rx = "^" + "(.+?)".join(re.escape(p) for p in parts) + "$"
    i = iter(range(1, len(a) + 1))
    out = PH.sub(lambda _: "$" + str(next(i)), en)
    patterns.append([rx, out])
# Pairs read off the old app's rendered screens (same screen in VI and EN, text matched by position; figures and names
# turned into placeholders), web/scripts/i18n-harvest.json. They show what the old app really displayed, so they win.
h = json.loads((root / "web/scripts/i18n-harvest.json").read_text())
exact.update(h["exact"])
patterns += [p for p in h["patterns"] if p not in patterns]
# English for the supply-planning screens (web/src/screens/plan, written for this app; translated by hand). Old-app wording wins.
pl = json.loads((root / "web/scripts/i18n-plan.json").read_text())
for k, v in pl["exact"].items(): exact.setdefault(k, v)
lit = lambda rx: len(re.sub(r"\(\.\+\?\)|[\\^$]", "", rx))
spec = [p for p in pl["patterns"] if lit(p[0]) >= 12]  # long plan sentences go first; short generic ones ("{} dòng") last
patterns = spec + [p for p in patterns if p not in spec] + [p for p in pl["patterns"] if p not in spec and p not in patterns]
(root / "web/src/lib/i18n-en.json").write_text(json.dumps({"exact": exact, "patterns": patterns}, ensure_ascii=False, indent=0))
print(len(exact), "strings,", len(patterns), "patterns")
