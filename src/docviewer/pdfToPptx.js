// Pure-JS local PDF-to-PPTX generator using JSZip + Open XML (100% offline).
// Emits genuine editable .pptx slides with exact PDF dimensions (1 pt = 12700 EMUs):
// - Real editable <p:graphicFrame><a:tbl> PowerPoint tables (never pipe-separated text)
// - Embedded original PDF images as independent <p:pic> objects in ppt/media/
// - Positioned editable <p:sp> text boxes preserving font family, size, bold, italic, color & alignment
// - Zero full-slide screenshots.

import JSZip from 'jszip';
import { analyzePdfPage } from './pdfToDocx.js';

const ptToEmu = (pt) => Math.max(0, Math.round((Number(pt) || 0) * 12700));
const escapeXml = (str = '') => String(str)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

function runPropsXml(run, defaultSize = 11, forceBold = false) {
  const sizePt = Math.max(6, Math.min(72, Number(run?.size) || defaultSize));
  const sz = Math.round(sizePt * 100);
  const bold = forceBold || run?.bold ? ' b="1"' : '';
  const italic = run?.italic ? ' i="1"' : '';
  const color = run?.color
    ? `<a:solidFill><a:srgbClr val="${escapeXml(String(run.color).replace(/^#/, ''))}"/></a:solidFill>`
    : '<a:solidFill><a:srgbClr val="111827"/></a:solidFill>';
  const fontName = run?.font ? escapeXml(run.font) : '';
  const typeface = fontName
    ? `<a:latin typeface="${fontName}"/><a:ea typeface="${fontName}"/><a:cs typeface="${fontName}"/>`
    : '';
  return `<a:rPr lang="en-US" sz="${sz}"${bold}${italic}>${color}${typeface}</a:rPr>`;
}

function buildTextBoxXml(id, name, x, y, cx, cy, runs, align = 'left', defaultSize = 12, forceBold = false) {
  const algn = align === 'center' ? 'ctr' : align === 'right' ? 'r' : 'l';
  const rXml = (runs || [])
    .filter((r) => r && String(r.text || '').length > 0)
    .map((r) => `<a:r>${runPropsXml(r, defaultSize, forceBold)}<a:t>${escapeXml(r.text)}</a:t></a:r>`)
    .join('');
  if (!rXml) return '';
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="${ptToEmu(x)}" y="${ptToEmu(y)}"/><a:ext cx="${ptToEmu(cx)}" cy="${ptToEmu(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
    <p:txBody><a:bodyPr wrap="square" lIns="38100" tIns="19050" rIns="38100" bIns="19050"/><a:lstStyle/><a:p><a:pPr algn="${algn}"/>${rXml}</a:p></p:txBody>
  </p:sp>`;
}

function buildTableXml(id, block, pageWidth, pageHeight) {
  const colCount = Math.max(1, block.columns?.length || block.rows?.[0]?.length || 1);
  const startX = Math.max(24, block.columns?.[0]?.x ?? 48);
  const lastCol = block.columns?.[colCount - 1];
  const tableWidthPt = Math.max(
    180,
    Math.min(pageWidth - startX - 24, lastCol?.maxEnd ? Math.max(pageWidth - startX - 48, lastCol.maxEnd - startX + 24) : pageWidth - startX - 48),
  );
  const totalSpan = Math.max(1, (lastCol?.maxEnd || (startX + tableWidthPt)) - startX);
  const colWidthsEmu = (block.columns && block.columns.length === colCount
    ? block.columns.map((col, idx) => {
        const nextX = idx < colCount - 1 ? block.columns[idx + 1].x : Math.max(col.maxEnd || 0, col.x + 60);
        const raw = Math.max(30, nextX - col.x);
        return Math.max(ptToEmu(48), Math.round((raw / totalSpan) * ptToEmu(tableWidthPt)));
      })
    : Array.from({ length: colCount }, () => Math.round(ptToEmu(tableWidthPt) / colCount)));

  const rowHeightPt = Math.max(22, Math.round((block.rows?.[0]?.[0]?.[0]?.size || 11) * 2.1));
  const rowHeightEmu = ptToEmu(rowHeightPt);
  const totalHeightPt = Math.max(32, block.rows.length * rowHeightPt);
  const rawTopY = block.topY != null
    ? pageHeight - block.topY - 14
    : Math.max(48, (pageHeight - totalHeightPt) * 0.45);
  const y = Math.max(24, Math.min(pageHeight - totalHeightPt - 18, rawTopY));
  const totalWidthEmu = colWidthsEmu.reduce((s, w) => s + w, 0);

  const borderLine = '<a:solidFill><a:srgbClr val="D1D5DB"/></a:solidFill>';
  const gridCols = colWidthsEmu.map((w) => `<a:gridCol w="${w}"/>`).join('');

  const rowsXml = block.rows.map((cells, rIdx) => {
    const isHeader = rIdx === 0;
    const fill = isHeader
      ? '<a:solidFill><a:srgbClr val="F3F4F6"/></a:solidFill>'
      : '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>';
    const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
      const cellRuns = cells[cIdx] || [];
      const rXml = cellRuns.length
        ? cellRuns.map((r) => `<a:r>${runPropsXml(r, 10.5, isHeader)}<a:t>${escapeXml(r.text || '')}</a:t></a:r>`).join('')
        : `<a:r>${runPropsXml({ size: 10.5 }, 10.5, isHeader)}<a:t></a:t></a:r>`;
      return `<a:tc>
        <a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="l"/>${rXml}</a:p></a:txBody>
        <a:tcPr marL="63500" marR="63500" marT="38100" marB="38100" anchor="ctr">
          <a:lnL w="6350"><a:solidFill><a:srgbClr val="D1D5DB"/></a:solidFill></a:lnL>
          <a:lnR w="6350">${borderLine}</a:lnR>
          <a:lnT w="6350">${borderLine}</a:lnT>
          <a:lnB w="6350">${borderLine}</a:lnB>
          ${fill}
        </a:tcPr>
      </a:tc>`;
    }).join('');
    return `<a:tr h="${rowHeightEmu}">${cellsXml}</a:tr>`;
  }).join('');

  return `<p:graphicFrame>
    <p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm><a:off x="${ptToEmu(startX)}" y="${ptToEmu(y)}"/><a:ext cx="${totalWidthEmu}" cy="${ptToEmu(totalHeightPt)}"/></p:xfrm>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
      <a:tbl>
        <a:tblPr firstRow="1" bandRow="1"/>
        <a:tblGrid>${gridCols}</a:tblGrid>
        ${rowsXml}
      </a:tbl>
    </a:graphicData></a:graphic>
  </p:graphicFrame>`;
}

function buildPicXml(id, rId, name, x, y, cx, cy) {
  return `<p:pic>
    <p:nvPicPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
    <p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
    <p:spPr><a:xfrm><a:off x="${ptToEmu(x)}" y="${ptToEmu(y)}"/><a:ext cx="${ptToEmu(cx)}" cy="${ptToEmu(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
  </p:pic>`;
}

function buildVectorRectXml(id, r) {
  const geom = r.rounded ? 'roundRect' : 'rect';
  const fillXml = r.fill && r.fill !== 'FFFFFF'
    ? `<a:solidFill><a:srgbClr val="${escapeXml(r.fill)}"/></a:solidFill>`
    : '<a:noFill/>';
  const lineXml = r.stroke
    ? `<a:ln w="${Math.max(6350, Math.round((r.strokeWidth || 1) * 12700))}"><a:solidFill><a:srgbClr val="${escapeXml(r.stroke)}"/></a:solidFill></a:ln>`
    : '<a:ln><a:noFill/></a:ln>';
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="${ptToEmu(r.x)}" y="${ptToEmu(r.y)}"/><a:ext cx="${ptToEmu(r.w)}" cy="${ptToEmu(r.h)}"/></a:xfrm><a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>${fillXml}${lineXml}</p:spPr>
  </p:sp>`;
}

