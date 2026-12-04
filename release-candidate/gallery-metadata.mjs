export const galleryRepository = 'nedkoradev/nediq-gallery';
export const galleryImages = 'https://raw.githubusercontent.com/' + galleryRepository + '/main/photos/';
export const refrigeratorUrl = galleryImages + '561b74642e67dd6537786841c962241178dba8bcf8d2c5e91e629c2541b2826c.webp';

export function validGalleryUrl(url) {
  if (typeof url !== 'string' || url.length > 1024) return false;
  if (url.startsWith(galleryImages)) return /^[a-f0-9]{64}\.webp$/.test(url.slice(galleryImages.length));
  const prefix = 'materials/textures/';
  if (!url.startsWith(prefix)) return false;
  try {
    const name = decodeURIComponent(url.slice(prefix.length));
    return /^[^/\\\u0000-\u001f\u007f]+\.(?:png|jpe?g|webp)$/i.test(name)
      && encodeURIComponent(name) === url.slice(prefix.length);
  } catch { return false; }
}

export function galleryPhotoName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name.length <= 240 && !/[\/\\\u0000-\u001f\u007f]/.test(name) ? name : '';
}
