import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Star,
  Trash2,
  X,
  FolderOpen,
  Folder,
  FolderPlus,
  Pencil,
  ArrowLeft,
  ArrowUpDown,
  ChevronRight,
  MoreHorizontal,
  LayoutGrid,
  List,
  Check,
  Copy,
  FolderInput,
  History,
  Files,
  Pin,
  Plus,
} from 'lucide-react';
import FileThumb from './FileThumb';
import { TYPE_LABEL, formatDate, formatSize } from './store';
import { useI18n } from './i18n';
import { Sheet } from './Sheets';
import { getPref, haptic } from './prefs';
import {
  FOLDER_COLORS,
  folderColorHex,
  getFolderPath,
  getFolderPathString,
  getFolderStats,
  isDescendantFolder,
} from './folderOps';

const SORT_KEY = 'docviewer-sort';
const VIEW_KEY = 'docviewer-recent-view';
const SORTS = ['updated', 'name', 'size', 'type'];
const SORT_LABEL = {
  updated: 'sort.updated',
  name: 'sort.name',
  size: 'sort.size',
};

function readSort() {
  try {
    const saved = localStorage.getItem(SORT_KEY);
    return SORTS.includes(saved) ? saved : 'updated';
  } catch {
    return 'updated';
  }
}

function compareFiles(sort) {
  return (a, b) => {
    let result = 0;
    if (sort === 'name') result = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    else if (sort === 'size') result = (b.size || 0) - (a.size || 0);
    else if (sort === 'type') result = (TYPE_LABEL[a.type] || 'File').localeCompare(TYPE_LABEL[b.type] || 'File');
    else result = (b.updatedAt || b.addedAt || 0) - (a.updatedAt || a.addedAt || 0);
    if (result !== 0) return result;
    if (sort === 'name') return (b.updatedAt || 0) - (a.updatedAt || 0);
    const byName = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    if (byName !== 0) return byName;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  };
}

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

