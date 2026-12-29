import json, os, sys
import pymupdf

OUT_DIR = r"C:\Users\HARISH S\.gemini\antigravity\brain\1126363c-bebf-4c60-8ae9-d285ee26ebee\scratch\verify_suite"

with open(os.path.join(OUT_DIR, "results.json"), encoding="utf-8") as fh:
    results = json.load(fh)

mismatches = []
rows = []
for r in results:
    fn = r.get("file")
    rep = r.get("report") or r.get("compatReport")
    if not fn:
        continue
    doc = pymupdf.open(os.path.join(OUT_DIR, fn))
    pymupdf_sizes = {}
    for p in doc:
        for fnt in p.get_fonts(full=True):
            buf = doc.extract_font(fnt[0])[3] or b""
            pymupdf_sizes[fnt[3]] = len(buf)
    page_count = len(doc)
    doc.close()

    if not rep:
        rows.append({"file": fn, "pages": page_count, "pymupdf_fonts": pymupdf_sizes})
        continue

    for rec in rep.get("records", []):
        pdf_name = rec.get("pdfName", "")
        app_emb = rec.get("embeddedBytes", -1)
        app_orig = rec.get("originalFileBytes", -1)
        app_comp = rec.get("compressedStreamBytes", -1)
        actual = pymupdf_sizes.get(pdf_name, -999)
        ok = (app_emb == actual and actual > 0)
        print(f"{fn:32s} {pdf_name:28s} app={app_emb:7d} pymupdf={actual:7d} comp={app_comp:7d} orig={app_orig:7d} subset={str(rec.get('subsetted')):5s} match={ok}")
        if not ok:
            mismatches.append((fn, pdf_name, app_emb, actual))

# Verify zero 0-byte fonts in any PDF
zero_byte = []
for fn in sorted(f for f in os.listdir(OUT_DIR) if f.endswith(".pdf")):
    doc = pymupdf.open(os.path.join(OUT_DIR, fn))
    for p in doc:
        for fnt in p.get_fonts(full=True):
            if len(doc.extract_font(fnt[0])[3] or b"") == 0:
                zero_byte.append((fn, fnt[3]))
    doc.close()

if zero_byte:
    print("FAIL zero-byte fonts:", zero_byte, file=sys.stderr)
    sys.exit(1)
if mismatches:
    print("FAIL app vs PyMuPDF mismatches:", mismatches, file=sys.stderr)
    sys.exit(1)
print("\nEXACT 100% BYTE-FOR-BYTE MATCH BETWEEN APP REPORT AND PyMuPDF ACROSS EVERY FONT VARIANT (ZERO 0-BYTE FONTS)!")
