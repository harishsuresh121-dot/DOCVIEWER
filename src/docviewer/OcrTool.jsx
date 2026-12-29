import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Download,
  FilePlus2,
  FileText,
  FolderOpen,
  ImagePlus,
  Loader2,
  RotateCcw,
  ScanText,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import CameraScanner from './CameraScanner';
import { recognizeImageOffline, SUPPORTED_OCR_LANGS, computeOcrResize } from './offlineOcr';
import { textToPdf } from './pdfTools';
import { formatSize, saveBlob } from './store';
import { baseName } from './pdfOperations';

const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/bmp'];
const MAX_OCR_DIMENSION = 3200;

function isImageFile(file) {
  if (!file) return false;
  if (file.type && ACCEPTED_IMAGE_TYPES.includes(file.type.toLowerCase())) return true;
  return /\.(png|jpe?g|webp|bmp)$/i.test(file.name || '');
}

async function prepareImageForOcr(file) {
  const name = file?.name || '';
  const isNativeFormat = /\.(png|jpe?g)$/i.test(name) || /^image\/(png|jpeg)$/i.test(file?.type || '');
  try {
    if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
      const bw = bitmap.width || 1;
      const bh = bitmap.height || 1;
      // Downscale oversized photos to 3200px; upscale small/low-res text images up to 2x
      // so Tesseract receives enough x-height for accurate recognition.
      const target = computeOcrResize(bw, bh, { maxDimension: MAX_OCR_DIMENSION });
      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      return canvas;
    }
  } catch {
    if (!isNativeFormat) {
      throw new Error('Could not decode this image format for OCR. Try PNG or JPEG.');
    }
  }
  return new Uint8Array(await file.arrayBuffer());
}

