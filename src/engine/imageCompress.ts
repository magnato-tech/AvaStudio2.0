/**
 * Compresses an uploaded image File into a WebP (or JPEG fallback) data URL
 * sized safely under Firestore's 1 MiB document limit (~120-260 KB).
 */
export function compressImageFileToWebP(
  file: File,
  maxDim = 900,
  quality = 0.84
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Kunne ikke lese bildefil.'));
    reader.onload = () => {
      const rawUrl = String(reader.result);
      const img = new Image();
      img.onerror = () => reject(new Error('Ugyldig bildeformat.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        let dataUrl = canvas.toDataURL('image/webp', quality);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        // If still large (> 450 KB), compress slightly harder so Firestore stays well under 1 MiB
        if (dataUrl.length > 450_000) {
          dataUrl = canvas.toDataURL('image/webp', 0.68);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          }
        }
        resolve(dataUrl);
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}
