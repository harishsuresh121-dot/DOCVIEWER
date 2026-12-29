import React from 'react';
import {
  LockKeyhole,
  LockKeyholeOpen,
  ScanLine,
  Images,
  FilePlus2,
  FileText,
  Highlighter,
  PenLine,
  Layers,
  Scissors,
  Settings2,
  Minimize2,
  Trash2,
  TextCursorInput,
  FileDown,
  FileUp,
  Presentation,
  Sparkles,
  ScanText,
  Table2,
  FileSpreadsheet,
  ImageDown,
  Stamp,
  Hash,
  Crop,
  FileX2,
  ListChecks,
} from 'lucide-react';

const palettes = {
  pdf: ['#ff5a48', '#d92d22'],
  word: ['#3b8cff', '#0b5fe0'],
  excel: ['#31d36f', '#079a45'],
  ppt: ['#ff9142', '#ee5418'],
  txt: ['#9db2d6', '#637dab'],
  image: ['#43d6e8', '#1a9fbe'],
  other: ['#8d939e', '#5b616c'],
};

const folderPalette = ['#63c7ff', '#1a9ee8'];
const purplePalette = ['#a596ff', '#7057f5'];
const goldPalette = ['#ffd469', '#efa51f'];

function gradientId(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function DocBase({ size = 34, palette, children, label, labelSize = 13, className = '' }) {
  const id = gradientId('doc');
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className={`dv-file-svg ${className}`}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={palette[0]} />
          <stop offset="1" stopColor={palette[1]} />
        </linearGradient>
      </defs>
      <rect x="3" y="2" width="34" height="36" rx="7" fill={`url(#${id})`} />
      <path d="M28 2h2a7 7 0 0 1 7 7v3l-9-10Z" fill="#ffffff" opacity=".35" />
      <path d="M37 10 29 2v3a5 5 0 0 0 5 5h3Z" fill="#ffffff" opacity=".5" />
      {children}
      {label && (
        <text
          x="20"
          y="27"
          textAnchor="middle"
          fill="#fff"
          fontSize={labelSize}
          fontWeight="800"
          fontFamily="Manrope, Segoe UI, sans-serif"
          letterSpacing={label.length > 2 ? '-.6' : '0'}
        >
          {label}
        </text>
      )}
    </svg>
  );
}

export function FileIcon({ type = 'other', size = 34, className = '' }) {
  if (type === 'all') {
    const id = gradientId('folder');
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" className={`dv-file-svg ${className}`} aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={folderPalette[0]} />
            <stop offset="1" stopColor={folderPalette[1]} />
          </linearGradient>
        </defs>
        <path d="M3 11a4 4 0 0 1 4-4h7.2a4 4 0 0 1 2.9 1.3l2 2.2H33a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V11Z" fill={`url(#${id})`} />
        <path d="M3 16h34v3H3z" fill="#fff" opacity=".18" />
      </svg>
    );
  }
  if (type === 'directories') {
    return (
      <DocBase size={size} palette={purplePalette} className={className}>
        <rect x="11" y="12" width="18" height="2.6" rx="1.3" fill="#fff" opacity=".9" />
        <rect x="11" y="18" width="18" height="2.6" rx="1.3" fill="#fff" opacity=".72" />
        <rect x="11" y="24" width="11" height="2.6" rx="1.3" fill="#fff" opacity=".55" />
      </DocBase>
    );
  }
  if (type === 'favorites') {
    return (
      <DocBase size={size} palette={goldPalette} className={className}>
        <path d="m20 11.5 2.6 5.3 5.9.9-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.9L20 11.5Z" fill="#fff" />
      </DocBase>
    );
  }
  if (type === 'image') {
    return (
      <DocBase size={size} palette={palettes.image} className={className}>
        <rect x="9.5" y="9" width="21" height="18" rx="3" fill="#fff" opacity=".22" />
        <circle cx="16" cy="15" r="2.4" fill="#fff" opacity=".95" />
        <path d="m11 25 6.5-7 4.4 4.6 3.1-3.2L30 25H11Z" fill="#fff" opacity=".95" />
      </DocBase>
    );
  }
  if (type === 'other') {
    return (
      <DocBase size={size} palette={palettes.other} className={className}>
        <path d="M13 13h14v2.4H13zm0 5.6h14v2.4H13zm0 5.6h9v2.4h-9z" fill="#fff" opacity=".85" />
      </DocBase>
    );
  }
  const labels = { pdf: 'PDF', word: 'W', excel: 'X', ppt: 'P', txt: 'T' };
  return (
    <DocBase size={size} palette={palettes[type] || palettes.other} label={labels[type]} className={className} />
  );
}

export function MiniFile({ type = 'pdf', size = 26, className = '' }) {
  return (
    <span className={`dv-mini-file ${className}`}>
      <FileIcon type={type} size={size} />
    </span>
  );
}

const toolArt = {
  protect: LockKeyhole,
  unlock: LockKeyholeOpen,
  'image-pdf': Images,
  'image-ocr': ScanText,
  'scan-pdf': ScanLine,
  'create-pdf': FilePlus2,
  'create-txt': FileText,
  'pdf-word': FileDown,
  'word-pdf': FileUp,
  'pdf-image': Images,
  'ppt-pdf': Presentation,
  'pdf-ppt': Presentation,
  'excel-pdf': FileSpreadsheet,
  'pdf-excel': Table2,
  'pdf-txt': FileText,
  'extract-images': ImageDown,
  'batch-convert': ListChecks,
  annotate: Highlighter,
  'fill-sign': PenLine,
  'edit-text': TextCursorInput,
  merge: Layers,
  split: Scissors,
  'manage-pages': Settings2,
  compress: Minimize2,
  'add-watermark': Stamp,
  'add-page-numbers': Hash,
  'crop-pdf': Crop,
  'remove-blank-pages': FileX2,
  recycle: Trash2,
};

export const toolTone = {
  'image-pdf': '#ff8a3c',
  'image-ocr': '#ff6500',
  'scan-pdf': '#27d3c0',
  'create-pdf': '#ff5a48',
  'create-txt': '#8ea5c6',
  'pdf-word': '#7ea8ff',
  'word-pdf': '#ff8a3c',
  'pdf-image': '#4cd2e6',
  'ppt-pdf': '#ffa04c',
  'pdf-ppt': '#ff7a33',
  'excel-pdf': '#31d36f',
  'pdf-excel': '#22b8cf',
  'pdf-txt': '#8ea5c6',
  'extract-images': '#3bc9db',
  'batch-convert': '#ff6500',
  annotate: '#a78bff',
  'fill-sign': '#ff9a4c',
  merge: '#ff8a3c',
  split: '#5fa8ff',
  'manage-pages': '#a78bff',
  'edit-text': '#6fd3ff',
  compress: '#35d67b',
  'add-watermark': '#f59f00',
  'add-page-numbers': '#748ffc',
  'crop-pdf': '#20c997',
  'remove-blank-pages': '#ff6b6b',
  recycle: '#a9bdd9',
  protect: '#f4b942',
  unlock: '#43cfa1',
};

export function ToolArt({ id, size = 24 }) {
  const Icon = toolArt[id] || Sparkles;
  return (
    <span className={`dv-tool-art tool-${id}`} style={{ '--tone': toolTone[id] || '#ff6333' }} aria-hidden="true">
      <Icon size={size} strokeWidth={1.85} />
    </span>
  );
}
