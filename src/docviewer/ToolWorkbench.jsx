import React, { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { X, Plus, ArrowUp, ArrowDown, RotateCw, Trash2, Download, Check, FolderOpen, Camera, FilePlus2, Image as ImageIcon, Copy, AlertTriangle, Type } from 'lucide-react';
import { ToolArt } from './FileIcon';
import { useI18n } from './i18n';
import { formatSize, saveBlob } from './store';
import {
  openSavedDocument,
  saveConvertedFile,
  shareSavedDocument,
  showSavedInFolder,
} from './fileSaveService';
import { imagesToPdf, mergePdfs } from './pdfTools';
import { splitPdf, managePdf, baseName } from './pdfOperations';
import { openPdf, pdfImages, pdfToWord, compressPdfWithReport, editPdf, renderPage, extractAllPdfImages, extractPageVectorData, enrichFontStyles, removeBlankPdfPages } from './pdfRender';
import { addWatermarkToPdf, addPageNumbersToPdf, cropPdf } from './pdfEnhancements';
import { pdfItemsToText, buildXlsxFromPdfPages } from './pdfToExcel';
import { buildPptxFromPdfPages } from './pdfToPptx';
import { convertExcelToVectorPdf } from './excelToPdf';
import { officeToPdf } from './officeConvert';
import { processQpdf } from './qpdf';
import PdfEditor from './PdfEditor';
import CameraScanner from './CameraScanner';
import ConversionPreview from './ConversionPreview';
import { getPref, getPrefs, savePrefs } from './prefs';
import { buildValidationReport, validateOutputSignature } from './conversionValidator';
import { analyzeOfficeFonts, analyzePdfFonts, importLocalFont } from './fontEngine';
import { inspectPdfBlob, extractTextFromOutput } from './outputInspector';
import { drafts, DRAFT_KEYS } from './drafts';
import { getFolderPathString } from './folderOps';

function Thumbnail({ file, rotation=0 }) {
  const [url,setUrl]=useState('');
  useEffect(()=>{let alive=true,objectUrl='',doc;
    (async()=>{try{if(file.type.startsWith('image/')) objectUrl=URL.createObjectURL(file);else if(/\.pdf$/i.test(file.name)){doc=await openPdf(file);const {canvas}=await renderPage(doc,1,0.25);objectUrl=canvas.toDataURL();canvas.width=canvas.height=0;}if(alive)setUrl(objectUrl);}catch{}finally{doc?.destroy();}})();
    return()=>{alive=false;if(objectUrl.startsWith('blob:'))URL.revokeObjectURL(objectUrl);};
  },[file]);
  return url?<img className="dv-work-thumb" style={{transform:`rotate(${rotation}deg)`}} src={url} alt=""/>:<span className="dv-work-thumb placeholder">{file.name.split('.').pop()?.toUpperCase()}</span>;
}
const editable = ['annotate','fill-sign','edit-text'];
const TOOL_TITLE_FALLBACKS = {
  'pdf-ppt': 'PDF to PowerPoint',
  'excel-pdf': 'Excel to PDF',
  'pdf-excel': 'PDF to Excel',
  'pdf-txt': 'PDF to TXT',
  'extract-images': 'Extract PDF Images',
  'add-watermark': 'Add Watermark',
  'add-page-numbers': 'Add Page Numbers',
  'crop-pdf': 'Crop PDF',
  'remove-blank-pages': 'Remove Blank Pages',
};
export default function ToolWorkbench({ tool, library, folders = [], onSave, onOpenSaved, onClose, initial=[] }) {
  const { t } = useI18n();
  const toolTitle = TOOL_TITLE_FALLBACKS[tool] || t(`tool.${tool}`);
  const [items,setItems]=useState(initial.map(file=>({file,rotation:0,id:crypto.randomUUID()})));
  const [name,setName]=useState(''), [error,setError]=useState(''), [busy,setBusy]=useState(false), [progress,setProgress]=useState('');
  const [results,setResults]=useState([]), [showLibrary,setShowLibrary]=useState(false);
  const [cameraOpen,setCameraOpen]=useState(false);
  const [ranges,setRanges]=useState(''), [splitMode,setSplitMode]=useState('ranges'), [every,setEvery]=useState(1), [combine,setCombine]=useState(false);
  const [pages,setPages]=useState([]), [pageCount,setPageCount]=useState(0), [loadingPages,setLoadingPages]=useState(false);
  const [compression,setCompression]=useState('recommended'), [targetKb,setTargetKb]=useState(500), [password,setPassword]=useState(''), [repeat,setRepeat]=useState(''), [showPassword,setShowPassword]=useState(false);
  const [pageSize,setPageSize]=useState('original'), [margin,setMargin]=useState('none'), [wordMode,setWordMode]=useState('layout'), [edits,setEdits]=useState({});
  const [imageLayout,setImageLayout]=useState('fit'), [imageOrientation,setImageOrientation]=useState('auto'), [imageQuality,setImageQuality]=useState('original');
  const [savings,setSavings]=useState(null), [downloadBusy,setDownloadBusy]=useState(false);
  const [saveReports,setSaveReports]=useState([]);
  const [format,setFormat]=useState('png'), [dpi,setDpi]=useState(150), [imgRanges,setImgRanges]=useState('');
  const [targetFolderId,setTargetFolderId]=useState('');
  const [stageLabel,setStageLabel]=useState('');
  const [fontReport,setFontReport]=useState(null), [durationMs,setDurationMs]=useState(0);
  const [missingFontDialog,setMissingFontDialog]=useState(null);
  const [outputFontReport,setOutputFontReport]=useState(null);
  const [validation,setValidation]=useState(null);
  const [wmText,setWmText]=useState('CONFIDENTIAL'), [wmOpacity,setWmOpacity]=useState(0.22), [wmAngle,setWmAngle]=useState(45);
  const [pnPos,setPnPos]=useState('bottom-center'), [pnFmt,setPnFmt]=useState('n-of-total');
  const [cropMargin,setCropMargin]=useState(24);
  const [excelMode,setExcelMode]=useState('all');
  const input=useRef(null), pageImageInput=useRef(null), fontInput=useRef(null), rangesEditedRef=useRef(false), first=items[0]?.file;
  const images=tool==='image-pdf'||tool==='scan-pdf';
  const multiple=images||['merge','compress','protect','unlock'].includes(tool);
  const canUseLibrary=!['pdf-word','word-pdf','ppt-pdf','excel-pdf','unlock'].includes(tool);
  const accept=images?'image/png,image/jpeg,image/webp,image/bmp':tool==='word-pdf'?'.docx,.doc':tool==='ppt-pdf'?'.pptx,.ppt':tool==='excel-pdf'?'.xlsx,.xls,.csv':'.pdf';
  useEffect(()=>{rangesEditedRef.current=false;setPages([]);setPageCount(0);setEdits({});setRanges('');setImgRanges('');setError('');setFontReport(null);
    if(!first)return;
    let alive=true;
    if(['word-pdf','ppt-pdf'].includes(tool)&&/\.(docx|pptx)$/i.test(first.name)){
      analyzeOfficeFonts(first).then(report=>{if(alive)setFontReport(report);}).catch(()=>{});
    } else if(['pdf-word','pdf-image','compress'].includes(tool)){
      openPdf(first).then(async doc=>{try{const report=await analyzePdfFonts(doc);if(alive)setFontReport(report);}finally{await doc.destroy();}}).catch(()=>{});
    }
    if(!['split','manage-pages',...editable].includes(tool))return()=>{alive=false;};
    setLoadingPages(true);
    openPdf(first).then(async doc=>{const n=doc.numPages;await doc.destroy();if(alive){setPageCount(n);if(!rangesEditedRef.current)setRanges(`1-${n}`);setPages(Array.from({length:n},(_,index)=>({key:`src-${index}`,index,rotation:0})));}}).catch(e=>alive&&setError(e.message)).finally(()=>alive&&setLoadingPages(false));
    return()=>{alive=false;};
  },[first,tool]);
  const addFiles=files=>{setResults([]);setError('');const selected=Array.from(files);if(selected.some(f=>f.size>80*1024*1024)){setError(t('work.fileLimit'));return;}const valid=selected.filter(f=>images?/\.(png|jpe?g|webp|bmp)$/i.test(f.name)||/^image\/(png|jpeg|webp|bmp)$/.test(f.type):tool==='word-pdf'?/\.docx?$/i.test(f.name):tool==='ppt-pdf'?/\.pptx?$/i.test(f.name):tool==='excel-pdf'?/\.(xlsx?|csv)$/i.test(f.name):/\.pdf$/i.test(f.name));if(valid.length!==selected.length){setError(t('work.wrongType'));return;}const entries=valid.map(file=>({file,rotation:0,id:crypto.randomUUID()}));setItems(prev=>multiple?[...prev,...entries]:entries.slice(0,1));};
  const addCameraCapture=React.useCallback(file=>{setResults([]);setError('');setItems(prev=>[...prev,{file,rotation:0,id:crypto.randomUUID()}]);},[]);
  const move=(index,delta)=>setItems(prev=>{const next=[...prev];[next[index],next[index+delta]]=[next[index+delta],next[index]];return next;});
  const pageMove=(index,delta)=>setPages(prev=>{const next=[...prev];[next[index],next[index+delta]]=[next[index+delta],next[index]];return next;});
  const addInsertPages=fileList=>{const selected=Array.from(fileList||[]);if(!selected.length)return;const valid=selected.filter(f=>/^image\//.test(f.type)||/\.(png|jpe?g|webp|bmp)$/i.test(f.name));if(valid.length!==selected.length)setError(t('work.pageImageError'));else setError('');if(valid.length)setPages(prev=>[...prev,...valid.map(file=>({key:crypto.randomUUID(),insert:'image',file,rotation:0}))]);};
  const updateProgress=(n,total)=>setProgress(`${n} / ${total}`);
  const download=async result=>{setDownloadBusy(true);setError('');try{await saveBlob(result.blob,result.name);}catch(e){if(!/cancel/i.test(e.message))setError(e.message);}finally{setDownloadBusy(false);}};
  async function handleImportFont(fileList) {
    const file = fileList?.[0];
    if (!file) return;
    try {
      await importLocalFont(file);
      if (first && /\.(docx|pptx)$/i.test(first.name)) {
        setFontReport(await analyzeOfficeFonts(first));
      } else if (first && /\.pdf$/i.test(first.name)) {
        const doc = await openPdf(first);
        try { setFontReport(await analyzePdfFonts(doc)); } finally { await doc.destroy(); }
      }
      setError('');
    } catch (e) {
      setError(e.message || 'Could not load font file.');
    }
  }
  async function run(overrideFontMode = null) {
    if(!items.length||busy)return;
    setError('');setBusy(true);setProgress('');setStageLabel('Reading document');setSavings(null);setMissingFontDialog(null);setOutputFontReport(null);setValidation(null);
    const startedAt = performance.now();
    const activeFontMode = overrideFontMode || getPref('fontMode') || 'compatible';
    try {
      const defaultName=tool==='merge'?t('filename.mergedDocument'):baseName(first.name);
      const outputName=(name.trim()||defaultName).replace(/\.(pdf|docx)$/i,'');
      if(/[<>:"/\\|?*\u0000-\u001f]/.test(outputName))throw Error(t('work.badName'));
      // Enforce Exact Font Mode: pause conversion with an actionable missing-font dialog.
      if(['word-pdf','ppt-pdf','excel-pdf','pdf-word'].includes(tool)&&activeFontMode==='exact'&&fontReport?.missing?.length>0){
        setMissingFontDialog(fontReport);
        setBusy(false);
        setStageLabel('');
        return;
      }
      setStageLabel('Processing pages');
      let outputs;
      if(images) outputs=[{name:outputName+'.pdf',blob:await imagesToPdf(items,outputName,{pageSize,margin,layout:imageLayout,orientation:imageOrientation,quality:imageQuality,progress:updateProgress})}];
      else if(tool==='merge') outputs=[{name:outputName+'.pdf',blob:await mergePdfs(items.map(i=>i.file))}];
      else if(tool==='split') outputs=await splitPdf(first,{ranges,mode:splitMode,every,combine});
      else if(tool==='manage-pages') outputs=[{name:outputName+'-pages.pdf',blob:await managePdf(first,pages)}];
      else if(tool==='pdf-word') outputs=[{name:outputName+'.docx',blob:await pdfToWord(first,updateProgress,wordMode)}];
      else if(tool==='pdf-image') outputs=await pdfImages(first,updateProgress,format,{dpi,ranges:imgRanges});
      else if(tool==='extract-images') outputs=await extractAllPdfImages(first,updateProgress);
      else if(tool==='remove-blank-pages') { const res=await removeBlankPdfPages(first,updateProgress); outputs=[{name:outputName+'-no-blanks.pdf',blob:res.blob}]; }
      else if(tool==='pdf-ppt') {
        const doc=await openPdf(first);
        try {
          const slidePages=[];
          for(let n=1;n<=doc.numPages;n++){
            updateProgress(n,doc.numPages);
            const p=await doc.getPage(n);
            const vp=p.getViewport({scale:1});
            const c=await p.getTextContent();
            const styles=enrichFontStyles(p,c.styles||{});
            const vectorData=await extractPageVectorData(p,12);
            const pageColors=vectorData.textColors;
            let ci=0;
            const items=(c.items||[]).map((it)=>{
              if(!it?.str?.trim())return it;
              const hex=pageColors[ci++];
              if(hex&&hex!=='000000'){
                return {...it,color:[parseInt(hex.slice(0,2),16),parseInt(hex.slice(2,4),16),parseInt(hex.slice(4,6),16)]};
              }
              return it;
            });
            slidePages.push({width:vp.width,height:vp.height,items,styles,images:vectorData.images,vectorData});
            p.cleanup();
          }
          outputs=[{name:outputName+'.pptx',blob:await buildPptxFromPdfPages(slidePages)}];
        } finally { await doc.destroy(); }
      }
      else if(tool==='excel-pdf') { const res=await convertExcelToVectorPdf(await first.arrayBuffer(),{progress:updateProgress,fontMode:activeFontMode}); res.blob.__fontReport=res.fontReport; outputs=[{name:outputName+'.pdf',blob:res.blob}]; }
      else if(tool==='add-watermark') outputs=[{name:outputName+'-watermarked.pdf',blob:await addWatermarkToPdf(first,{text:wmText,opacity:Number(wmOpacity),rotation:Number(wmAngle)})}];
      else if(tool==='add-page-numbers') outputs=[{name:outputName+'-numbered.pdf',blob:await addPageNumbersToPdf(first,{position:pnPos,format:pnFmt})}];
      else if(tool==='crop-pdf') outputs=[{name:outputName+'-cropped.pdf',blob:await cropPdf(first,{top:cropMargin,right:cropMargin,bottom:cropMargin,left:cropMargin})}];
      else if(tool==='pdf-txt') {
        const doc=await openPdf(first);
        try {
          const chunks=[];
          for(let n=1;n<=doc.numPages;n++){updateProgress(n,doc.numPages);const p=await doc.getPage(n);const c=await p.getTextContent();chunks.push(pdfItemsToText(c.items||[],c.styles||{}));p.cleanup();}
          outputs=[{name:outputName+'.txt',blob:new Blob([chunks.join('\n\n')],{type:'text/plain;charset=utf-8'})}];
        } finally { await doc.destroy(); }
      }
      else if(tool==='pdf-excel') {
        const doc=await openPdf(first);
        try {
          const pageList=[];
          for(let n=1;n<=doc.numPages;n++){updateProgress(n,doc.numPages);const p=await doc.getPage(n);const c=await p.getTextContent();pageList.push({name:`Page ${n}`,items:c.items||[],styles:c.styles||{}});p.cleanup();}
          outputs=[{name:outputName+'.xlsx',blob:await buildXlsxFromPdfPages(pageList,{tablesOnly:excelMode==='tables'})}];
        } finally { await doc.destroy(); }
      }
      else if(tool==='word-pdf'||tool==='ppt-pdf') outputs=[{name:outputName+'.pdf',blob:await officeToPdf(first,updateProgress,{fontMode:activeFontMode})}];
      else if(editable.includes(tool)) {
        if(!Object.values(edits).some(e=>e.length))throw Error(t('work.noEdits'));
        outputs=[{name:outputName+'-edited.pdf',blob:await editPdf(first,edits,updateProgress)}];
      } else if(['protect','unlock','compress'].includes(tool)) {
        if(tool==='protect'&&(!password||password!==repeat))throw Error(t('work.passwordMismatch'));
        outputs=[];let before=0,after=0,compNote='';
        for(let i=0;i<items.length;i++) { const file=items[i].file;updateProgress(i+1,items.length);
          if(tool==='compress'){
            const rep=await compressPdfWithReport(file,compression,updateProgress,{targetBytes:Number(targetKb)*1024});
            if(rep.note)compNote=rep.note;
            outputs.push({name:`${items.length===1?outputName:baseName(file.name)}-${tool}.pdf`,blob:rep.blob});before+=file.size;after+=rep.blob.size;
          } else {
            const blob=await processQpdf(file,tool,password);
            outputs.push({name:`${items.length===1?outputName:baseName(file.name)}-${tool}.pdf`,blob});before+=file.size;after+=blob.size;
          }
        }
        if(tool==='compress')setSavings({before,after,note:compNote});
      } else throw Error(t('work.unavailable'));
      const saved=[];
      const nextSaveReports=[];
      const multiSubfolder = outputs.length > 1
        ? `${baseName(first.name)}_${tool === 'split' ? 'Split' : tool === 'pdf-image' ? 'Images' : 'Output'}`
        : '';
      const rank={'Conversion Successful':0,'Completed with Warnings':1,'Manual Review Recommended':2,'Conversion Failed':3};
      let combinedValidation=null;
      // Gather independent, measured validation facts from the real source and output files.
      let sourceFactsPromise=null;
      const getSourceFacts=()=>{
        if(sourceFactsPromise) return sourceFactsPromise;
        if(first&&/\.pdf$/i.test(first.name)) sourceFactsPromise=inspectPdfBlob(first,openPdf,{maxPages:40}).catch(()=>null);
        else sourceFactsPromise=Promise.resolve(null);
        return sourceFactsPromise;
      };
      setStageLabel('Validating output');
      const isPdfOut=ext=>ext==='pdf';
      for(const output of outputs) {
        const ext=output.name.split('.').pop().toLowerCase();
        const signature=await validateOutputSignature(output.blob,ext);
        if(!signature.valid) throw Error(`Conversion Failed: ${signature.reason}`);
        const fr=output.blob?.__fontReport||(outputs.length===1?(outputFontReport||fontReport):null);
        let facts={expectedPages:null,actualPages:null,sourceText:'',outputText:'',imageCount:null,expectedImages:null,blankPages:null,clippedItems:null,inspectedPages:null,truncated:false};
        try{
          if(isPdfOut(ext)){
            const outPdf=await inspectPdfBlob(output.blob,openPdf,{maxPages:40});
            facts.actualPages=outPdf.totalPages; facts.outputText=outPdf.text; facts.imageCount=outPdf.imageCount;
            facts.blankPages=outPdf.blankPages; facts.clippedItems=outPdf.clippedItems; facts.inspectedPages=outPdf.inspectedPages; facts.truncated=outPdf.truncated;
          } else {
            const outText=await extractTextFromOutput(output.blob,ext);
            facts.outputText=outText.text;
          }
        }catch{ /* output inspection is best-effort; signature check still governs */ }
        if(tool==='merge'){
          try{
            let pages=0,texts=[],imgs=0,allSampled=true;
            for(const item of items.slice(0,20)){
              if(!/\.pdf$/i.test(item.file.name)) continue;
              const f=await inspectPdfBlob(item.file,openPdf,{maxPages:40}).catch(()=>null);
              if(!f){allSampled=false;continue;}
              pages+=f.totalPages; texts.push(f.text); imgs+=f.imageCount; if(f.truncated) allSampled=false;
            }
            if(allSampled){facts.expectedPages=pages; facts.expectedImages=imgs;}
            facts.sourceText=texts.join('\n');
          }catch{ /* leave source text unverified */ }
        } else if(first&&/\.pdf$/i.test(first.name)&&['compress','add-watermark','add-page-numbers','crop-pdf','protect','unlock','remove-blank-pages','edit-text','annotate','fill-sign','pdf-word','pdf-excel','pdf-ppt','pdf-txt','manage-pages'].includes(tool)){
          const src=await getSourceFacts();
          if(src){
            if(tool==='remove-blank-pages'){ if(!src.truncated) facts.expectedPages=Math.max(0,src.totalPages-src.blankPages); }
            else if(tool==='manage-pages'){ facts.expectedPages=pages.length; }
            else if(isPdfOut(ext)||['pdf-word','pdf-excel','pdf-ppt','pdf-txt'].includes(tool)){ facts.expectedPages=src.totalPages; }
            if(['compress','add-watermark','add-page-numbers','crop-pdf','protect','unlock','remove-blank-pages','edit-text','annotate','fill-sign','pdf-word','pdf-excel','pdf-ppt','pdf-txt'].includes(tool)) facts.sourceText=src.text;
            if((isPdfOut(ext)&&tool!=='compress')&&!src.truncated) facts.expectedImages=src.imageCount;
          }
        }
        const report=buildValidationReport({signature,missingFonts:Array.isArray(fr?.missing)?fr.missing:[],...facts});
        if(!combinedValidation||rank[report.status]>rank[combinedValidation.status]){
          combinedValidation={...report,warnings:[...new Set([...(combinedValidation?.warnings||[]),...(report.warnings||[])])]};
        } else {
          combinedValidation.warnings=[...new Set([...combinedValidation.warnings,...report.warnings])];
        }
        try{
          setStageLabel('Saving output');
          const rec = await onSave({ ...output, folderId: targetFolderId || null });
          saved.push({ ...output, record: rec });
        }catch(e){
          setResults(saved);
          setSaveReports(nextSaveReports);
          throw Error(t('work.saveFailed')+' '+e.message);
        }
        try {
          const saveRes = await saveConvertedFile(output.blob, output.name, { subfolder: multiSubfolder });
          nextSaveReports.push(saveRes);
        } catch (saveErr) {
          nextSaveReports.push({
            ok: false,
            saved: false,
            confirmed: false,
            fileName: output.name,
            size: output.blob.size,
            error: saveErr?.message || 'Conversion completed, but the file could not be saved.',
            statusLabel: 'Conversion completed, but the file could not be saved.',
          });
        }
      }
      if(editable.includes(tool)&&first) drafts.remove(DRAFT_KEYS.annotations(tool,first));
      setDurationMs(performance.now() - startedAt);
      if (saved[0]?.blob?.__fontReport) setOutputFontReport(saved[0].blob.__fontReport);
      setValidation(combinedValidation);
      setSaveReports(nextSaveReports);
      setResults(saved);setPassword('');setRepeat('');
      // Open single converted output inside DOCVIEWER automatically when preference is ON.
      if (saved.length === 1 && saved[0]?.record && getPref('openAfterConvert') && typeof onOpenSaved === 'function') {
        onOpenSaved(saved[0].record);
      }
    } catch(e) {
      if (e?.code === 'MISSING_FONTS' || e?.code === 'RESTRICTED_FONT') {
        setMissingFontDialog(e.fontReport || fontReport || { missing: [e.fontSpec?.requestedFamily || 'Required font'], substitutions: e.fontSpec ? [{ from: e.fontSpec.requestedFamily, to: e.fontSpec.resolvedFamily, pages: e.affectedPage ? [e.affectedPage] : [], reason: e.fontSpec.reason }] : [], warning: e.message });
      } else {
        setError(e.message||t('toast.convertFailed'));
      }
    } finally {setBusy(false);setProgress('');setStageLabel('');}
  }
  const button=(label,handler,disabled=false)=> <button type="button" onClick={handler} disabled={disabled}>{label}</button>;
  return <div className="dv-workbench" role="dialog" aria-modal="true" aria-label={toolTitle}>
    <header><div><small>DOCVIEWER</small><h1>{toolTitle}</h1></div><button aria-label={t('common.close')} disabled={busy} onClick={onClose}><X/></button></header>
    <main onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!busy && e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); }}>
      {!!items.length && <p className="dv-work-local">{t('work.local')}</p>}
      {error&&<p className="dv-tool-error" role="alert">{error}</p>}
      {cameraOpen?<CameraScanner onCapture={addCameraCapture} onClose={()=>setCameraOpen(false)}/>:results.length>0?<section className="dv-work-results"><h2><Check/> {saveReports.every(sr=>sr.ok!==false)?t('work.saved'):'Conversion completed'}</h2>
        {saveReports.length>0&&(()=>{
          const allOk=saveReports.every(sr=>sr.ok!==false);
          const firstRep=saveReports[0];
          return <div className={`dv-save-status ${allOk?'':'warn'}`} role="status">
            <strong>{allOk?(firstRep.confirmed?firstRep.statusLabel:firstRep.saved?'Download started (Browser Downloads)':firstRep.statusLabel):'Conversion completed, but the file could not be saved.'}</strong>
            <span>{allOk?`${saveReports.length} file${saveReports.length>1?'s':''} · ${firstRep.location}`:(firstRep.error||'Tap Retry Saving or Share below. Your converted output is kept ready.')}</span>
            {allOk&&firstRep.platform==='web'&&<small style={{opacity:0.8}}>On web browsers, check your browser&apos;s Downloads bar. Use Save Another Copy if blocked.</small>}
          </div>;
        })()}
        {validation&&validation.status==='Manual Review Recommended'&&<div className="dv-compare-warn" role="status" style={{flexDirection:'column',alignItems:'flex-start',gap:4}}><strong>{validation.status}</strong>{validation.warnings?.length>0&&<small style={{lineHeight:1.45}}>{validation.warnings.join(' ')}</small>}</div>}
        {savings&&savings.after<savings.before&&<p>{formatSize(savings.before)} → {formatSize(savings.after)} · {Math.round((1-savings.after/savings.before)*100)}% {t('work.smaller')}{savings.note?` · ${savings.note}`:''}</p>}
        {savings&&savings.after>=savings.before&&<p>{formatSize(savings.before)} → {formatSize(savings.before)} · {savings.note||'This file is already optimized and cannot be compressed further with this mode. Original file kept unchanged.'}</p>}
        {results.map((r,i)=>{
          const sr=saveReports[i];
          return <div key={i} className="dv-work-file"><div><strong>{sr?.fileName||r.name}</strong><small>{formatSize(r.blob.size)}{sr?.location?` · ${sr.location}`:''}</small></div><button disabled={downloadBusy} aria-label={`${t('viewer.download')} ${r.name}`} onClick={()=>download(r)}><Download/></button></div>;
        })}
        <div className="dv-save-actions">
          {results.length===1&&<button type="button" className="dv-primary" disabled={downloadBusy} onClick={async()=>{setDownloadBusy(true);try{await openSavedDocument(saveReports[0],results[0].blob,results[0].name);}finally{setDownloadBusy(false);}}}>Open File</button>}
          {results.length===1&&<button type="button" className="dv-secondary" disabled={downloadBusy} onClick={async()=>{setDownloadBusy(true);try{await shareSavedDocument(saveReports[0],results[0].blob,results[0].name);}finally{setDownloadBusy(false);}}}>Share</button>}
          {saveReports[0]?.platform==='android'&&<button type="button" className="dv-secondary" onClick={()=>showSavedInFolder()}>Show in Folder</button>}
          {saveReports.some(sr=>sr.ok===false)&&<button type="button" className="dv-primary" disabled={downloadBusy} onClick={async()=>{
            setDownloadBusy(true);
            try{
              const retried=[];
              for(let i=0;i<results.length;i++){
                try{ retried.push(await saveConvertedFile(results[i].blob,results[i].name,{force:true})); }
                catch(err){ retried.push({ok:false,saved:false,fileName:results[i].name,size:results[i].blob.size,error:err?.message||'Save failed'}); }
              }
              setSaveReports(retried);
            }finally{setDownloadBusy(false);}
          }}>Retry Saving</button>}
        </div>
        {results.length===1&&first&&<ConversionPreview originalFile={first} outputResult={results[0]} durationMs={durationMs} fontReport={outputFontReport||fontReport} validation={validation}/>}
        {results.length>1&&<button className="dv-primary" disabled={downloadBusy} onClick={async()=>{setDownloadBusy(true);try{const zip=new JSZip();for(const r of results)zip.file(r.name,await r.blob.arrayBuffer());await saveBlob(await zip.generateAsync({type:'blob'}),'DOCVIEWER-results.zip');}catch(e){setError(e.message);}finally{setDownloadBusy(false);}}}>{t('work.downloadZip')}</button>}
        <button className="dv-secondary" onClick={()=>{setResults([]);setSaveReports([]);}}>{t('work.again')}</button>
      </section>:<>
        {!items.length ? (
          <div className="dv-work-hero">
            <span className="dv-tool-tile large"><ToolArt id={tool} /></span>
            <h2>{toolTitle}</h2>
            <p>{t('work.local')}</p>
            <div className="dv-work-row">
              {tool==='scan-pdf'&&<button className="dv-primary" disabled={busy} onClick={()=>setCameraOpen(true)}><Camera size={19}/>{t('scan.openCamera')}</button>}
              <button className="dv-secondary" disabled={busy} onClick={()=>input.current?.click()}><Plus size={20}/>{t('common.chooseFile')}</button>
              {canUseLibrary&&<button className="dv-secondary" disabled={busy} onClick={()=>setShowLibrary(!showLibrary)}><FolderOpen size={18}/>{t('work.library')}</button>}
            </div>
          </div>
        ) : (
          <div className="dv-work-row">{tool==='scan-pdf'&&<button className="dv-primary" disabled={busy} onClick={()=>setCameraOpen(true)}><Camera size={18}/>{t('scan.openCamera')}</button>}<button className="dv-secondary" disabled={busy} onClick={()=>input.current?.click()}><Plus size={18}/>{t(multiple?'work.addFiles':'common.chooseFile')}</button>{canUseLibrary&&<button className="dv-secondary" disabled={busy} onClick={()=>setShowLibrary(!showLibrary)}><FolderOpen size={18}/>{t('work.library')}</button>}</div>
        )}
        <input ref={input} data-testid="tool-files" type="file" accept={accept} multiple={multiple} hidden onChange={e=>{addFiles(e.target.files);e.target.value='';}}/>
        {showLibrary&&canUseLibrary&&<div className="dv-work-library">{library.filter(f=>images?f.type==='image':f.type==='pdf').map(f=><button key={f.id} onClick={()=>{addFiles([new File([f.blob],f.name,{type:f.blob.type})]);setShowLibrary(false);}}>{f.name}</button>)}{!library.length&&<p>{t('recent.emptyTitle')}</p>}</div>}
        <fieldset disabled={busy} className="dv-work-fields">
        {items.map((item,i)=><div className="dv-work-file" key={item.id}><Thumbnail file={item.file} rotation={item.rotation}/><div><strong>{item.file.name}</strong><small>{formatSize(item.file.size)}</small></div><div className="dv-work-file-actions">
          {multiple&&<>{button(<ArrowUp size={16}/>,()=>move(i,-1),i===0)}{button(<ArrowDown size={16}/>,()=>move(i,1),i===items.length-1)}</>}
          {images&&button(<RotateCw size={16}/>,()=>setItems(prev=>prev.map(x=>x.id===item.id?{...x,rotation:(x.rotation+90)%360}:x)))}
          <button aria-label={`${t('work.remove')} ${item.file.name}`} onClick={()=>setItems(prev=>prev.filter(x=>x.id!==item.id))}><Trash2 size={16}/></button></div></div>)}
        {!!items.length&&<>
          {missingFontDialog&&<div className="dv-modal-backdrop" role="dialog" aria-modal="true" aria-label="Original font unavailable" style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.68)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:9999,padding:20}}><div style={{background:'var(--dv-surface, #1B1C21)',border:'1px solid var(--dv-border, #2B2D34)',borderRadius:16,padding:20,maxWidth:420,width:'100%',color:'var(--dv-text, #F8F9FB)'}}><h3 style={{margin:'0 0 8px',display:'flex',alignItems:'center',gap:8}}><AlertTriangle size={18} color="#FF6500"/> ORIGINAL FONT UNAVAILABLE</h3><p style={{fontSize:13,opacity:0.85,margin:'0 0 12px'}}>Conversion was paused because Exact Font Mode requires the original fonts. No automatic substitution was performed.</p><div style={{display:'flex',flexDirection:'column',gap:6,marginBottom:14,maxHeight:180,overflow:'auto'}}>{(missingFontDialog.substitutions||[]).map((s,idx)=><div key={idx} style={{fontSize:12,background:'rgba(255,101,0,0.1)',border:'1px solid rgba(255,101,0,0.25)',borderRadius:10,padding:'8px 10px'}}><div><strong>Required Font:</strong> {s.from}</div>{s.pages?.length?<div><strong>Affected Page{s.pages.length>1?'s':''}:</strong> {s.pages.join(', ')}</div>:null}<div style={{opacity:0.85}}><strong>Reason:</strong> {s.reason||`Original font is unavailable. Compatible replacement: ${s.to}`}</div></div>)}</div><div style={{display:'flex',flexDirection:'column',gap:8}}><button type="button" className="dv-primary" onClick={()=>{setMissingFontDialog(null);fontInput.current?.click();}}>Import Original Font</button><button type="button" className="dv-secondary" onClick={()=>{savePrefs({...getPrefs(),fontMode:'compatible'});setMissingFontDialog(null);run('compatible');}}>Switch to Compatible Mode</button><button type="button" className="dv-secondary" onClick={()=>setMissingFontDialog(null)}>Cancel Conversion</button></div></div></div>}
          {fontReport?.missing?.length>0&&<details style={{borderRadius:10,border:'1px solid var(--line)',background:'var(--surface-2)',padding:'8px 10px',marginBottom:8}}><summary style={{cursor:'pointer',fontSize:12.5,color:'var(--muted)'}}>Font compatibility note · {fontReport.missing.length} font{fontReport.missing.length>1?'s':''} will use compatible equivalents</summary><div style={{marginTop:8,fontSize:12,display:'flex',flexDirection:'column',gap:6}}><div>{(fontReport.substitutions||[]).slice(0,5).map(s=>`${s.from} → ${s.to}${s.pages?.length?` (p. ${s.pages.join(', ')})`:''}`).join(' · ')}</div><button type="button" className="dv-secondary" style={{alignSelf:'flex-start',minHeight:36,padding:'6px 12px'}} onClick={()=>fontInput.current?.click()}><Type size={14}/> Import Original Font (.ttf / .otf)</button><input ref={fontInput} type="file" accept=".ttf,.otf,.woff2,.ttc" hidden onChange={e=>{handleImportFont(e.target.files);e.target.value='';}}/></div></details>}
          {tool==='pdf-image'&&<div className="dv-work-options"><label className="dv-field">{t('work.format')}<select value={format} onChange={e=>setFormat(e.target.value)}><option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WEBP</option></select></label><label className="dv-field">DPI<select value={dpi} onChange={e=>setDpi(Number(e.target.value))}><option value={72}>72 DPI</option><option value={150}>150 DPI</option><option value={300}>300 DPI</option><option value={600}>600 DPI</option></select></label><label className="dv-field">{t('work.ranges')}<input value={imgRanges} onChange={e=>setImgRanges(e.target.value)} placeholder="All pages (or 1-3, 5)" dir="ltr"/></label></div>}
          {tool==='add-watermark'&&<div className="dv-work-options"><label className="dv-field">Watermark text<input value={wmText} onChange={e=>setWmText(e.target.value)} maxLength={60}/></label><label className="dv-field">Opacity<select value={wmOpacity} onChange={e=>setWmOpacity(Number(e.target.value))}><option value={0.12}>Light (12%)</option><option value={0.22}>Medium (22%)</option><option value={0.4}>Strong (40%)</option></select></label><label className="dv-field">Angle<select value={wmAngle} onChange={e=>setWmAngle(Number(e.target.value))}><option value={0}>Horizontal</option><option value={45}>Diagonal (45°)</option><option value={-45}>Diagonal (-45°)</option></select></label></div>}
          {tool==='add-page-numbers'&&<div className="dv-work-options"><label className="dv-field">Position<select value={pnPos} onChange={e=>setPnPos(e.target.value)}><option value="bottom-center">Bottom center</option><option value="bottom-right">Bottom right</option><option value="bottom-left">Bottom left</option><option value="top-center">Top center</option></select></label><label className="dv-field">Format<select value={pnFmt} onChange={e=>setPnFmt(e.target.value)}><option value="n-of-total">Page 1 of N</option><option value="n-slash">1 / N</option><option value="n">1</option></select></label></div>}
          {tool==='crop-pdf'&&<label className="dv-field">Trim margin on all sides (pt)<input type="number" min="0" max="200" value={cropMargin} onChange={e=>setCropMargin(Math.max(0,Number(e.target.value)||0))}/></label>}
          {tool==='pdf-excel'&&<label className="dv-field">Extract mode<select value={excelMode} onChange={e=>setExcelMode(e.target.value)}><option value="all">Complete page content</option><option value="tables">Tables only (multi-column rows)</option></select></label>}
          {!['split','pdf-image'].includes(tool)&&<label className="dv-field">{t('work.outputName')}<input value={name} onChange={e=>setName(e.target.value)} placeholder={baseName(first.name)} maxLength={180}/></label>}
          {folders.length>0&&<label className="dv-field">Save to folder<select value={targetFolderId} onChange={e=>setTargetFolderId(e.target.value)} aria-label="Save to folder"><option value="">Library Root</option>{folders.map(f=><option key={f.id} value={f.id}>{getFolderPathString(f.id,folders)}</option>)}</select></label>}
          {images&&<div className="dv-work-options"><label className="dv-field">{t('work.pageSize')}<select value={pageSize} onChange={e=>setPageSize(e.target.value)}><option value="original">{t('work.originalSize')}</option><option value="a4">A4</option><option value="a3">A3</option><option value="letter">Letter</option><option value="legal">Legal</option></select></label><label className="dv-field">Layout<select value={imageLayout} onChange={e=>setImageLayout(e.target.value)}><option value="fit">Fit to page</option><option value="fill">Fill page</option><option value="original">Original size</option></select></label><label className="dv-field">Orientation<select value={imageOrientation} onChange={e=>setImageOrientation(e.target.value)}><option value="auto">Auto</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label><label className="dv-field">Quality<select value={imageQuality} onChange={e=>setImageQuality(e.target.value)}><option value="original">Original</option><option value="high">High</option><option value="balanced">Balanced</option><option value="small">Small file size</option></select></label><label className="dv-field">{t('work.margin')}<select value={margin} onChange={e=>setMargin(e.target.value)}><option value="none">{t('work.none')}</option><option value="small">{t('work.small')}</option></select></label></div>}
          {tool==='pdf-word'&&<><label className="dv-field">{t('work.wordMode')}<select value={wordMode} onChange={e=>setWordMode(e.target.value)}><option value="layout">Preserve Original Layout (Default)</option><option value="editable">Maximum Editability (Flowing Word)</option></select></label><p className="dv-sheet-note">{wordMode==='editable'?'Reconstructs natural flowing editable paragraphs, headings, lists, mixed styles, tables, headers/footers and extracted images — layout may reflow slightly.':'Places editable text, tables and floating images at their exact original PDF coordinates while keeping text selectable and editable — zero full-page screenshots.'}</p></>}
          {['word-pdf','ppt-pdf'].includes(tool)&&<><p className="dv-sheet-note">{t('work.officeNote')}</p>{first&&/\.(doc|ppt)$/i.test(first.name)&&<p className="dv-sheet-note">{t('work.legacyNote')}</p>}</>}
          {tool==='split'&&<><p>{t('work.pages')}: {pageCount||'…'}</p><label className="dv-field">{t('work.splitMode')}<select value={splitMode} onChange={e=>setSplitMode(e.target.value)}><option value="ranges">{t('work.customRanges')}</option><option value="each">{t('work.eachPage')}</option><option value="fixed">{t('work.fixedPages')}</option><option value="odd">Odd pages</option><option value="even">Even pages</option></select></label>
            {splitMode==='ranges'&&<label className="dv-field">{t('work.ranges')}<input value={ranges} onChange={e=>{rangesEditedRef.current=true;setRanges(e.target.value);}} placeholder="1-3, 5, 7-9" dir="ltr"/><small>{t('work.rangesHint')}</small></label>}
            {splitMode==='fixed'&&<label className="dv-field">{t('work.pagesPerFile')}<input type="number" min="1" max={pageCount} value={every} onChange={e=>setEvery(e.target.value)}/></label>}
            <label className="dv-work-check"><input type="checkbox" checked={combine} onChange={e=>setCombine(e.target.checked)}/>{t('work.combineRanges')}</label></>}
          {tool==='manage-pages'&&<><p className="dv-sheet-note">{t('work.manageNote')}</p><div className="dv-page-list">{pages.map((p,i)=><div className="dv-work-row" key={p.key}><span>{p.insert ? (p.insert==='blank'?t('work.blankPage'):`${t('work.imagePage')} · ${p.file?.name||''}`) : `${t('work.page')} ${p.index+1} · ${p.rotation||0}°`}</span><button type="button" aria-label={`Move page ${i+1} up`} disabled={i===0} onClick={()=>pageMove(i,-1)}><ArrowUp size={17}/></button><button type="button" aria-label={`Move page ${i+1} down`} disabled={i===pages.length-1} onClick={()=>pageMove(i,1)}><ArrowDown size={17}/></button>{!p.insert&&<button type="button" aria-label={`Rotate page ${i+1} 90 degrees`} onClick={()=>setPages(prev=>prev.map(x=>x.key===p.key?{...x,rotation:(x.rotation+90)%360}:x))}><RotateCw size={17}/></button>}<button type="button" aria-label={`Duplicate page ${i+1}`} onClick={()=>setPages(prev=>{const copy={...p,key:crypto.randomUUID()};const next=[...prev];next.splice(i+1,0,copy);return next;})}><Copy size={16}/></button><button type="button" aria-label={`Delete page ${i+1}`} disabled={pages.length===1} onClick={()=>setPages(prev=>prev.filter(x=>x.key!==p.key))}><Trash2 size={17}/></button></div>)}</div>
            <div className="dv-work-row dv-page-inserts">
              <button type="button" className="dv-secondary" disabled={busy} onClick={()=>setPages(prev=>[...prev,{key:crypto.randomUUID(),insert:'blank',rotation:0}])}><FilePlus2 size={17}/>{t('work.insertBlank')}</button>
              <button type="button" className="dv-secondary" disabled={busy} onClick={()=>pageImageInput.current?.click()}><ImageIcon size={17}/>{t('work.insertImage')}</button>
              <input ref={pageImageInput} className="dv-page-image-input" data-testid="manage-page-image" type="file" accept="image/png,image/jpeg,image/webp,image/bmp,image/*" multiple hidden onChange={e=>{addInsertPages(e.target.files);e.target.value='';}} aria-label={t('work.insertImageAria')}/>
            </div></>}
          {tool==='compress'&&<><label className="dv-field">{t('work.compression')}<select value={compression} onChange={e=>setCompression(e.target.value)}><option value="lossless">{t('work.lossless')}</option><option value="low">Low compression (Best quality)</option><option value="recommended">{t('work.balanced')}</option><option value="high">High compression</option><option value="extreme">{t('work.extreme')}</option><option value="target">Custom target size</option></select></label>{compression==='target'&&<div className="dv-work-options"><label className="dv-field">Target preset<select value={[100,200,500,1024,2048,5120].includes(Number(targetKb))?String(targetKb):'custom'} onChange={e=>{if(e.target.value!=='custom')setTargetKb(Number(e.target.value));}}><option value="100">100 KB</option><option value="200">200 KB</option><option value="500">500 KB</option><option value="1024">1 MB</option><option value="2048">2 MB</option><option value="5120">5 MB</option><option value="custom">Custom</option></select></label><label className="dv-field">Target size (KB)<input type="number" min="10" max="100000" value={targetKb} onChange={e=>setTargetKb(Math.max(10,Number(e.target.value)||100))}/></label></div>}<p className="dv-sheet-note">{compression==='lossless'?'Lossless keeps all text searchable and selectable.':compression==='target'?'Tries lossless first to preserve searchable text, then steps image quality adaptively to approach your target size.':'Note: This mode re-encodes pages as compressed images to reduce size on scanned/image-heavy PDFs. Choose Lossless to preserve searchable text.'}</p></>}
          {['protect','unlock'].includes(tool)&&<><label className="dv-field">{t(tool==='unlock'?'work.currentPassword':'work.password')}<input type={showPassword?'text':'password'} autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>{tool==='protect'&&<label className="dv-field">{t('work.repeatPassword')}<input type={showPassword?'text':'password'} autoComplete="new-password" value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}<label className="dv-work-check"><input type="checkbox" checked={showPassword} onChange={e=>setShowPassword(e.target.checked)}/>{t('work.showPassword')}</label><p className="dv-sheet-note">{t(tool==='protect'?'work.protectNote':'work.unlockNote')}</p></>}
          {editable.includes(tool)&&<PdfEditor file={first} mode={tool} edits={edits} onChange={setEdits}/>}
        </>}
        </fieldset>
      </>}
    </main>
    {!cameraOpen&&!results.length&&!!items.length&&<footer><button className="dv-primary" disabled={busy||loadingPages||(tool==='merge'&&items.length<2)} onClick={()=>run()}>{busy?<><span className="dv-spinner"/>{stageLabel||t('work.processing')} {progress}</>:t('work.processSave')}</button></footer>}
  </div>;
}

