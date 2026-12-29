---
name: Document fidelity
description: Diagnose DOCVIEWER PDF to DOCX and Word to PDF layout loss, especially positioned paragraphs, scanned pages and mixed page sizes.
---

Inspect `word/document.xml` locally with JSZip. Compare `pgSz`, `pgMar`, `framePr`, page breaks, image relationships and embedded media with the original PDF. Never send documents to a remote converter. Use 20 twips per point and 96 CSS pixels per 72 points.

Check `src/docviewer/pdfRender.js` for PDF export to Word. Keep page artwork as the default when appearance matters. Treat editable reconstruction as approximate: PDF text runs alone do not capture graphics or reading order. For DOCX input, share positioning logic between `ViewerModal.jsx` and `officeConvert.js`.

Verify by rendering the saved output with PDF.js. Compare page counts, dimensions, ink bounds, column positions and pixel differences. Include a page with a colored graphic and a landscape page. Check embedded images in Word and test separate editable samples. Keep sample documents and generated outputs outside the source tree.
