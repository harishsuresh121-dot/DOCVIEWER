# DOCVIEWER

An offline-first document reader and converter built with React, Vite and Capacitor. Android has a native project; the iPhone/iPad project is prepared but still requires dependency installation and Xcode validation. The UI is a dark-first, light-ready dashboard with the orange DOCVIEWER brand; documents, folders and every tool work offline, and only optional feedback delivery uses the internet.

## Android APK

The APK built from the current source is at:

```
DOCVIEWER-1.3.6-redesign-debug.apk
```

It is signed with the Android debug key (sideload-ready): copy it to a phone (Android 8.0 / API 26 or newer), allow “Install unknown apps” for the file manager or browser you use, and tap the APK. On first launch, allow camera access if you use Scan to PDF. It was built with the placeholder `.env` values, so Feedback explains that Supabase is not connected until you add your project URL and anon key and rebuild. `DOCVIEWER-1.3.6-offline.apk` is the earlier offline-only snapshot.

### Rebuild the APK

Requirements: Node.js 22+, **JDK 21** (Temurin 21 is installed at `C:\Users\HARISH S\AppData\Local\Android\jdk21\jdk-21.0.13.1+2`; Capacitor 9 Android plugins compile with the Java 21 toolchain), Android SDK with Platform 37 / Build-Tools 36 (`C:\Users\HARISH S\AppData\Local\Android\Sdk`).

```powershell
$env:JAVA_HOME = "C:\Users\HARISH S\AppData\Local\Android\jdk21\jdk-21.0.13.1+2"
$env:ANDROID_HOME = "C:\Users\HARISH S\AppData\Local\Android\Sdk"
npm run android:build
```

The script runs `vite build`, copies the web bundle into the native project with `cap sync android`, then runs Gradle. The APK output is `android\app\build\outputs\apk\debug\app-debug.apk` — copy it over `DOCVIEWER-1.3.6-redesign-debug.apk` to publish a new build.

Native extras: **Save / Download** and **Share** use `@capacitor/filesystem` + `@capacitor/share` so exported PDFs open the Android share sheet (“Save to Files”, Drive, WhatsApp…). Scan to PDF opens an in-app document scanner: live camera preview, shutter capture, auto edge-crop toggle, front/back camera flip, multi-page thumbnails with remove, and phone camera-app / photo-gallery fallback when the camera is unavailable or access is denied (camera permission is requested on first use).

## Web / PWA

```sh
npm install
npm run dev      # development server
npm run build    # production build
npm run preview  # serve the production build
```

On HTTPS or localhost you can also use the browser’s Install / Add to Home Screen command.

## Supabase feedback setup

Feedback is the only online feature. Everything else — reading, converting, folders, search, settings and previews — stays local and works with no connection.

1. Create a Supabase project.
2. In **SQL Editor**, run [`supabase/feedback.sql`](supabase/feedback.sql). It creates `public.feedback`, enables row level security and allows only `INSERT` from the public key. Clients cannot select, update or delete rows; read messages in the Supabase Dashboard **Table Editor**.
3. Copy `.env.example` to `.env` and fill in the project values:

   ```env
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon-or-publishable-key>
   ```

   Use the public anon/publishable key only. Never put a `service_role` key in the app or in `.env`.
4. Rebuild (`npm run build` for web, `npm run android:build` for Android). Vite inlines these values at build time and adds the exact Supabase origin to the Content Security Policy `connect-src`; restart the dev server after changing `.env`.
5. Send a message from **Settings → Feedback** or the Home footer. While online, the row is inserted immediately. While offline, or if the request fails transiently, the message is queued in `localStorage` under `docviewer-feedback-outbox` and retried on app start, on reconnect, when the app returns to the foreground and every 30 seconds. Each row uses a client-generated UUID primary key, so retries are idempotent.

