import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X, Check, Trash2, RotateCcw, ShieldCheck, Sparkles, FolderOpen, Pencil, Share2,
  FolderInput, Copy, Star, Info, History, HardDrive, Calendar, Clock, Folder,
  AlertTriangle, BookOpen, RefreshCw, Files, SlidersHorizontal, Tag,
} from 'lucide-react';
import { FileIcon, ToolArt } from './FileIcon';
import AppLogo, { APP_LOGOS, DEFAULT_APP_LOGO } from './AppLogo';
import { formatDate, formatSize, getScanCrop, setScanCrop, TYPE_LABEL } from './store';
import { toolCtaKey } from './tools';
import { LANGUAGES, useI18n } from './i18n';
import { openSystemAppSettings, REGISTERED_FORMAT_LABELS } from './incomingFiles';
import { drafts, debounce } from './drafts';

export function Sheet({ title, subtitle, onClose, children, footer, wide = false }) {
  const { t } = useI18n();
  return (
    <div className="dv-sheet-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className={`dv-sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dv-sheet-grip" />
        <header className="dv-sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button aria-label={t('common.close')} onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="dv-sheet-body">{children}</div>
        {footer && <div className="dv-sheet-footer">{footer}</div>}
      </section>
    </div>
  );
}

function CreateDocumentSheet({ title, subtitle, actionLabel, busyLabel, onClose, onCreate, busy, draftKey }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [pendingDraft, setPendingDraft] = useState(null);
  const [savedHint, setSavedHint] = useState(false);
  const creatingRef = useRef(false);
  const dirtyRef = useRef(false);

  const saveDraft = useMemo(
    () => debounce((nextName, nextBody) => {
      if (!draftKey) return;
      if (!nextName.trim() && !nextBody.trim()) {
        drafts.remove(draftKey);
        return;
      }
      drafts.save(draftKey, { name: nextName, body: nextBody });
      setSavedHint(true);
    }, 350),
    [draftKey],
  );

  useEffect(() => {
    if (!draftKey) return undefined;
    const saved = drafts.load(draftKey);
    const data = saved?.data;
    if (data && (String(data.name || '').trim() || String(data.body || '').trim())) {
      setPendingDraft({ ...data, savedAt: saved.savedAt });
    }
    return () => saveDraft.cancel();
  }, [draftKey, saveDraft]);

  useEffect(() => {
    if (!dirtyRef.current || pendingDraft) return;
    saveDraft(name, body);
  }, [name, body, pendingDraft, saveDraft]);

  useEffect(() => {
    if (!savedHint) return undefined;
    const timer = setTimeout(() => setSavedHint(false), 1600);
    return () => clearTimeout(timer);
  }, [savedHint]);

  const handleCreate = async () => {
    creatingRef.current = true;
    try {
      await onCreate({ title: name.trim() || t('create.untitled'), body });
    } finally {
      creatingRef.current = false;
    }
  };

  return (
    <Sheet
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <button
          className="dv-primary"
          disabled={busy || (!name.trim() && !body.trim())}
          onClick={handleCreate}
        >
          {busy ? busyLabel : actionLabel}
        </button>
      }
    >
      {pendingDraft && (
        <div className="dv-compare-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
          <strong>Unsaved draft found</strong>
          <small>Saved {new Date(pendingDraft.savedAt || Date.now()).toLocaleString()}{pendingDraft.name ? ` — “${String(pendingDraft.name).slice(0, 60)}”` : ''}. Restore it or discard and start fresh.</small>
          <div className="dv-work-row">
            <button
              type="button"
              className="dv-primary"
              onClick={() => {
                setName(pendingDraft.name || '');
                setBody(pendingDraft.body || '');
                setPendingDraft(null);
                dirtyRef.current = true;
              }}
            >Restore Draft</button>
            <button
              type="button"
              className="dv-secondary"
              onClick={() => {
                drafts.remove(draftKey);
                setPendingDraft(null);
              }}
            >Discard Draft</button>
          </div>
        </div>
      )}
      <label className="dv-field">
        <span>{t('create.titleLabel')}</span>
        <input
          value={name}
          disabled={Boolean(pendingDraft)}
          onChange={(event) => { dirtyRef.current = true; setPendingDraft(null); setName(event.target.value); }}
          placeholder={t('create.titlePlaceholder')}
        />
      </label>
      <label className="dv-field">
        <span>{t('create.contentLabel')}</span>
        <textarea
          value={body}
          disabled={Boolean(pendingDraft)}
          onChange={(event) => { dirtyRef.current = true; setPendingDraft(null); setBody(event.target.value); }}
          rows={7}
          placeholder={t('create.contentPlaceholder')}
        />
      </label>
      {savedHint && <p className="dv-sheet-note" role="status">Draft autosaved on this device.</p>}
    </Sheet>
  );
}

