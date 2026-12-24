(function () {
  'use strict';

  const CATEGORIES = {
    selected: { label: 'Selected', folder: 'selected', key: 's', className: 'btn-select' },
    unsure: { label: 'Unsure', folder: 'unsure', key: 'u', className: 'btn-unsure' },
    discarded: { label: 'Discarded', folder: null, key: 'd', className: 'btn-discard' },
  };
  const COPY_CATEGORIES = ['selected', 'unsure'];
  const HINT_FOR = { selected: 'right', discarded: 'left', unsure: 'up' };
  const SCAN_CONCURRENCY = 16;
  const THUMB_CONCURRENCY = 3;
  const THUMB_HEIGHT = 400;
  const PRELOAD_AHEAD = 3;
  const PAN_STEP = 120;
  const JUNK_FILES = new Set(['thumbs.db', 'desktop.ini']);

  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  let S = null;          // The open session.
  let keyHandler = null; // Keyboard shortcuts for the current screen.
  let cleanupScreen = null;

  // ---------- Small helpers ----------

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }

  function key(text) { return el('kbd', {}, text); }

  const ICONS = {
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    heart: '<path d="M12 20s-7.5-4.6-9-9.2C2 7.6 4.2 5 7 5c2 0 3.8 1.1 5 3 1.2-1.9 3-3 5-3 2.8 0 5 2.6 4 5.8-1.5 4.6-9 9.2-9 9.2z"/>',
    help: '<path d="M9 9.2a3 3 0 1 1 4.6 2.5c-1 .7-1.6 1.3-1.6 2.6"/><path d="M12 18h.01"/>',
    undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 6 6"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    swipe: '<path d="M4 12h16M15 7l5 5-5 5M9 7l-5 5 5 5"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    arrowLeft: '<path d="M20 12H4M10 6l-6 6 6 6"/>',
    arrowRight: '<path d="M4 12h16M14 6l6 6-6 6"/>',
    arrowUp: '<path d="M12 20V4M6 10l6-6 6 6"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    next: '<path d="M9 5l7 7-7 7"/>',
  };

  function icon(name, size = 20, width = 1.8) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', width);
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = ICONS[name];
    return svg;
  }

  function plural(n, word) { return `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`; }

  function formatBytes(n) {
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDate(ms) {
    return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  let toastTimer = 0;
  function toast(message, action) {
    clearTimeout(toastTimer);
    toastEl.replaceChildren(el('span', {}, message));
    if (action) {
      toastEl.append(el('button', { onclick: () => { toastEl.hidden = true; action.run(); } }, action.label));
    }
    toastEl.hidden = false;
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, action ? 6000 : 4000);
  }

  function setScreen(node, onKey = null, cleanup = null) {
    cleanupScreen?.();
    cleanupScreen = cleanup;
    keyHandler = onKey;
    app.replaceChildren(node);
  }

  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key.toLowerCase() === 'f' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey
      && document.querySelector('.swipe, .lightbox')) {
      toggleFullscreen();
      return;
    }
    keyHandler?.(e);
  });

  // ---------- Fullscreen ----------

  const FULLSCREEN_IDLE_MS = 2500;
  let idleTimer = 0;

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen().catch((err) => toast(`Couldn’t go fullscreen: ${err.message}`));
    }
  }

  function paintFullscreenButton(button) {
    const on = !!document.fullscreenElement;
    button.replaceChildren(icon(on ? 'shrink' : 'expand', 18));
    button.title = on ? 'Exit fullscreen (F)' : 'Fullscreen (F)';
    button.setAttribute('aria-label', button.title);
  }

  function fullscreenButton() {
    const button = el('button', {
      class: 'icon-btn fs-btn',
      onclick: (e) => { if (e.detail > 0) e.currentTarget.blur(); toggleFullscreen(); },
    });
    paintFullscreenButton(button);
    return button;
  }

  // In fullscreen the controls fade out when idle, and any pointer movement brings them back.
  function wakeControls(e) {
    const root = document.documentElement;
    clearTimeout(idleTimer);
    root.classList.remove('ui-idle');
    if (!document.fullscreenElement) return;
    if (e?.target?.closest?.('.topbar, .bottombar')) return; // Stay while the pointer is on them.
    idleTimer = setTimeout(() => root.classList.add('ui-idle'), FULLSCREEN_IDLE_MS);
  }

  document.addEventListener('fullscreenchange', () => {
    document.documentElement.classList.toggle('is-fullscreen', !!document.fullscreenElement);
    document.querySelectorAll('.fs-btn').forEach(paintFullscreenButton);
    wakeControls();
  });
  document.addEventListener('pointermove', wakeControls);
  document.addEventListener('pointerdown', wakeControls);

  // The -, percentage and + controls shared by the sorting and full photo screens.
  function zoomControls(viewer) {
    const minus = el('button', { class: 'step-btn', title: 'Zoom out (-)', 'aria-label': 'Zoom out', onclick: () => viewer.zoomBy(1 / 1.25) }, icon('minus', 16));
    const value = el('button', { class: 'zoom-value', title: 'Switch between fit and 100% (Z)', onclick: (e) => { if (e.detail > 0) e.currentTarget.blur(); viewer.toggleZoom(); } });
    const plus = el('button', { class: 'step-btn', title: 'Zoom in (+)', 'aria-label': 'Zoom in', onclick: () => viewer.zoomBy(1.25) }, icon('plus', 16));
    const node = el('div', { class: 'zoom-pill' }, minus, value, plus);
    return {
      node,
      update() {
        node.hidden = !viewer.entry;
        if (!viewer.entry) return;
        value.textContent = `${Math.round(viewer.scale * 100)}%`;
        minus.disabled = !viewer.zoomed;
        plus.disabled = viewer.scale >= viewer.maxScale;
      },
    };
  }

  function zoomKeys(e, viewer) {
    if (e.key === '+' || e.key === '=') { viewer.zoomBy(1.25); return true; }
    if (e.key === '-' || e.key === '_') { viewer.zoomBy(1 / 1.25); return true; }
    return false;
  }

  // ---------- Session state ----------

  function status(name) { return S.decisions[name] ?? null; }

  function namesIn(category) {
    return S.items.filter((item) => status(item.name) === category).map((item) => item.name);
  }

  function counts() {
    const result = { selected: 0, unsure: 0, discarded: 0, pending: 0 };
    for (const item of S.items) result[status(item.name) ?? 'pending']++;
    return result;
  }

  let saveWarned = false;
  function saveProgress() {
    store.putProgress({
      id: S.id,
      decisions: S.decisions,
      mode: S.mode,
      queue: S.queue,
      pos: S.pos,
      history: S.history,
      updatedAt: Date.now(),
    }).catch((err) => {
      console.error(err);
      if (!saveWarned) {
        saveWarned = true;
        toast('Progress could not be saved in this browser. Your decisions may be lost if you close the page.');
      }
    });
  }

  function saveSession() {
    return store.putSession({
      id: S.id,
      handle: S.dir,
      folderName: S.folderName,
      items: S.items,
      updatedAt: Date.now(),
    });
  }

  function startPass(mode) {
    S.mode = mode;
    S.queue = namesIn(mode === 'first' ? null : 'unsure');
    S.pos = 0;
    S.viewing = null;
    S.history = [];
    saveProgress();
    showSwipe();
  }

  // A pass only shows photos still in the pile it's sorting; any that were
  // moved from the review screen in the meantime are passed over.
  function expectedStatus() { return S.mode === 'first' ? null : 'unsure'; }

  function skipStale() {
    while (S.pos < S.queue.length && status(S.queue[S.pos]) !== expectedStatus()) S.pos++;
  }

  // ---------- Original image loading ----------

  const images = new Map(); // name -> { promise, entry }

  function loadImage(name) {
    let record = images.get(name);
    if (!record) {
      record = { entry: null, promise: null };
      record.promise = (async () => {
        const handle = await S.dir.getFileHandle(name);
        const file = await handle.getFile();
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.alt = name;
        img.draggable = false;
        img.src = url;
        try {
          await img.decode();
        } catch (err) {
          URL.revokeObjectURL(url);
          throw err;
        }
        record.entry = { name, img, url, w: img.naturalWidth, h: img.naturalHeight };
        return record.entry;
      })();
      record.promise.catch(() => images.delete(name));
      images.set(name, record);
    }
    return record;
  }

  // Full-size photos use a lot of memory, so only those near the current one are kept.
  function retainImages(names) {
    const keep = new Set(names);
    for (const [name, record] of images) {
      if (keep.has(name)) continue;
      images.delete(name);
      record.promise.then((entry) => URL.revokeObjectURL(entry.url)).catch(() => {});
    }
    names.forEach(loadImage);
  }

  function clearImages() { retainImages([]); }

  // ---------- Folder scanning ----------

  async function scanFolder(dir, previousItems, onProgress) {
    const previous = new Map(previousItems.map((item) => [item.name, item]));
    const handles = [];
    let subfolders = 0;
    let ignored = 0;
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === 'directory') subfolders++;
      else if (name.startsWith('.') || JUNK_FILES.has(name.toLowerCase())) ignored++;
      else handles.push(handle);
    }

    const photos = [];
    const unsupported = [];
    let done = 0;
    let nextIndex = 0;
    async function worker() {
      while (nextIndex < handles.length) {
        const handle = handles[nextIndex++];
        try {
          const file = await handle.getFile();
          const known = previous.get(file.name);
          if (known && known.size === file.size && known.lastModified === file.lastModified) {
            photos.push(known);
          } else {
            const { type, takenAt } = await inspectImage(file);
            if (type) {
              photos.push({
                name: file.name,
                size: file.size,
                lastModified: file.lastModified,
                takenAt: takenAt ?? file.lastModified,
                hasExifDate: takenAt !== null,
              });
            } else {
              unsupported.push(file.name);
            }
          }
        } catch (err) {
          console.error(handle.name, err);
          unsupported.push(handle.name);
        }
        done++;
        onProgress(done, handles.length);
      }
    }
    await Promise.all(Array.from({ length: SCAN_CONCURRENCY }, worker));

    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    photos.sort((a, b) => a.takenAt - b.takenAt || collator.compare(a.name, b.name));
    unsupported.sort(collator.compare);
    return { photos, unsupported, subfolders, ignored };
  }

  // Brings saved progress in line with what's in the folder now.
  function mergeScan(progress, photos) {
    const names = new Set(photos.map((p) => p.name));
    const decisions = {};
    let removed = 0;
    for (const [name, decision] of Object.entries(progress.decisions)) {
      if (names.has(name)) decisions[name] = decision;
      else removed++;
    }
    const known = new Set(progress.queue);
    const order = new Map(photos.map((p, i) => [p.name, i]));
    const sorted = progress.queue.slice(0, progress.pos).filter((n) => names.has(n));
    let remaining = progress.queue.slice(progress.pos).filter((n) => names.has(n));
    const added = photos.filter((p) => !known.has(p.name) && !(p.name in decisions)).map((p) => p.name);
    if (progress.mode === 'first') {
      remaining = [...remaining, ...added].sort((a, b) => order.get(a) - order.get(b));
    }
    const queueLost = progress.queue.some((n) => !names.has(n));
    return {
      decisions,
      mode: progress.mode,
      queue: [...sorted, ...remaining],
      pos: sorted.length,
      history: queueLost || removed ? [] : progress.history,
      added: added.length,
      removed: Math.max(removed, progress.queue.filter((n) => !names.has(n)).length),
    };
  }

  // ---------- Home ----------

  const supportsFolders = 'showDirectoryPicker' in window;

  async function showHome() {
    S = null;
    clearImages();
    clearThumbs();
    const panel = el('div', { class: 'panel' },
      el('div', { class: 'hero' },
        el('h1', {}, 'Image ', el('em', {}, 'Selector')),
        el('p', {}, 'Shortlist your wedding album one photo at a time. Your photos stay on this computer.')),
    );
    setScreen(el('div', { class: 'page' }, panel));

    if (!supportsFolders) {
      panel.append(el('div', { class: 'notice bad' }, icon('alert'), el('div', {},
        el('strong', {}, 'This browser can’t open folders. '),
        'Please open this page in Chrome or Edge on a desktop or laptop computer.')));
      return;
    }

    panel.append(el('div', { class: 'actions' },
      el('button', { class: 'primary large', onclick: pickFolder }, icon('folder'), 'Choose photos folder')),
    el('div', { class: 'steps' },
      el('div', { class: 'step' }, icon('swipe', 22), el('div', {}, el('strong', {}, 'Swipe'), el('span', {}, 'Right to select, left to discard, up if unsure'))),
      el('div', { class: 'step' }, icon('grid', 22), el('div', {}, el('strong', {}, 'Review'), el('span', {}, 'Take a final look and change your mind'))),
      el('div', { class: 'step' }, icon('copy', 22), el('div', {}, el('strong', {}, 'Copy'), el('span', {}, 'Exact copies into folders, originals untouched')))));

    const sessions = await store.listSessions().catch(() => []);
    if (!sessions.length) return;
    sessions.sort((a, b) => b.updatedAt - a.updatedAt);
    const list = el('div', { class: 'sessions' });
    for (const session of sessions) {
      const progress = await store.getProgress(session.id);
      const total = session.items.length;
      const sorted = session.items.filter((i) => progress?.decisions[i.name]).length;
      const row = el('div', { class: 'session' },
        el('div', {},
          el('strong', {}, session.folderName),
          el('div', { class: 'progress-track' }, el('div', { class: 'progress-fill', style: `width:${total ? (sorted / total) * 100 : 0}%` })),
          el('span', { class: 'muted small' }, `${sorted.toLocaleString()} of ${plural(total, 'photo')} sorted`)),
        el('button', { class: 'link', onclick: async () => {
          if (!confirm(`Forget your decisions for “${session.folderName}”? Your photos and any copied folders are not affected.`)) return;
          await store.removeSession(session.id);
          showHome();
        } }, 'Forget'),
        el('button', { class: 'primary', onclick: () => resumeSession(session) }, 'Resume'));
      list.append(row);
    }
    panel.append(el('div', { class: 'sessions' }, el('h3', {}, 'Continue where you left off'), list));
  }

  async function pickFolder() {
    let dir;
    try {
      dir = await window.showDirectoryPicker({ id: 'photos', mode: 'read' });
    } catch (err) {
      if (err.name !== 'AbortError') toast(`Couldn’t open that folder: ${err.message}`);
      return;
    }
    const sessions = await store.listSessions().catch(() => []);
    for (const session of sessions) {
      if (await session.handle.isSameEntry(dir)) {
        beginScan(dir, session);
        return;
      }
    }
    beginScan(dir, null);
  }

  async function resumeSession(session) {
    try {
      const options = { mode: 'read' };
      if ((await session.handle.queryPermission(options)) !== 'granted'
        && (await session.handle.requestPermission(options)) !== 'granted') {
        toast('The browser needs permission to read this folder to continue.');
        return;
      }
      beginScan(session.handle, session);
    } catch (err) {
      toast(`Couldn’t open “${session.folderName}”. Has it been moved or renamed? Choose it again.`);
    }
  }

  // ---------- Scanning and the supported / not supported alert ----------

  async function beginScan(dir, session) {
    const fill = el('div', { class: 'progress-fill' });
    const label = el('p', { class: 'muted small' }, 'Looking through the folder…');
    setScreen(el('div', { class: 'page' }, el('div', { class: 'panel' },
      el('h2', {}, `Checking “${dir.name}”`), el('div', { class: 'progress-track' }, fill), label)));

    let scan;
    try {
      scan = await scanFolder(dir, session?.items ?? [], (done, total) => {
        fill.style.width = `${(done / total) * 100}%`;
        label.textContent = `Checked ${done.toLocaleString()} of ${plural(total, 'file')}`;
      });
    } catch (err) {
      console.error(err);
      toast(`Couldn’t read that folder: ${err.message}`);
      showHome();
      return;
    }
    const progress = session ? await store.getProgress(session.id) : null;
    const merged = progress ? mergeScan(progress, scan.photos) : null;
    showSummary(dir, session, scan, merged);
  }

  function showSummary(dir, session, scan, merged) {
    const supported = scan.photos.length;
    const notSupported = scan.unsupported.length;
    const noDate = scan.photos.filter((p) => !p.hasExifDate).length;

    const panel = el('div', { class: 'panel' },
      el('div', {},
        el('h2', {}, dir.name),
        el('p', { class: 'muted' }, 'Here’s what this folder contains. Nothing has been changed.')),
      el('div', { class: 'stats' },
        el('div', { class: `stat ${supported ? 'ok' : 'zero'}` }, el('b', {}, supported.toLocaleString()), 'Supported photos'),
        el('div', { class: `stat ${notSupported ? 'no' : 'zero'}` }, el('b', {}, notSupported.toLocaleString()), 'Not supported')),
    );

    if (notSupported) {
      const byExtension = new Map();
      for (const name of scan.unsupported) {
        const dot = name.lastIndexOf('.');
        const ext = dot > 0 ? name.slice(dot).toLowerCase() : 'no extension';
        byExtension.set(ext, (byExtension.get(ext) ?? 0) + 1);
      }
      const breakdown = [...byExtension].sort((a, b) => b[1] - a[1]).map(([ext, n]) => `${n.toLocaleString()} ${ext}`).join(', ');
      panel.append(
        el('div', { class: 'notice warn' }, icon('alert'), el('div', {},
          el('strong', {}, `${plural(notSupported, 'file')} won’t appear for sorting and won’t be copied. `),
          `Only real JPEG, PNG and WebP images are supported. Found: ${breakdown}.`)),
        el('details', {},
          el('summary', {}, 'Show the unsupported files'),
          el('ul', { class: 'file-list' }, ...scan.unsupported.map((n) => el('li', {}, n)))));
    }

    const notes = [];
    if (noDate) notes.push(`${plural(noDate, 'photo')} with no date taken will be ordered by file date.`);
    if (scan.subfolders) notes.push(`${plural(scan.subfolders, 'subfolder')} ignored: only photos directly in this folder are used.`);
    if (scan.ignored) notes.push(`${plural(scan.ignored, 'hidden or system file')} ignored.`);
    if (merged) {
      const sortedCount = scan.photos.filter((p) => merged.decisions[p.name]).length;
      notes.push(`Saved progress found: ${sortedCount.toLocaleString()} already sorted.`);
      if (merged.added) notes.push(`${plural(merged.added, 'new photo')} since last time.`);
      if (merged.removed) notes.push(`${plural(merged.removed, 'photo')} no longer in the folder.`);
    }
    if (notes.length) {
      panel.append(el('div', { class: 'muted small' }, ...notes.map((n) => el('p', {}, n))));
    }

    panel.append(el('div', { class: 'actions' },
      el('button', {
        class: 'primary large',
        disabled: !supported,
        onclick: async () => {
          openSession(dir, session, scan, merged);
          try {
            await saveSession();
            saveProgress();
          } catch (err) {
            console.error(err);
            toast('Progress could not be saved in this browser. Your decisions may be lost if you close the page.');
          }
          showSwipe();
        },
      }, merged ? 'Continue' : 'Begin'),
      el('button', { onclick: showHome }, 'Back')));
    if (!supported) {
      panel.insertBefore(el('div', { class: 'notice bad' }, icon('alert'), el('div', {}, 'There are no supported photos directly in this folder.')), panel.lastChild);
    }
    setScreen(el('div', { class: 'page' }, panel));
  }

  function openSession(dir, session, scan, merged) {
    S = {
      id: session?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      dir,
      folderName: dir.name,
      items: scan.photos,
      decisions: merged?.decisions ?? {},
      mode: merged?.mode ?? 'first',
      queue: merged?.queue ?? scan.photos.map((p) => p.name),
      pos: merged?.pos ?? 0,
      history: merged?.history ?? [],
      viewing: null,
      byName: new Map(scan.photos.map((p) => [p.name, p])),
    };
  }

  // ---------- Shared caption ----------

  function captionParts(name, entry) {
    const item = S.byName.get(name);
    const date = item.hasExifDate ? formatDate(item.takenAt) : `${formatDate(item.takenAt)} (file date)`;
    const meta = [entry ? `${entry.w} × ${entry.h}` : null, formatBytes(item.size), date].filter(Boolean).join('  ·  ');
    return [el('span', { class: 'name', title: name }, name), el('span', { class: 'meta', title: meta }, meta)];
  }

  // ---------- Swipe screen ----------

  function showSwipe() {
    let renderToken = 0;
    S.viewing = null; // A photo tapped in the bar; null means the next one to sort.

    const hints = {
      right: el('div', { class: 'hint right' }, el('span', {}, icon('heart', 18, 2.2), el('b', {}, 'SELECT'))),
      left: el('div', { class: 'hint left' }, el('span', {}, icon('x', 18, 2.4), el('b', {}, 'DISCARD'))),
      up: el('div', { class: 'hint up' }, el('span', {}, icon('help', 18, 2.4), el('b', {}, 'UNSURE'))),
    };
    const message = el('div', { class: 'stage-message', hidden: true });
    const stage = el('div', { class: 'stage' }, hints.right, hints.left, hints.up, message);
    const caption = el('div', { class: 'caption' });
    const tally = el('div', { class: 'tally' });
    const progressText = el('span', { class: 'muted small' });
    const fill = el('div', { class: 'progress-fill' });
    const undoButton = el('button', { class: 'icon-btn', title: 'Undo (Backspace)', 'aria-label': 'Undo', onclick: clicked(undo) }, icon('undo', 18));
    const actionButton = (className, iconName, label, shortcut, action) => el('button', { class: `action ${className}`, 'data-category': { discard: 'discarded', unsure: 'unsure', select: 'selected' }[className], onclick: clicked(action) },
      el('span', { class: 'action-circle' }, icon(iconName, 24, 2)),
      el('span', { class: 'action-label' }, label, key(icon(shortcut, 12, 2.4))));
    const decideRow = el('div', { class: 'decide' },
      actionButton('discard', 'x', 'Discard', 'arrowLeft', () => decide('discarded')),
      actionButton('unsure', 'help', 'Unsure', 'arrowUp', () => decide('unsure')),
      actionButton('select', 'heart', 'Select', 'arrowRight', () => decide('selected')));
    const rightTools = el('div', { class: 'right-tools' });

    // Focus leaves mouse-clicked buttons so Space/Enter can't repeat the decision.
    function clicked(action) {
      return (e) => {
        if (e.detail > 0) e.currentTarget.blur();
        action();
      };
    }

    const screen = el('div', { class: 'swipe' },
      el('header', { class: 'topbar' },
        el('span', { class: 'title' }, S.folderName),
        el('div', { class: 'grow' }, progressText, el('div', { class: 'progress-track' }, fill)),
        tally,
        el('button', { onclick: () => showReview() }, 'Review & copy'),
        el('button', { class: 'link', onclick: showHome }, 'Exit')),
      stage,
      el('footer', { class: 'bottombar has-strip' },
        caption,
        el('div', { class: 'dock' }, undoButton, decideRow),
        rightTools));

    const barOrder = S.items.map((item) => item.name);
    const barIndex = new Map(barOrder.map((name, i) => [name, i]));
    const STATUS_MARK = { selected: 'heart', unsure: 'help', discarded: 'x' };
    const strip = new FilmStrip({
      names: barOrder,
      status,
      thumb: (name) => thumbs.get(name) ?? null,
      thumbFailed: (name) => thumbsFailed.has(name),
      requestThumbs: (names) => {
        wanted.clear();
        for (const name of names) {
          if (!thumbs.has(name) && !thumbsFailed.has(name)) wanted.set(name, true);
        }
        pumpThumbs();
      },
      mark: (state) => icon(STATUS_MARK[state], 11, 3),
      describe: (name) => {
        const state = status(name);
        return `${name} · ${state ? CATEGORIES[state].label : 'Not sorted'}`;
      },
      onPick: pickFromBar,
    });
    stripThumbReady = (name) => strip.thumbReady(name);
    screen.querySelector('.bottombar').prepend(strip.root);
    const revisitPill = el('div', { class: 'revisit-pill', hidden: true });
    stage.append(revisitPill);

    const viewer = new Viewer(stage, {
      onZoomChange: () => zoom?.update(),
      onDragStart: () => { viewer.underLayer.style.opacity = 0; },
      onDrag: (dx, dy) => {
        const intent = swipeIntent(dx, dy);
        for (const [side, hint] of Object.entries(hints)) {
          hint.style.opacity = intent && HINT_FOR[intent.category] === side ? Math.min(1, intent.progress) : 0;
        }
        viewer.underLayer.style.opacity = intent ? Math.min(1, intent.progress) * 0.5 : 0;
      },
      onDragEnd: (dx, dy, ms) => {
        const intent = swipeIntent(dx, dy);
        const distance = Math.hypot(dx, dy);
        const flicked = distance >= 40 && distance / Math.max(ms, 1) > 0.7;
        if (intent && (intent.progress >= 1 || flicked)) {
          decide(intent.category);
        } else {
          snapBack();
        }
      },
    });

    const zoom = zoomControls(viewer);
    rightTools.append(zoom.node, fullscreenButton());

    function swipeIntent(dx, dy) {
      const box = stage.getBoundingClientRect();
      if (Math.abs(dx) >= Math.abs(dy)) {
        if (dx === 0) return null;
        return { category: dx > 0 ? 'selected' : 'discarded', progress: Math.abs(dx) / Math.min(box.width * 0.18, 150) };
      }
      if (dy < 0) return { category: 'unsure', progress: -dy / Math.min(box.height * 0.18, 120) };
      return null; // Swiping down does nothing.
    }

    function clearDragEffects() {
      for (const hint of Object.values(hints)) hint.style.opacity = 0;
      viewer.underLayer.style.opacity = 0;
    }

    function snapBack() {
      const img = viewer.entry?.img;
      const from = viewer.currentTransform();
      viewer.resetDrag();
      clearDragEffects();
      if (img && !reducedMotion.matches) {
        img.animate([{ transform: from }, { transform: viewer.currentTransform() }], { duration: 160, easing: 'ease-out' });
      }
    }

    function flyOut(category) {
      const entry = viewer.entry;
      const side = HINT_FOR[category];
      const hint = hints[side];
      const opacity = Number(hint.style.opacity) || 0;
      clearDragEffects();
      hint.animate([{ opacity: Math.max(opacity, 0.9) }, { opacity: 0 }], { duration: reducedMotion.matches ? 120 : 340, easing: 'ease-out' });
      if (!entry) return;

      const ghost = entry.img.cloneNode();
      ghost.className = 'ghost';
      ghost.decoding = 'sync';
      ghost.style.width = entry.img.style.width;
      ghost.style.height = entry.img.style.height;
      const from = viewer.currentTransform();
      ghost.style.transform = from;
      stage.append(ghost);
      const box = stage.getBoundingClientRect();
      const far = { right: [box.width * 1.2, viewer.dragY, 16], left: [-box.width * 1.2, viewer.dragY, -16], up: [viewer.dragX, -box.height * 1.3, 0] }[side];
      const to = `translate(-50%, -50%) translate(${far[0]}px, ${far[1]}px) rotate(${far[2]}deg)`;
      const animation = reducedMotion.matches
        ? ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 80 })
        : ghost.animate([{ transform: from }, { transform: to }], { duration: 230, easing: 'cubic-bezier(.3,.1,.6,1)' });
      animation.onfinish = () => ghost.remove();
      animation.oncancel = () => ghost.remove();
    }

    function currentName() { return S.viewing ?? S.queue[S.pos] ?? null; }

    // The next one to sort, once anything moved on the review screen is passed over.
    function nextToSort() {
      skipStale();
      return S.queue[S.pos] ?? null;
    }

    function pickFromBar(name) {
      S.viewing = name === nextToSort() ? null : name;
      render();
    }

    function decide(category) {
      const name = currentName();
      if (!name) return;
      flyOut(category);
      S.history.push({ name, prev: status(name), pos: S.pos, viewing: S.viewing });
      S.decisions[name] = category;
      if (S.viewing === null) {
        S.pos++;
      } else {
        // Working through photos from the bar: carry on along the bar. Reaching the
        // next one to sort, or the end of the bar, rejoins normal sorting.
        const next = barOrder[barIndex.get(name) + 1] ?? null;
        S.viewing = next === nextToSort() ? null : next;
      }
      saveProgress();
      render();
    }

    function undo() {
      const last = S.history.pop();
      if (!last) return;
      if (last.prev === null) delete S.decisions[last.name];
      else S.decisions[last.name] = last.prev;
      S.pos = last.pos;
      S.viewing = last.viewing ?? null;
      saveProgress();
      render();
    }

    function renderTally() {
      const c = counts();
      const chip = (className, count, label) => el('span', { class: className }, el('b', {}, count.toLocaleString()), label);
      tally.replaceChildren(chip('s', c.selected, 'selected'), chip('u', c.unsure, 'unsure'), chip('d', c.discarded, 'discarded'));
      if (S.mode === 'first') {
        const sorted = S.items.length - c.pending;
        progressText.textContent = `${sorted.toLocaleString()} of ${plural(S.items.length, 'photo')} sorted`;
        fill.style.width = `${S.items.length ? (sorted / S.items.length) * 100 : 0}%`;
      } else {
        progressText.textContent = `Unsure pile: ${Math.min(S.pos, S.queue.length).toLocaleString()} of ${S.queue.length.toLocaleString()} reviewed`;
        fill.style.width = `${S.queue.length ? (S.pos / S.queue.length) * 100 : 0}%`;
      }
      undoButton.disabled = !S.history.length;
    }

    function renderCaption() {
      const name = currentName();
      caption.replaceChildren(...(name ? captionParts(name, viewer.entry) : []));
      zoom.update();
    }

    function showMessage(...nodes) {
      message.replaceChildren(...nodes);
      message.hidden = false;
    }

    function renderDone() {
      viewer.show(null);
      stage.classList.add('static');
      decideRow.hidden = true;
      const c = counts();
      const heading = S.mode === 'first' ? 'That’s every photo' : 'Unsure pile reviewed';
      const stat = (className, count, label) => el('div', { class: `stat ${className}` }, el('b', {}, count.toLocaleString()), label);
      const panel = el('div', { class: 'panel', style: 'pointer-events:auto' },
        el('h2', {}, heading),
        el('div', { class: 'stats three' }, stat('ok', c.selected, 'Selected'), stat('un', c.unsure, 'Unsure'), stat('no', c.discarded, 'Discarded')),
        el('p', { class: 'muted' }, `${c.pending ? `${c.pending.toLocaleString()} not sorted yet. ` : ''}Take a final look before anything is copied.`),
        el('div', { class: 'actions', style: 'justify-content:center' },
          el('button', { class: 'primary large', onclick: () => showReview() }, 'Final review'),
          c.pending ? el('button', { onclick: () => startPass('first') }, 'Sort remaining photos') : null,
          c.unsure ? el('button', { onclick: () => startPass('unsure') }, `Go through ${plural(c.unsure, 'unsure photo')} again`) : null));
      showMessage(panel);
      retainImages(S.queue.slice(-1));
    }

    function renderChoiceState(name) {
      const state = name ? status(name) : null;
      for (const button of decideRow.children) {
        button.classList.toggle('current', button.dataset.category === state);
      }
      revisitPill.hidden = S.viewing === null;
      if (S.viewing !== null) {
        revisitPill.replaceChildren(
          el('span', {}, 'Current choice: ', state
            ? el('b', { class: state }, CATEGORIES[state].label)
            : el('b', {}, 'Not sorted')),
          el('button', { onclick: clicked(() => { S.viewing = null; render(); }) }, 'Back to where I left off'));
      }
    }

    function render() {
      const token = ++renderToken;
      skipStale();
      renderTally();
      const name = currentName();
      strip.update(name);
      renderChoiceState(name);
      if (!name) {
        renderCaption();
        renderDone();
        return;
      }
      stage.classList.remove('static');
      decideRow.hidden = false;
      message.hidden = true;

      const ahead = [];
      if (S.viewing !== null) {
        const at = barIndex.get(name);
        ahead.push(...barOrder.slice(at + 1, at + 1 + PRELOAD_AHEAD));
      } else {
        for (let i = S.pos + 1; i < S.queue.length && ahead.length < PRELOAD_AHEAD; i++) {
          if (status(S.queue[i]) === expectedStatus()) ahead.push(S.queue[i]);
        }
      }
      const behind = S.viewing !== null
        ? barOrder.slice(Math.max(0, barIndex.get(name) - 1), barIndex.get(name))
        : (S.pos > 0 ? [S.queue[S.pos - 1]] : []);
      retainImages([...behind, name, ...ahead]);

      const record = images.get(name);
      const nextRecord = ahead.length ? images.get(ahead[0]) : null;
      const attachNext = () => {
        nextRecord?.promise.then((entry) => {
          if (token === renderToken) viewer.setUnder(entry);
        }).catch(() => {});
      };

      if (record.entry) {
        viewer.show(record.entry, nextRecord?.entry ?? null);
        renderCaption();
        if (!nextRecord?.entry) attachNext();
        return;
      }
      viewer.show(null);
      renderCaption();
      showMessage(el('div', { class: 'spinner' }));
      record.promise.then((entry) => {
        if (token !== renderToken) return;
        message.hidden = true;
        viewer.show(entry);
        renderCaption();
        attachNext();
      }).catch((err) => {
        if (token !== renderToken) return;
        console.error(name, err);
        showMessage(el('div', {},
          el('p', {}, `“${name}” couldn’t be displayed. It may be damaged.`),
          el('p', { class: 'small' }, 'You can still select, discard or mark it unsure.')));
      });
    }

    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (!e.repeat) undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const pan = { ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP] }[e.key];
      if (viewer.zoomed && pan) {
        e.preventDefault();
        viewer.panBy(...pan);
        return;
      }
      if (e.key === 'Escape' && viewer.zoomed) { viewer.toggleZoom(); return; }
      if (zoomKeys(e, viewer)) return;
      if (e.repeat) return; // Holding a key must never sort a run of photos.
      const category = { ArrowRight: 'selected', ArrowLeft: 'discarded', ArrowUp: 'unsure' }[e.key];
      if (category) { e.preventDefault(); decide(category); }
      else if (e.key === 'Backspace') { e.preventDefault(); undo(); }
      else if (e.key.toLowerCase() === 'z') viewer.toggleZoom();
    };

    setScreen(screen, onKey, () => {
      viewer.destroy();
      strip.destroy();
      stripThumbReady = null;
      wanted.clear();
    });
    strip.reveal(currentName() ?? barOrder[barOrder.length - 1], true);
    render();
  }

  // ---------- Thumbnails for the review grid ----------

  const thumbs = new Map();   // name -> object URL
  const wanted = new Map();   // name -> true, in request order
  let thumbsRunning = 0;
  let tileByName = new Map();
  const thumbsFailed = new Set();
  let stripThumbReady = null; // Set while the photo bar is on screen.

  function clearThumbs() {
    for (const url of thumbs.values()) URL.revokeObjectURL(url);
    thumbs.clear();
    thumbsFailed.clear();
    wanted.clear();
    tileByName = new Map();
  }

  function paintThumb(name) {
    const tile = tileByName.get(name);
    const url = thumbs.get(name);
    if (!tile || !url) return;
    const button = tile.querySelector('.thumb');
    button.style.setProperty('--thumb', `url("${url}")`);
    button.replaceChildren(el('img', { src: url, alt: name, draggable: false }));
  }

  function pumpThumbs() {
    while (thumbsRunning < THUMB_CONCURRENCY && wanted.size) {
      const name = wanted.keys().next().value;
      wanted.delete(name);
      thumbsRunning++;
      const session = S;
      makeThumb(name).then((url) => {
        if (S !== session) { URL.revokeObjectURL(url); return; }
        thumbs.set(name, url);
        paintThumb(name);
        stripThumbReady?.(name);
      }).catch((err) => {
        console.error(name, err);
        thumbsFailed.add(name);
        stripThumbReady?.(name);
        const tile = tileByName.get(name);
        if (tile) tile.querySelector('.thumb').replaceChildren(el('span', { class: 'muted small' }, 'No preview'));
      }).finally(() => {
        thumbsRunning--;
        pumpThumbs();
      });
    }
  }

  async function makeThumb(name) {
    const handle = await S.dir.getFileHandle(name);
    const file = await handle.getFile();
    const bitmap = await createImageBitmap(file, { resizeHeight: THUMB_HEIGHT, resizeQuality: 'medium' });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
    return URL.createObjectURL(blob);
  }

  // ---------- Review screen ----------

  const TAB_LABELS = { selected: 'Selected', unsure: 'Unsure', discarded: 'Discarded', pending: 'Not sorted' };

  function showReview(initialTab = 'selected') {
    let tab = initialTab;
    const undoStack = [];
    const lightbox = { close: null, refresh: null };

    const tabsEl = el('div', { class: 'tabs', role: 'tablist' });
    const scroller = el('div', { class: 'grid-scroll' });
    const actionsEl = el('div', { class: 'actions' });
    const screen = el('div', { class: 'review' },
      el('header', { class: 'topbar' },
        el('span', { class: 'title' }, S.folderName),
        el('span', { class: 'grow muted small' }, 'Final look: move any photo you’ve changed your mind about.'),
        actionsEl),
      el('div', { class: 'tabs-row' }, tabsEl),
      scroller);

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const name = entry.target.dataset.name;
        if (entry.isIntersecting) {
          if (!thumbs.has(name)) wanted.set(name, true);
        } else {
          wanted.delete(name);
        }
      }
      pumpThumbs();
    }, { root: scroller, rootMargin: '400px' });

    const tabNames = () => namesIn(tab === 'pending' ? null : tab);

    function renderHeader() {
      const c = counts();
      if (tab === 'pending' && !c.pending) tab = 'selected';
      const tabs = ['selected', 'unsure', 'discarded', ...(c.pending ? ['pending'] : [])];
      tabsEl.replaceChildren(...tabs.map((id) => el('button', {
        role: 'tab',
        'aria-selected': String(id === tab),
        onclick: () => { tab = id; renderHeader(); renderGrid(); },
      }, el('span', { class: `dot ${id}` }), TAB_LABELS[id], el('span', { class: 'count' }, c[id].toLocaleString()))));

      const swipeRemaining = S.queue.slice(S.pos).some((n) => status(n) === expectedStatus());
      actionsEl.replaceChildren(...[
        swipeRemaining ? el('button', { onclick: showSwipe }, 'Back to sorting') : null,
        !swipeRemaining && c.pending ? el('button', { onclick: () => startPass('first') }, 'Sort remaining') : null,
        !swipeRemaining && c.unsure ? el('button', { onclick: () => startPass('unsure') }, 'Re-swipe unsure') : null,
        !swipeRemaining ? el('button', { onclick: showSwipe }, 'Summary') : null,
        el('button', { class: 'primary', onclick: () => openCopyDialog() }, icon('copy', 16), 'Copy to folders…'),
        el('button', { class: 'link', onclick: showHome }, 'Exit'),
      ].filter(Boolean));
    }

    function makeTile(name) {
      const current = status(name);
      const item = S.byName.get(name);
      const thumb = el('button', { class: 'thumb', title: 'Open photo', onclick: () => openLightbox(name) },
        el('div', { class: 'spinner' }));
      const tile = el('div', { class: 'tile' },
        thumb,
        el('div', { class: 'tile-name', title: `${name} · ${formatDate(item.takenAt)}` }, name),
        el('div', { class: 'tile-actions' },
          ...Object.entries(CATEGORIES)
            .filter(([id]) => id !== current)
            .map(([id, category]) => el('button', { class: category.className, onclick: () => move(name, id) }, category.label))));
      tile.dataset.name = name;
      tileByName.set(name, tile);
      observer.observe(tile);
      if (thumbs.has(name)) paintThumb(name);
      return tile;
    }

    function renderGrid() {
      observer.disconnect();
      wanted.clear();
      tileByName = new Map();
      const names = tabNames();
      if (!names.length) {
        scroller.replaceChildren(el('div', { class: 'empty' }, `No photos in ${TAB_LABELS[tab]}.`));
        return;
      }
      const grid = el('div', { class: 'grid' });
      scroller.replaceChildren(grid);
      grid.append(...names.map(makeTile));
    }

    function move(name, category) {
      const prev = status(name);
      if (prev === category) return;
      S.decisions[name] = category;
      undoStack.push({ name, prev });
      saveProgress();
      const tile = tileByName.get(name);
      if (tile) {
        observer.unobserve(tile);
        tile.remove();
        tileByName.delete(name);
        wanted.delete(name);
      }
      if (!tabNames().length) renderGrid();
      renderHeader();
      lightbox.refresh?.();
      toast(`“${name}” moved to ${CATEGORIES[category].label}`, { label: 'Undo', run: undoMove });
    }

    function undoMove() {
      const last = undoStack.pop();
      if (!last) return;
      if (last.prev === null) delete S.decisions[last.name];
      else S.decisions[last.name] = last.prev;
      saveProgress();
      const scrollTop = scroller.scrollTop;
      renderHeader();
      renderGrid();
      scroller.scrollTop = scrollTop;
      lightbox.refresh?.(last.name);
    }

    function openLightbox(startName) {
      let index = tabNames().indexOf(startName);
      let token = 0;
      const stage = el('div', { class: 'stage static' });
      const caption = el('div', { class: 'caption' });
      const position = el('span', { class: 'grow muted small' });
      const moveButtons = el('div', { class: 'move-buttons' });
      const rightTools = el('div', { class: 'right-tools' });
      const node = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo' },
        el('header', { class: 'topbar' }, position, el('button', { onclick: close }, icon('back', 16), 'Back to grid', key('Esc'))),
        stage,
        el('footer', { class: 'bottombar' }, caption,
          el('div', { class: 'dock' },
            el('button', { class: 'icon-btn', title: 'Previous (←)', 'aria-label': 'Previous', onclick: () => step(-1) }, icon('back', 18)),
            moveButtons,
            el('button', { class: 'icon-btn', title: 'Next (→)', 'aria-label': 'Next', onclick: () => step(1) }, icon('next', 18))),
          rightTools));
      document.body.append(node);
      const message = el('div', { class: 'stage-message', hidden: true });
      stage.append(message);
      const viewer = new Viewer(stage, { onZoomChange: () => zoom?.update() });
      const zoom = zoomControls(viewer);
      rightTools.append(zoom.node, fullscreenButton());

      function currentName() { return tabNames()[index] ?? null; }

      function renderCaption() {
        const name = currentName();
        if (!name) return;
        caption.replaceChildren(...captionParts(name, viewer.entry));
        zoom.update();
      }

      function render() {
        const names = tabNames();
        if (!names.length) { close(); return; }
        index = Math.max(0, Math.min(index, names.length - 1));
        const name = names[index];
        const mine = ++token;
        position.textContent = `${TAB_LABELS[tab]}: ${(index + 1).toLocaleString()} of ${names.length.toLocaleString()}`;
        const current = status(name);
        moveButtons.replaceChildren(...Object.entries(CATEGORIES).filter(([id]) => id !== current).map(([id, category]) =>
          el('button', { class: category.className, onclick: () => move(name, id) }, `Move to ${category.label}`, key(category.key.toUpperCase()))));
        retainImages([names[index - 1], name, names[index + 1]].filter(Boolean));
        const record = images.get(name);
        if (record.entry) {
          message.hidden = true;
          viewer.show(record.entry);
          renderCaption();
          return;
        }
        viewer.show(null);
        renderCaption();
        message.replaceChildren(el('div', { class: 'spinner' }));
        message.hidden = false;
        record.promise.then((entry) => {
          if (mine !== token) return;
          message.hidden = true;
          viewer.show(entry);
          renderCaption();
        }).catch(() => {
          if (mine !== token) return;
          message.replaceChildren(`“${name}” couldn’t be displayed. It may be damaged.`);
        });
      }

      function step(delta) {
        const last = tabNames().length - 1;
        const target = index + delta;
        if (target < 0 || target > last) return;
        index = target;
        render();
      }

      function close() {
        token++;
        viewer.destroy();
        node.remove();
        lightbox.close = null;
        lightbox.refresh = null;
        keyHandler = reviewKeys;
        clearImages();
      }

      lightbox.close = close;
      lightbox.refresh = (focusName) => {
        if (focusName) {
          const at = tabNames().indexOf(focusName);
          if (at >= 0) index = at;
        }
        render();
      };

      keyHandler = (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (!e.repeat) undoMove();
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const pan = { ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP] }[e.key];
        if (viewer.zoomed && pan) { e.preventDefault(); viewer.panBy(...pan); return; }
        if (e.key === 'Escape') { if (viewer.zoomed) viewer.toggleZoom(); else close(); return; }
        if (zoomKeys(e, viewer)) return;
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); return; }
        if (e.key === 'ArrowRight') { e.preventDefault(); step(1); return; }
        if (e.repeat) return;
        const lower = e.key.toLowerCase();
        if (lower === 'z') { viewer.toggleZoom(); return; }
        const target = Object.entries(CATEGORIES).find(([, category]) => category.key === lower);
        const name = currentName();
        if (target && name) move(name, target[0]);
      };
      render();
    }

    function reviewKeys(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (!e.repeat) undoMove();
      }
    }

    setScreen(screen, reviewKeys, () => {
      observer.disconnect();
      lightbox.close?.();
    });
    renderHeader();
    renderGrid();
  }

  // ---------- Copying ----------

  function uniqueName(name, taken) {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) {
      const candidate = `${stem} (${i})${ext}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  async function copyOne(sourceDir, name, folder, existing, report) {
    const file = await (await sourceDir.getFileHandle(name)).getFile();
    let target = name;
    if (existing.has(name)) {
      if (existing.get(name) === file.size) {
        report.skipped++;
        return;
      }
      target = uniqueName(name, existing); // Never overwrite a different file.
    }
    const handle = await folder.getFileHandle(target, { create: true });
    try {
      const writable = await handle.createWritable();
      await file.stream().pipeTo(writable);
      const written = await handle.getFile();
      if (written.size !== file.size) throw new Error('The copy is incomplete');
    } catch (err) {
      await folder.removeEntry(target).catch(() => {});
      throw err;
    }
    existing.set(target, file.size);
    report.copied++;
    if (target !== name) report.renamed.push(`${name} → ${target}`);
  }

  async function copyToFolders(destination, onProgress, isCancelled) {
    const report = { copied: 0, skipped: 0, renamed: [], failed: [], extras: [], cancelled: false };
    const plan = COPY_CATEGORIES.map((category) => ({ category, names: namesIn(category) }));
    const total = plan.reduce((sum, part) => sum + part.names.length, 0);
    let done = 0;
    for (const { category, names } of plan) {
      const folderName = CATEGORIES[category].folder;
      // An empty category gets no new folder, but an existing one is still checked for leftovers.
      const folder = await destination.getDirectoryHandle(folderName, { create: names.length > 0 })
        .catch((err) => { if (err.name === 'NotFoundError') return null; throw err; });
      if (!folder) continue;
      const existing = new Map();
      for await (const [name, handle] of folder.entries()) {
        if (handle.kind === 'file') existing.set(name, (await handle.getFile()).size);
      }
      const wantedNames = new Set(names);
      for (const name of existing.keys()) {
        if (!wantedNames.has(name)) report.extras.push(`${folderName}/${name}`);
      }
      for (const name of names) {
        if (isCancelled()) { report.cancelled = true; return report; }
        try {
          await copyOne(S.dir, name, folder, existing, report);
        } catch (err) {
          console.error(name, err);
          report.failed.push(`${name}: ${err.message}`);
        }
        done++;
        onProgress(done, total, name);
      }
    }
    return report;
  }

  function openCopyDialog() {
    const dialog = el('dialog', {});
    const body = el('div', { class: 'dialog-body' });
    dialog.append(body);
    let copying = false;
    let destination = null; // null means inside the photos folder.
    dialog.addEventListener('cancel', (e) => { if (copying) e.preventDefault(); });
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);

    function setBody(...children) {
      body.replaceChildren(...children.filter(Boolean));
    }

    function renderSetup() {
      const c = counts();
      const sameRadio = el('input', { type: 'radio', name: 'destination', checked: !destination, onchange: () => { destination = null; renderSetup(); } });
      const chosenLabel = destination ? destination.name : 'Choose another folder…';
      const otherRadio = el('input', { type: 'radio', name: 'destination', checked: !!destination, onclick: chooseDestination });
      const total = c.selected + c.unsure;
      setBody(
        el('h2', {}, 'Copy to folders'),
        el('div', { class: 'copy-rows' },
          el('div', { class: 'copy-row' }, el('span', {}, `${plural(c.selected, 'selected photo')}`), el('span', { class: 'muted' }, 'selected/')),
          el('div', { class: 'copy-row' }, el('span', {}, `${plural(c.unsure, 'unsure photo')}`), el('span', { class: 'muted' }, 'unsure/')),
          el('div', { class: 'copy-row muted' }, el('span', {}, `${plural(c.discarded, 'discarded photo')}`), el('span', {}, 'not copied'))),
        c.pending ? el('div', { class: 'notice warn' }, icon('alert'), el('div', {}, `${plural(c.pending, 'photo')} not sorted yet and won’t be copied.`)) : null,
        el('div', { class: 'radios' },
          el('h3', {}, 'Where to'),
          el('label', { class: 'radio' }, sameRadio, el('span', {}, `Inside the photos folder (${S.folderName})`)),
          el('label', { class: 'radio' }, otherRadio, el('span', {}, chosenLabel))),
        el('p', { class: 'muted small' }, 'These are exact copies. Your original photos stay where they are and nothing is deleted.'),
        el('div', { class: 'actions' },
          el('button', { class: 'primary', disabled: !total, onclick: startCopy }, total ? `Copy ${plural(total, 'photo')}` : 'Nothing to copy'),
          el('button', { onclick: () => dialog.close() }, 'Back to review')));
      if (!dialog.open) dialog.showModal();
    }

    async function chooseDestination(e) {
      e.preventDefault();
      try {
        destination = await window.showDirectoryPicker({ id: 'destination', mode: 'readwrite' });
      } catch (err) {
        if (err.name !== 'AbortError') toast(`Couldn’t use that folder: ${err.message}`);
      }
      renderSetup();
    }

    async function startCopy() {
      const target = destination ?? S.dir;
      let permission;
      try {
        permission = await target.requestPermission({ mode: 'readwrite' });
      } catch (err) {
        permission = 'denied';
      }
      if (permission !== 'granted') {
        body.prepend(el('div', { class: 'notice bad' }, icon('alert'), el('div', {}, `The browser needs permission to save into “${target.name}”. Nothing was copied.`)));
        return;
      }

      copying = true;
      let cancelled = false;
      const fill = el('div', { class: 'progress-fill' });
      const label = el('p', { class: 'muted small' }, 'Starting…');
      const cancelButton = el('button', { onclick: () => { cancelled = true; cancelButton.disabled = true; cancelButton.textContent = 'Stopping…'; } }, 'Stop');
      body.replaceChildren(el('h2', {}, 'Copying…'), el('div', { class: 'progress-track' }, fill), label, el('div', { class: 'actions' }, cancelButton));

      let report;
      try {
        report = await copyToFolders(target, (done, total, name) => {
          fill.style.width = `${(done / total) * 100}%`;
          label.textContent = `${done.toLocaleString()} of ${total.toLocaleString()}: ${name}`;
        }, () => cancelled);
      } catch (err) {
        console.error(err);
        report = { copied: 0, skipped: 0, renamed: [], failed: [err.message], extras: [], cancelled: false };
      }
      copying = false;
      renderResult(report, target);
    }

    function listDetails(title, lines) {
      return lines.length
        ? el('details', {}, el('summary', {}, title), el('ul', { class: 'file-list' }, ...lines.map((line) => el('li', {}, line))))
        : null;
    }

    function renderResult(report, target) {
      const problem = report.failed.length || report.cancelled;
      setBody(
        problem ? null : el('div', { class: 'success-mark' }, icon('check', 26, 2.4)),
        el('h2', {}, report.cancelled ? 'Copy stopped' : report.failed.length ? 'Copy finished with problems' : 'Copy complete'),
        el('div', { class: 'copy-rows' },
          el('div', { class: 'copy-row' }, el('span', {}, 'Copied'), el('span', {}, report.copied.toLocaleString())),
          report.skipped ? el('div', { class: 'copy-row' }, el('span', {}, 'Already there, left as is'), el('span', {}, report.skipped.toLocaleString())) : null,
          report.failed.length ? el('div', { class: 'copy-row' }, el('span', {}, 'Failed'), el('span', {}, report.failed.length.toLocaleString())) : null),
        el('p', { class: 'muted small' }, `Saved in “${target.name}”. Originals were not changed.`),
        listDetails(`Show ${plural(report.failed.length, 'failed file')}`, report.failed),
        listDetails(`${plural(report.renamed.length, 'file')} renamed because a different file had the same name`, report.renamed),
        report.extras.length ? el('div', { class: 'notice warn' }, icon('alert'), el('div', {}, `${plural(report.extras.length, 'older file')} in these folders no longer matched your choices and stayed in place. Delete any you don’t want.`)) : null,
        listDetails('Show those files', report.extras),
        el('div', { class: 'actions' },
          problem ? el('button', { class: 'primary', onclick: startCopy }, report.cancelled ? 'Continue copying' : 'Try again') : null,
          el('button', { class: problem ? '' : 'primary', onclick: () => dialog.close() }, 'Done')));
    }

    renderSetup();
  }

  showHome();
})();