The row contains only `id`, `kind` (`feedback` or `feature`), `message`, `app_version`, `platform`, `language` and a server-filled `created_at`. No files, contact details or account information are attached. If the placeholder `.env` is still in place, the feedback sheet disables sending and explains that Supabase is not connected; nothing is queued or sent. Queued messages stay on the device until delivered and are removed by clearing app data. Because the anon key is public, the insert endpoint can be spammed; if that becomes a problem, put an Edge Function with rate limiting or a CAPTCHA in front of the table.

## Features

- Onboarding file chooser that explains local storage; importing is optional.
- Home screen with dismissible default-reader banner, file categories (All, PDF, Word, Excel, PPT, TXT, Directories, Favorites), **Create & Convert** tools and **Edit & Manage** tools.
- Settings screen with general/display/help sections, six selectable logo images (DOCVIEWER classic is the default), theme switcher (Dark / Light / System), keep-screen-on, scan crop setting, and version/developer details.
- File import (PDF, DOC/DOCX, XLS/XLSX/CSV, PPT/PPTX, TXT/MD/HTML/RTF/images), search, category filtering, favorites and recycle bin (restore / delete permanently / empty).
- Working tools (all on-device; Scan to PDF has its own full-screen scanner and the rest use the unified tool workbench): **Image to PDF** (page size, margins, reorder, rotate), **Scan to PDF** (in-app camera scanner with auto-crop, flip, multi-page review and gallery/camera-app fallback → saved as `Scan dd-mm-yyyy.pdf`), **Create PDF**, **Create text file**, **PDF to Word** (appearance-preserving page images), **Word to PDF** (`.docx` layout/table/image rendering), **PPT to PDF** (`.pptx` slide rendering), **PDF to Image** (PNG export / ZIP), **Merge PDF** (multi-file reorder), **Split PDF** (custom ranges, per-page, fixed count), **Manage pages** (reorder, rotate, delete), **Compress PDF** (lossless via qpdf or raster), **Protect / Unlock PDF** (AES-256 via qpdf), **Annotate / Fill & Sign** (highlight, draw/sign, place text, replace visible text), **File rename**, and **Recycle bin**.
- PDF reader: password prompt, 50–300% zoom, reset, page jump, previous/next and share. Export pages as PNG or JPG, individually or in a ZIP. Manage pages can insert blank pages and images. The editor supports underline and strikethrough.
- Browse folders, move files, rename and delete folders without deleting their files. Sort by modification date, name, size, date added or last opened. The library contains imported and generated files, not an automatic index of the phone.
- Preview styled DOCX pages, PPTX slides, spreadsheet tabs (first 300 nonempty rows per sheet), sanitized HTML, text and images.
- Documents are stored locally in IndexedDB (inside the app’s private WebView storage on Android). They are never uploaded and no account is needed. The Manrope font is bundled, so document work works fully offline. Feedback is optional and is the only feature that uses the internet.

## Offline operation and feedback

The app has no login, ads, analytics, paid API or subscription. Documents, folders and settings remain in IndexedDB and localStorage, and all readers, converters, scanners, editors and file tools run on the device. The only runtime network feature is optional feedback, which is sent to the developer’s Supabase project through its REST endpoint. Offline feedback waits in a local outbox and is sent when a connection returns; it is no longer saved as a text file in the library. The previous fake rating control has been removed.

Android keeps the INTERNET permission solely for feedback delivery, disables backup, and excludes cloud backup/device transfer. The iOS project excludes Library and Documents from backup at launch and includes camera/photo usage descriptions and a privacy manifest. The production Content Security Policy restricts resource loading to bundled/local resources plus, only when configured, the exact Supabase project origin used for feedback. Imported HTML is rendered in a sandboxed frame. Explicit user-directed export/share can hand files to other apps; the chosen destination controls any subsequent transfer.

Native packages bundle every tool, font, PDF worker, CMap and decoder, including tools not previously opened. Apart from the feedback endpoint, there is no runtime server. The optional browser/PWA build requires an initial installation from a local static preview; its service worker precaches the entire build for offline operation. Build-time dependency downloads are separate from runtime requirements.