export default function RecentScreen({
  files,
  folders = [],
  category,
  query,
  searchOpen,
  onQuery,
  onOpenFile,
  onStar,
  onMore,
  onBulkStar,
  onBulkMove,
  onBulkCopy,
  onBulkTrash,
  onBulkRemoveRecent,
  onImport,
  onImportToFolder,
  onAddExistingToFolder,
  onNewFolder,
  onRenameFolder,
  onUpdateFolderMeta,
  onDeleteFolder,
  onBrowseAll,
}) {
  const { t } = useI18n();
  const [sort, setSort] = useState(readSort);
  const [gridView, setGridView] = useState(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'grid'; } catch { return false; }
  });
  const [openFolderId, setOpenFolderId] = useState(null);
  const [folderDialog, setFolderDialog] = useState(null);
  const [folderMenu, setFolderMenu] = useState(null);
  const [folderAddOpen, setFolderAddOpen] = useState(false);
  const [existingPickerOpen, setExistingPickerOpen] = useState(false);
  const [existingSearch, setExistingSearch] = useState('');
  const [existingSelected, setExistingSelected] = useState([]);
  const [folderName, setFolderName] = useState('');
  const [folderColor, setFolderColor] = useState('orange');
  const [folderError, setFolderError] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [deleteMode, setDeleteMode] = useState('keep');
  const [typeFilter, setTypeFilter] = useState('all');
  const [selected, setSelected] = useState([]);
  const longPressTimer = useRef(null);
  const longPressFired = useRef(false);
  const searchRef = useRef(null);
  const folderInputRef = useRef(null);

  const isDirectories = category === 'directories';
  const isRecent = !category;
  const isStarred = category === 'starred';
  const isTypeCategory = ['pdf', 'word', 'excel', 'ppt', 'txt'].includes(category);
  const showChips = !isDirectories && !isTypeCategory;

  useEffect(() => {
    if (category !== 'directories') {
      setOpenFolderId(null);
      setFolderDialog(null);
      setFolderMenu(null);
      setFolderAddOpen(false);
      setExistingPickerOpen(false);
    }
    setTypeFilter('all');
    setSelected([]);
  }, [category]);

  useEffect(() => {
    setSelected([]);
  }, [typeFilter, query]);

  useEffect(() => {
    if (openFolderId && !folders.some((folder) => folder.id === openFolderId)) setOpenFolderId(null);
  }, [folders, openFolderId]);

  useEffect(() => {
    if (searchOpen) {
      const timer = setTimeout(() => searchRef.current?.focus(), 80);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [searchOpen]);

  useEffect(() => {
    setSelected((previous) => {
      const next = previous.filter((id) => files.some((file) => file.id === id));
      return next.length === previous.length ? previous : next;
    });
  }, [files]);

  useEffect(() => () => clearTimeout(longPressTimer.current), []);

  const activeFolder = isDirectories ? folders.find((folder) => folder.id === openFolderId) : null;
  const breadcrumbs = useMemo(
    () => (isDirectories && activeFolder ? getFolderPath(activeFolder.id, folders) : []),
    [isDirectories, activeFolder, folders],
  );

  function titleFor() {
    if (isDirectories) return activeFolder?.name || 'Folders';
    if (isStarred) return 'Favorites';
    if (category === 'all') return 'All Files';
    if (isTypeCategory) return TYPE_LABEL[category] || category.toUpperCase();
    return t('nav.recent');
  }
  const title = titleFor();

  const normalizedQuery = query.trim().toLowerCase();
  const matchesQuery = (value) => String(value || '').toLowerCase().includes(normalizedQuery);

  const visibleFolders = useMemo(() => {
    if (!isDirectories) return [];
    const currentParent = activeFolder ? activeFolder.id : null;
    const pool = normalizedQuery
      ? folders.filter((folder) => matchesQuery(folder.name))
      : folders.filter((folder) => (folder.parentId || null) === currentParent);
    return pool.slice().sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [folders, isDirectories, activeFolder, normalizedQuery]);

  const folderStatsMap = useMemo(() => {
    const map = {};
    for (const folder of folders) {
      map[folder.id] = getFolderStats(folder.id, folders, files);
    }
    return map;
  }, [folders, files]);

  const visible = useMemo(() => {
    return files
      .filter((file) => {
        if (isDirectories) {
          if (activeFolder) return file.folderId === activeFolder.id;
          return !file.folderId || !folders.some((folder) => folder.id === file.folderId);
        }
        if (isRecent) return !file.hiddenFromRecent;
        if (category === 'all') return true;
        if (isStarred) return Boolean(file.starred);
        return file.type === category;
      })
      .filter((file) => !showChips || typeFilter === 'all' || file.type === typeFilter)
      .filter((file) => matchesQuery(file.name))
      .sort(compareFiles(sort));
  }, [files, folders, category, query, sort, isDirectories, activeFolder, typeFilter, isRecent, isStarred, showChips]);

  const groups = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterday = today - 86400000;
    const week = today - 6 * 86400000;
    const labels = ['Today', 'Yesterday', 'This Week', 'Older'];
    const result = labels.map((label) => ({ label, files: [] }));
    visible.forEach((file) => {
      const stamp = file.lastOpenedAt || file.updatedAt || file.addedAt || 0;
      const date = new Date(stamp);
      const time = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
      const index = time >= today ? 0 : time >= yesterday ? 1 : time >= week ? 2 : 3;
      result[index].files.push(file);
    });
    return result.filter((group) => group.files.length);
  }, [visible]);

  const selectedFiles = useMemo(
    () => selected.map((id) => files.find((file) => file.id === id)).filter(Boolean),
    [selected, files],
  );
  const selectionMode = selected.length > 0;

  const existingCandidates = useMemo(() => {
    if (!activeFolder) return [];
    const q = existingSearch.trim().toLowerCase();
    return files
      .filter((f) => f.folderId !== activeFolder.id)
      .filter((f) => !q || String(f.name || '').toLowerCase().includes(q));
  }, [files, activeFolder, existingSearch]);

  function changeSort(event) {
    const next = SORTS.includes(event.target.value) ? event.target.value : 'updated';
    setSort(next);
    try { localStorage.setItem(SORT_KEY, next); } catch { /* session only */ }
  }

  function toggleView() {
    setGridView((value) => {
      const next = !value;
      try { localStorage.setItem(VIEW_KEY, next ? 'grid' : 'list'); } catch { /* optional */ }
      return next;
    });
  }

  function toggleSelect(id) {
    setSelected((previous) => (previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]));
  }

  function startLongPress(file) {
    longPressFired.current = false;
    clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      longPressFired.current = true;
      haptic(14);
      setSelected((previous) => (previous.includes(file.id) ? previous : [...previous, file.id]));
    }, 450);
  }

  function cancelLongPress() {
    clearTimeout(longPressTimer.current);
  }

  function handleRowClick(file) {
    if (longPressFired.current) {
      longPressFired.current = false;
      return;
    }
    if (selectionMode) {
      toggleSelect(file.id);
      return;
    }
    onOpenFile(file);
  }

  function startFolderDialog(mode, folder = null, parentId = null) {
    setFolderMenu(null);
    setFolderAddOpen(false);
    setFolderError('');
    setDeleteMode('keep');
    setFolderName(mode === 'rename' && folder ? folder.name : '');
    setFolderColor(folder?.color || 'orange');
    setFolderDialog({ mode, folder, parentId });
  }

  async function submitFolderDialog() {
    if (!folderDialog || folderBusy) return;
    setFolderBusy(true);
    setFolderError('');
    try {
      if (folderDialog.mode === 'create') {
        const folder = await onNewFolder(folderName, { parentId: folderDialog.parentId ?? (activeFolder?.id || null), color: folderColor });
        if (folder?.id) setOpenFolderId(folder.id);
      } else if (folderDialog.mode === 'rename') {
        if (onUpdateFolderMeta) await onUpdateFolderMeta(folderDialog.folder.id, { name: folderName, color: folderColor });
        else await onRenameFolder(folderDialog.folder.id, folderName);
      } else if (folderDialog.mode === 'delete') {
        if (openFolderId === folderDialog.folder.id || isDescendantFolder(openFolderId, folderDialog.folder.id, folders)) {
          setOpenFolderId(folderDialog.folder.parentId || null);
        }
        await onDeleteFolder(folderDialog.folder.id, { mode: deleteMode });
      }
      setFolderDialog(null);
    } catch (error) {
      setFolderError(error.message || t('folder.failed'));
    } finally {
      setFolderBusy(false);
    }
  }

  async function moveFolderTo(targetFolder, newParentId) {
    if (!onUpdateFolderMeta || folderBusy) return;
    setFolderBusy(true);
    setFolderError('');
    try {
      await onUpdateFolderMeta(targetFolder.id, { parentId: newParentId });
      setFolderDialog(null);
    } catch (error) {
      setFolderError(error.message || 'Could not move folder.');
    } finally {
      setFolderBusy(false);
    }
  }

  async function submitAddExisting() {
    if (!activeFolder || !existingSelected.length || !onAddExistingToFolder) return;
    await onAddExistingToFolder(existingSelected, activeFolder.id);
    setExistingSelected([]);
    setExistingSearch('');
    setExistingPickerOpen(false);
  }

  function runBulk(action) {
    const targets = selectedFiles;
    if (!targets.length || !action) return;
    setSelected([]);
    action(targets);
  }

  const headerCount = isDirectories && !activeFolder
    ? t('folder.headerCount', { 0: visibleFolders.length, 1: visible.length })
    : visible.length === 1
      ? t('recent.fileOne', { 0: visible.length })
      : t('recent.fileMany', { 0: visible.length });

  const renderFileRow = (file) => {
    const isSelected = selected.includes(file.id);
    const folder = file.folderId ? folders.find((item) => item.id === file.folderId) : null;
    const stamp = file.lastOpenedAt || file.updatedAt || file.addedAt;
    return (
      <div
        className={`dv-file-row ${isSelected ? 'is-selected' : ''} ${selectionMode ? 'selecting' : ''} ${gridView ? 'is-grid-row' : ''}`}
        key={file.id}
        onPointerDown={() => startLongPress(file)}
        onPointerMove={cancelLongPress}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerLeave={cancelLongPress}
        onContextMenu={(event) => {
          event.preventDefault();
          if (!selectionMode) setSelected([file.id]);
        }}
      >
        <button
          type="button"
          className="dv-file-open"
          onClick={() => handleRowClick(file)}
          aria-pressed={selectionMode ? isSelected : undefined}
        >
          {selectionMode && (
            <span className={`dv-select-check ${isSelected ? 'selected' : ''}`} aria-hidden="true">
              {isSelected && <Check size={14} strokeWidth={3} />}
            </span>
          )}
          <FileThumb file={file} width={gridView ? 56 : 42} height={gridView ? 70 : 52} iconSize={gridView ? 46 : 38} />
          <span className="dv-file-copy">
            <strong>{file.name}</strong>
            <small>
              {formatSize(file.size)} · {stamp ? formatDate(stamp) : '—'}
              {folder && !activeFolder ? ` · ${folder.name}` : ''}
            </small>
            {file.type === 'pdf' && <ReadingProgress progress={file.progress} />}
          </span>
        </button>
        {!selectionMode && (
          <>
            <button
              type="button"
              className={`dv-row-action ${file.starred ? 'is-starred' : ''}`}
              aria-label={file.starred ? t('recent.starRemoveAria', { 0: file.name }) : t('recent.starAddAria', { 0: file.name })}
              onClick={() => onStar(file)}
            >
              <Star size={18} fill={file.starred ? '#ffc247' : 'none'} />
            </button>
            <button
              type="button"
              className="dv-row-action"
              aria-label={`More actions for ${file.name}`}
              onClick={() => onMore(file)}
            >
              <MoreHorizontal size={20} />
            </button>
          </>
        )}
      </div>
    );
  };

  const formatFolderMeta = (folder) => {
    const stats = folderStatsMap[folder.id] || { fileCount: 0, directSubfolders: 0, totalBytes: 0 };
    const parts = [];
    if (stats.directSubfolders > 0) {
      parts.push(`${stats.directSubfolders} folder${stats.directSubfolders === 1 ? '' : 's'}`);
    }
    parts.push(`${stats.fileCount} file${stats.fileCount === 1 ? '' : 's'}`);
    if (stats.totalBytes > 0) parts.push(formatSize(stats.totalBytes));
    if (normalizedQuery && folder.parentId) parts.push(getFolderPathString(folder.parentId, folders));
    return parts.join(' · ');
  };

  const folderRows = visibleFolders.length > 0 && (
    <div className="dv-folder-list">
      {visibleFolders.map((folder) => {
        const hex = folderColorHex(folder.color);
        return (
          <div className="dv-folder-row" key={folder.id}>
            <button type="button" className="dv-folder-open" onClick={() => setOpenFolderId(folder.id)}>
              <span className="dv-folder-icon is-colored" style={{ '--folder-color': hex }}>
                <Folder size={23} strokeWidth={1.9} />
              </span>
              <span className="dv-file-copy">
                <span className="dv-folder-title-line">
                  <strong>{folder.name}</strong>
                  {folder.isPinned && <Pin size={13} className="dv-folder-pin-badge" aria-label="Pinned" />}
                </span>
                <small>{formatFolderMeta(folder)}</small>
              </span>
              <ChevronRight size={18} className="dv-folder-chevron" />
            </button>
            <button
              type="button"
              className="dv-row-action"
              aria-label={`More actions for folder ${folder.name}`}
              onClick={() => setFolderMenu(folder)}
            >
              <MoreHorizontal size={20} />
            </button>
          </div>
        );
      })}
    </div>
  );

  const dirBar = isDirectories && (
    <>
      {activeFolder && (
        <nav className="dv-folder-breadcrumbs" aria-label="Folder path">
          <button type="button" className="dv-crumb" onClick={() => setOpenFolderId(null)}>
            Folders
          </button>
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={crumb.id}>
                <ChevronRight size={14} className="dv-crumb-sep" aria-hidden="true" />
                <button
                  type="button"
                  className={`dv-crumb ${isLast ? 'is-current' : ''}`}
                  aria-current={isLast ? 'location' : undefined}
                  onClick={() => !isLast && setOpenFolderId(crumb.id)}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            );
          })}
        </nav>
      )}
      <div className="dv-dir-bar">
        {activeFolder ? (
          <>
            <button
              type="button"
              className="dv-dir-back"
              onClick={() => setOpenFolderId(activeFolder.parentId || null)}
            >
              <ArrowLeft size={17} /> Back
            </button>
            <span className="dv-dir-current" aria-current="location">
              {activeFolder.name}
            </span>
            <button
              type="button"
              className="dv-dir-action"
              aria-label={`More actions for folder ${activeFolder.name}`}
              onClick={() => setFolderMenu(activeFolder)}
            >
              <MoreHorizontal size={19} />
            </button>
          </>
        ) : (
          <>
            <span className="dv-dir-current dv-dir-root">Folders</span>
            <button type="button" className="dv-folder-new" onClick={() => startFolderDialog('create', null, null)}>
              <FolderPlus size={17} /> New folder
            </button>
          </>
        )}
      </div>
    </>
  );

  const isEmpty = isDirectories
    ? visibleFolders.length === 0 && visible.length === 0
    : visible.length === 0;

  let emptyTitle;
  let emptyBody;
  let emptyAction = null;
  let emptyIcon = <FolderOpen size={34} strokeWidth={1.5} />;
  if (query.trim()) {
    emptyTitle = t('recent.emptySearchTitle');
    emptyBody = t('recent.emptySearchBody');
    emptyAction = <button type="button" onClick={() => onQuery('')}>Clear search</button>;
  } else if (isRecent) {
    emptyTitle = 'No recent documents';
    emptyBody = 'Files you open will show up here. Removed recent history is still safe in All Files.';
    emptyIcon = <History size={34} strokeWidth={1.5} />;
    emptyAction = <button type="button" onClick={onBrowseAll}><Files size={17} /> Browse all files</button>;
  } else if (isDirectories && activeFolder) {
    emptyTitle = t('folder.emptyTitle');
    emptyBody = 'Add files from your device, move existing documents here, or create a subfolder.';
    emptyAction = (
      <button type="button" onClick={() => setFolderAddOpen(true)}>
        <Plus size={17} /> Add to folder
      </button>
    );
  } else if (isDirectories) {
    emptyTitle = t('folder.noneTitle');
    emptyBody = t('folder.noneBody');
    emptyIcon = <FolderPlus size={34} strokeWidth={1.5} />;
    emptyAction = <button type="button" onClick={() => startFolderDialog('create', null, null)}><FolderPlus size={17} /> {t('folder.new')}</button>;
  } else if (showChips && typeFilter !== 'all') {
    emptyTitle = `No ${TYPE_LABEL[typeFilter] || typeFilter} files here`;
    emptyBody = 'Try another file type filter or clear it to see every document in this view.';
    emptyAction = <button type="button" onClick={() => setTypeFilter('all')}>Show all types</button>;
  } else if (isStarred) {
    emptyTitle = 'No favorites yet';
    emptyBody = 'Tap the star on any document to keep it handy here.';
    emptyIcon = <Star size={34} strokeWidth={1.5} />;
    emptyAction = <button type="button" onClick={onBrowseAll}><Files size={17} /> Browse all files</button>;
  } else {
    emptyTitle = t('recent.emptyTitle');
    emptyBody = t('recent.emptyBody');
    emptyAction = <button type="button" onClick={onImport}><Upload size={17} /> {t('recent.openAFile')}</button>;
  }

  return (
    <>
      <header className="dv-header dv-header-list">
        <div className="dv-list-title">
          <h1>{title}</h1>
          <span>{headerCount}</span>
        </div>
      </header>

      <div className="dv-searchbar">
        <Search size={18} />
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="Search documents, folders..."
          aria-label={t('recent.searchAria')}
          type="search"
          enterKeyHint="search"
        />
        {query && (
          <button type="button" className="dv-search-clear" aria-label="Clear search" onClick={() => onQuery('')}>
            <X size={17} />
          </button>
        )}
        <button
          type="button"
          className="dv-view-toggle"
          aria-label={gridView ? 'List view' : 'Grid view'}
          aria-pressed={gridView}
          onClick={toggleView}
        >
          {gridView ? <List size={18} /> : <LayoutGrid size={18} />}
        </button>
      </div>

      <main className={`dv-main dv-recent ${gridView ? 'is-grid-view' : ''} ${selectionMode ? 'has-selection' : ''}`}>
        {showChips && (
          <div className="dv-filter-chips" role="group" aria-label="Filter by file type">
            {[['all', 'All'], ['pdf', 'PDF'], ['word', 'Word'], ['excel', 'Excel'], ['ppt', 'PPT'], ['txt', 'TXT']].map(([value, label]) => (
              <button
                type="button"
                key={value}
                className={typeFilter === value ? 'active' : ''}
                aria-pressed={typeFilter === value}
                onClick={() => setTypeFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="dv-list-actions">
          <span>{isDirectories && !activeFolder ? `${visibleFolders.length} folders` : t('recent.showing', { 0: visible.length })}</span>
          <div className="dv-list-tools">
            <label className="dv-sort">
              <ArrowUpDown size={14} />
              <select aria-label={t('recent.sortAria')} value={sort} onChange={changeSort}>
                {SORTS.map((value) => (
                  <option key={value} value={value}>
                    {value === 'type' ? 'Type' : t(SORT_LABEL[value])}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="dv-import-btn"
              onClick={() => (isDirectories && activeFolder ? folderInputRef.current?.click() : onImport())}
            >
              <Upload size={16} /> {t('recent.openFile')}
            </button>
          </div>
        </div>

        {dirBar}

        {isEmpty ? (
          <div className="dv-empty">
            <span className="dv-empty-icon">{emptyIcon}</span>
            <h3>{emptyTitle}</h3>
            <p>{emptyBody}</p>
            {emptyAction}
          </div>
        ) : (
          <>
            {isDirectories && folderRows}
            {isDirectories && visibleFolders.length > 0 && visible.length > 0 && (
              <h2 className="dv-subhead">{activeFolder ? 'Files' : t('folder.looseFiles')}</h2>
            )}
            {groups.map((group) => (
              <section className="dv-date-group" key={group.label}>
                <h2 className="dv-date-heading">{group.label}</h2>
                <div className={`dv-file-list ${gridView ? 'is-grid' : ''}`}>
                  {group.files.map(renderFileRow)}
                </div>
              </section>
            ))}
          </>
        )}
      </main>

      {isDirectories && activeFolder && !selectionMode && (
        <button
          type="button"
          className="dv-folder-fab"
          aria-label="Add files or subfolder"
          onClick={() => setFolderAddOpen(true)}
        >
          <Plus size={26} strokeWidth={2.4} />
        </button>
      )}

      <input
        ref={folderInputRef}
        type="file"
        hidden
        multiple
        data-testid="folder-device-files"
        accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.md,.html,.htm,.rtf,image/*"
        onChange={(event) => {
          const picked = Array.from(event.target.files || []);
          event.target.value = '';
          if (picked.length && activeFolder) {
            if (onImportToFolder) onImportToFolder(picked, activeFolder.id);
            else onImport(picked);
          }
        }}
      />

      {selectionMode && (
        <div className="dv-bulk-bar" role="toolbar" aria-label="Bulk actions">
          <button type="button" className="dv-bulk-close" aria-label="Cancel selection" onClick={() => setSelected([])}>
            <X size={20} />
          </button>
          <span className="dv-bulk-count">{selected.length} selected</span>
          <button
            type="button"
            className="dv-bulk-all"
            onClick={() => {
              const ids = visible.map((file) => file.id);
              setSelected(selected.length === ids.length ? [] : ids);
            }}
          >
            {selected.length === visible.length ? 'None' : 'All'}
          </button>
          <div className="dv-bulk-actions">
            <button type="button" onClick={() => runBulk(onBulkStar)}>
              <Star size={18} /><span>Favorite</span>
            </button>
            <button type="button" onClick={() => runBulk(onBulkMove)}>
              <FolderInput size={18} /><span>Move</span>
            </button>
            {onBulkCopy && (
              <button type="button" onClick={() => runBulk(onBulkCopy)}>
                <Copy size={18} /><span>Copy</span>
              </button>
            )}
            <button type="button" onClick={() => runBulk(onBulkRemoveRecent)}>
              <History size={18} /><span>Hide</span>
            </button>
            <button type="button" className="danger" onClick={() => runBulk(onBulkTrash)}>
              <Trash2 size={18} /><span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {folderAddOpen && activeFolder && (
        <Sheet title={`Add to ${activeFolder.name}`} onClose={() => setFolderAddOpen(false)}>
          <div className="dv-folder-action-list">
            <button
              type="button"
              className="dv-folder-action-btn"
              onClick={() => {
                setFolderAddOpen(false);
                folderInputRef.current?.click();
              }}
            >
              <Upload size={19} /> Add Files from Device
            </button>
            <button
              type="button"
              className="dv-folder-action-btn"
              onClick={() => {
                setFolderAddOpen(false);
                setExistingSelected([]);
                setExistingSearch('');
                setExistingPickerOpen(true);
              }}
            >
              <Files size={19} /> Add Existing DOCVIEWER Files
            </button>
            <button
              type="button"
              className="dv-folder-action-btn"
              onClick={() => startFolderDialog('create', null, activeFolder.id)}
            >
              <FolderPlus size={19} /> Create Subfolder
            </button>
          </div>
        </Sheet>
      )}

      {existingPickerOpen && activeFolder && (
        <Sheet
          title={`Add existing files to ${activeFolder.name}`}
          subtitle="Select documents to move into this folder"
          onClose={() => setExistingPickerOpen(false)}
          footer={
            <button
              type="button"
              className="dv-primary"
              disabled={!existingSelected.length}
              onClick={submitAddExisting}
            >
              Add {existingSelected.length || ''} file{existingSelected.length === 1 ? '' : 's'}
            </button>
          }
        >
          <label className="dv-field">
            <span>Search library</span>
            <input
              value={existingSearch}
              placeholder="Filter files by name..."
              onChange={(event) => setExistingSearch(event.target.value)}
            />
          </label>
          <div className="dv-existing-picker">
            {existingCandidates.length === 0 ? (
              <p className="dv-sheet-text">No other files available to add.</p>
            ) : (
              existingCandidates.map((file) => {
                const checked = existingSelected.includes(file.id);
                return (
                  <button
                    key={file.id}
                    type="button"
                    className={`dv-existing-item ${checked ? 'is-checked' : ''}`}
                    aria-pressed={checked}
                    onClick={() =>
                      setExistingSelected((prev) =>
                        prev.includes(file.id) ? prev.filter((id) => id !== file.id) : [...prev, file.id],
                      )
                    }
                  >
                    <span className={`dv-select-check ${checked ? 'selected' : ''}`} aria-hidden="true">
                      {checked && <Check size={14} strokeWidth={3} />}
                    </span>
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <strong>{file.name}</strong>
                      <small>{formatSize(file.size)} · {file.folderId ? getFolderPathString(file.folderId, folders) : 'Library Root'}</small>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </Sheet>
      )}

      {folderMenu && (
        <Sheet
          title={folderMenu.name}
          subtitle={formatFolderMeta(folderMenu)}
          onClose={() => setFolderMenu(null)}
        >
          <div className="dv-folder-action-list">
            <button
              type="button"
              className="dv-folder-action-btn"
              onClick={() => {
                const id = folderMenu.id;
                setFolderMenu(null);
                setOpenFolderId(id);
              }}
            >
              <FolderOpen size={19} /> Open folder
            </button>
            <button
              type="button"
              className="dv-folder-action-btn"
              onClick={() => startFolderDialog('rename', folderMenu)}
            >
              <Pencil size={19} /> Rename & Color
            </button>
            {onUpdateFolderMeta && (
              <button
                type="button"
                className="dv-folder-action-btn"
                onClick={() => {
                  const target = folderMenu;
                  setFolderMenu(null);
                  onUpdateFolderMeta(target.id, { isPinned: !target.isPinned });
                }}
              >
                <Pin size={19} /> {folderMenu.isPinned ? 'Unpin folder' : 'Pin folder'}
              </button>
            )}
            <button
              type="button"
              className="dv-folder-action-btn"
              onClick={() => startFolderDialog('create', null, folderMenu.id)}
            >
              <FolderPlus size={19} /> Create Subfolder
            </button>
            {onUpdateFolderMeta && (
              <button
                type="button"
                className="dv-folder-action-btn"
                onClick={() => startFolderDialog('move', folderMenu)}
              >
                <FolderInput size={19} /> Move Folder
              </button>
            )}
            <button
              type="button"
              className="dv-folder-action-btn danger"
              onClick={() => startFolderDialog('delete', folderMenu)}
            >
              <Trash2 size={19} /> Delete Folder
            </button>
          </div>
          {onUpdateFolderMeta && (
            <div className="dv-folder-colors" role="radiogroup" aria-label="Quick folder color">
              {FOLDER_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`dv-folder-swatch ${(folderMenu.color || 'orange') === c.id ? 'active' : ''}`}
                  style={{ '--swatch': c.hex }}
                  aria-label={c.label}
                  aria-checked={(folderMenu.color || 'orange') === c.id}
                  role="radio"
                  onClick={() => {
                    const target = folderMenu;
                    setFolderMenu({ ...target, color: c.id });
                    onUpdateFolderMeta(target.id, { color: c.id });
                  }}
                />
              ))}
            </div>
          )}
        </Sheet>
      )}

      {folderDialog && folderDialog.mode === 'move' && (
        <Sheet
          title={`Move "${folderDialog.folder.name}"`}
          subtitle="Choose a new parent folder"
          onClose={() => !folderBusy && setFolderDialog(null)}
        >
          <div className="dv-move-list">
            <button
              type="button"
              className={`dv-choice ${!folderDialog.folder.parentId ? 'selected' : ''}`}
              disabled={folderBusy}
              onClick={() => moveFolderTo(folderDialog.folder, null)}
            >
              <span className="dv-move-choice">
                <FolderOpen size={19} />
                <strong>Library Root</strong>
              </span>
            </button>
            {folders
              .filter((candidate) => !isDescendantFolder(candidate.id, folderDialog.folder.id, folders))
              .map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  className={`dv-choice ${folderDialog.folder.parentId === candidate.id ? 'selected' : ''}`}
                  disabled={folderBusy}
                  onClick={() => moveFolderTo(folderDialog.folder, candidate.id)}
                >
                  <span className="dv-move-choice">
                    <span style={{ color: folderColorHex(candidate.color), display: 'inline-flex' }}>
                      <Folder size={19} />
                    </span>
                    <strong>{getFolderPathString(candidate.id, folders)}</strong>
                  </span>
                </button>
              ))}
          </div>
          {folderError && <p role="alert" className="dv-tool-error">{folderError}</p>}
        </Sheet>
      )}

      {folderDialog && folderDialog.mode !== 'move' && (
        <Sheet
          title={
            folderDialog.mode === 'create' && folderDialog.parentId
              ? 'Create Subfolder'
              : t(`folder.${folderDialog.mode}Title`)
          }
          onClose={() => !folderBusy && setFolderDialog(null)}
          footer={
            <button
              type="button"
              className={`dv-primary ${folderDialog.mode === 'delete' ? 'dv-danger' : ''}`}
              disabled={folderBusy || (folderDialog.mode !== 'delete' && !folderName.trim())}
              onClick={submitFolderDialog}
            >
              {folderDialog.mode === 'delete'
                ? (deleteMode === 'trash' ? 'Delete folder & move files to Bin' : 'Delete folder (Keep files)')
                : t(`folder.${folderDialog.mode}Action`)}
            </button>
          }
        >
          {folderDialog.mode === 'delete' ? (
            <>
              <p className="dv-sheet-text">{t('folder.deleteBody', { 0: folderDialog.folder.name })}</p>
              <div className="dv-delete-choice-group" role="radiogroup" aria-label="What to do with documents">
                <button
                  type="button"
                  className={`dv-choice ${deleteMode === 'keep' ? 'selected' : ''}`}
                  role="radio"
                  aria-checked={deleteMode === 'keep'}
                  onClick={() => setDeleteMode('keep')}
                >
                  <strong>Keep documents</strong>
                  <small>Move documents inside this folder back to Library Root.</small>
                </button>
                <button
                  type="button"
                  className={`dv-choice ${deleteMode === 'trash' ? 'selected' : ''}`}
                  role="radio"
                  aria-checked={deleteMode === 'trash'}
                  onClick={() => setDeleteMode('trash')}
                >
                  <strong>Move documents to Recycle Bin</strong>
                  <small>You can still restore them later from Recycle Bin.</small>
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="dv-field">
                <span>{t('folder.nameLabel')}</span>
                <input
                  autoFocus
                  value={folderName}
                  maxLength={80}
                  placeholder={t('folder.namePlaceholder')}
                  onChange={(event) => setFolderName(event.target.value)}
                  onKeyDown={(event) => event.key === 'Enter' && submitFolderDialog()}
                />
              </label>
              <div className="dv-folder-colors" role="radiogroup" aria-label="Folder color">
                {FOLDER_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`dv-folder-swatch ${folderColor === c.id ? 'active' : ''}`}
                    style={{ '--swatch': c.hex }}
                    aria-label={c.label}
                    aria-checked={folderColor === c.id}
                    role="radio"
                    onClick={() => setFolderColor(c.id)}
                  />
                ))}
              </div>
            </>
          )}
          {folderError && <p role="alert" className="dv-tool-error">{folderError}</p>}
        </Sheet>
      )}
    </>
  );
}
