import React, { useEffect, useRef, useState } from 'react';
import { FileIcon } from './FileIcon';
import { getThumbnail } from './thumbnails';
import { getPref } from './prefs';

/**
 * Shows a real first-page/file thumbnail for PDFs and images, falling back to the
 * format icon for other types, disabled previews, or while the preview is generated.
 */
export default function FileThumb({ file, width = 42, height = 52, iconSize = 36, className = '' }) {
  const enabled = getPref('thumbnails') && (file?.type === 'pdf' || file?.type === 'image') && file?.blob;
  const [url, setUrl] = useState('');
  const [visible, setVisible] = useState(!enabled);
  const holderRef = useRef(null);

  useEffect(() => {
    setUrl('');
    if (!enabled) {
      setVisible(true);
      return undefined;
    }
    const node = holderRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    setVisible(false);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, file?.id]);

  useEffect(() => {
    if (!enabled || !visible) return undefined;
    let alive = true;
    getThumbnail(file).then((result) => {
      if (alive && result) setUrl(result);
    });
    return () => {
      alive = false;
    };
  }, [enabled, visible, file]);

  if (!enabled) {
    return <FileIcon type={file?.type || 'other'} size={iconSize} className={className} />;
  }

  return (
    <span
      ref={holderRef}
      className={`dv-thumb ${url ? 'has-image' : 'is-loading'} ${className}`}
      style={{ width, height }}
      aria-hidden="true"
    >
      {url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <FileIcon type={file.type} size={Math.min(iconSize, height - 8)} />}
    </span>
  );
}
