# Independent document verification & visual inspection using PyMuPDF, openpyxl, python-pptx, NumPy, and OpenCV.
import json
import os
import sys
import pymupdf
import openpyxl
from pptx import Presentation
import numpy as np
import cv2

OUT = os.path.abspath("test-results/audit")
manifest_path = os.path.join(OUT, "manifest.json")
with open(manifest_path, "r", encoding="utf-8") as f:
    manifest = json.load(f)

failures = []

def check(name, ok, detail=""):
    tag = "PASSED" if ok else "FAILED"
    print(f"[{tag}] {name} — {detail}")
    if not ok:
        failures.append((name, detail))

# 1. Verify all 6 compatible font mappings
for m in manifest.get("fontMappings", []):
    check(f"Font mapping {m['requested']} -> {m['expected']}", m["ok"], f"actual={m['actual']}")

# 2. Verify Exact Font Mode blocking
emb = manifest.get("exactModeBlocked") or {}
check("Exact Font Mode blocks missing font", bool(emb.get("blocked")), f"code={emb.get('code')} page={emb.get('affectedPage')}")

# 3. Inspect every generated PDF independently with PyMuPDF
def inspect_pdf(key, cfg):
    path = os.path.join(OUT, cfg["pdf"])
    doc = pymupdf.open(path)
    full_text = ""
    all_links = []
    all_sizes = set()
    blank_pages = 0
    embedded_fonts = {}
    unembedded_standard = []

    for pi, page in enumerate(doc):
        txt = page.get_text("text")
        full_text += "\n" + txt
        if not txt.strip() and len(page.get_images()) == 0:
            blank_pages += 1
        for lk in page.get_links():
            if lk.get("uri"):
                all_links.append(lk["uri"])
        d = page.get_text("dict")
        for b in d.get("blocks", []):
            for l in b.get("lines", []):
                for s in l.get("spans", []):
                    all_sizes.add(round(s["size"], 1))
        for font in page.get_fonts(full=True):
            xref, ext, ftype, basefont, name, enc = font[:6]
            raw = doc.extract_font(xref)
            size_bytes = len(raw[3]) if raw and len(raw) >= 4 and raw[3] else 0
            clean = basefont.split("+")[-1]
            if size_bytes > 0:
                embedded_fonts[clean] = size_bytes
            elif ftype in ("Type1",) and clean in ("Helvetica", "Times-Roman", "Courier", "Symbol", "ZapfDingbats"):
                unembedded_standard.append(clean)

        # Render PNG for visual audit evidence
        pix = page.get_pixmap(dpi=110)
        pix.save(os.path.join(OUT, f"{key}_p{pi+1}.png"))

    # Token recall
    expected = cfg.get("expectedTokens", [])
    missing_tokens = [tok for tok in expected if tok not in full_text]
    recall = (len(expected) - len(missing_tokens)) / len(expected) * 100 if expected else 100.0
    check(f"{key}: text recall", len(missing_tokens) == 0, f"{recall:.1f}% ({len(expected)-len(missing_tokens)}/{len(expected)}) missing={missing_tokens}")
    check(f"{key}: zero blank pages", blank_pages == 0, f"pages={len(doc)} blank={blank_pages}")
    check(f"{key}: embedded TTF fonts > 0B", len(embedded_fonts) > 0 and len(unembedded_standard) == 0, f"embedded={embedded_fonts} unembedded_std={unembedded_standard}")

    if "expectedMinPages" in cfg:
        check(f"{key}: page count", len(doc) >= cfg["expectedMinPages"], f"pages={len(doc)} >= {cfg['expectedMinPages']}")
    if "expectedWidthPt" in cfg:
        r = doc[0].rect
        dw = abs(r.width - cfg["expectedWidthPt"])
        dh = abs(r.height - cfg["expectedHeightPt"])
        check(f"{key}: page dimensions", dw <= 2.0 and dh <= 2.0, f"{r.width:.1f}x{r.height:.1f}pt vs {cfg['expectedWidthPt']}x{cfg['expectedHeightPt']}pt")
    if cfg.get("expectedLinks"):
        missing_links = [u for u in cfg["expectedLinks"] if u not in all_links]
        check(f"{key}: clickable hyperlinks", len(missing_links) == 0, f"found={all_links} missing={missing_links}")
    for bad in cfg.get("forbiddenLinks", []):
        has_bad = any(bad.lower() in u.lower() for u in all_links)
        check(f"{key}: blocks unsafe link ({bad})", not has_bad, f"links={all_links}")
    if cfg.get("expectedSizes"):
        missed_sizes = [sz for sz in cfg["expectedSizes"] if not any(abs(s - sz) <= 0.5 for s in all_sizes)]
        check(f"{key}: all 18 font sizes (<=0.5pt delta)", len(missed_sizes) == 0, f"missed={missed_sizes} count={len(all_sizes)}")

    # Check mixed orientation on word_rich.pdf
    if key == "word_rich":
        p1, p2 = doc[0].rect, doc[-1].rect
        check("word_rich: landscape section break", p2.width > p2.height and p1.height > p1.width, f"p1={p1.width:.0f}x{p1.height:.0f} pLast={p2.width:.0f}x{p2.height:.0f}")

    # Verify visual non-blank pixel density on page 1
    img = cv2.imread(os.path.join(OUT, f"{key}_p1.png"), cv2.IMREAD_GRAYSCALE)
    non_white = float(np.sum(img < 245)) / img.size * 100
    check(f"{key}: visual ink density", non_white > 0.2, f"non_white={non_white:.2f}%")

    doc.close()

for k, v in manifest.get("tests", {}).items():
    inspect_pdf(k, v)

# 4. Inspect generated pdf_to_excel.xlsx with openpyxl
wb = openpyxl.load_workbook(os.path.join(OUT, "pdf_to_excel.xlsx"))
ws = wb.active
vals = [[ws.cell(r, c).value for c in range(1, ws.max_column + 1)] for r in range(1, ws.max_row + 1)]
flat = [str(v) for row in vals for v in row if v is not None]
check("pdf_to_excel: leading zero & value preserved", "00123" in flat and any("125000" in x for x in flat), f"rows={vals}")

# 5. Inspect generated pdf_to_pptx.pptx with python-pptx
prs = Presentation(os.path.join(OUT, "pdf_to_pptx.pptx"))
slide = prs.slides[0]
texts = [sh.text_frame.text for sh in slide.shapes if sh.has_text_frame]
pics = [sh for sh in slide.shapes if sh.shape_type == 13]
check("pdf_to_pptx: editable text + independent image", any("Editable Slide Heading" in t for t in texts) and len(pics) >= 1, f"texts={texts} pics={len(pics)}")

print(f"\nINDEPENDENT AUDIT SUMMARY: {'ALL PASSED' if not failures else f'{len(failures)} FAILED'}")
sys.exit(0 if not failures else 1)