export function CreatePdfSheet({ onClose, onCreate, busy, draftKey = 'create-pdf' }) {
  const { t } = useI18n();
  return <CreateDocumentSheet title={t('tool.create-pdf')} subtitle={t('create.subtitle')} actionLabel={t('tool.create-pdf')} busyLabel={t('create.creating')} onClose={onClose} onCreate={onCreate} busy={busy} draftKey={draftKey} />;
}

export function CreateTextSheet({ onClose, onCreate, busy, draftKey = 'create-txt' }) {
  const { t } = useI18n();
  return <CreateDocumentSheet title={t('tool.create-txt')} subtitle={t('createTxt.subtitle')} actionLabel={t('tool.create-txt')} busyLabel={t('create.creating')} onClose={onClose} onCreate={onCreate} busy={busy} draftKey={draftKey} />;
}

export function ToolSheet({ tool, onChoose, onClose }) {
  const { t } = useI18n();
  return (
    <Sheet title={t(`tool.${tool.id}`)} onClose={onClose}>
      <div className="dv-tool-sheet-art">
        <span className="dv-tool-tile large">
          <ToolArt id={tool.id || 'annotate'} />
        </span>
      </div>
      <p className="dv-sheet-text">{t(`toolInfo.${tool.id}.desc`)}</p>
      <div className="dv-sheet-note">
        <Sparkles size={16} />
        <span>{t('toolNote')}</span>
      </div>
      <button className="dv-primary" onClick={() => onChoose(tool)}>
        {t(toolCtaKey(tool.accept))}
      </button>
    </Sheet>
  );
}

const FAQ_KEYS = ['faq.q1', 'faq.q2', 'faq.q3', 'faq.q4', 'faq.q5'];

const LEGAL = {
  terms: { titleKey: 'terms.title', paragraphs: ['terms.p1', 'terms.p2'] },
  privacy: { titleKey: 'privacy.title', paragraphs: ['privacy.p1', 'privacy.p2', 'privacy.p3'] },
  defaultReader: { titleKey: 'default.title', paragraphs: ['default.p1', 'default.p2'] },
};

const THEME_OPTIONS = [
  ['dark', 'theme.dark', 'theme.dark.desc'],
  ['light', 'theme.light', 'theme.light.desc'],
  ['system', 'theme.system', 'theme.system.desc'],
];

const SCAN_OPTIONS = [
  ['ask', 'scan.ask'],
  ['auto', 'scan.auto'],
  ['full', 'scan.full'],
];


