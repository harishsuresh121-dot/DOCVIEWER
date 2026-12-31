import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Home, Clock, Settings as SettingsIcon, Wrench, Plus, ScanLine, FilePlus2, ImagePlus, FolderPlus, Upload } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import HomeScreen from './HomeScreen';
import PermissionScreen from './PermissionScreen';
import {
  ConfirmDialog,
  CreatePdfSheet,
  CreateTextSheet,
  FileActionsSheet,
  FileInfoSheet,
  InfoSheet,
  RecycleSheet,
  Sheet,
  StorageSheet,
} from './Sheets';
import { FileIcon } from './FileIcon';
import {
  deleteFile,
  deleteFolderRecord,
  deleteTrash,
  emptyTrashStore,
  formatSize,
  isSupported,
  loadFiles,
  loadFolders,
  loadTrash,
  makeFileRecord,
  saveFile,
  saveFolder,
  saveTrash,
  shareFile,
  shareText,
} from './store';
import { validRename } from './fileNames';
import { getLang, useI18n } from './i18n';
import AppLogo, { APP_LOGOS, DEFAULT_APP_LOGO } from './AppLogo';
import { applyAppearance, getPrefs, recordToolUsage, savePrefs, haptic } from './prefs';
import { clearThumbnailCache, dropThumbnail } from './thumbnails';
import { drafts, DRAFT_KEYS } from './drafts';
import {
  cleanupIncomingTemp,
  readIncomingAsFile,
  resolveIncomingFileName,
  startIncomingFileListener,
} from './incomingFiles';
import { saveConvertedFile } from './fileSaveService';
import {
  FOLDER_COLORS,
  collectSubtreeFolderIds,
  folderColorHex,
  getFolderPathString,
  isDescendantFolder,
  resolveCopyName,
  validateFolderName,
} from './folderOps';
import './docviewer.css';

const ToolWorkbench = lazy(() => import('./ToolWorkbench'));
const BatchConvert = lazy(() => import('./BatchConvert'));
const OcrTool = lazy(() => import('./OcrTool'));
const RecentScreen = lazy(() => import('./RecentScreen'));
const SettingsScreen = lazy(() => import('./SettingsScreen'));
const ToolsScreen = lazy(() => import('./ToolsScreen'));
const ViewerModal = lazy(() => import('./ViewerModal'));
const ScannerSheet = lazy(() => import('./ScannerSheet'));

const MAX_FILE_SIZE = 80 * 1024 * 1024;

function BottomNav({ tab, onChange }) {
  const { t } = useI18n();
  const items = [
    [Home, 'home'],
    [Clock, 'recent'],
    [Plus, 'create'],
    [Wrench, 'tools'],
    [SettingsIcon, 'settings'],
  ];
  return (
    <nav className="dv-bottom" aria-label={t('nav.mainLabel')}>
      {items.map(([Icon, key]) => (
        <button
          key={key}
          className={`${tab === key ? 'current' : ''} ${key === 'create' ? 'dv-nav-create' : ''}`}
          aria-current={tab === key ? 'page' : undefined}
          aria-label={key === 'create' ? 'Create' : undefined}
          onClick={() => {
            haptic(6);
            if (key === 'create') onChange('create');
            else onChange(key);
          }}
        >
          <Icon size={key === 'create' ? 24 : 21} strokeWidth={2} fill={tab === key && key === 'home' ? 'currentColor' : 'none'} />
          <span>{key === 'create' ? 'Create' : key === 'tools' ? 'Tools' : t(`nav.${key}`)}</span>
        </button>
      ))}
    </nav>
  );
}

function copyNameFor(file, existing) {
  const dot = file.name.lastIndexOf('.');
  const base = dot > 0 ? file.name.slice(0, dot) : file.name;
  const ext = dot > 0 ? file.name.slice(dot) : '';
  const names = new Set(existing.map((item) => item.name.toLowerCase()));
  let candidate = `${base} copy${ext}`;
  let index = 2;
  while (names.has(candidate.toLowerCase())) {
    candidate = `${base} copy ${index}${ext}`;
    index += 1;
  }
  return candidate;
}