export default function OcrTool({ library = [], onSave, onClose }) {
  const [sourceFile, setSourceFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [lang, setLang] = useState('eng');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ step: 0, total: 4, label: '' });
  const [result, setResult] = useState(null);
  const [editedText, setEditedText] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showLib, setShowLib] = useState(false);
  const [dragging, setDragging] = useState(false);

  const fileInputRef = useRef(null);
  const captureInputRef = useRef(null);
  const textareaRef = useRef(null);
  const runTokenRef = useRef(0);

  const imageLibrary = useMemo(
    () => library.filter((item) => item?.type === 'image' || /\.(png|jpe?g|webp|bmp)$/i.test(item?.name || '')),
    [library],
  );

  useEffect(() => {
    if (!sourceFile) {
      setPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(sourceFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [sourceFile]);

  const runOcr = useCallback(async (file, selectedLang) => {
    if (!file) return;
    const token = ++runTokenRef.current;
    setBusy(true);
    setError('');
    setSavedMsg('');
    setCopied(false);
    setResult(null);
    setProgress({ step: 1, total: 4, label: 'Preparing image locally...' });

    let prepared = null;
    try {
      prepared = await prepareImageForOcr(file);
      if (token !== runTokenRef.current) return;

      const ocrResult = await recognizeImageOffline(prepared, {
        lang: selectedLang,
        // Preserve the proven clean-scan path by default; shadow removal and
        // high-confidence deskew are available in the pipeline for difficult
        // camera captures without applying an aggressive threshold to all OCR.
        preprocessOptions: { shadowRemoval: false, contrast: true, deskew: true },
        onProgress: (step, total, label) => {
          if (token === runTokenRef.current) {
            setProgress({ step, total, label });
          }
        },
      });
      if (prepared && typeof HTMLCanvasElement !== 'undefined' && prepared instanceof HTMLCanvasElement) {
        prepared.width = prepared.height = 0;
        prepared = null;
      }
      if (token !== runTokenRef.current) return;

      setResult(ocrResult);
      setEditedText(ocrResult.text || '');
      if (!ocrResult.text) {
        setError('No readable text was detected. Try a sharper, well-lit image or switch the OCR language.');
      }
    } catch (err) {
      if (token === runTokenRef.current) {
        setError(err?.message || 'Offline OCR failed to read this image.');
      }
    } finally {
      if (token === runTokenRef.current) {
        setBusy(false);
      }
    }
  }, []);

  const acceptFile = useCallback((file, { autoExtract = false, langOverride } = {}) => {
    if (!file) return;
    if (!isImageFile(file)) {
      setError('Please select a PNG, JPEG, WebP, or BMP image.');
      return;
    }
    setError('');
    setSavedMsg('');
    setCopied(false);
    setResult(null);
    setEditedText('');
    setShowLib(false);
    setSourceFile(file);
    if (autoExtract) {
      runOcr(file, langOverride || lang);
    }
  }, [lang, runOcr]);

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) acceptFile(file);
  };

  const handleCameraCapture = useCallback((file) => {
    setCameraOpen(false);
    acceptFile(file, { autoExtract: true });
  }, [acceptFile]);

  const handleCaptureFallback = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) acceptFile(file, { autoExtract: true });
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) acceptFile(file);
  };

  const handleCopy = async () => {
    if (!editedText) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(editedText);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.select();
        try { document.execCommand('copy'); } catch { /* noop */ }
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSelectAll = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(0, el.value.length);
  };

  const outputStem = sourceFile ? `${baseName(sourceFile.name)}-ocr` : 'ocr-text';

  const handleSaveTxt = async () => {
    if (!editedText) return;
    try {
      const name = `${outputStem}.txt`;
      const blob = new Blob([editedText], { type: 'text/plain;charset=utf-8' });
      if (onSave) {
        await onSave({ name, blob });
        setSavedMsg(`Saved "${name}" to My Files.`);
      } else {
        saveBlob(blob, name);
        setSavedMsg(`Downloaded "${name}".`);
      }
    } catch (err) {
      setError(err?.message || 'Could not save text file.');
    }
  };

  const handleDownloadTxt = () => {
    if (!editedText) return;
    const blob = new Blob([editedText], { type: 'text/plain;charset=utf-8' });
    saveBlob(blob, `${outputStem}.txt`);
  };

  const handleCreatePdf = async () => {
    if (!editedText) return;
    setBusy(true);
    setError('');
    setSavedMsg('');
    setProgress({ step: 1, total: 1, label: 'Creating searchable PDF...' });
    try {
      const title = sourceFile ? baseName(sourceFile.name) : 'OCR Text';
      const blob = await textToPdf({ title, body: editedText });
      const name = `${outputStem}.pdf`;
      if (onSave) {
        await onSave({ name, blob });
        setSavedMsg(`Saved searchable PDF "${name}" to My Files.`);
      } else {
        saveBlob(blob, name);
        setSavedMsg(`Downloaded "${name}".`);
      }
    } catch (err) {
      setError(err?.message || 'Could not create searchable PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    runTokenRef.current += 1;
    setBusy(false);
    setSourceFile(null);
    setResult(null);
    setEditedText('');
    setError('');
    setSavedMsg('');
    setCopied(false);
    setProgress({ step: 0, total: 4, label: '' });
  };

  const handlePickLibrary = (record) => {
    if (!record) return;
    const file = record.blob instanceof File
      ? record.blob
      : new File([record.blob || record.data || ''], record.name || 'image.png', { type: record.mime || 'image/png' });
    acceptFile(file);
  };

  const openCamera = () => {
    if (navigator.mediaDevices?.getUserMedia) {
      setCameraOpen(true);
    } else {
      captureInputRef.current?.click();
    }
  };

  const progressPct = progress.total > 0 ? Math.min(100, Math.round((progress.step / progress.total) * 100)) : 0;

  return (
    <div
      className="dv-workbench dv-ocr-tool"
      role="dialog"
      aria-modal="true"
      aria-label="Image to Text (OCR)"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <header>
        <div>
          <small>100% OFFLINE OCR</small>
          <h1>Image to Text (OCR)</h1>
        </div>
        <button type="button" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>
      </header>

      <main className={dragging ? 'dv-ocr-dragging' : ''}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/bmp"
          className="dv-sr-only"
          data-testid="ocr-file-input"
          onChange={handleFileChange}
        />
        <input
          ref={captureInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="dv-sr-only"
          onChange={handleCaptureFallback}
        />

        {!sourceFile && (
          <div className="dv-work-hero">
            <span className="dv-tool-art" style={{ '--tone': '#ff6500', width: 64, height: 64, borderRadius: 20 }}>
              <ScanText size={32} strokeWidth={1.8} />
            </span>
            <h2>Extract text from any image</h2>
            <p>Take a photo or choose an image to recognize, select, copy, and export editable text entirely on this device.</p>

            <label className="dv-field dv-ocr-lang-picker">
              OCR Language
              <select value={lang} onChange={(event) => setLang(event.target.value)} aria-label="OCR language">
                {SUPPORTED_OCR_LANGS.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="dv-work-row">
              <button type="button" className="dv-primary" onClick={openCamera}>
                <Camera size={18} />
                Take Photo
              </button>
              <button type="button" className="dv-secondary" onClick={() => fileInputRef.current?.click()}>
                <Upload size={18} />
                Choose Image
              </button>
              <button type="button" className="dv-secondary" onClick={() => setShowLib((v) => !v)}>
                <FolderOpen size={18} />
                From My Files ({imageLibrary.length})
              </button>
            </div>

            {showLib && (
              <div className="dv-ocr-library" role="region" aria-label="Images in My Files">
                {imageLibrary.length === 0 ? (
                  <p className="dv-ocr-hint">No images saved in My Files yet.</p>
                ) : (
                  imageLibrary.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className="dv-ocr-lib-item"
                      onClick={() => handlePickLibrary(item)}
                    >
                      <ImagePlus size={18} />
                      <span>{item.name}</span>
                      <small>{formatSize(item.size || item.blob?.size || 0)}</small>
                    </button>
                  ))
                )}
              </div>
            )}

            <div className="dv-ocr-badge">
              <ShieldCheck size={14} />
              <span>On-device Tesseract LSTM · English &amp; Tamil bundled</span>
            </div>
          </div>
        )}

        {sourceFile && (
          <div className="dv-ocr-workspace">
            <div className="dv-ocr-source-card">
              {previewUrl && (
                <img src={previewUrl} alt={sourceFile.name} className="dv-ocr-preview" />
              )}
              <div className="dv-ocr-source-meta">
                <strong>{sourceFile.name}</strong>
                <span>{formatSize(sourceFile.size)}</span>
                <div className="dv-ocr-source-actions">
                  <button type="button" onClick={openCamera} title="Take another photo">
                    <Camera size={15} /> Retake
                  </button>
                  <button type="button" onClick={() => fileInputRef.current?.click()} title="Choose another image">
                    <Upload size={15} /> Replace
                  </button>
                  <button type="button" onClick={handleReset} title="Clear">
                    <RotateCcw size={15} /> Clear
                  </button>
                </div>
              </div>
            </div>

            <div className="dv-ocr-controls">
              <label className="dv-field">
                OCR Language
                <select
                  value={lang}
                  onChange={(event) => setLang(event.target.value)}
                  disabled={busy}
                  aria-label="OCR language"
                >
                  {SUPPORTED_OCR_LANGS.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className="dv-primary"
                disabled={busy}
                onClick={() => runOcr(sourceFile, lang)}
              >
                {busy ? <Loader2 size={18} className="dv-spin" /> : <Sparkles size={18} />}
                {busy ? 'Extracting...' : result ? 'Re-run OCR' : 'Extract Text'}
              </button>
            </div>

            {busy && (
              <div className="dv-ocr-progress" role="status">
                <div className="dv-ocr-progress-bar">
                  <span style={{ width: `${progressPct}%` }} />
                </div>
                <p>{progress.label || 'Processing locally...'} ({progressPct}%)</p>
              </div>
            )}

            {error && (
              <p className="dv-tool-error" role="alert">{error}</p>
            )}

            {savedMsg && (
              <p className="dv-ocr-success" role="status">
                <Check size={15} /> {savedMsg}
              </p>
            )}

            {(result || editedText) && (
              <section className="dv-ocr-result" aria-label="Extracted text result">
                <div className="dv-ocr-result-head">
                  <h2>Extracted Text</h2>
                  {result && (
                    <div className="dv-ocr-stats">
                      <span>{result.language}</span>
                      <span>{result.confidence}% conf</span>
                      <span>{result.durationMs} ms</span>
                    </div>
                  )}
                </div>

                <textarea
                  ref={textareaRef}
                  className="dv-ocr-textarea"
                  value={editedText}
                  onChange={(event) => setEditedText(event.target.value)}
                  placeholder="Extracted text appears here. You can select, edit, or copy any part."
                  aria-label="Extracted text"
                  spellCheck={false}
                  rows={10}
                />

                <div className="dv-ocr-action-row">
                  <button type="button" className="dv-secondary" onClick={handleSelectAll} disabled={!editedText}>
                    <ScanText size={16} /> Select All
                  </button>
                  <button type="button" className="dv-primary" onClick={handleCopy} disabled={!editedText}>
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    {copied ? 'Copied' : 'Copy Text'}
                  </button>
                </div>

                <div className="dv-ocr-export-row">
                  <button type="button" className="dv-secondary" onClick={handleSaveTxt} disabled={!editedText || busy}>
                    <FileText size={16} /> Save .txt
                  </button>
                  <button type="button" className="dv-secondary" onClick={handleDownloadTxt} disabled={!editedText || busy}>
                    <Download size={16} /> Download .txt
                  </button>
                  <button type="button" className="dv-secondary" onClick={handleCreatePdf} disabled={!editedText || busy}>
                    <FilePlus2 size={16} /> Create PDF
                  </button>
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {cameraOpen && (
        <CameraScanner
          onCapture={handleCameraCapture}
          onClose={() => setCameraOpen(false)}
        />
      )}
    </div>
  );
}