export function InfoSheet({ kind, onClose, onOpenFiles, notify, theme = 'dark', onTheme, logo = DEFAULT_APP_LOGO, onLogo }) {
  const { t, lang, setLang } = useI18n();
  const [scanChoice, setScanChoiceState] = useState(getScanCrop);

  if (kind === 'theme') {
    return (
      <Sheet title={t('theme.title')} subtitle={t('theme.subtitle')} onClose={onClose}>
        {THEME_OPTIONS.map(([value, labelKey, descriptionKey]) => (
          <button
            key={value}
            className={`dv-choice tall ${theme === value ? 'selected' : ''}`}
            onClick={() => {
              onTheme?.(value);
              onClose();
            }}
          >
            <span>
              <strong>{t(labelKey)}</strong>
              <small>{t(descriptionKey)}</small>
            </span>
            {theme === value && <Check size={18} />}
          </button>
        ))}
      </Sheet>
    );
  }

  if (kind === 'language') {
    return (
      <Sheet title={t('language.title')} subtitle={t('language.subtitle')} onClose={onClose}>
        <div className="dv-lang-list">
          {LANGUAGES.map((item) => (
            <button
              key={item.code}
              className={`dv-choice dv-lang-choice ${lang === item.code ? 'selected' : ''}`}
              lang={item.code}
              onClick={() => {
                setLang(item.code);
                onClose();
              }}
            >
              <span>
                <strong>{item.native}</strong>
                {item.code !== 'en' && <small>{item.english}</small>}
              </span>
              {lang === item.code && <Check size={18} />}
            </button>
          ))}
        </div>
      </Sheet>
    );
  }

  if (kind === 'faq') {
    return (
      <Sheet title={t('faq.title')} subtitle={t('faq.subtitle')} onClose={onClose}>
        <div className="dv-faq">
          {FAQ_KEYS.map((questionKey) => (
            <details key={questionKey}>
              <summary>{t(questionKey)}</summary>
              <p>{t(questionKey.replace('faq.q', 'faq.a'))}</p>
            </details>
          ))}
        </div>
      </Sheet>
    );
  }

  if (LEGAL[kind]) {
    const item = LEGAL[kind];
    return (
      <Sheet title={t(item.titleKey)} onClose={onClose}>
        {item.paragraphs.map((paragraphKey) => (
          <p className="dv-sheet-text" key={paragraphKey}>
            {t(paragraphKey)}
          </p>
        ))}
        {kind === 'defaultReader' && (
          <>
            <div className="dv-sheet-note" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
              <strong>Registered document formats</strong>
              <span style={{ fontSize: 12, lineHeight: 1.5 }}>
                {REGISTERED_FORMAT_LABELS.join(' · ')}
              </span>
            </div>
            <p className="dv-sheet-text" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
              <strong>How to set as default on Android:</strong> Tap a supported file in your file manager, downloads, or messaging app, choose <strong>DOCVIEWER</strong>, then select <strong>Always</strong> (or <strong>Just once</strong>). If another app opens automatically, tap <em>Open System App Settings</em> below or clear defaults in that app&apos;s App Info screen.
            </p>
            <p className="dv-sheet-text" style={{ fontSize: 12, opacity: 0.78, lineHeight: 1.45 }}>
              Note: System default choices (&ldquo;Just once&rdquo; / &ldquo;Always&rdquo;) are controlled by Android and vary by device manufacturer. Unsupported formats (.odt, .ods, .odp, .epub, .tiff) are intentionally not registered.
            </p>
            <button
              type="button"
              className="dv-primary"
              onClick={async () => {
                const opened = await openSystemAppSettings();
                if (!opened) onOpenFiles();
              }}
            >
              Open System App Settings
            </button>
            <button type="button" className="dv-secondary" onClick={onOpenFiles}>
              {t('default.openManager')}
            </button>
          </>
        )}
        {kind === 'privacy' && (
          <div className="dv-sheet-note">
            <ShieldCheck size={16} />
            <span>{t('privacy.note')}</span>
          </div>
        )}
      </Sheet>
    );
  }

  if (kind === 'scan') {
    return (
      <Sheet title={t('scan.title')} subtitle={t('scan.subtitle')} onClose={onClose}>
        {SCAN_OPTIONS.map(([value, labelKey]) => (
          <button
            key={value}
            className={`dv-choice ${scanChoice === value ? 'selected' : ''}`}
            onClick={() => {
              setScanChoiceState(value);
              setScanCrop(value);
            }}
          >
            <span>{t(labelKey)}</span>
            {scanChoice === value && <Check size={18} />}
          </button>
        ))}
        <button className="dv-primary" onClick={onClose}>
          {t('common.done')}
        </button>
      </Sheet>
    );
  }

  return null;
}

