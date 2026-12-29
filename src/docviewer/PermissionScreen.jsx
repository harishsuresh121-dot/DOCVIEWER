import React from 'react';
import { X } from 'lucide-react';
import { FileIcon } from './FileIcon';
import { useI18n } from './i18n';

export default function PermissionScreen({ onAllow, onClose }) {
  const { t } = useI18n();
  return (
    <div className="dv-permission" role="dialog" aria-modal="true" aria-label={t('perm.aria')}>
      <button className="dv-permission-close" onClick={onClose} aria-label={t('common.close')}>
        <X size={26} />
      </button>

      <div className="dv-permission-art">
        <div className="dv-phone">
          <div className="dv-phone-top">‹ &nbsp;{t('perm.phoneTop')}</div>
          <div className="dv-phone-logo">
            <FileIcon type="pdf" size={34} />
            <FileIcon type="ppt" size={34} />
            <FileIcon type="word" size={34} />
            <FileIcon type="excel" size={34} />
          </div>
          <p className="dv-phone-name">DOCVIEWER</p>
        </div>
        <div className="dv-permission-callout">
          <strong>{t('perm.allowAccess')}</strong>
          <span className="dv-permission-toggle" aria-hidden="true" />
          <svg className="dv-hand" viewBox="0 0 64 64" aria-hidden="true">
            <path
              d="M25 57c-4-2-7-7-9-12l-3-8c-1-3 2-5 4-3l3 4V22c0-3 4-3 4 0v11h2V17c0-3 4-3 4 0v16h2V19c0-3 4-3 4 0v14h2V24c0-3 4-3 4 0v18c0 6-2 11-6 14-3 2-8 3-11 1Z"
              fill="#f6c6a8"
              stroke="#e0a385"
              strokeWidth="1.5"
            />
          </svg>
        </div>
      </div>

      <div className="dv-permission-copy">
        <h1>{t('perm.title')}</h1>
        <p>{t('perm.body')}</p>
      </div>

      <button className="dv-allow" onClick={onAllow}>
        {t('perm.allow')}
      </button>
    </div>
  );
}
