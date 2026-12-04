import {t, translateMarkup} from './i18n.mjs';
import {decorateAction} from '../icons.mjs';

const margin = 6;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export function menuPosition(viewport, size, anchor, submenu = false) {
  const {left, top, right, bottom} = viewport;
  const preferredX = submenu ? anchor.right : anchor.left;
  const preferredY = anchor.top;
  const x = preferredX + size.width <= right ? preferredX
    : (submenu ? anchor.left : preferredX) - size.width;
  const y = preferredY + size.height <= bottom ? preferredY
    : (submenu ? anchor.bottom : preferredY) - size.height;
  return {left: clamp(x, left, right - size.width), top: clamp(y, top, bottom - size.height)};
}

function viewportBounds() {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  return {left: left + margin, top: top + margin,
    right: left + (viewport?.width ?? innerWidth) - margin,
    bottom: top + (viewport?.height ?? innerHeight) - margin};
}

function show(panel, anchor, submenu = false) {
  const viewport = viewportBounds();
  panel.style.maxWidth = Math.max(0, viewport.right - viewport.left) + 'px';
  panel.style.maxHeight = Math.max(0, viewport.bottom - viewport.top) + 'px';
  panel.style.display = 'block';
  panel.showPopover();
  const {width, height} = panel.getBoundingClientRect();
  const position = menuPosition(viewport, {width, height}, anchor, submenu);
  panel.style.left = position.left + 'px';
  panel.style.top = position.top + 'px';
}

export function installSceneContextMenu(menu, rotate) {
  menu.popover = 'manual';
  menu.classList.add('v3SceneContext');
  const submenu = document.createElement('div');
  submenu.popover = 'manual';
  submenu.className = 'v3SceneContext';
  submenu.setAttribute('aria-label', t('Завъртане'));
  const closeSubmenu = () => {
    if (submenu.matches(':popover-open')) submenu.hidePopover();
    submenu.style.display = 'none';
    submenu.parentElement?.querySelector('[aria-haspopup]')?.setAttribute('aria-expanded', 'false');
  };
  function close() {
    closeSubmenu();
    if (menu.matches(':popover-open')) menu.hidePopover();
    menu.style.display = 'none';
  }
  window.addEventListener('resize', close);
  window.visualViewport?.addEventListener('resize', close);
  window.visualViewport?.addEventListener('scroll', close);
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (submenu.matches(':popover-open')) {
      closeSubmenu();
      menu.querySelector('[aria-haspopup]')?.focus();
    } else close();
  });

  function open(event) {
    translateMarkup(menu);
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'true');
    trigger.setAttribute('aria-expanded', 'false');
    decorateAction(trigger, 'rotateLeft', t('Завъртане'));
    trigger.append(t('Завъртане') + ' ›');
    submenu.setAttribute('aria-label', t('Завъртане'));
    submenu.replaceChildren();
    for (const [direction, name] of [[-1, '↶ 90° наляво'], [1, '↷ 90° надясно']]) {
      const command = document.createElement('button');
      command.type = 'button';
      command.textContent = t(name);
      command.onclick = () => { close(); rotate(direction); };
      submenu.append(command);
    }
    trigger.onclick = () => {
      if (submenu.matches(':popover-open')) { closeSubmenu(); return; }
      show(submenu, trigger.getBoundingClientRect(), true);
      trigger.setAttribute('aria-expanded', 'true');
      submenu.querySelector('button').focus({preventScroll: true});
    };
    menu.append(trigger, submenu);
    show(menu, {left: event.clientX, top: event.clientY});
  }
  return {open, close};
}