function buildSlideParts(analysis, pageWidth, pageHeight, pageImages = [], slideIndex = 1, zip = null, vectorData = null) {
  const shapes = [];
  const rels = [];
  let id = 2;
  let relIdx = 1;
  let lowestTextY = 48;

  if (vectorData) {
    if (vectorData.pageBorder) {
      const pb = vectorData.pageBorder;
      shapes.push(buildVectorRectXml(id++, {
        x: pb.x ?? 20,
        y: pb.y ?? 20,
        w: pb.w ?? Math.max(100, pageWidth - 40),
        h: pb.h ?? Math.max(100, pageHeight - 40),
        stroke: pb.color || '111827',
        strokeWidth: pb.width || 1,
        fill: null,
        rounded: false,
      }));
    }
    for (const r of vectorData.rects || []) {
      if (r.isPageBorder || r.w < 4 || r.h < 4) continue;
      if (r.fill === 'FFFFFF' && !r.stroke) continue;
      shapes.push(buildVectorRectXml(id++, r));
    }
  }

  for (const block of analysis.blocks) {
    if (block.type === 'table') {
      const tableXml = buildTableXml(id++, block, pageWidth, pageHeight);
      if (tableXml) shapes.push(tableXml);
      const approxBot = (block.topY != null ? pageHeight - block.topY : pageHeight * 0.5) + block.rows.length * 24;
      lowestTextY = Math.max(lowestTextY, approxBot);
      continue;
    }

    if (block.type === 'splitPair') {
      const sizePt = Math.max(8, Math.min(72, block.size || 12));
      const y = Math.max(12, pageHeight - (block.lastY ?? pageHeight - 60) - sizePt);
      const halfW = Math.max(80, (pageWidth - 96) / 2);
      const leftXml = buildTextBoxXml(id++, `Left ${id}`, block.startX ?? 48, y, halfW, Math.max(22, sizePt * 1.9), block.leftRuns, 'left', sizePt);
      const rightXml = buildTextBoxXml(id++, `Right ${id}`, pageWidth - 48 - halfW, y, halfW, Math.max(22, sizePt * 1.9), block.rightRuns, 'right', sizePt);
      if (leftXml) shapes.push(leftXml);
      if (rightXml) shapes.push(rightXml);
      lowestTextY = Math.max(lowestTextY, y + sizePt * 2);
      continue;
    }

    const runs = block.runs || [];
    const text = runs.map((r) => r.text).join('').trim();
    if (!text) continue;
    const sizePt = Math.max(8, Math.min(72, block.size || 12));
    const x = Math.max(12, block.startX ?? 48);
    const y = Math.max(12, pageHeight - (block.lastY ?? pageHeight - 60) - sizePt);
    const cx = Math.max(120, pageWidth - x - 36);
    const cy = Math.max(24, sizePt * 2.2);
    const xml = buildTextBoxXml(id++, `Text ${id}`, x, y, cx, cy, runs, block.align || 'left', sizePt, block.type === 'heading');
    if (xml) shapes.push(xml);
    lowestTextY = Math.max(lowestTextY, y + cy);
  }

  // Embed extracted PDF images as independent PowerPoint picture objects.
  // When CTM placement coordinates { x, y, drawWidth, drawHeight } are present,
  // place each image at its EXACT original coordinates (top-left logo, bottom-right signature, etc.).
  if (zip && Array.isArray(pageImages) && pageImages.length) {
    let imgCursorY = Math.min(pageHeight - 90, Math.max(48, lowestTextY + 12));
    const availW = Math.max(120, pageWidth - 96);
    const maxSingleH = Math.max(60, Math.min(pageHeight * 0.45, pageHeight - imgCursorY - 24));
    for (let i = 0; i < pageImages.length; i++) {
      const img = pageImages[i];
      if (!img?.bytes?.length || !img.width || !img.height) continue;
      const mediaName = `slide${slideIndex}_img${i + 1}.png`;
      zip.file(`ppt/media/${mediaName}`, img.bytes);
      const rId = `rId${relIdx++}`;
      rels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}"/>`);
      const hasExactBox = Number.isFinite(img.x) && Number.isFinite(img.y) && img.drawWidth > 0 && img.drawHeight > 0;
      let drawX;
      let drawY;
      let drawW;
      let drawH;
      if (hasExactBox) {
        drawX = Math.max(0, img.x);
        drawY = Math.max(0, img.y);
        drawW = Math.max(1, img.drawWidth);
        drawH = Math.max(1, img.drawHeight);
      } else {
        const scale = Math.min(1, availW / img.width, maxSingleH / img.height);
        drawW = Math.max(24, img.width * scale);
        drawH = Math.max(24, img.height * scale);
        drawX = Math.max(24, (pageWidth - drawW) / 2);
        drawY = Math.max(24, Math.min(pageHeight - drawH - 18, imgCursorY));
        imgCursorY += drawH + 10;
      }
      shapes.push(buildPicXml(id++, rId, `Image ${i + 1}`, drawX, drawY, drawW, drawH));
    }
  }

  const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
    <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    ${shapes.join('\n')}
  </p:spTree></p:cSld>
