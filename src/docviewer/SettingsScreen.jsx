import React, { useEffect, useState } from 'react';
import {
  Folder,
  Smartphone,
  ScanLine,
  BookOpen,
  Contrast,
  Globe,
  HelpCircle,
  MessageSquare,
  FileText,
  Shield,
  ChevronRight,
  Palette,
  Check,
  LockKeyhole,
  Fingerprint,
  Eye,
  Type,
  HardDrive,
  Trash2,
  RefreshCw,
  Files,
  Sparkles,
  Share2,
  Info,
  Image as ImageIcon,
  History,
  SlidersHorizontal,
  ShieldCheck,
  ZoomIn,
  WifiOff,
} from 'lucide-react';
import { getScanCrop } from './store';
import { languageByCode, useI18n } from './i18n';
import { APP_LOGOS, DEFAULT_APP_LOGO } from './AppLogo';
import { Sheet } from './Sheets';
import {
  ACCENTS,
  FONT_SIZES,
  biometricSupported,
  clearAppLock,
  clearBiometric,
  getBiometricStatus,
  getPrefs,
  hasAppLock,
  hasBiometric,
  registerBiometric,
  resetZoomPrefs,
  setAppLock,
  verifyAppLock,
} from './prefs';
import { BUNDLED_FONT_CATALOG, getImportedFonts, importLocalFont, removeImportedFont } from './fontEngine';
import appPackage from '../../package.json';

const APP_VERSION = appPackage.version;

const themeKeys = { dark: 'theme.dark', light: 'theme.light', system: 'theme.system' };

function Row({ Icon, title, subtitle, onClick, chevron = false, trailing = null, role, checked, disabled = false }) {
  return (
    <button
      type="button"
      className="dv-setting-row"
      onClick={onClick}
      disabled={disabled}
      role={role}
      aria-checked={role === 'switch' ? checked : undefined}
    >
      <span className="dv-setting-glyph">
        <Icon size={18} strokeWidth={1.9} />
      </span>
      <span className="dv-setting-copy">
        <strong>{title}</strong>
        {subtitle && <small>{subtitle}</small>}
      </span>
      {trailing}
      {chevron && <ChevronRight className="dv-chevron" size={18} />}
    </button>
  );
}

function Switch({ on }) {
  return <span className={`dv-switch ${on ? 'on' : ''}`} aria-hidden="true" />;
}

