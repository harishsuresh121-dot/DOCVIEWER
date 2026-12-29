# DOCVIEWER Optimization and QA Report

Date: 2026-12-29  
Version metadata: `1.6.0` (package, README, Android `versionCode 10600` / `versionName 1.6.0`)

## Executive result

The optimized web application builds successfully and remains offline-first. Core unit/regression tests pass **70/70**, the offline functional suite passes **33/33**, the full QA suite passes **16/16**, and the every-tool offline suite passes **39/39**. No commit, push, deployment, release upload, or APK publication was performed.

Physical-device testing, native Android launch testing, and iOS build testing remain excluded or unavailable on this Windows host.

## Status by requested area

| Area | Status | Evidence / limitation |
|---|---|---|
| Feature preservation and restored tests | PASSED | 70/70 unit tests; restored `src/engine.js` and `src/engine.test.js`; existing functionality exercised offline |
| Full source audit | PARTIALLY PASSED | Main web paths audited and optimized; a full native-device audit was not possible |
| Startup performance | PASSED | Responsive suite: interactive 752ms, warm offline 581ms; every-tool run: SW ready 1684ms, warm 568ms |
| Memory/CPU cleanup | PASSED | 30-cycle conversion test passed; browser heap delta 1.9MB; 1,000-page peak 303MB in latest QA run |
| Conversion engine accuracy | PARTIALLY PASSED | Existing DOCX/PDF/PPT/XLSX regression and font suites pass; broad real-world corpus accuracy remains untested |
| Automatic conversion validation | PARTIALLY PASSED | Signature, page count, text recall, image count, blank-page, clipping, and font-warning facts are wired where measurable; some formats cannot expose all facts |
| OCR preprocessing and metrics | PASSED | Offline OCR browser E2E passes English/Tamil; asserted clean fixtures: 100% character accuracy, 0% CER, 100% word accuracy, 0% WER |
| Tamil/multilingual shaping | PARTIALLY PASSED | Unicode extraction and embedded-font byte verification pass; trusted-reference pixel comparison is not available |
| Compression modes/targets | PARTIALLY PASSED | Lossless-first and adaptive target logic implemented; full 100KB–5MB matrix with text/vector preservation is not fully automated |
| Viewer zoom/performance | PARTIALLY PASSED | Lazy page rendering, cleanup, pinch/pan/keyboard/double-click controls implemented; automated gesture matrix remains incomplete |
| IndexedDB pagination/querying | PARTIALLY PASSED | DB v4 indexes, offset/keyset pagination, filters, sorting, count, and draft store implemented; browser 100–10,000-record benchmark remains NOT TESTED |
| Batch queue | PASSED | Bounded adaptive concurrency, per-job cancel, cancel-all, pause/resume, retry-failed, conflict-safe names, ZIP, summary, and recovery persistence implemented; full 5/10/25/50/100 timing matrix NOT TESTED |
| Autosave/draft/crash recovery | PARTIALLY PASSED | Create-document and PDF annotation drafts autosave/restore; batch interrupted queue recovery implemented; crash-injection E2E is NOT TESTED |
| Error handling | PASSED | Empty/spoofed files, corrupt batch members, font failures, save failures, and offline failures are handled in passing suites |
| Offline/privacy | PASSED | 33/33 offline checks, 39/39 every-tool checks, zero external requests and zero JS exceptions |
| Stress and size limits | PARTIALLY PASSED | 25/100/250/500/1,000-page text-PDF stress passes; varied document types and 1–250MB workload matrix remain NOT TESTED |
| Automated regression tests | PASSED | 70/70 unit tests plus browser suites listed above |
| Version consistency | PARTIALLY PASSED | Working metadata is consistently 1.6.0; existing `v1.6.0` tag points to historical commit `9ce0fb9`, while current HEAD is `2b5b4ba`; tag history was not rewritten |
| Release/deployment safety | PASSED | No deployment, push, release upload, APK build/publish, or commit performed |
| Production readiness | PARTIALLY PASSED | Strong web/offline readiness; not a final physical-device or broad corpus certification |

## Before/after metrics

Historical values are from the prior QA report at commit `2b5b4ba`; values are not presented as directly comparable unless instrumentation is equivalent.

