import React, { useState } from 'react';
import { BookOpen, X, List, LayoutGrid, ChevronRight, Search, SlidersHorizontal, MoreHorizontal, Star, FileSearch } from 'lucide-react';
import { FileIcon, ToolArt } from './FileIcon';
import FileThumb from './FileThumb';
import AppLogo from './AppLogo';
import { categories, createTools, editTools } from './tools';
import { formatDate, formatSize } from './store';
import { getPref } from './prefs';
import { useI18n } from './i18n';

const QUICK_ACTIONS = [
  ['scan-pdf', 'Scan PDF'],
  ['image-pdf', 'Image to PDF'],
  ['create-pdf', 'Create PDF'],
  ['merge', 'Merge PDF'],
];

function ReadingProgress({ progress }) {
  if (!getPref('readingProgress') || !progress || !progress.pages || progress.pages < 2) return null;
  const percent = Math.min(100, Math.max(0, progress.percent || Math.round((progress.page / progress.pages) * 100)));
  return (
    <span className="dv-reading-meta">
      <span className="dv-progress-track"><span style={{ width: `${percent}%` }} /></span>
      <small>Page {progress.page} of {progress.pages}</small>
    </span>
  );
}

export default function HomeScreen({
  files,
  folders = [],
  loading = false,
  banner,
  onDismissBanner,
  onSetDefault,
  onOpenCategory,
  onTool,
  onOpenSearch,
  onOpenRecent,
  appLogo,
  onOpenFile,
  onStar,
  onMore,
}) {
  const { t } = useI18n();
  const [listView, setListView] = useState(() => {
    try { return localStorage.getItem('docviewer-home-view') === 'list'; } catch { return false; }
  });
  const toggleView = () => setListView((prev) => {
    const next = !prev;
    try { localStorage.setItem('docviewer-home-view', next ? 'list' : 'grid'); } catch { /* optional */ }
    return next;
  });
  const counts = {
    all: files.length,
    pdf: files.filter((f) => f.type === 'pdf').length,
    word: files.filter((f) => f.type === 'word').length,
    excel: files.filter((f) => f.type === 'excel').length,
    ppt: files.filter((f) => f.type === 'ppt').length,
    txt: files.filter((f) => f.type === 'txt').length,
    starred: files.filter((f) => f.starred).length,
    directories: folders.length,
  };
  const continueFile = files
    .filter((file) => Boolean(file.lastOpenedAt) && !file.hiddenFromRecent)
    .slice()
    .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))[0] || null;
  const recent = files
    .filter((file) => !file.hiddenFromRecent)
    .slice()
    .sort((a, b) => (b.lastOpenedAt || b.updatedAt || 0) - (a.lastOpenedAt || a.updatedAt || 0))
    .slice(0, 4);
  const favorites = files.filter((file) => file.starred).slice(0, 3);
  const categoryLabel = (category) => t(category.labelKey);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <header className="dv-header">
        <div className="dv-brand" dir="ltr">
          <AppLogo variant={appLogo} size={34} />
          <span className="dv-brand-name">DOC<span>VIEWER</span></span>
        </div>
        <div className="dv-header-actions">
          <button
            type="button"
            aria-label={listView ? 'Switch to grid view' : 'Switch to list view'}
            aria-pressed={listView}
            onClick={toggleView}
          >
            {listView ? <LayoutGrid size={21} strokeWidth={2} /> : <List size={22} strokeWidth={2} />}
          </button>
        </div>
      </header>

      <div className="dv-home-top">
        <p className="dv-home-greeting">{greeting}</p>
        <button type="button" className="dv-home-search dv-home-search-trigger" onClick={onOpenSearch} aria-label={t('home.searchAria')}>
          <Search size={19} />
          <span>{t('recent.searchPlaceholder')}</span>
          <SlidersHorizontal size={18} />
        </button>
      </div>

      {banner && (
        <div className="dv-banner">
          <BookOpen size={19} strokeWidth={1.9} className="dv-banner-icon" />
          <strong>{t('home.banner')}</strong>
          <button className="dv-banner-set" onClick={onSetDefault}>
            {t('common.set')}
          </button>
          <button className="dv-banner-close" aria-label={t('common.dismiss')} onClick={onDismissBanner}>
            <X size={18} />
          </button>
        </div>
      )}

      <main className={`dv-main dv-home-main ${listView ? 'is-list' : ''}`}>
        {loading ? (
          <div className="dv-home-skeleton" aria-label="Loading your library" role="status">
            <span className="dv-skeleton dv-skel-title" />
            <div className="dv-skel-quick">{Array.from({ length: 4 }, (_, i) => <span key={i} className="dv-skeleton" />)}</div>
            <span className="dv-skeleton dv-skel-title" />
            <div className="dv-skel-cats">{Array.from({ length: 8 }, (_, i) => <span key={i} className="dv-skeleton" />)}</div>
          </div>
        ) : (
          <>
            {continueFile && (
              <section className="dv-continue-section" aria-label="Continue reading">
                <div className="dv-continue-card">
                  <button type="button" className="dv-continue-open" onClick={() => onOpenFile(continueFile)}>
                    <FileThumb file={continueFile} width={44} height={56} iconSize={38} />
                    <span className="dv-continue-copy">
                      <span className="dv-continue-eyebrow">Continue reading</span>
                      <strong>{continueFile.name}</strong>
                      <small>{(continueFile.ext || continueFile.type || 'FILE').toUpperCase()} · {formatDate(continueFile.lastOpenedAt)}</small>
                      {continueFile.type === 'pdf' && <ReadingProgress progress={continueFile.progress} />}
                    </span>
                  </button>
                  <div className="dv-continue-actions">
                    <button type="button" className="dv-continue-btn" onClick={() => onOpenFile(continueFile)}>Continue</button>
                    <button
                      type="button"
                      className="dv-row-action"
                      aria-label={`More actions for ${continueFile.name}`}
                      onClick={() => (onMore ? onMore(continueFile) : onOpenFile(continueFile))}
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  </div>
                </div>
              </section>
            )}

            <div className="dv-section-head-row">
              <h2 className="dv-section-title">{t('home.createConvert')}</h2>
            </div>
            <div className="dv-quick-actions">
              {QUICK_ACTIONS.map(([id]) => (
                <button type="button" key={id} className="dv-quick-action" onClick={() => onTool(id)}>
                  <span className="dv-quick-icon"><ToolArt id={id} size={21} /></span>
                  <span>{t(`tool.${id}`)}</span>
                </button>
              ))}
            </div>

            <div className="dv-section-head-row">
              <h2 className="dv-section-title">{t('home.allFiles')}</h2>
            </div>
            <div className="dv-categories">
              {categories.map((category) => (
                <button
                  type="button"
                  key={category.id}
                  className={`dv-category tint-${category.tint}`}
                  onClick={() => onOpenCategory(category.id)}
                >
                  <span className="dv-category-icon">
                    <FileIcon type={category.icon} size={29} />
                  </span>
                  <span className="dv-category-text">
                    <strong>{categoryLabel(category)}</strong>
                    <small>{counts[category.id]}</small>
                  </span>
                  {listView && <ChevronRight className="dv-row-chevron" size={18} strokeWidth={2} />}
                </button>
              ))}
            </div>

            <div className="dv-home-section-head">
              <h2 className="dv-section-title">{t('nav.recent')}</h2>
              <button type="button" onClick={onOpenRecent}>{t('cat.all')} <ChevronRight size={16} /></button>
            </div>
            {recent.length > 0 ? (
              <div className="dv-file-list dv-home-recent">
                {recent.map((file) => (
                  <div className="dv-file-row" key={file.id}>
                    <button type="button" className="dv-file-open" onClick={() => onOpenFile(file)}>
                      <FileThumb file={file} width={42} height={52} iconSize={38} />
                      <span className="dv-file-copy">
                        <strong>{file.name}</strong>
                        <small>{formatSize(file.size)} · {formatDate(file.lastOpenedAt || file.updatedAt)}</small>
                        {file.type === 'pdf' && <ReadingProgress progress={file.progress} />}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="dv-row-action"
                      aria-label={`More actions for ${file.name}`}
                      onClick={() => onMore ? onMore(file) : onOpenFile(file)}
                    >
                      <MoreHorizontal size={20} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="dv-empty compact dv-home-empty-card">
                <span className="dv-empty-icon"><FileSearch size={26} strokeWidth={1.6} /></span>
                <h3>{t('recent.emptyTitle')}</h3>
                <p>{t('recent.emptyBody')}</p>
                <button type="button" onClick={() => onOpenCategory('all')}>{t('home.allFiles')}</button>
              </div>
            )}

            {favorites.length > 0 && (
              <>
                <div className="dv-home-section-head">
                  <h2 className="dv-section-title">{t('cat.starred')}</h2>
                  <button type="button" onClick={() => onOpenCategory('starred')}>{t('cat.all')} <ChevronRight size={16} /></button>
                </div>
                <div className="dv-file-list dv-home-favorites">
                  {favorites.map((file) => (
                    <div className="dv-file-row" key={file.id}>
                      <button type="button" className="dv-file-open" onClick={() => onOpenFile(file)}>
                        <FileThumb file={file} width={42} height={52} iconSize={38} />
                        <span className="dv-file-copy">
                          <strong>{file.name}</strong>
                          <small>{formatSize(file.size)} · {formatDate(file.lastOpenedAt || file.updatedAt)}</small>
                        </span>
                      </button>
                      <button type="button" className="dv-row-action is-starred" aria-label={`Remove ${file.name} from favorites`} onClick={() => onStar(file)}>
                        <Star size={18} fill="#ffc247" />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

          </>
        )}
      </main>
    </>
  );
}