export function RecycleSheet({ items, onRestore, onDelete, onEmpty, onClose }) {
  const { t } = useI18n();
  return (
    <Sheet
      title={t('tool.recycle')}
      subtitle={items.length === 1 ? t('recycle.subtitleOne', { 0: items.length }) : t('recycle.subtitleMany', { 0: items.length })}
      onClose={onClose}
      footer={
        items.length > 0 ? (
          <button className="dv-danger" onClick={onEmpty}>
            {t('recycle.empty')}
          </button>
        ) : null
      }
    >
      {items.length === 0 ? (
        <div className="dv-empty compact">
          <span className="dv-empty-icon">
            <Trash2 size={30} strokeWidth={1.5} />
          </span>
          <h3>{t('recycle.emptyTitle')}</h3>
          <p>{t('recycle.emptyBody')}</p>
        </div>
      ) : (
        <div className="dv-trash-list">
          {items.map((file) => (
            <div className="dv-trash-row" key={file.id}>
              <FileIcon type={file.type} size={32} />
              <span className="dv-file-copy">
                <strong>{file.name}</strong>
                <small>
                  {formatSize(file.size)} · {t('recycle.removedOn', { 0: formatDate(file.deletedAt) })}
                </small>
              </span>
              <button aria-label={t('recycle.restoreAria', { 0: file.name })} onClick={() => onRestore(file)}>
                <RotateCcw size={18} />
              </button>
              <button aria-label={t('recycle.deleteAria', { 0: file.name })} onClick={() => onDelete(file)}>
                <Trash2 size={18} />
              </button>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

export function BusySheet({ label }) {
  return (
    <div className="dv-busy" role="status">
      <span className="dv-spinner" />
      <p>{label}</p>
    </div>
  );
}

export function FileActionsSheet({
  file,
  folder,
  onClose,
  onOpen,
  onRename,
  onShare,
  onMove,
  onCopy,
  onToggleStar,
  onInfo,
  onRemoveRecent,
  onDelete,
}) {
  const { t } = useI18n();
  const actions = [
    [BookOpen, 'Open', onOpen],
    [Pencil, 'Rename', onRename],
    [Share2, 'Share', onShare],
    [FolderInput, 'Move', onMove],
    [Copy, 'Copy', onCopy],
    [Star, file.starred ? 'Remove from Favorites' : 'Add to Favorites', onToggleStar, file.starred ? 'gold' : ''],
    [Info, 'File Information', onInfo],
    [History, 'Remove from Recent', onRemoveRecent],
    [Trash2, 'Delete', onDelete, 'danger'],
  ];
  const run = (handler) => {
    onClose();
    handler?.();
  };
  return (
    <Sheet
      title={file.name}
      subtitle={`${TYPE_LABEL[file.type] || 'File'} · ${formatSize(file.size)}${folder ? ` · ${folder.name}` : ''}`}
      onClose={onClose}
    >
      <div className="dv-action-list" role="menu">
        {actions.map(([Icon, label, handler, tone]) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            className={`dv-action-item ${tone || ''}`}
            onClick={() => run(handler)}
          >
            <span className="dv-action-icon">
              <Icon size={19} strokeWidth={1.9} />
            </span>
            <span>{label === 'Delete' ? 'Move to Recycle Bin' : label}</span>
          </button>
        ))}
      </div>
      <p className="dv-sheet-note dv-action-note">
        <Trash2 size={15} />
        <span>Delete moves the file to the Recycle Bin. You can undo it right after.</span>
      </p>
    </Sheet>
  );
}

export function FileInfoSheet({ file, folder, onClose }) {
  const { t } = useI18n();
  const opened = file.lastOpenedAt ? formatDate(file.lastOpenedAt) : 'Not opened yet';
  const modified = formatDate(file.updatedAt || file.addedAt || Date.now());
  const added = formatDate(file.addedAt || file.updatedAt || Date.now());
  const rows = [
    [Tag, 'Type', TYPE_LABEL[file.type] || 'File'],
    [SlidersHorizontal, 'Size', formatSize(file.size)],
    [Calendar, 'Modified', modified],
    [Clock, 'Added', added],
    [BookOpen, 'Last opened', opened],
    [Folder, 'Folder', folder?.name || 'Not in a folder'],
    [Star, 'Favorite', file.starred ? 'Yes' : 'No'],
  ];
  if (file.progress?.pages > 1) {
    rows.push([BookOpen, 'Reading progress', `Page ${file.progress.page} of ${file.progress.pages} (${file.progress.percent}%)`]);
  }
  return (
    <Sheet title="File Information" subtitle={file.name} onClose={onClose}>
      <div className="dv-info-file">
        <FileIcon type={file.type} size={46} />
        <div>
          <strong>{file.name}</strong>
          <small>Stored only on this device</small>
        </div>
      </div>
      <dl className="dv-info-list">
        {rows.map(([Icon, label, value]) => (
          <div key={label} className="dv-info-row">
            <dt><Icon size={17} strokeWidth={1.8} />{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {file.progress?.pages > 1 && (
        <div className="dv-progress-block">
          <div className="dv-progress-track">
            <span style={{ width: `${Math.min(100, Math.max(0, file.progress.percent || 0))}%` }} />
          </div>
          <small>{file.progress.percent}% read</small>
        </div>
      )}
    </Sheet>
  );
}

const STORAGE_COLORS = {
  pdf: '#ff5a48',
  word: '#3b8cff',
  excel: '#31d36f',
  ppt: '#ff9142',
  txt: '#93a9cd',
  image: '#43d6e8',
  other: '#8d939e',
};

export function StorageSheet({ files, trash, folders, bytes, trashBytes, estimate, onClose, onManageFiles, onRecycle, onClearCache }) {
  const { t } = useI18n();
  const [clearing, setClearing] = useState(false);
  const breakdown = Object.keys(STORAGE_COLORS)
    .map((type) => {
      const list = files.filter((file) => (file.type || 'other') === type);
      return { type, count: list.length, bytes: list.reduce((sum, file) => sum + (file.size || 0), 0) };
    })
    .filter((item) => item.count > 0);
  const totalLocal = bytes + trashBytes;
  const quota = estimate?.quota || 0;
  const usage = estimate?.usage || 0;
  const usedPercent = quota > 0 ? Math.min(100, Math.max(0.5, (Math.max(usage, totalLocal) / quota) * 100)) : 0;

  async function clear() {
    if (clearing) return;
    setClearing(true);
    try {
      await onClearCache?.();
    } finally {
      setClearing(false);
    }
  }

  return (
    <Sheet title="Storage Usage" subtitle="Everything is stored locally on this device" onClose={onClose}>
      <div className="dv-storage-hero">
        <div className="dv-storage-total">
          <span>Local documents</span>
          <strong>{formatSize(totalLocal)}</strong>
          <small>{files.length} file{files.length === 1 ? '' : 's'} · {folders.length} folder{folders.length === 1 ? '' : 's'}</small>
        </div>
        {quota > 0 && (
          <div className="dv-storage-quota">
            <div className="dv-progress-track">
              <span style={{ width: `${usedPercent}%` }} />
            </div>
            <small>{formatSize(usage)} of {formatSize(quota)} app storage used</small>
          </div>
        )}
      </div>

      {breakdown.length > 0 ? (
        <>
          <div className="dv-storage-bar" aria-hidden="true">
            {breakdown.map((item) => (
              <span
                key={item.type}
                style={{
                  width: `${bytes > 0 ? (item.bytes / bytes) * 100 : 0}%`,
                  background: STORAGE_COLORS[item.type],
                }}
              />
            ))}
          </div>
          <ul className="dv-storage-legend">
            {breakdown.map((item) => (
              <li key={item.type}>
                <i style={{ background: STORAGE_COLORS[item.type] }} />
                <span>{TYPE_LABEL[item.type] || 'File'}</span>
                <small>{item.count} · {formatSize(item.bytes)}</small>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="dv-home-empty">No documents stored yet.</p>
      )}

      <div className="dv-storage-grid">
        <div><span>Documents</span><strong>{formatSize(bytes)}</strong></div>
        <div><span>Recycle Bin</span><strong>{formatSize(trashBytes)}</strong></div>
        <div><span>Folders</span><strong>{folders.length}</strong></div>
      </div>

      <div className="dv-storage-actions">
        <button type="button" className="dv-storage-action" onClick={onManageFiles}>
          <span><Files size={20} /></span>
          <strong>Manage Local Files</strong>
          <small>Browse every document</small>
        </button>
        <button type="button" className="dv-storage-action" onClick={onRecycle}>
          <span><Trash2 size={20} /></span>
          <strong>Recycle Bin</strong>
          <small>{trash.length} item{trash.length === 1 ? '' : 's'} waiting</small>
        </button>
        <button type="button" className="dv-storage-action" onClick={clear} disabled={clearing}>
          <span><RefreshCw size={20} className={clearing ? 'spin' : ''} /></span>
          <strong>{clearing ? 'Clearing…' : 'Clear Cache'}</strong>
          <small>Never deletes documents</small>
        </button>
      </div>
      <p className="dv-fineprint">Thumbnails and temporary previews may be rebuilt automatically. Your documents stay untouched.</p>
    </Sheet>
  );
}

export function ConfirmDialog({ title, body, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onCancel?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="dv-sheet-backdrop dv-confirm-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onCancel?.()}>
      <section className="dv-confirm" role="alertdialog" aria-modal="true" aria-label={title}>
        <span className={`dv-confirm-icon ${danger ? 'danger' : ''}`}>
          <AlertTriangle size={24} />
        </span>
        <h2>{title}</h2>
        <p>{body}</p>
        <div className="dv-confirm-actions">
          <button type="button" className="dv-secondary" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className={`dv-primary ${danger ? 'dv-danger' : ''}`} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </section>
    </div>
  );
}
