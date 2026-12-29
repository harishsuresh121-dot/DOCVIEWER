import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Camera, CameraOff, SwitchCamera, Crop, Images, Trash2 } from 'lucide-react';
import { captureFrame, processImageFile } from './scan';
import { getScanCrop } from './store';
import { useI18n } from './i18n';

/**
 * In-app document scanner: live camera preview, shutter capture, multi-page thumbnails,
 * auto edge cropping and a save action that turns the captured pages into a PDF.
 * When the camera can't be used (permission denied, desktop without a webcam) it falls
 * back to the phone's camera app or the photo gallery.
 */
export default function ScannerSheet({ onClose, onSave }) {
  const { t } = useI18n();
  const [pages, setPages] = useState([]);
  const [status, setStatus] = useState('starting');
  const [facing, setFacing] = useState('environment');
  const [crop, setCrop] = useState(() => getScanCrop() !== 'full');
  const [flash, setFlash] = useState(false);
  const [issue, setIssue] = useState('');
  const [capturing, setCapturing] = useState(false);

  const videoRef = useRef(null);
  const albumRef = useRef(null);
  const cameraAppRef = useRef(null);
  const streamRef = useRef(null);
  const aliveRef = useRef(true);
  const urlsRef = useRef([]);
  const flashTimer = useRef(null);

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* already stopped */
        }
      });
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const startCamera = useCallback(
    async (mode) => {
      stopStream();
      setStatus('starting');
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (!aliveRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          try {
            await video.play();
          } catch {
            /* autoplay blocked; user can still capture once frames arrive */
          }
        }
        if (aliveRef.current) setStatus('live');
      } catch {
        if (aliveRef.current) setStatus('error');
      }
    },
    [stopStream],
  );

  useEffect(() => {
    aliveRef.current = true;
    urlsRef.current = [];
    startCamera('environment');
    return () => {
      aliveRef.current = false;
      clearTimeout(flashTimer.current);
      stopStream();
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      urlsRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addPage = useCallback((blob) => {
    const url = URL.createObjectURL(blob);
    urlsRef.current.push(url);
    setPages((previous) => [...previous, { id: crypto.randomUUID(), blob, url }]);
  }, []);

  const removePage = useCallback((id) => {
    setPages((previous) => {
      const target = previous.find((page) => page.id === id);
      if (target) {
        URL.revokeObjectURL(target.url);
        urlsRef.current = urlsRef.current.filter((url) => url !== target.url);
      }
      return previous.filter((page) => page.id !== id);
    });
  }, []);

  async function capture() {
    const video = videoRef.current;
    if (!video || status !== 'live' || capturing) return;
    setCapturing(true);
    setIssue('');
    try {
      const blob = await captureFrame(video, { crop });
      addPage(blob);
      setFlash(true);
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(false), 140);
    } catch {
      setIssue(t('scan.captureFailed'));
    }
    setCapturing(false);
  }

  function flipCamera() {
    const next = facing === 'environment' ? 'user' : 'environment';
    setFacing(next);
    startCamera(next);
  }

  async function handlePickedFiles(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    setIssue('');
    let failed = 0;
    for (const file of files) {
      try {
        const blob = await processImageFile(file, { crop });
        addPage(blob);
      } catch {
        failed += 1;
      }
    }
    if (failed) setIssue(t('scan.readFailed'));
  }

  function save() {
    if (!pages.length) {
      setIssue(t('scan.noPages'));
      return;
    }
    onSave(pages.map((page) => page.blob));
  }

  const countLabel = pages.length === 1 ? t('scan.pagesOne', { 0: pages.length }) : t('scan.pagesMany', { 0: pages.length });

  return (
    <div className="dv-scanner" role="dialog" aria-modal="true" aria-label={t('scan.captureTitle')}>
      <header className="dv-scanner-head">
        <button onClick={onClose} aria-label={t('common.close')}>
          <X size={22} />
        </button>
        <h2>{t('scan.captureTitle')}</h2>
        {pages.length > 0 && <span className="dv-scanner-count">{countLabel}</span>}
      </header>

      <div className="dv-scanner-stage">
        {status !== 'error' && (
          <video ref={videoRef} autoPlay playsInline muted className={status === 'live' ? 'live' : ''} />
        )}

        {status === 'starting' && (
          <div className="dv-scan-msg overlay">
            <span className="dv-spinner" />
            <p>{t('scan.startingCamera')}</p>
          </div>
        )}

        {status === 'error' && (
          <div className="dv-scan-msg">
            <CameraOff size={40} strokeWidth={1.5} />
            <h3>{t('scan.cameraUnavailable')}</h3>
            <p>{t('scan.cameraError')}</p>
            <div className="dv-scan-msg-actions">
              <button className="primary" onClick={() => cameraAppRef.current?.click()}>
                <Camera size={16} /> {t('scan.useCameraApp')}
              </button>
              <button onClick={() => albumRef.current?.click()}>
                <Images size={16} /> {t('scan.choosePhotos')}
              </button>
            </div>
          </div>
        )}

        {status === 'live' && (
          <>
            <div className="dv-scan-frame" aria-hidden="true" />
            <span className="dv-scan-hint">{t('scan.guide')}</span>
          </>
        )}

        {pages.length > 0 && status !== 'error' && (
          <span className="dv-scan-last" aria-hidden="true">
            <img src={pages[pages.length - 1].url} alt="" />
          </span>
        )}

        <div className={`dv-scanner-flash ${flash ? 'on' : ''}`} aria-hidden="true" />
      </div>

      {issue && (
        <p className="dv-scan-issue" role="status">
          {issue}
        </p>
      )}

      {status === 'live' && (
        <div className="dv-scanner-controls">
          <div className="dv-scan-control">
            <button
              className={`dv-scan-round ${crop ? 'on' : ''}`}
              aria-pressed={crop}
              aria-label={crop ? t('scan.cropOn') : t('scan.cropOff')}
              onClick={() => setCrop((value) => !value)}
            >
              <Crop size={20} />
            </button>
            <span>{crop ? t('scan.cropOnShort') : t('scan.cropOffShort')}</span>
          </div>

          <button className="dv-shutter" onClick={capture} disabled={capturing} aria-label={t('scan.capture')} />

          <div className="dv-scan-control">
            <button className="dv-scan-round" onClick={flipCamera} aria-label={t('scan.flip')}>
              <SwitchCamera size={20} />
            </button>
            <span>{t('scan.flipShort')}</span>
          </div>
        </div>
      )}

      {pages.length > 0 && (
        <div className="dv-scan-pages">
          {pages.map((page, index) => (
            <div className="dv-scan-thumb" key={page.id}>
              <img src={page.url} alt={t('scan.pageAlt', { 0: index + 1 })} />
              <button aria-label={t('scan.removePage', { 0: index + 1 })} onClick={() => removePage(page.id)}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="dv-scanner-foot">
        <button className="dv-scan-gallery" onClick={() => albumRef.current?.click()}>
          <Images size={17} /> {t('scan.gallery')}
        </button>
        <button className="dv-primary" disabled={!pages.length} onClick={save}>
          {pages.length ? t('scan.saveWithCount', { 0: pages.length }) : t('scan.save')}
        </button>
      </div>

      <input ref={albumRef} type="file" accept="image/*" multiple hidden onChange={handlePickedFiles} />
      <input ref={cameraAppRef} type="file" accept="image/*" capture="environment" hidden onChange={handlePickedFiles} />
    </div>
  );
}
