import { useState } from 'react';
import { safeHttpUrl } from '../lib/validation';

interface ExternalImageProps {
  src: string;
  alt: string;
  className?: string;
  /** Shown instead of the image when it cannot be loaded. */
  fallback: string;
}

/**
 * An image a log links to, loaded by the visitor's browser from its host (SEC-14): lazily, without a referrer, and
 * with a text placeholder when it fails, so a broken image never breaks the page. Only http(s) URLs (SEC-13).
 */
export function ExternalImage({ src, alt, className, fallback }: ExternalImageProps) {
  const [failed, setFailed] = useState(false);
  const url = safeHttpUrl(src);
  if (!url || failed) {
    return <div className={`${className ?? ''} image-fallback`.trim()} role="img" aria-label={alt || fallback}><span>{fallback}</span></div>;
  }
  return (
    <img className={className} src={url} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onError={() => setFailed(true)} />
  );
}
