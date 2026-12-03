import {t} from './i18n.mjs';

const endpoint = '/gallery-upload';
const listing = 'https://api.github.com/repos/nedkoradev/nediq-gallery/contents/photos?ref=main';
const imageBase = 'https://raw.githubusercontent.com/nedkoradev/nediq-gallery/main/photos/';
const galleryLabel = 'Нови общи снимки';

function node(tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (tag === 'button') element.type = 'button';
  return element;
}

export async function installGalleryUpload(getToken) {
  try {
    const response = await fetch(endpoint);
    if (!response.ok || !(await response.json()).enabled) return;
  } catch { return; }
  async function authorizedHeaders(extra = {}) {
    return {...extra, authorization: 'Bearer ' + await getToken()};
  }
  async function canUpload() {
    try {
      return (await fetch(endpoint, {method: 'POST',
        headers: await authorizedHeaders({'x-nediq-gallery': 'check'})})).ok;
    } catch { return false; }
  }
  async function openGallery(onSelect) {
    const dialog = node('dialog');
    dialog.className = 'materialEditDialog textureManager';
    dialog.setAttribute('aria-label', t(galleryLabel));
    const head = node('div');
    head.className = 'dialogHead';
    const close = node('button', t('Затвори'));
    close.onclick = () => dialog.close();
    head.append(node('strong', t(galleryLabel)), close);
    const status = node('p', t('Зареждане на снимките…'));
    status.setAttribute('role', 'status');
    const grid = node('div');
    grid.className = 'textureManagerGrid';
    dialog.append(head, status, grid);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    const images = new Set();
    function add(url, prepend = false) {
      if (images.has(url)) return;
      images.add(url);
      const tile = node(onSelect ? 'button' : 'a');
      tile.className = 'textureManagerCard';
      const image = node('img');
      image.src = url;
      image.alt = t('Обща снимка');
      image.loading = 'lazy';
      tile.append(image);
      if (onSelect) tile.onclick = () => { onSelect(url); dialog.close(); };
      else {
        tile.href = url;
        tile.target = '_blank';
        tile.rel = 'noopener noreferrer';
      }
      if (prepend) grid.prepend(tile);
      else grid.append(tile);
    }
    void (async () => {
      if (!await canUpload() || !dialog.open) return;
      const file = node('input');
      file.type = 'file';
      file.accept = 'image/jpeg,image/png,image/webp';
      file.setAttribute('aria-label', t('Избери снимка'));
      const upload = node('button', t('Качи'));
      const progress = node('progress');
      progress.hidden = true;
      status.before(node('p', t('Качените тук снимки са публични.')), file, upload, progress);
      upload.onclick = async () => {
        const image = file.files[0];
        if (!image) return;
        if (image.size > 10 * 1024 * 1024) {
          status.textContent = t('Максималният размер е 10 MiB.');
          return;
        }
        upload.disabled = file.disabled = true;
        progress.hidden = false;
        try {
          const headers = await authorizedHeaders({'content-type': 'application/octet-stream'});
          const result = await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', endpoint);
            for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
            xhr.timeout = 60000;
            xhr.responseType = 'json';
            xhr.upload.onprogress = event => {
              if (event.lengthComputable) progress.value = event.loaded / event.total;
            };
            xhr.upload.onload = () => progress.removeAttribute('value');
            xhr.onload = () => xhr.status < 300 ? resolve(xhr.response) : reject();
            xhr.onerror = xhr.ontimeout = () => reject();
            xhr.send(image);
          });
          if (!result?.url?.startsWith(imageBase)) throw new Error('Unexpected image URL');
          add(result.url, true);
          file.value = '';
          status.textContent = t('Снимката е качена.');
        } catch { status.textContent = t('Снимката не беше качена. Провери формата и опитай отново.'); }
        finally {
          upload.disabled = file.disabled = false;
          progress.hidden = true;
          progress.removeAttribute('value');
        }
      };
    })();
    try {
      const response = await fetch(listing, {cache: 'no-store'});
      const files = response.status === 404 ? [] : await response.json();
      if (!Array.isArray(files)) throw new Error('Gallery unavailable');
      for (const file of files) {
        if (file.type === 'file' && /^[a-f0-9]{64}\.webp$/.test(file.name)) add(imageBase + file.name);
      }
      status.textContent = images.size ? '' : t('Все още няма качени общи снимки.');
    } catch { status.textContent = t('Общите снимки не можаха да се заредят.'); }
  }

  function addButton(after, onSelect) {
    if (!after || after.nextElementSibling?.classList.contains('nedSharedGallery')) return;
    const button = node('button', t(galleryLabel));
    button.className = 'nedSharedGallery';
    button.onclick = () => void openGallery(onSelect);
    after.after(button);
  }
  addButton(document.getElementById('textureManagerOpen'));
  const materialGallery = () => {
    const existing = document.getElementById('githubMaterialGallery');
    addButton(existing, url => {
      const input = document.getElementById('materialTextureUrl');
      if (!input) return;
      input.value = url;
      input.dispatchEvent(new Event('input'));
    });
  };
  new MutationObserver(materialGallery).observe(document.body, {subtree: true, childList: true});
  materialGallery();
}
