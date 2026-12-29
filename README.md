# DOCVIEWER v1.6.0

A fast, privacy-first, **100% offline** document viewer, scanner, OCR engine, converter, and file manager for **Android, iOS, and Web**.

Your documents never leave your device. No account, no cloud sync, no ads, no analytics, and no external servers.

---

## Features

- **Document Viewers**: PDF, DOC/DOCX, XLS/XLSX/CSV, PPT/PPTX, TXT, and images with pinch-to-zoom, bookmarks, reading position memory, and thumbnails.
- **Document Conversions (100% Local)**:
  - Word → PDF, PowerPoint → PDF, Excel → PDF (genuine embedded `/FontFile2` TTF subsets + `/ToUnicode` CMaps — zero unembedded StandardFonts)
  - PDF → Editable Word (`.docx`), PDF → Editable PowerPoint (`.pptx`), PDF → Excel (`.xlsx`, *Tables Only* & *Complete Page Content*), PDF → TXT, PDF → Image (PNG/JPG/WEBP), Image → PDF
  - Batch Convert queue with pause/resume/cancel/retry & ZIP export
- **PDF Editing & Management**: Merge, Split, Manage Pages (reorder/rotate/duplicate/delete/insert blank or image), Compress (Lossless/Balanced/High/Extreme), Add Watermark, Add Page Numbers, Crop PDF, Remove Blank Pages, Extract Images, Annotate, Fill & Sign, Protect & Unlock PDF.
- **Offline Font Engine (`2.2.0-exact-subset-metrics`)**:
  - **38 bundled SIL-OFL / Apache-2.0 static TTF fonts**: `Liberation Serif`, `Liberation Sans`, `Liberation Mono`, `Carlito`, `Caladea`, `Noto Sans`, `Noto Serif`, `Noto Sans Tamil`, `Noto Serif Tamil`, `Noto Sans Devanagari` (Hindi), `Noto Sans Malayalam`, `Noto Sans Telugu`, `Noto Sans Kannada`.
  - **Exact Font Mode** (blocks conversion with actionable dialog if original font is missing or embedding-restricted via `OS/2 fsType`), **Compatible Font Mode**, and **Maximum Layout Fidelity Mode**.
  - **Persistent User Font Import** via IndexedDB (`.ttf`, `.otf`, `.woff2`, `.ttc`) with internal OpenType `name`/`OS/2` table inspection, live preview, duplicate detection, and removal.
  - **Exact subset byte reporting** measured directly from the final generated PDF (matches PyMuPDF `doc.extract_font()` byte-for-byte).
- **Offline HarfBuzz v1.6.4 Complex-Script Shaper**: Bundled `/harfbuzz/harfbuzz.js` + `harfbuzz.wasm` for Indic GSUB/GPOS shaping (`Taml`, `Deva`, `Mlym`, `Telu`, `Knda`).
- **Offline Tesseract SIMD OCR**: Bundled `/ocr/tesseract-core-simd.js` + `.wasm` + `eng.traineddata` & `tam.traineddata` (`100.00%` character accuracy verified on clean 300-DPI English & Tamil samples).
- **Document Scanner**: Camera capture & gallery import with adaptive shadow removal, unsharp-mask sharpening, and B&W enhancement.
- **23 Bundled UI Languages**: English, Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia, Assamese, Urdu, Sindhi, Kashmiri, Sanskrit, Maithili, Dogri, Konkani, Nepali, Bodo, Manipuri, and Santali.

---

## Development & Verification

```bash
npm install
npm run dev          # Local dev server
npm test             # Unit tests
npm run build        # Production build + hashed offline SW precache
npm run test:offline # Headless Chrome offline E2E suite
```

### Android Build

```bash
npm run android:build
```

Output APK is available at [Releases](https://github.com/harishsuresh121-dot/DOCVIEWER/releases/tag/v1.6.0).