export default function App() {
  const { t, lang, dir } = useI18n();
  const [files, setFiles] = useState([]);
  const [folders, setFolders] = useState([]);
  const [trash, setTrash] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState('home');
  const [createOpen, setCreateOpen] = useState(false);
  const [category, setCategory] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [showSplash, setShowSplash] = useState(true);
  const [showPermission, setShowPermission] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [info, setInfo] = useState(null);
  const [workTool, setWorkTool] = useState(null);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [createPdf, setCreatePdf] = useState(false);
  const [createTxt, setCreateTxt] = useState(false);
  const [recycleOpen, setRecycleOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [toast, setToast] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [actionFile, setActionFile] = useState(null);
  const [infoFile, setInfoFile] = useState(null);
  const [moveFiles, setMoveFiles] = useState(null);
  const [moveName, setMoveName] = useState('');
  const [moveError, setMoveError] = useState('');
  const [moveBusy, setMoveBusy] = useState(false);
  const [folderCreateOpen, setFolderCreateOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState('orange');
  const [newFolderError, setNewFolderError] = useState('');
  const [newFolderBusy, setNewFolderBusy] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const [storageInfo, setStorageInfo] = useState(null);
  const [incomingBatch, setIncomingBatch] = useState(null);
  const [banner, setBanner] = useState(() => localStorage.getItem('docviewer-banner') !== '0');
  const [theme, setTheme] = useState(() => localStorage.getItem('docviewer-theme') || 'dark');
  const [resolvedTheme, setResolvedTheme] = useState(() => document.documentElement.dataset.dvTheme || 'dark');
  const [prefs, setPrefs] = useState(() => getPrefs());
  const [appLogo, setAppLogo] = useState(() => {
    try {
      const saved = localStorage.getItem('docviewer-logo');
      return APP_LOGOS.some((logo) => logo.id === saved) ? saved : DEFAULT_APP_LOGO;
    } catch {
      return DEFAULT_APP_LOGO;
    }
  });
  const [awake, setAwake] = useState(false);

  const allInput = useRef(null);
  const wakeLock = useRef(null);
  const backHandlerRef = useRef(() => false);
  const tabHistoryRef = useRef([]);
  const lastTabRef = useRef(tab);
  if (lastTabRef.current !== tab) {
    if (lastTabRef.current && tab !== lastTabRef.current) {
      if (tab === 'home') {
        tabHistoryRef.current = [];
      } else {
        tabHistoryRef.current = [...tabHistoryRef.current.slice(-8), lastTabRef.current];
      }
    }
    lastTabRef.current = tab;
  }

  // Always-current mobile swipe/hardware back handler.
  // Returns true if it closed a screen/sheet or navigated back, false only on root Home.
  backHandlerRef.current = () => {
    if (showPermission) { setShowPermission(false); return true; }
    if (incomingBatch) { setIncomingBatch(null); return true; }
    if (confirmDialog) { setConfirmDialog(null); return true; }
    if (actionFile) { setActionFile(null); return true; }
    if (infoFile) { setInfoFile(null); return true; }
    if (renameTarget) { setRenameTarget(null); return true; }
    if (moveFiles) { setMoveFiles(null); return true; }
    if (folderCreateOpen) { setFolderCreateOpen(false); return true; }
    if (storageOpen) { setStorageOpen(false); return true; }
    if (info) { setInfo(null); return true; }
    if (createOpen) { setCreateOpen(false); return true; }
    if (scannerOpen) { setScannerOpen(false); return true; }
    if (recycleOpen) { setRecycleOpen(false); return true; }
    if (createPdf) { setCreatePdf(false); return true; }
    if (createTxt) { setCreateTxt(false); return true; }
    if (workTool) { setWorkTool(null); return true; }
    if (viewer) { setViewer(null); return true; }
    if (searchOpen) { setSearchOpen(false); setQuery(''); return true; }
    if (category !== null) { setCategory(null); return true; }
    if (tab !== 'home') {
      const prev = tabHistoryRef.current.pop();
      lastTabRef.current = prev || 'home';
      setTab(prev || 'home');
      return true;
    }
    return false;
  };

  useEffect(() => {
    window.__dvHandleBack = () => backHandlerRef.current();
    // Seed a guard history entry so mobile browser swipe-back triggers popstate
    // instead of immediately exiting the app / closing the tab.
    try {
      if (!window.history.state?.dvGuard) {
        window.history.pushState({ dvGuard: true }, '');
      }
    } catch { /* ignore */ }
    const onPopState = () => {
      const handled = backHandlerRef.current();
      if (handled) {
        try { window.history.pushState({ dvGuard: true }, ''); } catch { /* ignore */ }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      delete window.__dvHandleBack;
      window.removeEventListener('popstate', onPopState);
    };
  }, []);
  const toastTimer = useRef(null);
  const progressTimers = useRef({});
  // Folder actions can chain (create, then immediately move a file into it) before React re-renders,
  // so keep a synchronous copy of the folder list for lookups and duplicate checks.
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const filesRef = useRef(files);
  filesRef.current = files;
  const viewerRef = useRef(viewer);
  viewerRef.current = viewer;

  const notify = useCallback((message, action = null) => {
    setToast({ message, action });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), action ? 6500 : 4200);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setShowSplash(false);
      if (localStorage.getItem('docviewer-onboarded') !== '1') setShowPermission(true);
    }, 500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [savedFiles, savedTrash, savedFolders] = await Promise.all([loadFiles(), loadTrash(), loadFolders()]);
        if (!mounted) return;
        setFiles(savedFiles.sort((a, b) => b.updatedAt - a.updatedAt));
        setTrash(savedTrash.sort((a, b) => b.deletedAt - a.deletedAt));
        const loadedFolders = savedFolders.sort((a, b) => a.name.localeCompare(b.name));
        foldersRef.current = loadedFolders;
        setFolders(loadedFolders);
        if (savedFiles.length === 0 && !localStorage.getItem('docviewer-seeded')) {
          localStorage.setItem('docviewer-seeded', '1');
          try {
            // Sample files are always in English: jsPDF's built-in fonts cannot shape Indic scripts.
            const { textToPdf } = await import('./pdfTools');
            const welcome = await textToPdf({
              title: 'Welcome to DOCVIEWER',
              body:
                'Your documents, one tap away.\n\n' +
                'Open PDF, Word, Excel, PowerPoint and text files from this device. Use Create & Convert to turn images and notes into clean PDFs.\n\n' +
                'Your documents and every tool stay 100% offline on this device. No account, no cloud, and no uploads.\n\n' +
                'Tips\n' +
                '• Tap the search field to find any file instantly.\n' +
                '• Star a file to keep it in Favorites.\n' +
                '• Removed files wait in the Recycle bin before they are deleted.\n' +
                '• Long-press a file in Recent to select several files.',
            });
            const welcomeRecord = await makeFileRecord(
              new File([welcome], 'Welcome to DOCVIEWER.pdf', { type: 'application/pdf' }),
            );
            const guideRecord = await makeFileRecord(
              new File(
                [
                  'DOCVIEWER quick start\n\n' +
                    '1. Open a file from your library or from Recent.\n' +
                    '2. Tap any category to filter your library.\n' +
                    '3. Use Image to PDF to turn photos into a document.\n' +
                    '4. Long-press a file in Recent for multi-select actions.\n' +
                    '5. Swipe up in the PDF reader; your reading position is remembered.\n\n' +
                    'Your files never leave this device.',
                ],
                'Getting started.txt',
                { type: 'text/plain' },
              ),
            );
            await Promise.all([saveFile(welcomeRecord), saveFile(guideRecord)]);
            if (mounted) setFiles([welcomeRecord, guideRecord]);
          } catch {
            /* Samples are optional. */
          }
        }
      } catch {
        notify(t('toast.storageUnavailable'));
      } finally {
        if (mounted) setLoaded(true);
      }
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notify]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const resolved = theme === 'system' ? (media.matches ? 'light' : 'dark') : theme;
      setResolvedTheme(resolved);
      document.documentElement.dataset.dvTheme = resolved;
      document.documentElement.style.colorScheme = resolved;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', resolved === 'light' ? '#f6f6f8' : '#111214');
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('docviewer-theme', theme);
  }, [theme]);

  useEffect(() => {
    applyAppearance(prefs, resolvedTheme);
  }, [prefs, resolvedTheme]);

  useEffect(() => {
    const logo = APP_LOGOS.find((item) => item.id === appLogo) || APP_LOGOS[0];
    document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]').forEach((link) => {
      link.href = logo.src;
      link.type = 'image/png';
    });
  }, [appLogo]);

  useEffect(
    () => () => {
      wakeLock.current?.release?.();
      clearTimeout(toastTimer.current);
      Object.values(progressTimers.current).forEach(clearTimeout);
    },
    [],
  );

  useEffect(() => {
    const openDescriptorDirect = async (descriptor) => {
      if (!descriptor) return;
      if (descriptor.error || !descriptor.ok) {
        notify(descriptor.error || 'Unable to access this document. Please select the file again.');
        cleanupIncomingTemp(descriptor);
        return;
      }
      setBusy(t('busy.addingOne'));
      try {
        const file = await readIncomingAsFile(descriptor);
        if (file.size > MAX_FILE_SIZE) {
          notify(t('toast.tooLarge', { 0: file.name }));
          return;
        }
        // Deduplicate against an existing matching record (same name & size) instead of creating copies.
        const existing = filesRef.current.find((item) => item.name === file.name && item.size === file.size);
        if (existing) {
          setShowPermission(false);
          await openFile(existing);
          return;
        }
        const record = await makeFileRecord(file);
        await saveFile(record);
        setFiles((previous) => [record, ...previous]);
        setShowPermission(false);
        await openFile(record);
      } catch (err) {
        notify(err?.message || 'Unable to open this document. Please select the file again.');
      } finally {
        setBusy('');
        cleanupIncomingTemp(descriptor);
      }
    };

    return startIncomingFileListener((batch) => {
      const items = Array.isArray(batch?.items) ? batch.items : [];
      if (!items.length) return;
      // Preserve reading position of any currently open document before switching.
      if (viewerRef.current?.id) {
        const latestOpen = filesRef.current.find((item) => item.id === viewerRef.current.id);
        if (latestOpen) saveFile(latestOpen).catch(() => {});
      }
      if (items.length === 1) {
        openDescriptorDirect(items[0]);
      } else {
        setShowPermission(false);
        setIncomingBatch(
          items.map((item, idx) => {
            const meta = resolveIncomingFileName(item.name, item.signatureHex, item.mime);
            return { ...item, _id: `${batch.fingerprint || 'b'}-${idx}`, _meta: meta };
          }),
        );
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const storageBytes = files.reduce((total, file) => total + (file.size || 0), 0);
  const trashBytes = trash.reduce((total, file) => total + (file.size || 0), 0);
  const showDefaultBanner = banner && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (!navigator.storage?.estimate) return;
        const result = await navigator.storage.estimate();
        if (alive) setStorageInfo({ usage: result.usage || 0, quota: result.quota || 0 });
      } catch {
        /* Storage estimate is optional. */
      }
    })();
    return () => {
      alive = false;
    };
  }, [storageBytes, trashBytes]);

  function currentFile(fileOrId) {
    const id = typeof fileOrId === 'string' ? fileOrId : fileOrId?.id;
    return filesRef.current.find((item) => item.id === id) || (typeof fileOrId === 'object' ? fileOrId : null);
  }

  function persistProgressSoon(fileId) {
    clearTimeout(progressTimers.current[fileId]);
    progressTimers.current[fileId] = setTimeout(() => {
      const latest = filesRef.current.find((item) => item.id === fileId);
      if (latest) saveFile(latest).catch(() => {});
    }, 500);
  }

  function updateProgress(fileId, page, pages) {
    if (!getPrefs().readingProgress || !pages) return;
    const safePage = Math.min(Math.max(1, Number(page) || 1), pages);
    const progress = { page: safePage, pages, percent: Math.round((safePage / pages) * 100), updatedAt: Date.now() };
    setFiles((previous) => previous.map((item) => (item.id === fileId ? { ...item, progress } : item)));
    setViewer((current) => (current && current.id === fileId ? { ...current, progress } : current));
    persistProgressSoon(fileId);
  }

  async function importFiles(list, { openFirst = false, folderId = null } = {}) {
    const incoming = Array.from(list || []);
    if (!incoming.length) return [];
    const accepted = [];
    for (const file of incoming) {
      if (!isSupported(file.name)) {
        notify(t('toast.unsupported', { 0: file.name }));
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        notify(t('toast.tooLarge', { 0: file.name }));
        continue;
      }
      accepted.push(file);
    }
    if (!accepted.length) return [];
    setBusy(accepted.length === 1 ? t('busy.addingOne') : t('busy.addingMany', { 0: accepted.length }));
    const records = [];
    for (const file of accepted) {
      try {
        const record = await makeFileRecord(file, folderId ? { folderId } : {});
        await saveFile(record);
        records.push(record);
      } catch {
        notify(t('toast.saveFailed', { 0: file.name }));
      }
    }
    setBusy('');
    if (records.length) {
      setFiles((previous) => [...records, ...previous]);
      const targetFolder = folderId ? foldersRef.current.find((f) => f.id === folderId) : null;
      if (targetFolder) {
        notify(records.length === 1 ? `Added "${records[0].name}" to ${targetFolder.name}.` : `Added ${records.length} files to ${targetFolder.name}.`);
      } else {
        notify(records.length === 1 ? t('toast.addedOne') : t('toast.addedMany', { 0: records.length }));
      }
      if (openFirst) openFile(records[0]);
    }
    return records;
  }

  async function openFile(file) {
    if (!file) return;
    const latest = currentFile(file);
    if (!latest) return;
    const next = { ...latest, lastOpenedAt: Date.now(), hiddenFromRecent: false };
    setFiles((previous) => previous.map((item) => (item.id === next.id ? next : item)));
    setViewer(next);
    try {
      await saveFile(next);
    } catch {
      /* The viewer still opens even if the timestamp could not be saved. */
    }
  }

  function sortFolders(list) {
    return list.slice().sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  async function createFolder(name, { parentId = null, color = 'orange' } = {}) {
    const safeParentId = parentId && foldersRef.current.some((f) => f.id === parentId) ? parentId : null;
    const check = validateFolderName(name, foldersRef.current, { parentId: safeParentId });
    if (!check.ok) throw new Error(check.error);
    const now = Date.now();
    const folder = {
      id: crypto.randomUUID(),
      name: check.name,
      parentId: safeParentId,
      color: FOLDER_COLORS.some((c) => c.id === color) ? color : 'orange',
      isPinned: false,
      starred: false,
      createdAt: now,
      updatedAt: now,
    };
    await saveFolder(folder);
    const nextFolders = sortFolders([...foldersRef.current, folder]);
    foldersRef.current = nextFolders;
    setFolders(nextFolders);
    return folder;
  }

  async function submitCreateFolder() {
    if (newFolderBusy) return;
    setNewFolderBusy(true);
    setNewFolderError('');
    try {
      const created = await createFolder(newFolderName, { color: newFolderColor });
      setFolderCreateOpen(false);
      setNewFolderName('');
      setNewFolderColor('orange');
      setCategory('directories');
      setTab('recent');
      notify(`Folder "${created.name}" created.`);
    } catch (error) {
      setNewFolderError(error.message || t('folder.failed'));
    } finally {
      setNewFolderBusy(false);
    }
  }

  async function updateFolderMeta(folderId, patch = {}) {
    const folder = foldersRef.current.find((item) => item.id === folderId);
    if (!folder) throw new Error(t('folder.missing'));
    const nextParentId = patch.parentId !== undefined ? (patch.parentId || null) : (folder.parentId || null);
    if (nextParentId && isDescendantFolder(nextParentId, folderId, foldersRef.current)) {
      throw new Error('Cannot move a folder into itself or its own subfolder.');
    }
    if (nextParentId && !foldersRef.current.some((f) => f.id === nextParentId)) {
      throw new Error('Target parent folder was not found.');
    }
    const candidateName = patch.name !== undefined ? patch.name : folder.name;
    const check = validateFolderName(candidateName, foldersRef.current, { parentId: nextParentId, excludeId: folderId });
    if (!check.ok) throw new Error(check.error);
    const next = {
      ...folder,
      name: check.name,
      parentId: nextParentId,
      color: patch.color && FOLDER_COLORS.some((c) => c.id === patch.color) ? patch.color : (folder.color || 'orange'),
      isPinned: patch.isPinned !== undefined ? Boolean(patch.isPinned) : Boolean(folder.isPinned),
      starred: patch.starred !== undefined ? Boolean(patch.starred) : Boolean(folder.starred),
      updatedAt: Date.now(),
    };
    await saveFolder(next);
    const nextFolders = sortFolders(foldersRef.current.map((item) => (item.id === folderId ? next : item)));
    foldersRef.current = nextFolders;
    setFolders(nextFolders);
    return next;
  }

  async function renameFolder(folderId, name) {
    return updateFolderMeta(folderId, { name });
  }

  async function deleteFolder(folderId, { mode = 'keep' } = {}) {
    const folder = foldersRef.current.find((item) => item.id === folderId);
    if (!folder) throw new Error(t('folder.missing'));
    const subtreeIds = collectSubtreeFolderIds(folderId, foldersRef.current);
    const subtreeSet = new Set(subtreeIds);
    const targets = filesRef.current.filter((file) => file.folderId && subtreeSet.has(file.folderId));
    if (mode === 'trash' && targets.length) {
      const now = Date.now();
      const trashed = targets.map((file) => ({ ...file, deletedAt: now }));
      const ids = new Set(trashed.map((item) => item.id));
      await Promise.all(trashed.map((item) => Promise.all([saveTrash(item), deleteFile(item.id)])));
      setFiles((previous) => previous.filter((file) => !ids.has(file.id)));
      setTrash((previous) => [...trashed, ...previous]);
      if (viewer && ids.has(viewer.id)) setViewer(null);
      notify(`Deleted "${folder.name}". ${trashed.length} file${trashed.length === 1 ? '' : 's'} moved to Recycle Bin.`, {
        label: 'Undo',
        onClick: () => restoreFiles(trashed),
      });
    } else {
      await Promise.all(
        targets.map((file) => saveFile({ ...file, folderId: null })),
      );
      setFiles((previous) =>
        previous.map((file) => (file.folderId && subtreeSet.has(file.folderId) ? { ...file, folderId: null } : file)),
      );
      setViewer((current) => (current && current.folderId && subtreeSet.has(current.folderId) ? { ...current, folderId: null } : current));
      notify(targets.length ? t('toast.folderDeletedFiles', { 0: folder.name, 1: targets.length }) : t('toast.folderDeleted', { 0: folder.name }));
    }
    await Promise.all(subtreeIds.map((id) => deleteFolderRecord(id)));
    const nextFolders = foldersRef.current.filter((item) => !subtreeSet.has(item.id));
    foldersRef.current = nextFolders;
    setFolders(nextFolders);
  }

  async function copyFilesToFolder(targets, folderId = null) {
    const targetFolder = folderId ? foldersRef.current.find((folder) => folder.id === folderId) : null;
    if (folderId && !targetFolder) throw new Error(t('folder.missing'));
    const list = (Array.isArray(targets) ? targets : [targets]).map(currentFile).filter(Boolean);
    if (!list.length) return [];
    const existingNames = filesRef.current
      .filter((f) => (f.folderId || null) === (folderId || null))
      .map((f) => f.name);
    const created = [];
    for (const file of list) {
      if (!file.blob) continue;
      const copyName = resolveCopyName(file.name, existingNames);
      existingNames.push(copyName);
      const copyBlob = new File([file.blob], copyName, { type: file.blob.type || 'application/octet-stream' });
      const record = await makeFileRecord(copyBlob, {
        name: copyName,
        type: file.type,
        folderId: folderId || null,
      });
      await saveFile(record);
      created.push(record);
    }
    if (created.length) {
      setFiles((previous) => [...created, ...previous]);
      const destLabel = targetFolder ? targetFolder.name : 'Library Root';
      notify(created.length === 1 ? `Copied "${created[0].name}" to ${destLabel}.` : `Copied ${created.length} files to ${destLabel}.`);
    }
    return created;
  }

  async function addExistingFilesToFolder(fileIds, folderId) {
    const ids = new Set(Array.isArray(fileIds) ? fileIds : [fileIds]);
    const targets = filesRef.current.filter((f) => ids.has(f.id));
    if (!targets.length) return;
    await moveFilesToFolder(targets, folderId);
  }

  async function moveFilesToFolder(targets, folderId) {
    const target = folderId ? foldersRef.current.find((folder) => folder.id === folderId) : null;
    if (folderId && !target) throw new Error(t('folder.missing'));
    const list = (Array.isArray(targets) ? targets : [targets]).map(currentFile).filter(Boolean);
    const moved = [];
    for (const file of list) {
      const next = { ...file, folderId: folderId || null };
      await saveFile(next);
      moved.push(next);
    }
    const movedMap = new Map(moved.map((item) => [item.id, item]));
    setFiles((previous) => previous.map((item) => movedMap.get(item.id) || item));
    if (viewer && movedMap.has(viewer.id)) setViewer(movedMap.get(viewer.id));
    setActionFile(null);
    setMoveFiles(null);
    notify(target ? t('toast.movedToFolder', { 0: target.name }) : t('toast.movedToRoot'));
  }

  async function moveTo(folderId) {
    if (!moveFiles || moveBusy) return;
    setMoveBusy(true);
    setMoveError('');
    try {
      await moveFilesToFolder(moveFiles, folderId);
    } catch (error) {
      setMoveError(error.message || t('folder.failed'));
    } finally {
      setMoveBusy(false);
    }
  }

  async function createAndMove() {
    if (!moveFiles || moveBusy) return;
    const value = moveName.trim();
    if (!value) {
      setMoveError(t('folder.nameRequired'));
      return;
    }
    setMoveBusy(true);
    setMoveError('');
    try {
      const folder = await createFolder(value);
      await moveFilesToFolder(moveFiles, folder.id);
      setMoveName('');
    } catch (error) {
      setMoveError(error.message || t('folder.failed'));
    } finally {
      setMoveBusy(false);
    }
  }

  async function allowAccess() {
    if (window.showDirectoryPicker) {
      let handle;
      try {
        handle = await window.showDirectoryPicker({ id: 'docviewer-library', mode: 'read' });
      } catch (error) {
        if (error.name !== 'AbortError') notify(t('toast.folderBlocked'));
        return;
      }
      setShowPermission(false);
      localStorage.setItem('docviewer-onboarded', '1');
      setBusy(t('busy.readingFolder'));
      const found = [];
      async function walk(directory, depth) {
        if (depth > 3 || found.length >= 300) return;
        try {
          for await (const [name, entry] of directory.entries()) {
            if (name.startsWith('.') || found.length >= 300) continue;
            if (entry.kind === 'file') {
              if (!isSupported(name)) continue;
              try {
                const file = await entry.getFile();
                if (file.size <= MAX_FILE_SIZE) found.push(file);
              } catch {
                /* Skip unreadable entries. */
              }
            } else if (entry.kind === 'directory' && depth < 3) {
              await walk(entry, depth + 1);
            }
          }
        } catch {
          /* Skip folders we cannot read. */
        }
      }
      await walk(handle, 0);
      setBusy('');
      if (!found.length) {
        notify(t('toast.noneFound'));
        return;
      }
      await importFiles(found);
      setCategory(null);
      setTab('recent');
      return;
    }
    setShowPermission(false);
    localStorage.setItem('docviewer-onboarded', '1');
    allInput.current?.click();
  }

  function closePermission() {
    setShowPermission(false);
    localStorage.setItem('docviewer-onboarded', '1');
  }

  function handleAllFiles(event) {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    importFiles(selected, { openFirst: true });
  }

  function scanStamp() {
    try {
      return new Date().toLocaleDateString(getLang(), { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/[/.]/g, '-');
    } catch {
      return new Date().toLocaleDateString().replace(/[/.]/g, '-');
    }
  }

  async function saveScannedPages(pageBlobs) {
    if (!pageBlobs?.length) return;
    setScannerOpen(false);
    setBusy(t('busy.buildingScan'));
    try {
      const { imagesToPdf } = await import('./pdfTools');
      const blob = await imagesToPdf(pageBlobs, t('filename.scannedDocument'));
      const record = await makeFileRecord(
        new File([blob], `${t('filename.scanPrefix')} ${scanStamp()}.pdf`, { type: 'application/pdf' }),
      );
      await saveFile(record);
      setFiles((previous) => [record, ...previous]);
      saveConvertedFile(blob, record.name).catch(() => {});
      setBusy('');
      openFile(record);
      notify(t('toast.scanSaved'));
    } catch (error) {
      setBusy('');
      notify(error.message || t('toast.scanFailed'));
    }
  }

  async function handleCreatePdf({ title, body }) {
    setBusy(t('busy.creatingPdf'));
    try {
      const { textToPdf } = await import('./pdfTools');
      const blob = await textToPdf({ title, body });
      const record = await makeFileRecord(new File([blob], `${title}.pdf`, { type: 'application/pdf' }));
      await saveFile(record);
      drafts.remove(DRAFT_KEYS.createPdf);
      setFiles((previous) => [record, ...previous]);
      saveConvertedFile(blob, record.name).catch(() => {});
      setCreatePdf(false);
      setBusy('');
      openFile(record);
      notify(t('toast.pdfCreated'));
      return true;
    } catch (error) {
      setBusy('');
      notify(error.message || t('toast.pdfFailed'));
      return false;
    }
  }

  async function handleCreateTxt({ title, body }) {
    try {
      const safeName = `${title.replace(/\.txt$/i, '')}.txt`;
      const record = await makeFileRecord(new File([body], safeName, { type: 'text/plain' }));
      await saveFile(record);
      drafts.remove(DRAFT_KEYS.createTxt);
      setFiles((previous) => [record, ...previous]);
      saveConvertedFile(record.blob, record.name).catch(() => {});
      setCreateTxt(false);
      openFile(record);
      notify(t('toast.txtCreated'));
      return true;
    } catch (error) {
      notify(error.message || t('toast.openFailed'));
      return false;
    }
  }

  function runTool(id) {
    recordToolUsage(id);
    if (id === 'create-pdf') return setCreatePdf(true);
    if (id === 'create-txt') return setCreateTxt(true);
    if (id === 'recycle') return setRecycleOpen(true);
    if (id === 'scan-pdf') return setScannerOpen(true);
    if (id === 'file-manager') {
      setCategory('all');
      setTab('recent');
      return;
    }
    setWorkTool(id);
    return undefined;
  }

  async function saveOutput({ name, blob, folderId = null }) {
    const safeFolderId = folderId && foldersRef.current.some((f) => f.id === folderId) ? folderId : null;
    const record = await makeFileRecord(new File([blob], name, { type: blob.type }), safeFolderId ? { folderId: safeFolderId } : {});
    await saveFile(record);
    setFiles((previous) => [record, ...previous]);
    return record;
  }

  function beginRename(file) {
    const latest = currentFile(file);
    if (!latest) return;
    setActionFile(null);
    setRenameTarget(latest);
    setRenameValue(latest.name.replace(/\.[^.]+$/, ''));
    setRenameError('');
  }

  async function renameFile() {
    setRenaming(true);
    setRenameError('');
    try {
      const name = validRename(renameValue, renameTarget.name);
      if (filesRef.current.some((f) => f.id !== renameTarget.id && f.name.toLowerCase() === name.toLowerCase())) {
        throw Error(t('work.nameExists'));
      }
      const next = { ...renameTarget, name, updatedAt: Date.now() };
      await saveFile(next);
      setFiles((prev) => prev.map((f) => (f.id === next.id ? next : f)));
      if (viewer?.id === next.id) setViewer(next);
      setRenameTarget(null);
    } catch (e) {
      setRenameError(e.message);
    } finally {
      setRenaming(false);
    }
  }

  async function starFile(file) {
    const latest = currentFile(file);
    if (!latest) return;
    const next = { ...latest, starred: !latest.starred };
    setFiles((previous) => previous.map((item) => (item.id === next.id ? next : item)));
    if (viewer?.id === next.id) setViewer(next);
    try {
      await saveFile(next);
    } catch {
      notify(t('toast.favFailed'));
    }
  }

  async function setStarred(targets, value) {
    const list = targets.map(currentFile).filter(Boolean);
    const changed = [];
    for (const file of list) {
      if (Boolean(file.starred) === value) continue;
      const next = { ...file, starred: value };
      await saveFile(next);
      changed.push(next);
    }
    if (!changed.length) return;
    const map = new Map(changed.map((item) => [item.id, item]));
    setFiles((previous) => previous.map((item) => map.get(item.id) || item));
    if (viewer && map.has(viewer.id)) setViewer(map.get(viewer.id));
  }

  async function shareDocument(file) {
    const latest = currentFile(file);
    if (!latest?.blob) {
      notify(t('err.originalGone'));
      return;
    }
    try {
      const outcome = await shareFile(latest.blob, latest.name);
      if (outcome === 'downloaded') notify(t('toast.downloaded'));
      else if (outcome === 'shared') notify(t('err.shared'));
    } catch (error) {
      if (error?.name !== 'AbortError' && !/cancel/i.test(error?.message || '')) notify(t('toast.shareFailed'));
    }
  }

  async function copyFile(file) {
    const latest = currentFile(file);
    if (!latest?.blob) {
      notify(t('err.originalGone'));
      return;
    }
    try {
      const name = copyNameFor(latest, filesRef.current);
      const copyBlob = new File([latest.blob], name, { type: latest.blob.type || 'application/octet-stream' });
      const record = await makeFileRecord(copyBlob, {
        name,
        type: latest.type,
        folderId: latest.folderId || null,
      });
      await saveFile(record);
      setFiles((previous) => [record, ...previous]);
      notify(`Copied as "${name}".`);
    } catch {
      notify('Could not copy that file.');
    }
  }

  async function setRecentVisibility(targets, hidden) {
    const list = (Array.isArray(targets) ? targets : [targets]).map(currentFile).filter(Boolean);
    const changed = [];
    for (const file of list) {
      if (Boolean(file.hiddenFromRecent) === hidden) continue;
      const next = { ...file };
      if (hidden) next.hiddenFromRecent = true;
      else delete next.hiddenFromRecent;
      await saveFile(next);
      changed.push(next);
    }
    if (!changed.length) return;
    const map = new Map(changed.map((item) => [item.id, item]));
    setFiles((previous) => previous.map((item) => map.get(item.id) || item));
    if (hidden) {
      notify(
        changed.length === 1 ? 'Removed from Recent. The file is still in All Files.' : `${changed.length} files removed from Recent. They are still in All Files.`,
        { label: 'Undo', onClick: () => setRecentVisibility(changed, false) },
      );
    } else {
      notify('Restored to Recent.');
    }
  }

  async function restoreFiles(items) {
    const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
    const restored = [];
    try {
      for (const item of list) {
        const copy = { ...item };
        delete copy.deletedAt;
        await saveFile(copy);
        await deleteTrash(item.id);
        restored.push(copy);
      }
      const ids = new Set(restored.map((item) => item.id));
      setTrash((previous) => previous.filter((item) => !ids.has(item.id)));
      setFiles((previous) => [...restored, ...previous.filter((item) => !ids.has(item.id))]);
      notify(restored.length === 1 ? t('toast.restored') : `${restored.length} files restored.`);
    } catch {
      notify(t('toast.restoreFailed'));
    }
  }

  function restoreFile(file) {
    return restoreFiles([file]);
  }

  async function trashFiles(targets) {
    const list = (Array.isArray(targets) ? targets : [targets]).map(currentFile).filter(Boolean);
    if (!list.length) return;
    const now = Date.now();
    const trashed = list.map((file) => ({ ...file, deletedAt: now }));
    const ids = new Set(trashed.map((item) => item.id));
    setFiles((previous) => previous.filter((item) => !ids.has(item.id)));
    setTrash((previous) => [...trashed, ...previous]);
    if (viewer && ids.has(viewer.id)) setViewer(null);
    if (actionFile && ids.has(actionFile.id)) setActionFile(null);
    if (infoFile && ids.has(infoFile.id)) setInfoFile(null);
    try {
      for (const item of trashed) {
        await saveTrash(item);
        await deleteFile(item.id);
      }
      notify(t('toast.movedTrash'), { label: 'Undo', onClick: () => restoreFiles(trashed) });
    } catch {
      notify(t('toast.removeFailed'));
    }
  }

  function trashFile(file) {
    return trashFiles([file]);
  }

  async function deleteForever(file) {
    try {
      await deleteTrash(file.id);
      setTrash((previous) => previous.filter((item) => item.id !== file.id));
      notify(t('toast.deletedForever'));
    } catch {
      notify(t('toast.deleteFailed'));
    }
  }

  function askDeleteForever(file) {
    setConfirmDialog({
      title: 'Delete permanently?',
      body: `"${file.name}" will be permanently deleted from this device. This cannot be undone.`,
      confirmLabel: 'Delete forever',
      danger: true,
      onConfirm: () => deleteForever(file),
    });
  }

  function askEmptyTrash() {
    setConfirmDialog({
      title: 'Empty Recycle Bin?',
      body: `All ${trash.length} file${trash.length === 1 ? '' : 's'} in the Recycle Bin will be permanently deleted. This cannot be undone.`,
      confirmLabel: 'Empty bin',
      danger: true,
      onConfirm: async () => {
        await emptyTrashStore();
        setTrash([]);
        setRecycleOpen(false);
        notify(t('toast.trashEmptied'));
      },
    });
  }

  async function toggleAwake() {
    if (awake) {
      await wakeLock.current?.release?.();
      wakeLock.current = null;
      setAwake(false);
      return;
    }
    try {
      if (!navigator.wakeLock) throw new Error('unsupported');
      wakeLock.current = await navigator.wakeLock.request('screen');
      wakeLock.current.addEventListener('release', () => setAwake(false));
      setAwake(true);
      notify(t('toast.screenOn'));
    } catch {
      notify(t('toast.awakeUnsupported'));
    }
  }

  async function shareApp(customText, customUrl) {
    try {
      const apkUrl = customUrl || 'https://github.com/harishsuresh121-dot/DOCVIEWER/releases/latest/download/docviewer.apk';
      const outcome = await shareText({
        title: 'DOCVIEWER',
        text: customText || t('share.text'),
        url: customText ? undefined : apkUrl,
      });
      if (outcome === 'copied') notify(t('toast.linkCopied'));
    } catch (error) {
      if (error?.name !== 'AbortError' && !/cancel/i.test(error?.message || '')) {
        notify(t('toast.shareUnavailable'));
      }
    }
  }

  function openSearch() {
    setTab('recent');
    setCategory('all');
    setSearchOpen(true);
    setQuery('');
  }

  function openCategory(id) {
    setCategory(id);
    setQuery('');
    setSearchOpen(false);
    setTab('recent');
  }

  function changeTab(next) {
    if (next === 'create') {
      setCreateOpen(true);
      return;
    }
    setTab(next);
    setCategory(null);
    setSearchOpen(false);
    setQuery('');
  }

  function updatePref(key, value) {
    setPrefs(() => savePrefs({ [key]: value }));
  }

  async function openStorage() {
    let estimate = null;
    try {
      if (navigator.storage?.estimate) {
        const result = await navigator.storage.estimate();
        estimate = { usage: result.usage || 0, quota: result.quota || 0 };
      }
    } catch {
      estimate = null;
    }
    setStorageInfo(estimate);
    setStorageOpen(true);
  }

  async function clearCache() {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
      try {
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
      clearThumbnailCache();
      notify('Cache cleared. Your documents were not touched.');
    } catch {
      notify('Could not clear the cache.');
    }
  }

  function openFileActions(file) {
    const latest = currentFile(file);
    if (latest) setActionFile(latest);
  }

  function requestMove(targets) {
    const list = (Array.isArray(targets) ? targets : [targets]).map(currentFile).filter(Boolean);
    if (!list.length) return;
    setActionFile(null);
    setMoveError('');
    setMoveName('');
    setMoveFiles(list);
  }

  function openFileInfo(file) {
    const latest = currentFile(file);
    if (latest) setInfoFile(latest);
  }

  const overlayOpen = Boolean(
    info || createPdf || createTxt || recycleOpen || scannerOpen || workTool || renameTarget ||
    confirmDialog || actionFile || infoFile || moveFiles || folderCreateOpen || storageOpen || createOpen,
  );

  const dialog = info ? (
    <InfoSheet
      key={info}
      kind={info}
      onClose={() => setInfo(null)}
      onOpenFiles={() => {
        setInfo(null);
        allInput.current?.click();
      }}
      notify={notify}
      theme={theme}
      onTheme={setTheme}
      logo={appLogo}
      onLogo={(value) => {
        setAppLogo(value);
        try {
          localStorage.setItem('docviewer-logo', value);
        } catch {
          notify('Could not save your logo choice.');
        }
      }}
    />
  ) : null;

  const actionFolder = actionFile?.folderId ? folders.find((folder) => folder.id === actionFile.folderId) : null;
  const infoFolder = infoFile?.folderId ? folders.find((folder) => folder.id === infoFile.folderId) : null;
  const toastMessage = typeof toast === 'string' ? toast : toast?.message;
  const toastAction = typeof toast === 'object' ? toast?.action : null;

  return (
    <div className="dv-app" dir={dir} lang={lang}>
      {showSplash && (
        <div className="dv-splash" role="status" aria-label="DOCVIEWER is loading">
          <div className="dv-splash-content" dir="ltr">
            <AppLogo variant={appLogo} size={112} className="dv-splash-image" />
            <h1 className="dv-splash-brand">DOC<span>VIEWER</span></h1>
            <p className="dv-splash-tagline">Your all-in-one document reader</p>
          </div>
          <span className="dv-splash-loader" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </div>
      )}

      {tab === 'home' && (
        <HomeScreen
          files={files}
          storageBytes={storageBytes}
          folders={folders}
          loading={!loaded}
          onOpenSearch={openSearch}
          onOpenFile={openFile}
          onStar={starFile}
          onMore={openFileActions}
          banner={showDefaultBanner}
          onDismissBanner={() => {
            setBanner(false);
            localStorage.setItem('docviewer-banner', '0');
          }}
          onSetDefault={() => setInfo('defaultReader')}
          onOpenCategory={openCategory}
          onTool={runTool}
          onOpenRecent={() => {
            setCategory(null);
            setSearchOpen(false);
            setQuery('');
            setTab('recent');
          }}
          appLogo={appLogo}
        />
      )}

      {tab === 'tools' && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
          <ToolsScreen onTool={runTool} />
        </Suspense>
      )}

      {tab === 'recent' && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
        <RecentScreen
          files={files}
          folders={folders}
          category={category}
          query={query}
          searchOpen={searchOpen}
          onQuery={(value) => {
            setQuery(value);
            setSearchOpen(true);
          }}
          onOpenSearch={openSearch}
          onOpenFile={openFile}
          onStar={starFile}
          onMore={openFileActions}
          onBulkStar={(targets) => {
            const allStarred = targets.every((item) => currentFile(item)?.starred);
            return setStarred(targets, !allStarred);
          }}
          onBulkMove={requestMove}
          onBulkCopy={(targets) => copyFilesToFolder(targets, targets[0]?.folderId || null)}
          onBulkTrash={trashFiles}
          onBulkRemoveRecent={(targets) => setRecentVisibility(targets, true)}
          onImport={() => allInput.current?.click()}
          onImportToFolder={(fileList, folderId) => importFiles(fileList, { openFirst: false, folderId })}
          onAddExistingToFolder={addExistingFilesToFolder}
          onNewFolder={createFolder}
          onRenameFolder={renameFolder}
          onUpdateFolderMeta={updateFolderMeta}
          onDeleteFolder={deleteFolder}
          onBrowseAll={() => {
            setCategory('all');
            setQuery('');
          }}
        />
        </Suspense>
      )}

      {tab === 'settings' && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
        <SettingsScreen
          awake={awake}
          theme={theme}
          resolvedTheme={resolvedTheme}
          onTheme={setTheme}
          onToggleAwake={toggleAwake}
          onOpenFiles={() => allInput.current?.click()}
          onManageFiles={() => {
            setCategory('all');
            setTab('recent');
            setQuery('');
          }}
          onOpenRecycle={() => setRecycleOpen(true)}
          onOpenStorage={openStorage}
          onClearCache={clearCache}
          onShare={shareApp}
          onDialog={setInfo}
          appLogo={appLogo}
          prefs={prefs}
          onPref={updatePref}
          storageBytes={storageBytes}
          storageInfo={storageInfo}
          files={files}
          trash={trash}
          folders={folders}
          notify={notify}
        />
        </Suspense>
      )}

      <BottomNav tab={tab} onChange={changeTab} />

      {createOpen && (
        <Sheet title="Create something new" subtitle="Choose an action to get started" onClose={() => setCreateOpen(false)}>
          <div className="dv-create-grid">
            {[
              [ScanLine, 'Scan Document', () => { setCreateOpen(false); setScannerOpen(true); }],
              [FilePlus2, 'Create PDF', () => { setCreateOpen(false); setCreatePdf(true); }],
              [FilePlus2, 'Create Text File', () => { setCreateOpen(false); setCreateTxt(true); }],
              [ImagePlus, 'Image to PDF', () => { setCreateOpen(false); runTool('image-pdf'); }],
              [FolderPlus, 'Create Folder', () => { setCreateOpen(false); setNewFolderName(''); setNewFolderError(''); setFolderCreateOpen(true); }],
              [Upload, 'Import Document', () => { setCreateOpen(false); allInput.current?.click(); }],
            ].map(([Icon, label, action]) => (
              <button className="dv-create-option" key={label} onClick={action}>
                <span><Icon size={21} /></span>
                {label}
              </button>
            ))}
          </div>
        </Sheet>
      )}

      {folderCreateOpen && (
        <Sheet
          title="Create folder"
          subtitle="Group related documents together"
          onClose={() => !newFolderBusy && setFolderCreateOpen(false)}
          footer={
            <button className="dv-primary" disabled={newFolderBusy || !newFolderName.trim()} onClick={submitCreateFolder}>
              {newFolderBusy ? t('work.processing') : 'Create folder'}
            </button>
          }
        >
          <label className="dv-field">
            <span>Folder name</span>
            <input
              autoFocus
              value={newFolderName}
              maxLength={80}
              placeholder="e.g. Work, Study, Bills"
              onChange={(event) => setNewFolderName(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && submitCreateFolder()}
            />
          </label>
          <div className="dv-folder-colors" role="radiogroup" aria-label="Folder color">
            {FOLDER_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`dv-folder-swatch ${newFolderColor === c.id ? 'active' : ''}`}
                style={{ '--swatch': c.hex }}
                aria-label={c.label}
                aria-checked={newFolderColor === c.id}
                role="radio"
                onClick={() => setNewFolderColor(c.id)}
              />
            ))}
          </div>
          {newFolderError && <p role="alert" className="dv-tool-error">{newFolderError}</p>}
        </Sheet>
      )}

      {actionFile && (
        <FileActionsSheet
          file={actionFile}
          folder={actionFolder}
          onClose={() => setActionFile(null)}
          onOpen={() => openFile(actionFile)}
          onRename={() => beginRename(actionFile)}
          onShare={() => shareDocument(actionFile)}
          onMove={() => requestMove([actionFile])}
          onCopy={() => copyFile(actionFile)}
          onToggleStar={() => starFile(actionFile)}
          onInfo={() => openFileInfo(actionFile)}
          onRemoveRecent={() => setRecentVisibility([actionFile], true)}
          onDelete={() => trashFile(actionFile)}
        />
      )}

      {infoFile && (
        <FileInfoSheet
          file={infoFile}
          folder={infoFolder}
          onClose={() => setInfoFile(null)}
        />
      )}

      {moveFiles && (
        <Sheet
          title={t('folder.moveTitle')}
          subtitle={moveFiles.length === 1 ? moveFiles[0].name : `${moveFiles.length} files`}
          onClose={() => !moveBusy && setMoveFiles(null)}
        >
          <div className="dv-move-list">
            {folders.map((folder) => (
              <button
                key={folder.id}
                className={`dv-choice ${moveFiles.every((file) => file.folderId === folder.id) ? 'selected' : ''}`}
                disabled={moveBusy}
                onClick={() => moveTo(folder.id)}
              >
                <span className="dv-move-choice">
                  <span style={{ color: folderColorHex(folder.color), display: 'inline-flex' }}>
                    <FolderIcon size={19} />
                  </span>
                  <strong>{getFolderPathString(folder.id, folders)}</strong>
                </span>
              </button>
            ))}
            <button
              className={`dv-choice ${moveFiles.every((file) => !file.folderId) ? 'selected' : ''}`}
              disabled={moveBusy}
              onClick={() => moveTo(null)}
            >
              <span className="dv-move-choice">
                <FolderOpenIcon size={19} />
                <strong>{t('folder.noFolder')}</strong>
              </span>
            </button>
          </div>
          <label className="dv-field">
            <span>{t('folder.createAndMoveLabel')}</span>
            <input
              value={moveName}
              maxLength={80}
              placeholder={t('folder.namePlaceholder')}
              onChange={(event) => setMoveName(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && createAndMove()}
            />
          </label>
          {moveError && <p role="alert" className="dv-tool-error">{moveError}</p>}
          <button className="dv-primary" disabled={moveBusy || !moveName.trim()} onClick={createAndMove}>
            {t('folder.createAndMove')}
          </button>
        </Sheet>
      )}

      {storageOpen && (
        <StorageSheet
          files={files}
          trash={trash}
          folders={folders}
          bytes={storageBytes}
          trashBytes={trashBytes}
          estimate={storageInfo}
          onClose={() => setStorageOpen(false)}
          onManageFiles={() => {
            setStorageOpen(false);
            setCategory('all');
            setTab('recent');
            setQuery('');
          }}
          onRecycle={() => {
            setStorageOpen(false);
            setRecycleOpen(true);
          }}
          onClearCache={clearCache}
        />
      )}

      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          body={confirmDialog.body}
          confirmLabel={confirmDialog.confirmLabel}
          danger={confirmDialog.danger}
          onCancel={() => setConfirmDialog(null)}
          onConfirm={() => {
            const run = confirmDialog.onConfirm;
            setConfirmDialog(null);
            run?.();
          }}
        />
      )}

      {showPermission && <PermissionScreen onAllow={allowAccess} onClose={closePermission} />}

      {viewer && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
          <ViewerModal
            file={viewer}
            onClose={() => setViewer(null)}
            onStar={starFile}
            onTrash={trashFile}
            onRename={beginRename}
            onProgress={updateProgress}
            notify={notify}
            readingProgress={prefs.readingProgress}
          />
        </Suspense>
      )}

      {createPdf && <CreatePdfSheet draftKey={DRAFT_KEYS.createPdf} onClose={() => setCreatePdf(false)} onCreate={handleCreatePdf} busy={Boolean(busy)} />}
      {createTxt && <CreateTextSheet draftKey={DRAFT_KEYS.createTxt} onClose={() => setCreateTxt(false)} onCreate={handleCreateTxt} busy={Boolean(busy)} />}
      {scannerOpen && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
          <ScannerSheet onClose={() => setScannerOpen(false)} onSave={saveScannedPages} />
        </Suspense>
      )}
      {recycleOpen && (
        <RecycleSheet
          items={trash}
          onRestore={restoreFile}
          onDelete={askDeleteForever}
          onEmpty={askEmptyTrash}
          onClose={() => setRecycleOpen(false)}
        />
      )}
      {workTool === 'batch-convert' && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
          <BatchConvert
            library={files}
            onSave={saveOutput}
            onClose={() => setWorkTool(null)}
          />
        </Suspense>
      )}
      {workTool === 'image-ocr' && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
          <OcrTool
            library={files}
            onSave={saveOutput}
            onClose={() => setWorkTool(null)}
          />
        </Suspense>
      )}
      {workTool && workTool !== 'batch-convert' && workTool !== 'image-ocr' && (
        <Suspense fallback={<div className="dv-busy"><span className="dv-spinner" /></div>}>
          <ToolWorkbench
            key={workTool}
            tool={workTool}
            library={files}
            folders={folders}
            onSave={saveOutput}
            onOpenSaved={(record) => openFile(record)}
            onClose={() => setWorkTool(null)}
          />
        </Suspense>
      )}
      {incomingBatch && (
        <Sheet
          title={`Open shared documents (${incomingBatch.length})`}
          subtitle="Select a document to open or save all supported files locally."
          onClose={() => {
            incomingBatch.forEach((d) => cleanupIncomingTemp(d));
            setIncomingBatch(null);
          }}
        >
          <div className="dv-incoming-list" style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto', marginBottom: 12 }}>
            {incomingBatch.map((item) => {
              const ok = Boolean(item.ok && item._meta?.supported && !item.error);
              return (
                <div key={item._id} className="dv-work-file" style={{ padding: '8px 0' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item._meta?.name || item.name || 'Document'}
                    </strong>
                    <small style={{ color: ok ? 'var(--muted)' : '#ff6b6b' }}>
                      {ok
                        ? `${(item._meta.ext || '').toUpperCase()} · ${formatSize(item.size || 0)}`
                        : (item.error || `Unsupported format (${item._meta?.ext || 'unknown'})`)}
                    </small>
                  </div>
                  {ok && (
                    <button
                      type="button"
                      className="dv-secondary"
                      style={{ minHeight: 36, padding: '6px 12px', flexShrink: 0 }}
                      onClick={async () => {
                        setBusy(t('busy.addingOne'));
                        try {
                          const file = await readIncomingAsFile(item);
                          const existing = filesRef.current.find((f) => f.name === file.name && f.size === file.size);
                          if (existing) {
                            await openFile(existing);
                          } else {
                            const record = await makeFileRecord(file);
                            await saveFile(record);
                            setFiles((prev) => [record, ...prev]);
                            await openFile(record);
                          }
                          setIncomingBatch(null);
                        } catch (err) {
                          notify(err?.message || 'Unable to open this document.');
                        } finally {
                          setBusy('');
                          cleanupIncomingTemp(item);
                        }
                      }}
                    >
                      Open
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="dv-primary"
            onClick={async () => {
              const supported = incomingBatch.filter((i) => i.ok && i._meta?.supported && !i.error);
              if (!supported.length) {
                notify('No supported documents in this selection.');
                return;
              }
              setBusy(t('busy.addingMany', { 0: supported.length }));
              const added = [];
              for (const item of supported) {
                try {
                  const file = await readIncomingAsFile(item);
                  const existing = filesRef.current.find((f) => f.name === file.name && f.size === file.size);
                  if (!existing) {
                    const record = await makeFileRecord(file);
                    await saveFile(record);
                    added.push(record);
                  }
                } catch {
                  /* skip unreadable entry */
                } finally {
                  cleanupIncomingTemp(item);
                }
              }
              if (added.length) {
                setFiles((prev) => [...added, ...prev]);
                notify(t('toast.addedMany', { 0: added.length }));
              }
              setBusy('');
              setIncomingBatch(null);
            }}
          >
            Save all supported to My Files
          </button>
        </Sheet>
      )}
      {renameTarget && (
        <Sheet title={t('work.rename')} onClose={() => !renaming && setRenameTarget(null)}>
          <label className="dv-field">
            {t('work.fileName')}
            <input
              autoFocus
              value={renameValue}
              maxLength={180}
              onChange={(event) => setRenameValue(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && renameFile()}
            />
          </label>
          <p className="dv-sheet-text">{t('work.extensionKept')}</p>
          {renameError && <p role="alert" className="dv-tool-error">{renameError}</p>}
          <button className="dv-primary" disabled={renaming || !renameValue.trim()} onClick={renameFile}>
            {t('work.rename')}
          </button>
        </Sheet>
      )}
      {dialog}

      {busy && (
        <div className="dv-busy" role="status">
          <span className="dv-spinner" />
          <p>{busy}</p>
        </div>
      )}

      {toastMessage && (
        <div className={`dv-toast ${overlayOpen ? 'top' : ''} ${toastAction ? 'has-action' : ''}`} role="status">
          <FileIcon type="other" size={20} />
          <span>{toastMessage}</span>
          {toastAction && (
            <button
              type="button"
              className="dv-toast-action"
              onClick={() => {
                const action = toastAction;
                clearTimeout(toastTimer.current);
                setToast(null);
                action.onClick?.();
              }}
            >
              {toastAction.label}
            </button>
          )}
        </div>
      )}

      <input
        ref={allInput}
        type="file"
        hidden
        multiple
        accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.md,.html,.htm,.rtf,image/*"
        onChange={handleAllFiles}
      />
    </div>
  );
}

function FolderIcon(props) {
  return (
    <svg width={props.size || 19} height={props.size || 19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

function FolderOpenIcon(props) {
  return (
    <svg width={props.size || 19} height={props.size || 19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H5.5a2 2 0 0 0-1.9 1.4L3 18Z" />
      <path d="m3 18 1.8-6.6A2 2 0 0 1 6.7 10H21a1 1 0 0 1 1 1.3l-1.6 5.8A2 2 0 0 1 18.5 19H4a1 1 0 0 1-1-1Z" />
    </svg>
  );
}
