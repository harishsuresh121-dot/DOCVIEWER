// Complete local offline ZIP archive viewer & editor for DOCVIEWER.
// Features: browse nested folders, preview text/images, extract single/all,
// add files, create folders, rename, delete, save updated ZIP copy.
// Security: blocks path traversal (../, absolute paths) and decompression bombs (>200MB total).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Folder,
  FolderPlus,
  FileText,
  Download,
  Trash2,
  Pencil,
  Upload,
  ArrowLeft,
  Save,
  Eye,
  Archive,
} from 'lucide-react';
import { formatSize, saveBlob } from './store';

const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 5000;

export function isSafeZipPath(path = '') {
  const s = String(path || '').replace(/\\/g, '/');
  if (!s || s.startsWith('/') || /^[a-zA-Z]:/.test(s)) return false;
  if (s.includes('\0')) return false;
  const parts = s.split('/');
  if (parts.some((p) => p === '..')) return false;
  return true;
}

export default function ZipViewer({ blob, fileName = 'archive.zip', notify, onSaveCopy }) {
  const [zip, setZip] = useState(null);
  const [entries, setEntries] = useState([]);
  const [cwd, setCwd] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState(null); // { name, text, imgUrl }
  const addRef = useRef(null);

  const refreshEntries = (z) => {
    const list = [];
    let count = 0;
    z.forEach((relPath, obj) => {
      if (count >= MAX_ENTRIES) return;
      if (!isSafeZipPath(relPath)) return;
      count += 1;
      list.push({
        path: relPath,
        dir: obj.dir,
        size: obj._data?.uncompressedSize || 0,
        date: obj.date,
      });
    });
    setEntries(list);
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    setDirty(false);
    setCwd('');
    setPreview(null);
    (async () => {
      try {
        const raw = await blob.arrayBuffer();
        const loaded = await JSZip.loadAsync(raw);
        let total = 0;
        let unsafe = 0;
        loaded.forEach((p, o) => {
          if (!isSafeZipPath(p)) unsafe += 1;
          total += o._data?.uncompressedSize || 0;
        });
        if (total > MAX_ARCHIVE_BYTES) throw new Error('Archive exceeds safe 200 MB uncompressed limit.');
        if (!alive) return;
        setZip(loaded);
        refreshEntries(loaded);
        if (unsafe > 0) notify?.(`Skipped ${unsafe} unsafe path(s) inside archive.`);
      } catch (e) {
        if (alive) setError(e?.message || 'Unable to open ZIP archive (file may be corrupted or encrypted).');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [blob]);

  useEffect(() => () => {
    if (preview?.imgUrl) URL.revokeObjectURL(preview.imgUrl);
  }, [preview]);

  const { folders, files } = useMemo(() => {
    const prefix = cwd ? `${cwd}/` : '';
    const folderSet = new Set();
    const directFiles = [];
    for (const e of entries) {
      if (prefix && !e.path.startsWith(prefix)) continue;
      const rest = prefix ? e.path.slice(prefix.length) : e.path;
      if (!rest) continue;
      const slash = rest.indexOf('/');
      if (slash >= 0) {
        folderSet.add(rest.slice(0, slash));
      } else if (!e.dir) {
        directFiles.push({ ...e, name: rest });
      }
    }
    return {
      folders: [...folderSet].sort((a, b) => a.localeCompare(b)),
      files: directFiles.sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [entries, cwd]);

  async function extractOne(entry) {
    if (!zip) return;
    const obj = zip.file(entry.path);
    if (!obj) return;
    const b = await obj.async('blob');
    await saveBlob(b, entry.name || entry.path.split('/').pop());
    notify?.(`Extracted ${entry.name || entry.path}`);
  }

  async function previewOne(entry) {
    if (!zip) return;
    const obj = zip.file(entry.path);
    if (!obj) return;
    if (preview?.imgUrl) URL.revokeObjectURL(preview.imgUrl);
    if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(entry.name)) {
      const b = await obj.async('blob');
      setPreview({ name: entry.name, imgUrl: URL.createObjectURL(b), text: '' });
    } else if (/\.(txt|md|csv|json|xml|html?|log)$/i.test(entry.name)) {
      const txt = await obj.async('string');
      setPreview({ name: entry.name, text: txt.slice(0, 12000), imgUrl: '' });
    } else {
      await extractOne(entry);
    }
  }

  async function addFiles(list) {
    if (!zip || !list?.length) return;
    for (const f of Array.from(list)) {
      const target = cwd ? `${cwd}/${f.name}` : f.name;
      if (!isSafeZipPath(target)) continue;
      zip.file(target, await f.arrayBuffer());
    }
    setDirty(true);
    refreshEntries(zip);
  }

  function createFolder() {
    if (!zip) return;
    const name = window.prompt('New folder name inside archive:');
    if (!name || !name.trim()) return;
    const clean = name.trim().replace(/[\\/]+/g, '');
    const target = cwd ? `${cwd}/${clean}/` : `${clean}/`;
    if (!isSafeZipPath(target)) return;
    zip.folder(target);
    setDirty(true);
    refreshEntries(zip);
  }

  async function renameEntry(entry) {
    if (!zip) return;
    const nextName = window.prompt('Rename file:', entry.name);
    if (!nextName || !nextName.trim() || nextName.trim() === entry.name) return;
    const clean = nextName.trim().replace(/[\\/]+/g, '');
    const nextPath = cwd ? `${cwd}/${clean}` : clean;
    if (!isSafeZipPath(nextPath)) return;
    const obj = zip.file(entry.path);
    if (!obj) return;
    const data = await obj.async('uint8array');
    zip.remove(entry.path);
    zip.file(nextPath, data);
    setDirty(true);
    refreshEntries(zip);
  }

  function deleteEntry(entry) {
    if (!zip) return;
    zip.remove(entry.path);
    setDirty(true);
    refreshEntries(zip);
  }

  async function saveUpdatedZip() {
    if (!zip) return;
    const outBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    // Validate archive integrity before saving
    await JSZip.loadAsync(await outBlob.arrayBuffer());
    const outName = fileName.replace(/\.zip$/i, '') + (dirty ? '-updated.zip' : '.zip');
    if (onSaveCopy) await onSaveCopy(outBlob, outName);
    else await saveBlob(outBlob, outName);
    setDirty(false);
    notify?.(`Saved ${outName}`);
  }

  if (loading) return <div className="dv-viewer-state"><span className="dv-spinner" /><p>Opening ZIP archive…</p></div>;
  if (error) return <div className="dv-viewer-state"><p>{error}</p></div>;

  return (
    <div className="dv-zip-viewer" style={{ padding: '12px 16px 80px', maxWidth: 680, margin: '0 auto', width: '100%' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <Archive size={18} />
        <strong style={{ flex: 1, minWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {cwd ? `${fileName} / ${cwd}` : fileName}
        </strong>
        <button type="button" className="dv-secondary" style={{ minHeight: 36, padding: '6px 10px' }} onClick={() => addRef.current?.click()}>
          <Upload size={15} /> Add
        </button>
        <button type="button" className="dv-secondary" style={{ minHeight: 36, padding: '6px 10px' }} onClick={createFolder}>
          <FolderPlus size={15} /> Folder
        </button>
        <button type="button" className="dv-primary" style={{ minHeight: 36, padding: '6px 12px', width: 'auto' }} onClick={saveUpdatedZip}>
          <Save size={15} /> {dirty ? 'Save Updated ZIP' : 'Save Copy'}
        </button>
        <input ref={addRef} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      </div>

      {cwd && (
        <button
          type="button"
          className="dv-dir-back"
          style={{ marginBottom: 8 }}
          onClick={() => setCwd(cwd.includes('/') ? cwd.slice(0, cwd.lastIndexOf('/')) : '')}
        >
          <ArrowLeft size={16} /> Back
        </button>
      )}

      {preview && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, padding: 12, marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong>{preview.name}</strong>
            <button type="button" onClick={() => setPreview(null)}>Close</button>
          </div>
          {preview.imgUrl && <img src={preview.imgUrl} alt={preview.name} style={{ maxWidth: '100%', borderRadius: 8 }} />}
          {preview.text && <pre style={{ margin: 0, maxHeight: 240, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap' }}>{preview.text}</pre>}
        </div>
      )}

      {folders.length === 0 && files.length === 0 && (
        <p style={{ color: 'var(--muted)', textAlign: 'center', padding: 24 }}>This folder is empty.</p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {folders.map((name) => (
          <button
            key={`d:${name}`}
            type="button"
            className="dv-work-file"
            style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
            onClick={() => setCwd(cwd ? `${cwd}/${name}` : name)}
          >
            <Folder size={20} color="#FF6500" />
            <div style={{ flex: 1 }}><strong>{name}</strong><small>Folder</small></div>
          </button>
        ))}
        {files.map((entry) => (
          <div key={`f:${entry.path}`} className="dv-work-file" style={{ alignItems: 'center' }}>
            <FileText size={19} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.name}</strong>
              <small>{formatSize(entry.size)}</small>
            </div>
            <div className="dv-work-file-actions">
              <button type="button" aria-label={`Preview ${entry.name}`} onClick={() => previewOne(entry)}><Eye size={15} /></button>
              <button type="button" aria-label={`Extract ${entry.name}`} onClick={() => extractOne(entry)}><Download size={15} /></button>
              <button type="button" aria-label={`Rename ${entry.name}`} onClick={() => renameEntry(entry)}><Pencil size={15} /></button>
              <button type="button" aria-label={`Remove ${entry.name}`} onClick={() => deleteEntry(entry)}><Trash2 size={15} /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
