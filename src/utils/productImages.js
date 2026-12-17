// Product pictures: turn a chosen file into an 800 px JPEG data URL for the
// product form, and build the URL that shows a stored image filename.
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 800;
const JPEG_QUALITY = 0.82;
const UNDECODABLE = 'Could not read this image. If it is a phone photo (for example HEIC), resave it as JPEG or PNG and choose it again.';

export function productImageUrl(image) {
  if (!image) return '';
  const name = String(image);
  if (name.startsWith('data:')) return name;
  return `/api/product-images/${encodeURIComponent(name)}`;
}

// The image filename an invoice line stores as its snapshot: the product's
// stored file, never an upload data URL (that would bloat the bill JSON).
export function productLineImage(product) {
  const image = product?.image;
  return typeof image === 'string' && image && !image.startsWith('data:') ? image : '';
}

export async function productImageDataUrl(file) {
  if (!file) throw new Error('Choose an image file');
  if (file.type && !String(file.type).startsWith('image/')) throw new Error('Choose an image file, such as a JPEG or PNG');
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('The image is larger than 5 MB. Choose a smaller picture.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(UNDECODABLE));
      el.src = url;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error(UNDECODABLE);
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const cw = Math.max(1, Math.round(width * scale));
    const ch = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  } finally {
    URL.revokeObjectURL(url);
  }
}
