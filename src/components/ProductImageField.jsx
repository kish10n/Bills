import { useRef, useState } from 'react';
import { ImageOff, Upload } from 'lucide-react';
import { toast } from './Toast';
import { productImageDataUrl, productImageUrl } from '../utils/productImages';

// The product picture control shared by Add / Edit Product and Save to Products:
// 96 px preview box and one button, Add image or Replace image. No Remove.
export default function ProductImageField({ image, onChange, inputId = 'product-image' }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    try { e.target.value = ''; } catch { /* ignore */ }
    if (!file) return;
    setBusy(true);
    try {
      onChange(await productImageDataUrl(file));
    } catch (err) {
      toast(err.message || 'Could not read this image', 'warning', 6000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-group" style={{ gridColumn: 'span 2' }}>
      <label className="form-label" htmlFor={inputId}>Product Image *</label>
      <input ref={inputRef} id={inputId} type="file" accept="image/*" onChange={pick} style={{ display: 'none' }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div style={{
          width: 96, height: 96, flex: 'none', borderRadius: 8, overflow: 'hidden',
          border: '1px dashed var(--border)', background: 'var(--bg-secondary)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          {image ? (
            <img src={productImageUrl(image)} alt="Product image" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          ) : (
            <ImageOff size={28} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          )}
        </div>
        <button type="button" className="btn btn-secondary" disabled={busy}
          onClick={() => inputRef.current?.click()}
          title={image ? 'Choose a different picture for this product (it cannot be removed)' : 'Choose a picture up to 5 MB for this product'}>
          <Upload size={15} /> {image ? 'Replace image' : 'Add image'}
        </button>
      </div>
    </div>
  );
}