## iPhone and iPad

`ios/App/App.xcodeproj` was created from the installed Capacitor 9.2 template. It targets both iPhone and iPad, supports portrait/landscape, and uses the same offline UI and local storage. It is **not yet a verified iOS build**: this Windows environment cannot run Xcode, and downloading `@capacitor/ios@9.2.0` returned HTTP 403 from the npm registry.

On a Mac with the matching Xcode toolchain:

```sh
npm run ios:setup  # installs the matching runtime, builds assets and syncs native plugins
npm run ios:open
```

Select a signing team in Xcode, build for iPhone and iPad, and verify a first launch in airplane mode, camera capture, file import/export, persistence, rotation and backup exclusions. No cloud build service is required. See [Capacitor environment requirements](https://capacitorjs.com/docs/getting-started/environment-setup).

## Languages and free access

No ads, subscriptions, premium screens or payment buttons. All features are free.

The interface includes English and all 22 scheduled Indian languages: Hindi, Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia, Assamese, Urdu, Sindhi, Kashmiri, Sanskrit, Maithili, Dogri, Konkani, Nepali, Bodo, Manipuri and Santali. Choose Settings → Language. The choice persists, and Urdu, Sindhi and Arabic-script Kashmiri use right-to-left layouts. Manipuri uses Meetei Mayek; Santali uses Ol Chiki. Catalogs are bundled for offline use. Translations are machine-assisted and still need native-speaker review. The changed offline/privacy/onboarding labels currently use English in every catalog so no language retains the old email-delivery or all-files-access claims; these labels need translation review.

## Limits

- PDF → Word defaults to a high-resolution, full-page image in `.docx` to preserve visual layout; text in that mode is not editable. An editable-text mode is also available and may change layout.
- Word → PDF and PPT → PDF render modern Office documents on-device. Missing fonts, fields, automatic page breaks and complex layouts can differ. Legacy `.doc` and `.ppt` readers and converters extract text only. Create PDF and legacy text conversion use built-in fonts without Indic shaping.
- PDF marks are image overlays. Original selectable text and form fields remain. Replace covers text visually with white paint and is **not secure redaction**.
- OCR is not included; Scan to PDF converts captured camera frames or picked photos into PDF page images. Auto-crop trims the background around the page using edge colour/bounding-box detection (up to 1600 px JPEG); it does not do perspective correction/dewarping or text recognition. Camera access needs HTTPS or localhost on the web, and the granted Android camera permission in the APK.
- Clearing DOCVIEWER’s app data (or browser site data on the web) removes the files stored inside it. Download anything you need to keep first.
- The old DocOffice workspace files are still present in the repository but are not reachable from the DOCVIEWER entry.

## Verification (26 December 2026): full functional + responsive audit

- `npm test`: **42/42 passed**.
- Clean-profile headless-Chrome end-to-end audits against the final production bundle (`dist`, `index-DStHjGGL.js` / `index-BaJHZFyZ.css`), all with **zero runtime errors** (reports and screenshots are in the temporary audit workspace, not committed):
  - Core library, folders, create/import/rename/copy/move/share/delete/recycle flows: **47/47**.
  - PDF, Office, text and image viewer flows: **17/17**.
  - Offline tools and workbench flows: **20/20**.
  - Settings, appearance, storage, app lock, language and sheets: **23/23**.
  - Responsive and touch-target audit at **360×800, 390×844, 768×1024 and 1024×768**: **48/48** — no horizontal overflow, bottom navigation fits and stays active, sheets/workbench/scanner/viewer stay inside the viewport, labels are not clipped, and every checked control is at least 44px tall/wide. Covers Home, the Create sheet, Recent list and grid views, Tools, the Merge PDF workbench, the scanner camera-unavailable fallback, the PDF viewer, Settings, Storage Usage and 13 Settings/Info sheets.
- Audit fixes included in this build: raised the remaining below-minimum touch targets to at least 44px (scanner close/fallback/gallery buttons, workbench close, per-file reorder/remove buttons and result downloads, Home row actions and "See all", Recent search buttons/view toggle/filter chips/sort selector/import button, toast actions and file-menu items); removed duplicate tool cards from Tools search results and hid shortcut sections while searching; mapped the `ppt` category label to "PowerPoint". Tools "Frequently used" stays hidden when there is no real usage history.
- `npm run test:offline` against the final placeholder bundle: **35/35 checks passed**, zero external requests, zero JavaScript exceptions (`test-results/offline/report.json`).
- Android debug APK rebuilt from the final bundle: `DOCVIEWER-1.3.6-redesign-debug.apk` (**14,712,133 bytes**), SHA-256 `A0CAFDF33D313A25C7A61B886C5A22A2E76ACAE5C0929513B4F3D2536A44604A`. `apksigner verify` exits 0 and verifies the v2 signature with the Android Debug certificate (SHA-256 `b9e378f6847efad567c50abf7d182c4b57b2e26e4b97cbefb0e105dd7d529769`).
  - `aapt dump badging`: package `com.docviewer.app`, version `1.3.6` / `10306`, label `DOCVIEWER`; permissions `android.permission.INTERNET`, `android.permission.CAMERA`, `com.docviewer.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. The manifest keeps `allowBackup="false"` and backup/data-extraction exclusion rules.
  - The APK embeds `index-DStHjGGL.js` and `index-BaJHZFyZ.css` (the same files as `dist`); its `index.html` CSP contains no Supabase origin. Until real values replace the `.env` placeholders and the APK is rebuilt, Feedback intentionally shows the "not connected yet" notice.
- Not yet verified: delivery to a real Supabase project (run `supabase/feedback.sql`, add the real project URL and anon/publishable key, rebuild) and feedback submission from Android WebView on a physical phone. No Android device or emulator is attached, so physical-device camera scanning, native share/save sheets, default-reader banner, real Wake Lock, airplane-mode launch and biometric enrollment still need device testing. iOS is not synced or built (no macOS/Xcode in this environment).

## Historical verification (25 December 2026; superseded by the 26 December audit)

- `npm test`: **42/42 passed** — 27 existing catalog/conversion checks plus 15 new feedback checks covering placeholder rejection, endpoint origin, length limits, outbox queue/flush, retryable and permanent errors, 409 idempotency, and metadata clamping.
- Production build with the placeholder `.env` succeeded. `dist/index.html` CSP has `connect-src 'self' blob:` only (no Supabase origin), and the feedback sheet disables Send with the “not connected yet” setup notice.
- End-to-end browser test against a local mock Supabase REST endpoint (temporary build with test URL/key; report in the temp workspace, not committed): **40/40 checks passed**.
  - Online feedback inserted once via `POST /rest/v1/feedback` with `apikey`, `Authorization: Bearer <anon key>`, `Content-Type: application/json`, and `Prefer: return=minimal`; row contained only `id` (UUID), `kind`, `message`, `app_version`, `platform`, `language`.
  - Offline feedback queued in `localStorage['docviewer-feedback-outbox']`, made no request, survived a reload offline, and was sent automatically once connectivity returned (Chromium fired the `online` event by itself); the outbox was then cleared and a toast confirmed delivery.
  - A simulated `503` queued the message, and the startup flush delivered it on the next online launch. Repeated `online` events did not duplicate rows. Navigating Home/Recent/Tools/Settings made no network requests, and no feedback was written as a library file. The only console error was the simulated `503`.
- `npm run test:offline` against the final placeholder production bundle: **35/35 checks passed**, zero external requests, zero JavaScript exceptions (`test-results/offline/report.json`). Covers precached lazy tools/PDF assets, offline reload, unconfigured feedback sheet with disabled Send and no local note, offline PDF creation and first-use conversion tools, DOCX/PPTX/XLSX/HTML previews, and layout checks at 360×800, 390×844, 768×1024 and 1024×768.
- Android debug APK rebuilt with the final bundle: `DOCVIEWER-1.3.6-redesign-debug.apk` (**15,397,754 bytes**), SHA-256 `84CD172B80C9F466A3105EDEE92A7E50D5AB73AA3BDFAE8F8B2A1D149619C0D1`. `apksigner` verified the Android debug certificate (`exit 0`).
  - `aapt dump permissions`: `android.permission.INTERNET`, `android.permission.CAMERA`, `com.docviewer.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. INTERNET is used only for Supabase feedback. Merged manifest keeps `allowBackup="false"`, `fullBackupContent="false"` and `dataExtractionRules`.
  - APK embeds `index-CvhPZvnN.js` (same as `dist`), which references the feedback outbox and placeholder config but no test endpoint, and the APK `index.html` CSP contains no Supabase origin. Until real values replace the `.env` placeholders and the APK is rebuilt, Feedback will show the setup notice.
- Not yet verified: delivery to a real Supabase project (user must run `supabase/feedback.sql` and supply real URL/key), and feedback submission from the Android WebView on a physical device. Physical-device camera, share sheet and airplane-mode launch still need device testing.

## Historical offline-only verification (24 December 2026; superseded by the Supabase feedback build)

- Production bundle built successfully; unit/catalog checks: 27/27 passed.
- Offline browser regression: 31/31 passed with zero external requests and zero JavaScript exceptions, against the web assets extracted from the offline-only APK. This included lossless WebAssembly compression, first-use Office/PDF conversions, previews, local-note persistence, and four phone/tablet sizes.
- Android debug APK 1.3.6 / 10306 was built offline; APK v2 signature verified. That snapshot's permissions were camera and the internal receiver permission only; INTERNET was absent. The then-current build wrote feedback as a local note.
- APK: `DOCVIEWER-1.3.6-offline.apk` (14,199,838 bytes). SHA-256: `2B46D680AA78E437BF23C8E9BA36293801442C5B612970C3CA55828C06A1E407`.
- `npm run test:offline` runs a separate headless Chrome profile against the production bundle, disables networking after installation, and writes results to `test-results/offline/report.json`.
- Android physical-device camera, share sheet and airplane-mode launch still require testing. iOS dependency installation and device compilation remain blocked as described above. The older 342-check result below is historical and is not a result for this version.

## Historical build verification (17 December 2026; predates offline changes)

- Browser regression: 342/342 checks passed, with zero page/console errors, including Scan to PDF, folders and sorting, PDF page management, PDF reader controls, DOCX/PPTX previews, legacy Office conversion, spreadsheet tabs/row limits, feedback submission handling, all 23 language selections and reload persistence, and mobile layout checks.
- PPT → PDF was additionally exercised through the real upload/save flow against 15 real-architecture and synthetic `.pptx` decks (themes, slide masters/layouts, tables, charts, background images, SmartArt, non-Latin text).
- Catalog validation: 24/24 checks passed (23 complete catalogs with preserved placeholders; English fallback used for any new workbench labels in Konkani, Manipuri, and Santali).
- Android debug APK built successfully (`DOCVIEWER-1.3.5.apk`, 13,937,313 bytes); package/version (`com.docviewer.app`, `1.3.5` / `10305`), app label `DOCVIEWER`, bundled web assets and APK v2 debug signature verified.
- APK SHA-256: `F9300BA958CDD525D8BB6BAF6CC7CBB77FCDE8EF0FBD86747CB8B55EEC6C2729`.
- Physical-device installation/runtime testing remains unverified; the available BlueStacks instance shuts down before ADB connects. In-app camera capture was verified in headless Chrome with a synthetic media stream, not on a physical camera.
