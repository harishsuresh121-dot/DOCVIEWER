# DOCVIEWER v1.6.0

A fast, privacy-first, **100% offline** document viewer, scanner, OCR engine, converter, ZIP archive manager, and nested folder organizer for **Android, iOS, and Web**.

Your documents never leave your device. No account, no cloud sync, no ads, no analytics, and no external servers.

> **Direct Android APK Download:** [DOCVIEWER v1.6.0 (`docviewer.apk`)](https://github.com/harishsuresh121-dot/DOCVIEWER/releases/latest/download/docviewer.apk) · [Release Notes](https://github.com/harishsuresh121-dot/DOCVIEWER/releases/latest)

---

## Features

- **Document Viewers (Full-Height + Pinch-to-Zoom + Safe Hyperlinks)**:
  - PDF, DOC/DOCX, XLS/XLSX/CSV (no 300-row limit, sticky headers, merged cells, preserved formatting), PPT/PPTX, TXT, HTML, Images, and **ZIP Archives** (browse nested folders, preview text/images, add files, create folders, rename, delete, extract, save updated copy, path-traversal & 200 MB decompression-bomb guards).
  - Automatic detection & safe handling of embedded and plain-text hyperlinks.
  - Native Android/iOS **"Open With"** file association (`ACTION_VIEW` / `ACTION_SEND` / `CFBundleDocumentTypes`).
  - Converted single files auto-open inside DOCVIEWER by default (`openAfterConvert: true`); Back returns to results.
- **Document Conversions (100% Local & Offline)**:
  - **Word → PDF, PowerPoint → PDF, Excel → PDF**: Genuine vector text with embedded `/FontFile2` TTF subsets + `/ToUnicode` CMaps, section orientation & header/footer preservation, repeating table headers, safe links, and malformed XML 1.0 (`Char value 1`) sanitization.
  - **PDF → Editable Word (`.docx`) & PDF → Editable PowerPoint (`.pptx`)**: Default **Preserve Original Layout** mode (plus independent Editable mode for Word). Decodes `pdfjs-dist` v6 `OPS.constructPath` vectors and CTM-anchored images (`maxDelta 0.00–0.25 pt`), preserving full-page borders (`w:pgBorders`), rounded boxes (`w:pBdr` / `prst="roundRect"`), bold/font metadata, highlight fills, borderless alignment grids vs. bordered data tables, and floating `<wp:anchor>` / `<p:pic>` images.
  - **PDF → Excel (`.xlsx`)**: *Tables Only* and *Complete Page Content* modes preserving leading zeros, numeric types, currency, and table structure.
  - **PDF → TXT, PDF → Image (PNG/JPG/WEBP), Image → PDF, Scan to PDF**.
  - **Real Before/After Conversion Previews**: Live previews for PDF, DOCX, PPTX, XLSX, TXT/CSV/HTML, Images, and ZIP — with technical diagnostics collapsed under **View Conversion Details**.
  - **Batch Convert**: Resilient multi-file queue with pause/resume/cancel/retry & conflict-safe naming.
- **PDF Editing & Management**: Merge, Split, Manage Pages (reorder/rotate/duplicate/delete/insert blank or image), Compress (Lossless/Balanced/High/Extreme), Add Watermark, Add Page Numbers, Crop PDF, Remove Blank Pages, Extract Images, Annotate, Fill & Sign, Protect & Unlock PDF (qpdf WASM).
- **Nested Folder Management**: Create folders & subfolders (English & Tamil Unicode names), color coding, breadcrumbs, cross-level search, move/copy, recursive stats, safe delete with Recycle Bin + Undo, and **Save to folder** directly from conversion tools.
- **Offline Font Engine & HarfBuzz Complex-Script Shaper**:
  - **38 bundled SIL-OFL / Apache-2.0 static TTF fonts** (`Liberation Serif`, `Liberation Sans`, `Liberation Mono`, `Carlito`, `Caladea`, `Noto Sans`, `Noto Serif`, `Noto Sans Tamil`, `Noto Serif Tamil`, `Noto Sans Devanagari`, `Noto Sans Malayalam`, `Noto Sans Telugu`, `Noto Sans Kannada`).
  - **HarfBuzz v1.6.4 WASM** Type0 `CIDFontType2` Identity-H shaping with `/ActualText` + 2-pass `/ToUnicode` CMap (`100.0%` exact PyMuPDF text recall on Tamil, Hindi, Malayalam, Telugu, Kannada & currency symbols).
  - Exact Font Mode, Compatible Font Mode, and Persistent User Font Import (`.ttf`, `.otf`, `.woff2`, `.ttc`).
- **Offline Tesseract SIMD OCR**: Upload images to extract English & Tamil text locally (`/ocr/` bundled WASM + `eng`/`tam` traineddata).
- **UI Languages**: **English** and **தமிழ் (Tamil)** (lazy-loaded offline locale chunk; multilingual *document* rendering & OCR remain fully supported).
- **Privacy & Security**: Zero `INTERNET` permission on Android, zero cloud uploads, zero accounts, zero ads, zero feedback tracking, and zero app lock.

---

## Project Structure

```text
src/docviewer/        React UI, viewers, ZIP/folder tools, conversion & font engines
public/               Bundled offline fonts, HarfBuzz WASM, Tesseract OCR models
android/              Capacitor 9 Android project + native intent/download/link plugins
ios/                  Capacitor 9 iOS project + CFBundleDocumentTypes
scripts/              Automated unit, offline E2E, layout, font & performance verification
```

---

## Development & Verification

```bash
npm install
npm run dev              # Local dev server
npm test                 # Unit & regression tests (83 / 83 passed)
npm run build            # Production build + hashed offline SW precache
npm run test:offline     # Headless Chrome offline E2E suite (33 / 33 passed)
```

Additional verification scripts:
- `node scripts/test_every_tool_offline.mjs` — all 28 tools + viewers offline (`39 / 39 passed`)
- `node scripts/test_folders_browser.mjs` — nested folder E2E (`12 / 12 passed`)
- `node scripts/test_responsive_and_perf.mjs` — startup speed, heap & 8 viewports (`14 / 14 passed`)
- `node scripts/test_new_features_browser.mjs` — EN/TA, Share App, ZIP viewer & real PDFs (`8 / 8 passed`)
- `node scripts/layout_preservation_audit.mjs` + `python scripts/verify_layout_positions.py` (`11 / 11 passed`)
- `node scripts/full_audit_verify.mjs` + `python scripts/independent_compare.py` (`38 / 38 passed`)
- `node scripts/verify_embedded_fonts.mjs` + `python scripts/inspect_embedded_pdfs.py` (`25 / 25 exact byte-for-byte font match`)

---

## Android APK Build

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug --no-daemon
```

The built APK (`docviewer.apk`) is published under [GitHub Releases](https://github.com/harishsuresh121-dot/DOCVIEWER/releases/tag/v1.6.0).