</p:sld>`;

  const relsXml = rels.length
    ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`
    : null;

  return { slideXml, relsXml };
}

/**
 * Build a genuine editable PPTX Blob from analyzed PDF pages:
 * [{ width, height, items, styles, images }]
 */
export async function buildPptxFromPdfPages(pages = []) {
  if (!pages.length) throw new Error('No pages to convert.');
  const zip = new JSZip();
  const slideW = ptToEmu(pages[0].width || 720);
  const slideH = ptToEmu(pages[0].height || 540);
  const hasAnyImages = pages.some((p) => Array.isArray(p.images) && p.images.length > 0);

  const overrides = pages.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('');
  const pngDefault = hasAnyImages ? '<Default Extension="png" ContentType="image/png"/>' : '';
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${pngDefault}
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  ${overrides}
</Types>`);

  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`);

  const sldIds = pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('');
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>${sldIds}</p:sldIdLst>
  <p:sldSz cx="${slideW}" cy="${slideH}" type="custom"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`);

  const presRels = pages.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('');
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels}</Relationships>`);

  pages.forEach((p, idx) => {
    const pw = p.width || 720;
    const ph = p.height || 540;
    const analysis = analyzePdfPage(p.items || [], p.styles || {}, pw, ph, null, p.vectorData || null);
    const { slideXml, relsXml } = buildSlideParts(analysis, pw, ph, p.images || [], idx + 1, zip, p.vectorData || null);
    zip.file(`ppt/slides/slide${idx + 1}.xml`, slideXml);
    if (relsXml) zip.file(`ppt/slides/_rels/slide${idx + 1}.xml.rels`, relsXml);
  });

  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}
