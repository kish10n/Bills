// Keep alpha when a logo, signature or stamp is uploaded. The old upload
// flattened every logo onto white, which put a white box on coloured invoice
// headers and made the PDF logo look different from the supplied artwork.
const ALPHA_TYPES = /^image\/(png|webp|gif|avif|svg\+xml)$/i;

export const keepsAlpha = (mime) => ALPHA_TYPES.test(String(mime || '').trim());

export const logoOutputMime = (mime) => (keepsAlpha(mime) ? 'image/png' : 'image/jpeg');

// Draw the decoded upload on the downscale canvas. Only opaque JPEG output
// needs a white backdrop; PNG output must stay transparent.
export function drawLogoImage(ctx, img, width, height, mime) {
  const outputMime = logoOutputMime(mime);
  if (outputMime === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(img, 0, 0, width, height);
  return outputMime;
}

// Older logo uploads were converted to JPEG on white. Tell the user how to
// replace one rather than trying to key out white pixels (which would erase
// white details inside the artwork).
export const logoHasOpaqueBackground = (src) => /^data:image\/jpe?g[;,]/i.test(String(src || ''));
