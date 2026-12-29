import React, { useEffect, useRef, useState } from 'react';
import { Fingerprint, LockKeyhole, Unlock } from 'lucide-react';
import AppLogo from './AppLogo';
import { hasAppLock, hasBiometric, verifyAppLock, verifyBiometric } from './prefs';

export default function LockScreen({ appLogo, onUnlock }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const inputRef = useRef(null);
  const autoPromptedRef = useRef(false);
  const pinEnabled = hasAppLock();
  const bioEnabled = hasBiometric();

  useEffect(() => {
    if (bioEnabled && !autoPromptedRef.current) {
      autoPromptedRef.current = true;
      const timer = setTimeout(() => {
        useBiometric();
      }, 180);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, [bioEnabled]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !pin.trim()) return;
    setBusy(true);
    setError('');
    const ok = await verifyAppLock(pin.trim());
    setBusy(false);
    if (ok) {
      setPin('');
      onUnlock();
    } else {
      setError('Incorrect PIN. Try again.');
      setPin('');
      inputRef.current?.focus();
    }
  }

  async function useBiometric() {
    if (bioBusy) return;
    setBioBusy(true);
    setError('');
    const ok = await verifyBiometric();
    setBioBusy(false);
    if (ok) onUnlock();
    else setError('Biometric verification was cancelled or failed.');
  }

  return (
    <div className="dv-lock" role="dialog" aria-modal="true" aria-label="DOCVIEWER is locked">
      <div className="dv-lock-card">
        <div className="dv-lock-logo">
          <AppLogo variant={appLogo} size={64} />
          <span className="dv-lock-badge"><LockKeyhole size={16} /></span>
        </div>
        <h1>DOC<span>VIEWER</span> is locked</h1>
        <p>{pinEnabled ? 'Enter your PIN to open your private library.' : 'Verify it’s you to open your private library.'}</p>
        {pinEnabled && (
          <form className="dv-lock-form" onSubmit={submit}>
            <label className="dv-field">
              <span>App PIN</span>
              <input
                ref={inputRef}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={pin}
                placeholder="••••"
                onChange={(event) => setPin(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))}
              />
            </label>
            <button className="dv-primary dv-lock-submit" type="submit" disabled={busy || pin.length < 4}>
              <Unlock size={17} /> {busy ? 'Checking…' : 'Unlock'}
            </button>
          </form>
        )}
        {bioEnabled && (
          <button className="dv-secondary dv-lock-bio" type="button" disabled={bioBusy} onClick={useBiometric}>
            <Fingerprint size={19} /> {bioBusy ? 'Waiting for biometrics…' : 'Unlock with biometrics'}
          </button>
        )}
        {error && <p className="dv-tool-error" role="alert">{error}</p>}
        <p className="dv-lock-foot">Your files stay on this device.</p>
      </div>
    </div>
  );
}
