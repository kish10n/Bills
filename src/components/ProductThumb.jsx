import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import { productImageUrl } from '../utils/productImages';

// The product picture box shared by the invoice suggestion list, invoice line
// and printed invoice. Without an image (or when it fails to load) it shows a
// muted placeholder, or nothing when placeholder is false (printed invoices).
export default function ProductThumb({ image, size = 32, placeholder = true, className = '' }) {
  const [failedImage, setFailedImage] = useState(null);
  const src = image ? productImageUrl(image) : '';
  const failed = !src || (failedImage !== null && failedImage === image);
  if (failed && !placeholder) return null;
  const style = {
    width: size, height: size, flex: 'none', borderRadius: 6, overflow: 'hidden',
    border: '1px solid var(--border)', background: 'var(--bg-secondary)',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  };
  return (
    <span className={className || undefined} style={style}>
      {failed ? (
        <ImageOff size={Math.round(size * 0.5)} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
      ) : (
        <img src={src} alt="" aria-hidden="true" onError={() => setFailedImage(image)}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      )}
    </span>
  );
}
