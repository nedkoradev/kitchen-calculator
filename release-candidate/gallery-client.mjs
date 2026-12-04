import {t} from './i18n.mjs';
import {decorateAction} from '../icons.mjs';
import {nedConfirmAction, nedPromptName} from '../ui-messages.mjs';
import {galleryImages as imageBase, refrigeratorUrl, validGalleryUrl} from './gallery-metadata.mjs';
import {photoOrientation, setPhotoOrientation} from '../photo-orientation.mjs';

const endpoint = '/gallery-upload';
const listing = 'https://api.github.com/repos/nedkoradev/nediq-gallery/git/trees/main?recursive=1';
const metadataEndpoint = '/gallery-metadata';
const commonPath = 'materials/textures/';
const legacyListing = 'https://api.github.com/repos/nedkoradev/kitchen-calculator/contents/materials/textures?ref=main';
const legacyImageBase = 'https://raw.githubusercontent.com/nedkoradev/kitchen-calculator/main/';
const galleryLabel = 'Обща галерия';
const uploadErrors = {
  '401': 'Влез отново, за да качиш снимка.',
  '403': 'Този акаунт няма право да качва общи снимки.',
  'too-large': 'Максималният размер е 10 MiB.',
  'invalid-image': 'Файлът трябва да е валидна JPG, PNG или WebP снимка до 40 мегапиксела.',
  busy: 'Вече се качва снимка. Изчакай и опитай отново.',
  'github-credential': 'GitHub отхвърли сървърния токен на галерията.',
  'github-forbidden': 'GitHub отказа запис. Провери правата на токена и правилата на хранилището.',
  'github-repository': 'GitHub не намери хранилището или текущият токен няма достъп до него.',
  'github-conflict': 'GitHub върна конфликт при запис. Опитай отново.',
  'github-rejected': 'GitHub отхвърли записа. Провери правилата на клона main.',
  'github-rate-limit': 'Достигнат е лимитът за заявки към GitHub. Опитай по-късно.',
  'github-timeout': 'GitHub не отговори навреме. Опитай отново.',
  'metadata-unavailable': 'Промяната в галерията не беше запазена. Опитай отново.',
  'invalid-metadata': 'Името на снимката е невалидно.',
  'github-network': 'Сървърът не успя да се свърже с GitHub. Опитай отново.',
};

function node(tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (tag === 'button') element.type = 'button';
  return element;
}

