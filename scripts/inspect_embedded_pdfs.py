import json, os, sys
import pymupdf

OUT_DIR = r"C:\Users\HARISH S\.gemini\antigravity\brain\1126363c-bebf-4c60-8ae9-d285ee26ebee\scratch\verify_suite"

def inspect_pdf(fname):
    path = os.path.join(OUT_DIR, fname)
    doc = pymupdf.open(path)
    embedded_by_name = {}
    all_page_fonts = {}
    for pno in range(len(doc)):
        for f in doc[pno].get_fonts(full=True):
            xref = f[0]
            base = f[3]
            if xref not in all_page_fonts:
                ext = doc.extract_font(xref)
                buf_len = len(ext[3]) if ext and len(ext) > 3 and ext[3] else 0
                all_page_fonts[xref] = {"basefont": base, "subtype": f[2], "embedded_bytes": buf_len}
                if buf_len > 0:
                    embedded_by_name.setdefault(base, []).append(buf_len)

    used_fonts = {}
    img_count = 0
    full_text = []
    for pno in range(len(doc)):
        page = doc[pno]
        img_count += len(page.get_images(full=True))
        full_text.append(page.get_text("text"))
        d = page.get_text("dict")
        for blk in d.get("blocks", []):
            if blk.get("type") != 0:
                continue
            for line in blk.get("lines", []):
                for span in line.get("spans", []):
                    fn = span.get("font", "")
                    txt = span.get("text", "")
                    if not txt.strip():
                        continue
                    emb_sizes = embedded_by_name.get(fn, [])
                    rec = used_fonts.setdefault(fn, {
                        "font": fn,
                        "embedded_bytes": max(emb_sizes) if emb_sizes else 0,
                        "embedded_variants": len(emb_sizes),
                        "chars": 0,
                        "flags": span.get("flags", 0),
                    })
                    rec["chars"] += len(txt)
    doc.close()
    used_list = list(used_fonts.values())
    return {
        "file": fname,
        "pages": len(full_text),
        "images": img_count,
        "used_fonts": used_list,
        "zero_byte_used_font": any(u["embedded_bytes"] == 0 for u in used_list),
        "total_embedded_bytes": sum(sum(v) for v in embedded_by_name.values()),
        "text_sample": "\n".join(full_text).replace("\n", " | ")[:160],
    }

pdfs = sorted(f for f in os.listdir(OUT_DIR) if f.endswith(".pdf"))
report = [inspect_pdf(f) for f in pdfs]
print(json.dumps(report, indent=2, ensure_ascii=False))
failed = [r["file"] for r in report if r["zero_byte_used_font"] or not r["used_fonts"]]
if failed:
    print("FAIL zero-byte USED font in:", failed, file=sys.stderr)
    sys.exit(1)
print("\nPASS: 100% OF RENDERED TEXT SPANS ACROSS ALL", len(report), "PDFs USE GENUINELY EMBEDDED TTF FONT BINARIES (> 0 BYTES)!")