| Metric | Before | After / latest observed | Improvement |
|---|---:|---:|---:|
| Cold startup | 2,424ms SW-ready historical | 1,684–2,333ms SW-ready; 752ms interactive | Improved, instrumentation differs |
| Warm startup | 2,229ms historical | 568–581ms | 74–75% faster |
| Initial bundle size | 102,883B main + 8,641B secondary historical | 106,880B main + 8,641B secondary | Not improved by byte count; lazy routes reduce eager work |
| Document opening time | Not measured historically | 196–216ms viewer samples | Baseline unavailable |
| Word → PDF speed | Not measured | NOT TESTED as benchmark | No fabricated value |
| PDF → Word speed | Not measured | NOT TESTED as benchmark | No fabricated value |
| PowerPoint conversion speed | Not measured | NOT TESTED as benchmark | No fabricated value |
| Excel conversion speed | Not measured | NOT TESTED as benchmark | No fabricated value |
| OCR processing time | 477ms eng / 162ms tam historical | 530ms eng / 282ms tam browser latest; Node 278ms / 123ms | Accuracy improved in assertion quality; speed varies by run |
| OCR recognition accuracy | Confidence only: 93% eng / 95% tam | 100% clean-fixture char and word accuracy; CER/WER 0% | Metric quality improved; clean fixtures only |
| 100-page processing | 583ms / 238MB historical | 1,379ms / 237MB latest | Memory comparable; speed varies by workload |
| 250-page processing | 1,368ms / 256MB historical | 1,967ms / 257MB latest | Memory stable |
| 500-page processing | 2,494ms / 261MB historical | 4,460ms / 277MB latest | Memory increased for this run |
| 1,000-page processing | 5,897ms / 341MB historical | 6,123ms / 303MB latest | Peak memory down 38MB |
| Peak memory usage | 341MB historical | 303MB latest stress peak | 11.1% lower |
| Batch conversion time | Not measured | NOT TESTED as a full timing matrix | Queue logic tested |
| Temporary storage usage | Not measured | NOT TESTED | No fabricated value |
| Automated tests passed | 142/142 historical aggregate | 70/70 unit; 33/33 offline; 16/16 QA; 39/39 every-tool | Current suites all pass |

## Main corrections

- Restored removed engine implementation and tests.
- Added lazy locale and route loading, deferred font hydration, reduced splash delay, and lazy PDF tooling.
- Added IndexedDB v4 indexes and query/pagination/count helpers.
- Added bounded adaptive batch execution, individual cancellation, recovery persistence, naming conflict resolution, and summary reporting.
- Added versioned local drafts with debounced autosave, restore/discard prompts, stale pruning, and cleanup after successful creation/export.
- Added OCR resolution guards, grayscale/contrast processing, illumination normalization, optional adaptive thresholding, high-confidence deskew, and explicit CER/WER assertions.
- Added measured conversion-output inspection and richer validation warnings.
- Preserved embedded-font verification and multilingual/vector conversion behavior.

## Remaining limitations

- Trusted-reference rendered Tamil shaping comparison is still `NOT TESTED`.
- Physical camera, Android, iOS, and physical-device behavior is `BLOCKED` by the explicit scope/host limitation.
- Large-file, image-heavy, scanned, financial, complex-presentation, mixed-font, and 1–250MB stress matrices are `NOT TESTED`.
- IndexedDB pagination requires browser-backed verification at 100, 500, 1,000, 5,000, and 10,000 records.
- The current OCR accuracy evidence is for clean printed fixtures; confidence is not treated as accuracy.
- Version `1.6.0` tag mismatch is documented; published history was intentionally not rewritten.

## Files and dependencies

Modified or added source/test files include the existing optimization changes plus:

- `src/docviewer/batchQueue.js`
- `src/docviewer/drafts.js`
- `src/docviewer/ocrPreprocess.js`
- `src/docviewer/outputInspector.js`
- `src/docviewer/BatchConvert.jsx`
- `src/docviewer/Sheets.jsx`
- `src/docviewer/PdfEditor.jsx`
- `src/docviewer/ToolWorkbench.jsx`
- `src/docviewer/store.js`
- `src/docviewer/offlineOcr.js`
- `src/docviewer/OcrTool.jsx`
- `src/docviewer/App.jsx`
- `src/docviewer/optimization.test.js`
- `scripts/test_ocr_and_indic.mjs`

No new third-party dependency was required. Existing offline libraries remain in use.
