# Exact coordinate-level verification for PPTX->PDF, 10-page DOCX->PDF, PDF->PPTX, and PDF->DOCX (floating images).
import json
import os
import sys
import zipfile
import xml.etree.ElementTree as ET
import pymupdf

OUT = os.path.abspath("test-results/layout-audit")
with open(os.path.join(OUT, "manifest.json"), "r", encoding="utf-8") as f:
    manifest = json.load(f)

failures = []
def check(name, ok, detail=""):
    print(f"[{'PASSED' if ok else 'FAILED'}] {name} — {detail}")
    if not ok:
        failures.append((name, detail))

# 1. Verify exact image coordinates & page size on cert_slide.pdf (PPTX -> PDF)
cs = manifest["certSlide"]
doc = pymupdf.open(os.path.join(OUT, cs["pdf"]))
page = doc[0]
rect = page.rect
check("cert_slide: page size (<=0.5pt)", abs(rect.width - cs["widthPt"]) <= 0.5 and abs(rect.height - cs["heightPt"]) <= 0.5, f"{rect.width:.2f}x{rect.height:.2f}pt")

img_rects = []
for img in page.get_images(full=True):
    for r in page.get_image_rects(img[0]):
        img_rects.append((r.x0, r.y0, r.width, r.height))

for exp in cs["expectedImages"]:
    matched = None
    best = 9999
    for (x, y, w, h) in img_rects:
        d = max(abs(x - exp["x"]), abs(y - exp["y"]), abs(w - exp["w"]), abs(h - exp["h"]))
        if d < best:
            best = d
            matched = (x, y, w, h)
    check(f"cert_slide: {exp['name']} coords (<=1pt)", best <= 1.0, f"expected=({exp['x']},{exp['y']},{exp['w']},{exp['h']}) actual={matched} maxDelta={best:.2f}pt")
doc.close()

# 2. Verify exact 10-page preservation & per-page element anchoring
tp = manifest["tenPage"]
doc = pymupdf.open(os.path.join(OUT, tp["pdf"]))
check("ten_page: exact page count (10->10)", len(doc) == tp["expectedPages"], f"pages={len(doc)}")
p2_text = doc[1].get_text("text")
p3_text = doc[2].get_text("text")
check("ten_page: table stays on page 2 with leading zeros & negative", "00123" in p2_text and "1,25,000.50" in p2_text and "-42.50" in p2_text, "checked p2")
check("ten_page: paragraph stays on page 3", "987654" in p3_text, "checked p3")
blank = sum(1 for pg in doc if not pg.get_text("text").strip())
check("ten_page: zero blank pages", blank == 0, f"blank={blank}")
doc.close()

# 3. Verify exact <p:pic> coordinates in PDF -> PPTX (<=1pt)
with zipfile.ZipFile(os.path.join(OUT, "positioned.pptx")) as z:
    xml_data = z.read("ppt/slides/slide1.xml")
root = ET.fromstring(xml_data)
ns = {"p": "http://schemas.openxmlformats.org/presentationml/2006/main", "a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
pics = []
for pic in root.findall(".//p:pic", ns):
    off = pic.find(".//a:off", ns)
    ext = pic.find(".//a:ext", ns)
    if off is not None and ext is not None:
        pics.append((
            int(off.attrib["x"]) / 12700,
            int(off.attrib["y"]) / 12700,
            int(ext.attrib["cx"]) / 12700,
            int(ext.attrib["cy"]) / 12700,
        ))
for exp in manifest["positionedImages"]:
    best = 9999
    matched = None
    for (x, y, w, h) in pics:
        d = max(abs(x - exp["x"]), abs(y - exp["y"]), abs(w - exp["w"]), abs(h - exp["h"]))
        if d < best:
            best = d
            matched = (x, y, w, h)
    check(f"pdf_to_pptx: {exp['name']} exact CTM coords (<=1pt)", best <= 1.0, f"expected=({exp['x']},{exp['y']},{exp['w']},{exp['h']}) actual={matched} maxDelta={best:.2f}pt")

# 4. Verify floating <wp:anchor> coordinates in PDF -> DOCX (<=1pt)
with zipfile.ZipFile(os.path.join(OUT, "positioned.docx")) as z:
    doc_xml = z.read("word/document.xml")
droot = ET.fromstring(doc_xml)
wns = {
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
}
anchors = []
for anc in droot.findall(".//wp:anchor", wns):
    posH = anc.find("./wp:positionH/wp:posOffset", wns)
    posV = anc.find("./wp:positionV/wp:posOffset", wns)
    ext = anc.find("./wp:extent", wns)
    if posH is not None and posV is not None and ext is not None:
        anchors.append((
            int(posH.text) / 12700,
            int(posV.text) / 12700,
            int(ext.attrib["cx"]) / 12700,
            int(ext.attrib["cy"]) / 12700,
        ))
for exp in manifest["positionedImages"]:
    best = 9999
    matched = None
    for (x, y, w, h) in anchors:
        d = max(abs(x - exp["x"]), abs(y - exp["y"]), abs(w - exp["w"]), abs(h - exp["h"]))
        if d < best:
            best = d
            matched = (x, y, w, h)
    check(f"pdf_to_docx: {exp['name']} floating anchor coords (<=1pt)", best <= 1.0, f"expected=({exp['x']},{exp['y']},{exp['w']},{exp['h']}) actual={matched} maxDelta={best:.2f}pt")

print(f"\nSTRICT LAYOUT AUDIT SUMMARY: {'ALL PASSED' if not failures else f'{len(failures)} FAILED'}")
sys.exit(0 if not failures else 1)
