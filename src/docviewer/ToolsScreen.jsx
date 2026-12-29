import React, { useState } from 'react';
import { Search, Star, X } from 'lucide-react';
import { ToolArt } from './FileIcon';
import { getToolUsage } from './prefs';
import { useI18n } from './i18n';

const GROUPS = [
  ['CREATE', ['scan-pdf', 'image-pdf', 'create-pdf', 'create-txt']],
  ['CONVERT', ['image-ocr', 'batch-convert', 'pdf-word', 'word-pdf', 'pdf-image', 'ppt-pdf', 'pdf-ppt', 'excel-pdf', 'pdf-excel', 'pdf-txt', 'extract-images']],
  ['EDIT AND ORGANIZE', ['annotate', 'fill-sign', 'merge', 'split', 'manage-pages', 'compress', 'add-watermark', 'add-page-numbers', 'crop-pdf', 'remove-blank-pages']],
  ['SECURITY', ['protect', 'unlock']],
  ['FILE MANAGEMENT', ['file-manager', 'recycle']],
];

const LABELS = {
  'scan-pdf': 'Scan to PDF',
  'image-pdf': 'Image to PDF',
  'create-pdf': 'Create PDF',
  'create-txt': 'Create Text File',
  'image-ocr': 'Image to Text (OCR)',
  'batch-convert': 'Batch Convert',
  'pdf-word': 'PDF to Word',
  'word-pdf': 'Word to PDF',
  'pdf-image': 'PDF to Image',
  'ppt-pdf': 'PPT to PDF',
  'pdf-ppt': 'PDF to PPT',
  'excel-pdf': 'Excel to PDF',
  'pdf-excel': 'PDF to Excel',
  'pdf-txt': 'PDF to TXT',
  'extract-images': 'Extract Images',
  annotate: 'Annotate',
  'fill-sign': 'Fill and Sign',
  merge: 'Merge PDF',
  split: 'Split PDF',
  'manage-pages': 'Manage Pages',
  compress: 'Compress PDF',
  'add-watermark': 'Add Watermark',
  'add-page-numbers': 'Page Numbers',
  'crop-pdf': 'Crop PDF',
  'remove-blank-pages': 'Remove Blank Pages',
  protect: 'Protect PDF',
  unlock: 'Unlock PDF',
  'file-manager': 'File Manager',
  recycle: 'Recycle Bin',
};

const ALL_IDS = GROUPS.flatMap(([, ids]) => ids);
const GROUP_OF = Object.fromEntries(GROUPS.flatMap(([group, ids]) => ids.map((id) => [id, group])));

export default function ToolsScreen({ onTool, onFileManager }) {
  const { t } = useI18n();
  const labelOf = (id) => {
    const key = `tool.${id}`;
    const translated = t(key);
    if (translated && translated !== key) return translated;
    return LABELS[id] || id;
  };
  const [query, setQuery] = useState('');
  const [favorites, setFavorites] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('docviewer-tool-favorites') || '[]');
      return Array.isArray(saved) ? saved.filter((id) => ALL_IDS.includes(id)) : [];
    } catch {
      return [];
    }
  });
  const usage = getToolUsage();
  const normalized = query.trim().toLowerCase();
  const matches = (id) => {
    if (!normalized) return true;
    return `${LABELS[id]} ${GROUP_OF[id] || ''}`.toLowerCase().includes(normalized);
  };
  const activate = (id) => {
    if (id === 'file-manager') onFileManager();
    else onTool(id);
  };
  const toggle = (id) => setFavorites((previous) => {
    const next = previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id];
    try {
      localStorage.setItem('docviewer-tool-favorites', JSON.stringify(next));
    } catch {
      /* Favorites stay for this session. */
    }
    return next;
  });
  const tile = (id) => {
    const label = labelOf(id);
    const favorite = favorites.includes(id);
    return (
      <div className="dv-tool-card" key={id}>
        <button type="button" className="dv-tool-card-main" onClick={() => activate(id)}>
          <span className="dv-tool-tile"><ToolArt id={id} size={22} /></span>
          <span className="dv-tool-label-text">{label}</span>
        </button>
        <button
          type="button"
          className={`dv-tool-fav ${favorite ? 'active' : ''}`}
          aria-label={favorite ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
          aria-pressed={favorite}
          onClick={() => toggle(id)}
        >
          <Star size={16} fill={favorite ? 'currentColor' : 'none'} />
        </button>
      </div>
    );
  };

  const searching = Boolean(normalized);
  const frequent = Object.entries(usage)
    .filter(([id, entry]) => ALL_IDS.includes(id) && entry?.count > 0 && matches(id))
    .sort(([, a], [, b]) => (b.count - a.count) || ((b.last || 0) - (a.last || 0)))
    .map(([id]) => id)
    .slice(0, 6);
  const favoriteTools = ALL_IDS.filter((id) => favorites.includes(id) && matches(id));
  const visibleGroups = GROUPS.map(([name, ids]) => [name, ids.filter(matches)]).filter(([, ids]) => ids.length > 0);
  const noResults = visibleGroups.length === 0 && frequent.length === 0 && favoriteTools.length === 0;

  return (
    <>
      <header className="dv-header dv-header-list">
        <div className="dv-list-title">
          <h1>{t('home.createConvert')}</h1>
          <span>{t('work.local')}</span>
        </div>
      </header>
      <main className="dv-main dv-tools-screen">
        <label className="dv-home-search dv-tools-search">
          <Search size={19} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search tools..."
            aria-label="Search tools"
            type="search"
          />
          {query && (
            <button type="button" className="dv-tools-clear" aria-label="Clear tool search" onClick={() => setQuery('')}>
              <X size={17} />
            </button>
          )}
        </label>

        {!searching && frequent.length > 0 && (
          <section>
            <h2 className="dv-section-title">Frequently used</h2>
            <div className="dv-tool-grid">{frequent.map(tile)}</div>
          </section>
        )}

        {!searching && favoriteTools.length > 0 && (
          <section>
            <h2 className="dv-section-title">Favorite tools</h2>
            <div className="dv-tool-grid">{favoriteTools.map(tile)}</div>
          </section>
        )}

        {visibleGroups.map(([name, ids]) => (
          <section key={name}>
            <h2 className="dv-section-title dv-tool-group-title">{name === 'CREATE' ? t('home.createConvert') : name === 'EDIT AND ORGANIZE' ? t('home.editManage') : name === 'FILE MANAGEMENT' ? t('settings.fileManager') : name}</h2>
            <div className="dv-tool-grid">
              {ids.map((id) => (
                <React.Fragment key={id}>{tile(id)}</React.Fragment>
              ))}
            </div>
          </section>
        ))}

        {noResults && (
          <div className="dv-empty">
            <span className="dv-empty-icon"><Search size={30} strokeWidth={1.5} /></span>
            <h3>No tools found</h3>
            <p>Try another name, or clear the search to see every offline tool.</p>
            <button type="button" onClick={() => setQuery('')}>Clear search</button>
          </div>
        )}

        {!query && visibleGroups.length > 0 && (
          <p className="dv-fineprint dv-tools-note">Every tool runs on this device. Tap the star on a tool to pin it to Favorite tools.</p>
        )}
      </main>
    </>
  );
}