export function installSharedPhotoGallery(getToken) {
  document.body.classList.add('v3SharedPhotos');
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
    dialog.className = 'materialEditDialog textureManager v3SharedPhotoGallery';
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
    const actions = node('div');
    actions.className = 'textureManagerActions';
    const refresh = decorateAction(node('button'), 'refresh', t('Обнови'), {iconOnly:true});
    actions.append(refresh);
    dialog.append(head, actions, status, grid);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    const images = new Set();
    const uploaded = new Map();
    const admin = canUpload();
    let pendingChanges = 0;
    async function change(url, action, name) {
      const result = await fetch(metadataEndpoint, {method: 'POST',
        headers: await authorizedHeaders({'content-type': 'application/json'}),
        body: JSON.stringify({url, action, name})});
      if (!result.ok) throw new Error('metadata-unavailable');
    }
    function add(url, fallbackName, entry, prepend = false) {
      if (!validGalleryUrl(url) || entry?.hidden) return;
      const name = entry?.name ?? entry?.originalName ?? (url === refrigeratorUrl ? 'Хладилник Gorenje' : fallbackName);
      if (images.has(url)) return;
      images.add(url);
      const tile = node('div');
      tile.className = 'textureManagerCard';
      const link = node(onSelect ? 'button' : 'a');
      const image = node('img');
      image.src = url;
      image.alt = '';
      image.loading = 'lazy';
      if (url.startsWith(commonPath)) image.onerror = () => {
        image.onerror = null;
        image.src = legacyImageBase + url;
      };
      const caption = node('span', name);
      caption.className = 'textureManagerName';
      link.append(image, caption);
      if (onSelect) link.onclick = () => { onSelect(url); dialog.close(); };
      else {
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      const label = node('label', t('Фладер в снимката'));
      const direction = node('select');
      for (const [value, text] of [['vertical', 'Вертикален'], ['horizontal', 'Хоризонтален']]) {
        direction.add(new Option(t(text), value));
      }
      direction.value = photoOrientation({textureUrl: url});
      direction.onchange = () => {
        try {
          setPhotoOrientation(url, direction.value);
          status.textContent = t('Посоката на фладера е запазена.');
        } catch {
          direction.value = photoOrientation({textureUrl: url});
          status.textContent = t('Посоката на фладера не беше запазена.');
        }
      };
      label.append(direction);
      const row = node('div');
      row.className = 'textureManagerActions';
      const view = decorateAction(node('a'), 'open', t('Отвори'), {iconOnly:true});
      view.href = url;
      view.target = '_blank';
      view.rel = 'noopener noreferrer';
      row.append(view);
      void admin.then(allowed => {
        if (!allowed || !dialog.open) return;
        const rename = decorateAction(node('button'), 'edit', t('Преименувай'), {iconOnly:true});
        const remove = decorateAction(node('button'), 'trash', t('Изтрий'), {iconOnly:true});
        const apply = async (action, next) => {
          pendingChanges++;
          refresh.disabled = rename.disabled = remove.disabled = true;
          try {
            await change(url, action, next);
            if (action === 'hide') {
              tile.remove();
              images.delete(url);
              uploaded.delete(url);
              status.textContent = t('Снимката е скрита от галерията.');
            } else {
              caption.textContent = next;
              status.textContent = t('Името на снимката е запазено.');
            }
          } catch { status.textContent = t(uploadErrors['metadata-unavailable']); }
          finally {
            rename.disabled = remove.disabled = false;
            refresh.disabled = --pendingChanges > 0;
          }
        };
        rename.onclick = async () => {
          const next = await nedPromptName(t('Ново име на снимката'), caption.textContent,
            {heading:t('Преименувай'), okLabel:t('Запази')});
          if (next?.trim() && next.trim() !== caption.textContent) await apply('rename', next.trim());
        };
        remove.onclick = async () => {
          if (await nedConfirmAction(t('Снимката ще бъде скрита от галерията. Текущите ѝ адреси ще продължат да работят.'),
            t('Потвърждение за изтриване'), t('Изтрий'))) await apply('hide');
        };
        row.append(rename, remove);
      });
      tile.append(link, label, row);
      if (prepend) grid.prepend(tile);
      else grid.append(tile);
    }
    void (async () => {
      if (!await admin || !dialog.open) return;
      const file = node('input');
      file.type = 'file';
      file.accept = 'image/jpeg,image/png,image/webp';
      file.setAttribute('aria-label', t('Избери снимка'));
      file.hidden = true;
      const upload = node('button', t('Добави снимки'));
      const progress = node('progress');
      progress.hidden = true;
      actions.append(file, upload, progress);
      status.before(node('p', t('Качените тук снимки са публични.')));
      upload.onclick = () => file.click();
      file.onchange = async () => {
        const image = file.files[0];
        if (!image) return;
        if (image.size > 10 * 1024 * 1024) {
          file.value = '';
          status.textContent = t('Максималният размер е 10 MiB.');
          return;
        }
        upload.disabled = file.disabled = true;
        progress.hidden = false;
        try {
          const headers = await authorizedHeaders({'content-type': 'application/octet-stream',
            'x-nediq-photo-name': encodeURIComponent(image.name)});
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
            xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.response)
              : reject(new Error(xhr.response?.error ?? String(xhr.status)));
            xhr.onerror = () => reject(new Error('github-network'));
            xhr.ontimeout = () => reject(new Error('github-timeout'));
            xhr.send(image);
          });
          if (!result?.url?.startsWith(imageBase)) throw new Error('Unexpected image URL');
          uploaded.set(result.url, image.name);
          add(result.url, image.name, result.entry, true);
          file.value = '';
          status.textContent = t(result.entry?.hidden ? 'Снимката е скрита от галерията.' : 'Снимката е качена.');
        } catch (error) {
          status.textContent = t(Object.hasOwn(uploadErrors, error.message) ? uploadErrors[error.message]
            : 'Качването не беше потвърдено. Опитай отново.');
        }
        finally {
          file.value = '';
          upload.disabled = file.disabled = false;
          progress.hidden = true;
          progress.removeAttribute('value');
        }
      };
    })();
    const request = async address => {
      const response = await fetch(address, {cache: 'no-store'});
      if (!response.ok) throw new Error('Gallery unavailable');
      return response.json();
    };
    async function load() {
      refresh.disabled = true;
      grid.inert = true;
      status.textContent = t('Зареждане на снимките…');
      const [legacy, shared, metadata] = await Promise.allSettled([
        request(legacyListing).then(files => {
          if (!Array.isArray(files)) throw new Error('Legacy gallery unavailable');
          return files.filter(file => file.type === 'file' && /\.(?:jpe?g|png|webp)$/i.test(file.name))
            .map(({name}) => [commonPath + encodeURIComponent(name), name]);
        }),
        request(listing).then(data => {
          if (!Array.isArray(data.tree) || data.truncated) throw new Error('Gallery unavailable');
          return data.tree.filter(entry => entry.type === 'blob' && /^photos\/[a-f0-9]{64}\.webp$/.test(entry.path))
            .map(({path}) => [imageBase + path.slice(7), path.slice(7)]);
        }),
        request(metadataEndpoint),
      ]);
      if (!dialog.open) return;
      refresh.disabled = false;
      grid.inert = false;
      images.clear();
      grid.replaceChildren();
      if (metadata.status === 'rejected') {
        status.textContent = t('Общите снимки не можаха да се заредят.');
        return;
      }
      for (const result of [legacy, shared]) {
        if (result.status === 'fulfilled') for (const [url, name] of result.value) add(url, name, metadata.value[url]);
      }
      for (const [url, name] of uploaded) add(url, name, metadata.value[url], true);
      if (legacy.status === 'rejected' || shared.status === 'rejected') {
        status.textContent = t(images.size ? 'Част от снимките не можаха да се заредят.' : 'Общите снимки не можаха да се заредят.');
      } else status.textContent = images.size ? '' : t('Все още няма качени общи снимки.');
    }
    refresh.onclick = () => void load();
    void load();
  }

  document.addEventListener('click', event => {
    const button = event.target.closest?.('#textureManagerOpen,#chooseMaterialPhoto,#githubMaterialGallery,#uploadMaterialPhoto,#applianceLocalPhoto');
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const editor = button.closest('dialog');
    const field = editor?.querySelector('#materialTextureUrl');
    void openGallery(field ? url => {
      field.value = url;
      field.dispatchEvent(new Event('input'));
    } : undefined);
  }, true);
}
