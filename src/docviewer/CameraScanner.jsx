import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Crop, X, Sparkles, Zap, ZapOff } from 'lucide-react';
import { captureFrame } from './scan';
import { useI18n } from './i18n';

const FILTERS = [
  { id: 'magic', label: 'Magic Color' },
  { id: 'original', label: 'Original' },
  { id: 'gray', label: 'Grayscale' },
  { id: 'bw', label: 'B&W' },
];

export default function CameraScanner({ onCapture, onClose }) {
  const { t } = useI18n();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const sampleCanvasRef = useRef(null);
  const previousFrameRef = useRef(null);
  const steadySinceRef = useRef(null);
  const autoArmedRef = useRef(true);
  const capturingRef = useRef(false);
  const captureCountRef = useRef(0);
  const flashTimerRef = useRef(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [captureMode, setCaptureMode] = useState('manual');
  const [autoCrop, setAutoCrop] = useState(true);
  const [filter, setFilter] = useState('magic');
  const [flash, setFlash] = useState(false);
  const [thumbs, setThumbs] = useState([]);
  const [capturing, setCapturing] = useState(false);
  const [captureCount, setCaptureCount] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    let stream;
    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(t('scan.cameraUnsupported'));
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks?.()[0];
        if (track?.getCapabilities?.()?.torch) setTorchSupported(true);
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (active) setCameraReady(true);
      } catch (cameraError) {
        if (!active) return;
        setError(
          cameraError.name === 'NotAllowedError' || cameraError.name === 'PermissionDeniedError'
            ? t('scan.cameraDenied')
            : t('scan.cameraFailed'),
        );
      }
    }

    startCamera();
    return () => {
      active = false;
      clearTimeout(flashTimerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      stream?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [t]);

  useEffect(() => () => {
    thumbs.forEach((url) => URL.revokeObjectURL(url));
  }, [thumbs]);

  const takePhoto = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || capturingRef.current) return;
    capturingRef.current = true;
    setCapturing(true);
    try {
      const blob = await captureFrame(video, { crop: autoCrop, filter, maxWidth: 2560 });
      setFlash(true);
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setFlash(false), 140);

      captureCountRef.current += 1;
      setCaptureCount(captureCountRef.current);
      const url = URL.createObjectURL(blob);
      setThumbs((prev) => [...prev.slice(-4), url]);
      onCapture(new File([blob], `Scan ${String(captureCountRef.current).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }));
      if (captureMode === 'auto') {
        autoArmedRef.current = false;
        setStatus(t('scan.autoCaptured'));
      }
    } catch (captureError) {
      setError(captureError.message || t('scan.captureFailed'));
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }, [autoCrop, filter, captureMode, onCapture, t]);

  useEffect(() => {
    if (!cameraReady || captureMode !== 'auto') return undefined;
    autoArmedRef.current = true;
    previousFrameRef.current = null;
    steadySinceRef.current = null;
    setStatus(t('scan.holdSteady'));

    const canvas = sampleCanvasRef.current || document.createElement('canvas');
    sampleCanvasRef.current = canvas;
    canvas.width = 32;
    canvas.height = 24;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      setError(t('scan.captureFailed'));
      return undefined;
    }

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video?.videoWidth || capturingRef.current) return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const previous = previousFrameRef.current;
      const now = Date.now();
      if (previous) {
        let difference = 0;
        for (let i = 0; i < frame.length; i += 16) difference += Math.abs(frame[i] - previous[i]);
        const change = difference / (frame.length / 16) / 255;
        if (change > 0.035) {
          steadySinceRef.current = now;
          autoArmedRef.current = true;
          setStatus(t('scan.holdSteady'));
        } else if (steadySinceRef.current === null) {
          steadySinceRef.current = now;
        } else if (autoArmedRef.current && now - steadySinceRef.current >= 1100) {
          steadySinceRef.current = null;
          takePhoto();
        }
      } else {
        steadySinceRef.current = now;
      }
      previousFrameRef.current = new Uint8ClampedArray(frame);
    }, 220);

    return () => window.clearInterval(timer);
  }, [cameraReady, captureMode, takePhoto, t]);

  return (
    <section className="dv-camera-scanner dv-doc-scanner" aria-label={t('scan.cameraTitle')}>
      <div className="dv-camera-top">
        <p>{t('scan.cameraHint')}</p>
        <div className="dv-scanner-top-actions">
          {torchSupported && (
            <button
              type="button"
              className={`dv-autocrop-pill ${torchOn ? 'active' : ''}`}
              aria-pressed={torchOn}
              aria-label={torchOn ? 'Turn flashlight off' : 'Turn flashlight on'}
              onClick={async () => {
                const track = streamRef.current?.getVideoTracks?.()[0];
                if (!track) return;
                const next = !torchOn;
                try {
                  await track.applyConstraints({ advanced: [{ torch: next }] });
                  setTorchOn(next);
                } catch { /* ignore unsupported */ }
              }}
            >
              {torchOn ? <Zap size={14} /> : <ZapOff size={14} />}
            </button>
          )}
          <button
            type="button"
            className={`dv-autocrop-pill ${autoCrop ? 'active' : ''}`}
            aria-pressed={autoCrop}
            onClick={() => setAutoCrop((v) => !v)}
          >
            <Crop size={14} /> {autoCrop ? 'Auto-crop ON' : 'Auto-crop OFF'}
          </button>
          <button type="button" aria-label={t('common.close')} onClick={onClose}><X size={20} /></button>
        </div>
      </div>

      {error && <p className="dv-tool-error" role="alert">{error}</p>}

      <div className="dv-camera-preview">
        <video ref={videoRef} autoPlay muted playsInline />
        <div className="dv-doc-guide" aria-hidden="true">
          <span className="corner tl" />
          <span className="corner tr" />
          <span className="corner bl" />
          <span className="corner br" />
        </div>
        {flash && <div className="dv-scanner-flash" aria-hidden="true" />}
        {!cameraReady && !error && <span className="dv-camera-loading">{t('scan.cameraStarting')}</span>}
      </div>

      <div className="dv-camera-controls">
        <div className="dv-scanner-filters" role="group" aria-label="Document filter">
          <Sparkles size={14} className="dv-filter-icon" />
          {FILTERS.map((f) => (
            <button
              type="button"
              key={f.id}
              className={filter === f.id ? 'selected' : ''}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="dv-camera-mode" role="group" aria-label={t('scan.captureMode')}>
          {['manual', 'auto'].map((mode) => (
            <button
              type="button"
              key={mode}
              className={captureMode === mode ? 'selected' : ''}
              aria-pressed={captureMode === mode}
              onClick={() => setCaptureMode(mode)}
            >
              {t(`scan.capture${mode === 'auto' ? 'Auto' : 'Manual'}`)}
            </button>
          ))}
        </div>

        <p role="status">{captureMode === 'auto' ? status : t('scan.manualHint')} · {t('scan.pagesCaptured', { 0: captureCount })}</p>

        <div className="dv-shutter-row">
          <div className="dv-scanner-thumbs">
            {thumbs.length > 0 && (
              <img src={thumbs[thumbs.length - 1]} alt="Last scan" className="dv-scanner-thumb" />
            )}
          </div>
          <button
            className="dv-pro-shutter"
            type="button"
            disabled={!cameraReady || capturing || captureMode === 'auto'}
            onClick={takePhoto}
            aria-label={t('scan.takePhoto')}
          >
            <span className="dv-pro-shutter-inner">
              <Camera size={22} />
            </span>
          </button>
          <button type="button" className="dv-scanner-done" onClick={onClose}>
            {captureCount > 0 ? `Done (${captureCount})` : 'Cancel'}
          </button>
        </div>
      </div>
    </section>
  );
}