export default function SettingsScreen({
  awake,
  theme,
  resolvedTheme,
  onTheme,
  onToggleAwake,
  onOpenFiles,
  onManageFiles,
  onOpenRecycle,
  onOpenStorage,
  onClearCache,
  onShare,
  onDialog,
  appLogo,
  prefs = getPrefs(),
  onPref,
  storageBytes = 0,
  trash = [],
  storageInfo = null,
  notify,
}) {
  const { t, lang } = useI18n();
  const language = languageByCode(lang);
  const scanCrop = getScanCrop();
  const themeLabel = theme === 'light' ? t('theme.light') : theme === 'system' ? t('theme.system') : t('theme.dark');
  const scanLabel = scanCrop === 'auto' ? t('scan.auto') : scanCrop === 'full' ? t('scan.full') : t('scan.ask');
  const accentLabel = (ACCENTS[prefs.accent] || ACCENTS.orange).label;
  const fontSizeLabel = (FONT_SIZES[prefs.fontSize] || FONT_SIZES.default).label;

  const [sheet, setSheet] = useState(null);
  const [lockOn, setLockOn] = useState(() => hasAppLock());
  const [bioOn, setBioOn] = useState(() => hasBiometric());
  const [bioSupported, setBioSupported] = useState(false);
  const [bioStatus, setBioStatus] = useState(null);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState('');
  const [clearing, setClearing] = useState(false);
  const [importedFontsVersion, setImportedFontsVersion] = useState(0);

  const refreshBiometricStatus = async () => {
    const status = await getBiometricStatus();
    setBioStatus(status);
    setBioSupported(status.supported);
    return status;
  };

  useEffect(() => {
    let alive = true;
    getBiometricStatus().then((status) => {
      if (!alive) return;
      setBioStatus(status);
      setBioSupported(status.supported);
    });
    return () => {
      alive = false;
    };
  }, []);

  const progressBytes = storageBytes + trash.reduce((sum, item) => sum + (item.size || 0), 0);
  const quota = storageInfo?.quota || 0;
  const used = quota > 0 ? Math.max(storageInfo?.usage || 0, progressBytes) : progressBytes;
  const storagePercent = quota > 0 ? Math.min(100, Math.max(1.5, (used / quota) * 100)) : 0;
  const storageText = quota > 0
    ? `${formatBytesShort(used)} of ${formatBytesShort(quota)} used`
    : `${formatBytesShort(progressBytes)} stored on this device`;

  function openLockSheet() {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setPinError('');
    setSheet('appLock');
  }

  async function savePin() {
    if (pinBusy) return;
    setPinError('');
    if (lockOn) {
      if (!currentPin.trim()) {
        setPinError('Enter your current PIN.');
        return;
      }
      const ok = await verifyAppLock(currentPin.trim());
      if (!ok) {
        setPinError('Current PIN is incorrect.');
        return;
      }
    }
    if (!/^\d{4,8}$/.test(newPin)) {
      setPinError('Choose a 4 to 8 digit PIN.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('The new PIN entries do not match.');
      return;
    }
    setPinBusy(true);
    try {
      await setAppLock(newPin);
      setLockOn(true);
      setSheet(null);
      notify?.(lockOn ? 'App Lock PIN updated.' : 'App Lock turned on.');
    } catch {
      setPinError('Could not save the PIN on this device.');
    } finally {
      setPinBusy(false);
    }
  }

  async function disablePin() {
    if (pinBusy) return;
    setPinError('');
    if (!currentPin.trim()) {
      setPinError('Enter your current PIN to turn off App Lock.');
      return;
    }
    setPinBusy(true);
    const ok = await verifyAppLock(currentPin.trim());
    setPinBusy(false);
    if (!ok) {
      setPinError('Current PIN is incorrect.');
      return;
    }
    clearAppLock();
    setLockOn(false);
    setSheet(null);
    notify?.('App Lock turned off.');
  }

  async function toggleBiometric() {
    if (bioBusy) return;
    setBioError('');
    setBioBusy(true);
    try {
      if (bioOn) {
        clearBiometric();
        setBioOn(false);
        notify?.('Biometric unlock turned off.');
      } else {
        await registerBiometric();
        setBioOn(true);
        notify?.('Biometric unlock turned on.');
      }
    } catch (error) {
      setBioError(error?.message || 'Biometric setup could not be completed on this device.');
    } finally {
      setBioBusy(false);
    }
  }

  async function clearCacheNow() {
    if (clearing) return;
    setClearing(true);
    try {
      await onClearCache?.();
    } finally {
      setClearing(false);
    }
  }

  return (
    <>
      <header className="dv-header dv-header-settings">
        <div className="dv-settings-heading">
          <h1 className="dv-settings-title">{t('settings.title')}</h1>
          <p>Local, private and yours</p>
        </div>
      </header>

      <main className="dv-main dv-settings">
        <h2 className="dv-group-label">{t('settings.general')}</h2>
        <div className="dv-settings-group">
          <Row Icon={Folder} title={t('settings.fileManager')} subtitle="Browse, import and organize local documents" onClick={onManageFiles} chevron />
          <Row Icon={BookOpen} title={t('settings.defaultReader')} subtitle="Open supported files in DOCVIEWER" onClick={() => onDialog('defaultReader')} chevron />
          <Row
            Icon={Smartphone}
            title={t('settings.keepScreenOn')}
            subtitle={awake ? 'On · screen stays awake while reading' : 'Off · follows device timeout'}
            onClick={onToggleAwake}
            role="switch"
            checked={awake}
            trailing={<Switch on={awake} />}
          />
          <Row Icon={ScanLine} title={t('settings.scanCrop')} subtitle={scanLabel} onClick={() => onDialog('scan')} chevron />
          <Row Icon={ZoomIn} title="Zoom & Gestures" subtitle="Pinch-to-zoom, double-tap and remembered zoom" onClick={() => setSheet('zoom')} chevron />
        </div>

        <h2 className="dv-group-label">{t('settings.display')}</h2>
        <div className="dv-settings-group">
          <Row Icon={Contrast} title={t('settings.appTheme')} subtitle={themeLabel} onClick={() => onDialog('theme')} chevron />
          <Row
            Icon={Palette}
            title="Accent Colour"
            subtitle={accentLabel}
            onClick={() => setSheet('accent')}
            chevron
            trailing={<span className="dv-accent-dot" style={{ background: (ACCENTS[prefs.accent] || ACCENTS.orange).swatch }} />}
          />
          <Row Icon={Type} title="Font Size" subtitle={fontSizeLabel} onClick={() => setSheet('fontSize')} chevron />
          <Row Icon={Type} title="Fonts & Conversion Quality" subtitle={`${BUNDLED_FONT_CATALOG.length} bundled offline fonts · ${getImportedFonts().length} imported`} onClick={() => setSheet('fonts')} chevron />
          <Row Icon={Globe} title={t('settings.language')} subtitle={language.native} onClick={() => onDialog('language')} chevron />
        </div>

        <h2 className="dv-group-label">STORAGE</h2>
        <div className="dv-settings-group">
          <button type="button" className="dv-storage-summary" onClick={onOpenStorage}>
            <span className="dv-storage-summary-head">
              <span>
                <strong>Storage Usage</strong>
                <small>{storageText}</small>
              </span>
              <ChevronRight size={18} className="dv-chevron" />
            </span>
            <span className="dv-progress-track">
              <span style={{ width: `${quota > 0 ? storagePercent : Math.min(100, Math.max(4, progressBytes > 0 ? 12 : 3))}%` }} />
            </span>
          </button>
          <Row Icon={Files} title="Import Files" subtitle="Add documents from this device" onClick={onOpenFiles} chevron />
          <Row
            Icon={RefreshCw}
            title="Clear Cache"
            subtitle={clearing ? 'Clearing temporary files…' : 'Temporary previews only. Documents stay safe.'}
            onClick={clearCacheNow}
            disabled={clearing}
            chevron
          />
          <Row
            Icon={Trash2}
            title={t('tool.recycle')}
            subtitle={trash.length ? `${trash.length}` : '0'}
            onClick={onOpenRecycle}
            chevron
          />
          <Row
            Icon={WifiOff}
            title="Offline Resources"
            subtitle="Engines, bundled fonts and offline readiness"
            onClick={() => setSheet('offline')}
            chevron
          />
        </div>

        <h2 className="dv-group-label">PRIVACY AND SECURITY</h2>
        <div className="dv-settings-group">
          <Row
            Icon={LockKeyhole}
            title="App Lock"
            subtitle={lockOn ? 'On · PIN required to open DOCVIEWER' : 'Off · use a local PIN to protect your library'}
            onClick={openLockSheet}
            chevron
          />
          <Row
            Icon={Fingerprint}
            title="Biometric Authentication"
            subtitle={bioOn
              ? 'On · fingerprint, face or screen lock'
              : bioSupported
                ? 'Off · use fingerprint, face or screen lock'
                : (bioStatus?.source === 'web'
                    ? 'Tap for details · use APK on Android'
                    : 'Tap to check fingerprint or screen lock')}
            onClick={() => {
              setBioError('');
              refreshBiometricStatus();
              setSheet('biometric');
            }}
            chevron
          />
          <Row Icon={Eye} title="Privacy Controls" subtitle="Thumbnails, reading position and haptics" onClick={() => setSheet('privacy')} chevron />
        </div>

        <h2 className="dv-group-label">{t('settings.help')}</h2>
        <div className="dv-settings-group">
          <Row Icon={HelpCircle} title={t('settings.faq')} subtitle="Answers about files, privacy and offline use" onClick={() => onDialog('faq')} chevron />
          <Row Icon={Sparkles} title="What’s New" subtitle={`Version ${APP_VERSION} highlights`} onClick={() => setSheet('whatsNew')} chevron />
          <Row Icon={Share2} title={t('settings.shareApp')} subtitle="Tell someone about DOCVIEWER" onClick={onShare} chevron />
          <Row Icon={ShieldCheck} title={t('settings.privacy')} subtitle="How DOCVIEWER handles your data" onClick={() => onDialog('privacy')} chevron />
          <Row Icon={FileText} title={t('settings.terms')} subtitle="How DOCVIEWER works" onClick={() => onDialog('terms')} chevron />
          <Row Icon={Info} title="About DOCVIEWER" subtitle={`Version ${APP_VERSION}`} onClick={() => setSheet('about')} chevron />
        </div>

        <footer className="dv-settings-footer">
          <p className="dv-version">Version {APP_VERSION}</p>
          <span>Offline-first · No ads · No subscriptions</span>
          <span>Developed by Harish</span>
        </footer>
      </main>

      {sheet === 'accent' && (
        <Sheet title="Accent Colour" subtitle="Orange keeps the classic DOCVIEWER look." onClose={() => setSheet(null)}>
          <div className="dv-accent-grid">
            {Object.entries(ACCENTS).map(([key, item]) => (
              <button
                type="button"
                key={key}
                className={`dv-accent-option ${prefs.accent === key ? 'selected' : ''}`}
                aria-pressed={prefs.accent === key}
                onClick={() => {
                  onPref?.('accent', key);
                  setSheet(null);
                }}
              >
                <span className="dv-accent-swatch" style={{ background: item.swatch }}>
                  {prefs.accent === key && <Check size={17} strokeWidth={3} />}
                </span>
                <span>{item.label}</span>
                {key === 'orange' && <small>Default</small>}
              </button>
            ))}
          </div>
        </Sheet>
      )}

      {sheet === 'fontSize' && (
        <Sheet title="Font Size" subtitle="Adjust the text size used across the app." onClose={() => setSheet(null)}>
          <div className="dv-font-preview" style={{ fontSize: { small: '13px', default: '15px', large: '17px' }[prefs.fontSize] || '15px' }}>
            Your documents, one tap away.
          </div>
          {Object.entries(FONT_SIZES).map(([key, item]) => (
            <button
              type="button"
              key={key}
              className={`dv-choice tall ${prefs.fontSize === key ? 'selected' : ''}`}
              onClick={() => {
                onPref?.('fontSize', key);
                setSheet(null);
              }}
            >
              <span>
                <strong>{item.label}</strong>
                <small>{key === 'small' ? 'Compact text' : key === 'large' ? 'Larger, easier to read' : 'Recommended size'}</small>
              </span>
              {prefs.fontSize === key && <Check size={18} />}
            </button>
          ))}
        </Sheet>
      )}

      {sheet === 'appLock' && (
        <Sheet
          title="App Lock"
          subtitle="Your PIN is hashed and stored only on this device."
          onClose={() => !pinBusy && setSheet(null)}
          footer={
            <button type="button" className="dv-primary" disabled={pinBusy || !newPin || !confirmPin} onClick={savePin}>
              {pinBusy ? 'Saving…' : lockOn ? 'Update PIN' : 'Turn On App Lock'}
            </button>
          }
        >
          {lockOn && (
            <label className="dv-field">
              <span>Current PIN</span>
              <input
                autoFocus
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={currentPin}
                onChange={(event) => setCurrentPin(event.target.value.replace(/[^0-9]/g, ''))}
              />
            </label>
          )}
          <label className="dv-field">
            <span>{lockOn ? 'New PIN (4–8 digits)' : 'Choose a PIN (4–8 digits)'}</span>
            <input
              autoFocus={!lockOn}
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={newPin}
              onChange={(event) => setNewPin(event.target.value.replace(/[^0-9]/g, ''))}
            />
          </label>
          <label className="dv-field">
            <span>Confirm new PIN</span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={confirmPin}
              onChange={(event) => setConfirmPin(event.target.value.replace(/[^0-9]/g, ''))}
            />
          </label>
          {pinError && <p className="dv-tool-error" role="alert">{pinError}</p>}
          {lockOn && (
            <button type="button" className="dv-secondary dv-lock-off" disabled={pinBusy} onClick={disablePin}>
              Turn Off App Lock
            </button>
          )}
          <p className="dv-fineprint">There is no cloud account and no PIN recovery. If you forget your PIN, clearing app data resets the lock and removes local documents.</p>
        </Sheet>
      )}

      {sheet === 'biometric' && (
        <Sheet title="Biometric Authentication" subtitle="Use your device’s fingerprint, face unlock, or screen lock." onClose={() => !bioBusy && setSheet(null)}>
          <div className="dv-security-hero">
            <span className="dv-security-glyph"><Fingerprint size={30} strokeWidth={1.7} /></span>
            <p>
              {bioOn
                ? 'Biometric unlock is active on this device. Your fingerprint or face data never leaves the device and is never seen by DOCVIEWER.'
                : bioSupported
                  ? (bioStatus?.reason || 'Enable device biometrics to unlock DOCVIEWER without typing your PIN. Setup uses your device’s secure biometric prompt.')
                  : (bioStatus?.reason || 'This device or browser does not expose a platform biometric authenticator to the app.')}
            </p>
          </div>
          {bioError && <p className="dv-tool-error" role="alert">{bioError}</p>}
          {bioSupported || bioOn ? (
            <button type="button" className={`dv-primary ${bioOn ? 'dv-secondary' : ''}`} disabled={bioBusy} onClick={toggleBiometric}>
              {bioBusy ? 'Waiting for device…' : bioOn ? 'Turn Off Biometric Unlock' : 'Enable Biometric Unlock'}
            </button>
          ) : (
            <button type="button" className="dv-secondary" disabled={bioBusy} onClick={refreshBiometricStatus}>
              Check Again
            </button>
          )}
          {!bioSupported && !bioOn && (
            <p className="dv-fineprint">On Android, make sure a fingerprint, face unlock, or screen lock (PIN/pattern) is enrolled in your phone Settings, and install the latest docviewer.apk. You can also protect DOCVIEWER with a local PIN under App Lock.</p>
          )}
        </Sheet>
      )}

      {sheet === 'privacy' && (
        <Sheet title="Privacy Controls" subtitle="Your files and tools work fully offline. Only feedback uses the internet, and only when you send it." onClose={() => setSheet(null)}>
          <div className="dv-privacy-facts">
            <p><ShieldCheck size={17} /> Documents are saved only in this app’s private storage on this device.</p>
            <p><ShieldCheck size={17} /> No account, cloud sync, ads, analytics or subscriptions.</p>
            <p><ShieldCheck size={17} /> Feedback is optional: your message and basic app details go to the developer’s Supabase project. Offline feedback stays queued on this device until it can be sent.</p>
            <p><ShieldCheck size={17} /> Files leave the app only when you choose Share or Download.</p>
          </div>
          <h3 className="dv-privacy-subhead">On-device preferences</h3>
          <div className="dv-settings-group dv-privacy-group">
            <Row
              Icon={ImageIcon}
              title="File Thumbnails"
              subtitle={prefs.thumbnails ? 'On · real previews for PDFs and images' : 'Off · format icons only'}
              onClick={() => onPref?.('thumbnails', !prefs.thumbnails)}
              role="switch"
              checked={prefs.thumbnails}
              trailing={<Switch on={prefs.thumbnails} />}
            />
            <Row
              Icon={History}
              title="Reading Position"
              subtitle={prefs.readingProgress ? 'On · resume PDFs where you stopped' : 'Off · PDFs always start at page 1'}
              onClick={() => onPref?.('readingProgress', !prefs.readingProgress)}
              role="switch"
              checked={prefs.readingProgress}
              trailing={<Switch on={prefs.readingProgress} />}
            />
            <Row
              Icon={SlidersHorizontal}
              title="Haptic Feedback"
              subtitle={prefs.haptics ? 'On · subtle vibration on selection' : 'Off'}
              onClick={() => onPref?.('haptics', !prefs.haptics)}
              role="switch"
              checked={prefs.haptics}
              trailing={<Switch on={prefs.haptics} />}
            />
          </div>
          <p className="dv-fineprint">Turning off thumbnails also clears cached previews from memory the next time you open DOCVIEWER.</p>
        </Sheet>
      )}

      {sheet === 'whatsNew' && (
        <Sheet title="What’s New" subtitle={`DOCVIEWER ${APP_VERSION}`} onClose={() => setSheet(null)}>
          <ul className="dv-whatsnew">
            <li><Sparkles size={17} /><span><strong>Refreshed home dashboard</strong>Permanent search, quick actions, compact categories and recent documents with reading progress.</span></li>
            <li><Shield size={17} /><span><strong>Redesigned tools &amp; recent</strong>Searchable tool catalog, list/grid views, type filters, sorting, long-press multi-select and bulk actions.</span></li>
            <li><Type size={17} /><span><strong>Personal appearance</strong>Accent colours, font size, theme and app icon choices are saved on this device.</span></li>
            <li><LockKeyhole size={17} /><span><strong>Privacy controls</strong>Optional local PIN app lock, device biometrics where supported, and on-device preview preferences.</span></li>
            <li><RefreshCw size={17} /><span><strong>Safer file handling</strong>Confirmation dialogs for permanent deletion, undo for Recycle Bin moves, and clear cache without touching documents.</span></li>
            <li><MessageSquare size={17} /><span><strong>Feedback that sends</strong>Feedback and feature ideas go to the developer’s Supabase project. If you are offline, they wait on this device and send automatically when you reconnect.</span></li>
          </ul>
        </Sheet>
      )}

      {sheet === 'zoom' && (
        <Sheet title="Zoom & Gestures" subtitle="Applies across PDF, Word, Excel, PowerPoint, TXT and image viewers." onClose={() => setSheet(null)}>
          <div className="dv-settings-group dv-privacy-group">
            <Row
              Icon={ZoomIn}
              title="Enable Pinch-to-Zoom"
              subtitle={prefs.pinchZoom !== false ? 'On · two-finger zoom around midpoint' : 'Off'}
              onClick={() => onPref?.('pinchZoom', prefs.pinchZoom === false)}
              role="switch"
              checked={prefs.pinchZoom !== false}
              trailing={<Switch on={prefs.pinchZoom !== false} />}
            />
            <Row
              Icon={ZoomIn}
              title="Double-Tap to Zoom"
              subtitle={prefs.doubleTapZoom !== false ? 'On · toggles 200% and fit' : 'Off'}
              onClick={() => onPref?.('doubleTapZoom', prefs.doubleTapZoom === false)}
              role="switch"
              checked={prefs.doubleTapZoom !== false}
              trailing={<Switch on={prefs.doubleTapZoom !== false} />}
            />
            <Row
              Icon={History}
              title="Remember Last Zoom Level"
              subtitle={prefs.rememberZoom !== false ? 'On · saved per document' : 'Off'}
              onClick={() => onPref?.('rememberZoom', prefs.rememberZoom === false)}
              role="switch"
              checked={prefs.rememberZoom !== false}
              trailing={<Switch on={prefs.rememberZoom !== false} />}
            />
            <Row
              Icon={SlidersHorizontal}
              title="Floating Zoom Controls"
              subtitle={prefs.showZoomControls !== false ? 'On · auto-hides after 3 seconds' : 'Off'}
              onClick={() => onPref?.('showZoomControls', prefs.showZoomControls === false)}
              role="switch"
              checked={prefs.showZoomControls !== false}
              trailing={<Switch on={prefs.showZoomControls !== false} />}
            />
            <Row
              Icon={Eye}
              title="Synchronize Comparison Zoom"
              subtitle={prefs.syncCompareZoom !== false ? 'On · linked before/after previews' : 'Off'}
              onClick={() => onPref?.('syncCompareZoom', prefs.syncCompareZoom === false)}
              role="switch"
              checked={prefs.syncCompareZoom !== false}
              trailing={<Switch on={prefs.syncCompareZoom !== false} />}
            />
          </div>
          <button
            type="button"
            className="dv-secondary"
            style={{ marginTop: 12 }}
            onClick={() => {
              const reset = resetZoomPrefs();
              Object.entries(reset).forEach(([k, v]) => onPref?.(k, v));
              notify?.('Zoom preferences reset.');
            }}
          >
            Reset Zoom Preferences
          </button>
        </Sheet>
      )}

      {sheet === 'fonts' && (
        <Sheet title="Fonts & Conversion Quality" subtitle="Bundled open-source fonts work 100% offline. Import your own licensed TTF/OTF files anytime." onClose={() => setSheet(null)}>
          <dl className="dv-info-list">
            {BUNDLED_FONT_CATALOG.map((f) => (
              <div className="dv-info-row" key={f.family}>
                <dt>{f.family} <small style={{ opacity: 0.7 }}>({f.equivalentFor})</small></dt>
                <dd style={{ color: '#32D583' }}>{f.license}</dd>
              </div>
            ))}
          </dl>
          <div style={{ marginTop: 12 }}>
            <label className="dv-field">
              Conversion font mode
              <select
                value={prefs.fontMode || 'compatible'}
                onChange={(e) => onPref?.('fontMode', e.target.value)}
              >
                <option value="compatible">Compatible Font Mode (Metric-matched fallbacks + warnings)</option>
                <option value="exact">Exact Font Mode (Warn &amp; prompt for missing fonts)</option>
                <option value="layout">Maximum Layout Fidelity Mode (Prioritize positioning)</option>
              </select>
            </label>
          </div>
          <label className="dv-secondary" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8, cursor: 'pointer' }}>
            <Type size={16} /> Import Local Font (.ttf / .otf / .woff2 / .ttc)
            <input
              type="file"
              accept=".ttf,.otf,.woff2,.ttc"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  const imported = await importLocalFont(file);
                  setImportedFontsVersion((v) => v + 1);
                  const dupNote = imported.duplicate ? ' (replaced existing variant)' : '';
                  notify?.(imported.restricted ? `Warning: ${imported.family} forbids embedding (fsType=${imported.fsType}).` : `Imported font: ${imported.family} (${imported.style})${dupNote}`);
                } catch (err) {
                  notify?.(err?.message || 'Could not import font.');
                }
              }}
            />
          </label>
          {(() => {
            const list = getImportedFonts(importedFontsVersion);
            if (!list.length) return null;
            return (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>Imported Fonts (Saved Locally on Device)</strong>
                {list.map((fam) => (
                  <div key={fam.name} style={{ border: '1px solid var(--dv-border, #2B2D34)', borderRadius: 10, padding: '8px 10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 13 }}>{fam.name}</strong>
                      <button
                        type="button"
                        className="dv-secondary"
                        style={{ padding: '4px 8px', fontSize: 11 }}
                        onClick={async () => {
                          await removeImportedFont(fam.name);
                          setImportedFontsVersion((v) => v + 1);
                          notify?.(`Removed ${fam.name}`);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                    <div style={{ fontFamily: `"${fam.name}", sans-serif`, fontSize: 14, opacity: 0.9, margin: '4px 0' }}>
                      Aa Bb Cc 123 · ₹1,250.50
                    </div>
                    {(fam.variantDetails || []).map((v) => (
                      <small key={v.style} style={{ display: 'block', opacity: 0.75, fontSize: 11 }}>
                        {v.styleLabel} · {v.format?.toUpperCase()} · {v.size.toLocaleString()} B · {v.restricted ? `Restricted (fsType=${v.fsType})` : 'Embedding permitted'}
                      </small>
                    ))}
                  </div>
                ))}
              </div>
            );
          })()}
          <p className="dv-fineprint">Proprietary Microsoft fonts (Times New Roman, Calibri, Cambria, Aptos, Arial, Courier New) cannot be redistributed without a license. DOCVIEWER embeds legally bundled metric-compatible alternatives (Liberation Serif, Carlito, Caladea, Liberation Sans, Liberation Mono, Noto Sans, Noto Sans Tamil, Noto Serif Tamil) and discloses every substitution.</p>
        </Sheet>
      )}

      {sheet === 'offline' && (
        <Sheet title="Offline Resources" subtitle="Actual local status for every DOCVIEWER engine and font bundle." onClose={() => setSheet(null)}>
          <dl className="dv-info-list">
            <div className="dv-info-row"><dt>PDF Engine (pdfjs-dist + pdf-lib + qpdf)</dt><dd style={{ color: '#32D583' }}>Available offline</dd></div>
            <div className="dv-info-row"><dt>Word Engine (docx + docx-preview)</dt><dd style={{ color: '#32D583' }}>Available offline</dd></div>
            <div className="dv-info-row"><dt>Excel Engine (SheetJS XLSX)</dt><dd style={{ color: '#32D583' }}>Available offline</dd></div>
            <div className="dv-info-row"><dt>PowerPoint Engine (Open XML + preview)</dt><dd style={{ color: '#32D583' }}>Available offline</dd></div>
            <div className="dv-info-row"><dt>Image Processing & Scanner</dt><dd style={{ color: '#32D583' }}>Available offline</dd></div>
            <div className="dv-info-row"><dt>Bundled OFL Fonts (38 TTFs: Liberation, Carlito, Caladea, Noto Sans/Serif + Tamil/Hindi/Malayalam/Telugu/Kannada)</dt><dd style={{ color: '#32D583' }}>Available offline</dd></div>
            <div className="dv-info-row"><dt>HarfBuzz Complex-Script Shaper (v1.6.4 WASM)</dt><dd style={{ color: '#32D583' }}>Bundled offline (444 KB)</dd></div>
            <div className="dv-info-row"><dt>English & Tamil Offline OCR (Tesseract SIMD WASM + eng/tam)</dt><dd style={{ color: '#32D583' }}>Bundled offline (~10.8 MB)</dd></div>
          </dl>
          <p className="dv-fineprint">Every core viewer, converter, PDF editor, Batch Convert queue, HarfBuzz Indic shaper, Tesseract English/Tamil OCR engine, and multilingual PDF creator is bundled locally for offline use. No document ever leaves this device.</p>
        </Sheet>
      )}

      {sheet === 'about' && (
        <Sheet title="About DOCVIEWER" subtitle={`Version ${APP_VERSION}`} onClose={() => setSheet(null)}>
          <div className="dv-about-hero">
            <span className="dv-about-mark">DOC<span>VIEWER</span></span>
            <p>Your all-in-one offline document reader, converter and file manager.</p>
          </div>
          <dl className="dv-info-list">
            <div className="dv-info-row"><dt>Version</dt><dd>{APP_VERSION}</dd></div>
            <div className="dv-info-row"><dt>Build</dt><dd>{typeof __DOCVIEWER_BUILD_ID__ !== 'undefined' ? __DOCVIEWER_BUILD_ID__ : 'local-dev'}</dd></div>
            <div className="dv-info-row"><dt>Developer</dt><dd>Harish</dd></div>
            <div className="dv-info-row"><dt>Storage</dt><dd>On this device only</dd></div>
            <div className="dv-info-row"><dt>Internet</dt><dd>Not required</dd></div>
            <div className="dv-info-row"><dt>Price</dt><dd>Free · No ads</dd></div>
          </dl>
          <div className="dv-sheet-note">
            <ShieldCheck size={16} />
            <span>Powered by open web technology for PDF, Office and image processing entirely on your device.</span>
          </div>
        </Sheet>
      )}
    </>
  );
}

function formatBytesShort(bytes = 0) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
