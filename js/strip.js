// The bottom photo bar: a scrollable strip of every photo with dock-style magnification.
// Only the tiles near the visible range exist in the page, so thousands of photos stay smooth.
(function (root) {
  'use strict';

  const TILE = 52;
  const GAP = 6;
  const SLOT = TILE + GAP;
  const PADDING = 100; // Room for the end tiles when magnified pushes them outward.
  const BUFFER_TILES = 8;
  const MAX_MAGNIFY = 2.15;
  const MAGNIFY_RADIUS = 170;
  const LIFT = 7;
  const DRAG_SLOP = 6;
  const MOMENTUM_MS = 260;
  const SCROLL_EASE_MS = 90;
  const MAGNIFY_EASE_MS = 80;

  class FilmStrip {
    // options:
    //   names: photo names in bar order
    //   status(name): 'selected' | 'unsure' | 'discarded' | null
    //   thumb(name): image URL or null, thumbFailed(name): boolean
    //   requestThumbs(names): asks for thumbnails, nearest first
    //   mark(status): node shown on a tile for its status
    //   describe(name): text for the hover label and screen readers
    //   onPick(name): the user tapped a photo
    constructor(options) {
      this.options = options;
      this.names = options.names;
      this.indexOf = new Map(this.names.map((name, i) => [name, i]));
      this.tiles = new Map(); // index -> tile element
      this.current = null;
      this.scroll = 0;
      this.scrollTarget = 0;
      this.intensity = 0;
      this.intensityTarget = 0;
      this.clientX = null;
      this.pointerX = 0; // The pointer's position along the row of tiles.
      this.press = null;
      this.frame = 0;
      this.lastFrame = 0;
      this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

      this.track = document.createElement('div');
      this.track.className = 'strip-track';
      this.band = document.createElement('div');
      this.band.className = 'strip-band';
      this.label = document.createElement('div');
      this.label.className = 'strip-label';
      this.label.hidden = true;
      this.root = document.createElement('div');
      this.root.className = 'strip';
      // While magnified, this keeps the whole area as hover space, so the pointer can't drop
      // through gaps between tiles or off a tile's top edge and make the row collapse.
      this.zone = document.createElement('div');
      this.zone.className = 'strip-zone';
      this.root.append(this.zone, this.band, this.track, this.label);

      this.root.addEventListener('pointerdown', (e) => this.onPointerDown(e));
      this.root.addEventListener('pointermove', (e) => this.onPointerMove(e));
      this.root.addEventListener('pointerup', (e) => this.onPointerUp(e));
      this.root.addEventListener('pointercancel', () => { this.press = null; });
      this.root.addEventListener('pointerleave', (e) => this.onPointerLeave(e));
      this.root.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
      // Pointer taps are handled on release; a click with no detail comes from the keyboard.
      this.root.addEventListener('click', (e) => {
        const tile = e.target.closest?.('.strip-tile');
        if (tile && e.detail === 0) this.pick(Number(tile.dataset.index));
      });
      this.resizeObserver = new ResizeObserver(() => {
        this.scrollTarget = this.clampScroll(this.scrollTarget);
        this.wake();
      });
      this.resizeObserver.observe(this.root);
    }

    destroy() {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      clearTimeout(this.thumbTimer);
      this.resizeObserver.disconnect();
    }

    get viewWidth() {
      return this.root.clientWidth;
    }

    get contentWidth() {
      return this.names.length * SLOT - GAP + PADDING * 2;
    }

    // When every photo fits, the row sits in the middle of the bar.
    get centerOffset() {
      return Math.max(0, (this.viewWidth - this.contentWidth) / 2);
    }

    clampScroll(value) {
      return Math.max(0, Math.min(Math.max(0, this.contentWidth - this.viewWidth), value));
    }

    tileCenter(index) {
      return PADDING + index * SLOT + TILE / 2;
    }

    // Call after anything changes: marks the current photo and refreshes every status.
    update(currentName) {
      const changed = currentName !== this.current;
      this.current = currentName;
      for (const [index, tile] of this.tiles) this.paintTile(tile, index);
      if (changed && currentName !== null) this.reveal(currentName);
      this.wake();
    }

    reveal(name, instant = false) {
      const index = this.indexOf.get(name);
      if (index === undefined) return;
      const center = this.tileCenter(index);
      const view = this.viewWidth;
      // Don't slide the bar out from under the pointer if the photo is already in view.
      const onScreen = center > this.scroll + SLOT && center < this.scroll + view - SLOT;
      if (this.intensityTarget > 0 && onScreen) return;
      this.scrollTarget = this.clampScroll(center - view / 2);
      if (instant || this.reducedMotion.matches) this.scroll = this.scrollTarget;
    }

    thumbReady(name) {
      const tile = this.tiles.get(this.indexOf.get(name));
      if (tile) this.paintTile(tile, Number(tile.dataset.index));
    }

    createTile(index) {
      const tile = document.createElement('button');
      tile.className = 'strip-tile';
      tile.type = 'button';
      tile.dataset.index = index;
      tile.style.left = `${PADDING + index * SLOT}px`;
      const frame = document.createElement('span');
      frame.className = 'strip-frame';
      const mark = document.createElement('span');
      mark.className = 'strip-mark';
      tile.append(frame, mark);
      this.paintTile(tile, index);
      return tile;
    }

    paintTile(tile, index) {
      const { status, thumb, thumbFailed, mark, describe } = this.options;
      const name = this.names[index];
      const state = status(name) ?? 'none';
      if (tile.dataset.status !== state) {
        tile.dataset.status = state;
        const markEl = tile.querySelector('.strip-mark');
        markEl.replaceChildren(...(state === 'none' ? [] : [mark(state)]));
      }
      tile.classList.toggle('current', name === this.current);
      if (name === this.current) tile.setAttribute('aria-current', 'true');
      else tile.removeAttribute('aria-current');
      tile.setAttribute('aria-label', describe(name));

      const frame = tile.querySelector('.strip-frame');
      const url = thumb(name);
      if (url && frame.dataset.url !== url) {
        frame.dataset.url = url;
        const img = new Image();
        img.alt = '';
        img.draggable = false;
        img.src = url;
        frame.replaceChildren(img);
      } else if (!url && thumbFailed(name)) {
        frame.classList.add('failed');
      }
    }

    // Adds tiles coming into view and removes those far outside it.
    syncTiles() {
      const left = this.scroll - this.centerOffset;
      const first = Math.max(0, Math.floor((left - PADDING) / SLOT) - BUFFER_TILES);
      const last = Math.min(this.names.length - 1, Math.ceil((left + this.viewWidth - PADDING) / SLOT) + BUFFER_TILES);
      for (const [index, tile] of this.tiles) {
        if (index < first || index > last) {
          if (tile.contains(document.activeElement)) this.root.focus?.();
          tile.remove();
          this.tiles.delete(index);
        }
      }
      for (let index = first; index <= last; index++) {
        if (!this.tiles.has(index)) {
          const tile = this.createTile(index);
          this.tiles.set(index, tile);
          this.track.append(tile);
        }
      }
      if (first !== this.firstTile || last !== this.lastTile) {
        this.firstTile = first;
        this.lastTile = last;
        this.scheduleThumbs();
      }
    }

    // Waits for fast scrolling to settle, then asks for what's on screen, nearest the middle first.
    scheduleThumbs() {
      clearTimeout(this.thumbTimer);
      this.thumbTimer = setTimeout(() => {
        const middle = (this.firstTile + this.lastTile) / 2;
        const wanted = [];
        for (let index = this.firstTile; index <= this.lastTile; index++) wanted.push(index);
        wanted.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
        this.options.requestThumbs(wanted.map((index) => this.names[index]));
      }, 90);
    }

    magnifyAt(distance) {
      if (Math.abs(distance) >= MAGNIFY_RADIUS) return 1;
      const wave = Math.cos((Math.PI * distance) / (2 * MAGNIFY_RADIUS));
      return 1 + (MAX_MAGNIFY - 1) * this.intensity * wave * wave;
    }

    // Tiles grow around the pointer and push their neighbours aside, like a dock.
    applyTransforms() {
      const reach = Math.ceil(MAGNIFY_RADIUS / SLOT) + 1;
      const pointerIndex = Math.round((this.pointerX - PADDING - TILE / 2) / SLOT);
      const start = pointerIndex - reach;
      const end = pointerIndex + reach;
      const scales = new Map();
      const offsets = new Map();
      let grown = 0;
      for (let i = start; i <= end; i++) {
        const scale = this.intensity > 0 ? this.magnifyAt(this.tileCenter(i) - this.pointerX) : 1;
        const extra = (scale - 1) * TILE;
        scales.set(i, scale);
        offsets.set(i, grown + extra / 2);
        grown += extra;
      }
      for (const [index, tile] of this.tiles) {
        const scale = scales.get(index) ?? 1;
        let offset = index < start ? 0 : index > end ? grown : offsets.get(index);
        offset -= grown / 2;
        tile.style.transform = `translate(${offset.toFixed(2)}px, ${(-(scale - 1) * LIFT).toFixed(2)}px) scale(${scale.toFixed(4)})`;
        tile.style.zIndex = Math.round(scale * 100);
      }
    }

    trackPointer(clientX) {
      this.clientX = clientX;
      this.pointerX = clientX - this.root.getBoundingClientRect().left + this.scroll - this.centerOffset;
    }

    // The tile nearest the pointer. Tiles spread evenly around the pointer, so this is
    // always the one visually beneath it.
    nearestTile() {
      const index = Math.round((this.pointerX - PADDING - TILE / 2) / SLOT);
      return Math.max(0, Math.min(this.names.length - 1, index));
    }

    updateHovered() {
      const index = this.intensityTarget > 0 ? this.nearestTile() : null;
      if (index === this.hovered) return;
      this.tiles.get(this.hovered)?.classList.remove('hovered');
      this.hovered = index;
    }

    positionLabel() {
      const tile = this.hovered === null || this.hovered === undefined ? null : this.tiles.get(this.hovered);
      if (!tile || this.press?.dragging) {
        this.label.hidden = true;
        return;
      }
      tile.classList.add('hovered');
      const box = tile.getBoundingClientRect();
      const rootBox = this.root.getBoundingClientRect();
      const text = this.options.describe(this.names[this.hovered]);
      this.label.hidden = false;
      if (this.label.textContent !== text) this.label.textContent = text;
      const half = this.label.offsetWidth / 2;
      const x = Math.max(half + 4, Math.min(rootBox.width - half - 4, box.left - rootBox.left + box.width / 2));
      this.label.style.transform = `translate(${(x - half).toFixed(1)}px, ${(box.top - rootBox.top - this.label.offsetHeight - 8).toFixed(1)}px)`;
    }

    wake() {
      if (!this.frame) {
        this.lastFrame = performance.now();
        this.frame = requestAnimationFrame((time) => this.tick(time));
      }
    }

    tick(time) {
      this.frame = 0;
      const elapsed = Math.max(0, Math.min(50, time - this.lastFrame));
      this.lastFrame = time;
      const ease = (ms) => 1 - Math.exp(-elapsed / ms);

      this.scroll += (this.scrollTarget - this.scroll) * ease(SCROLL_EASE_MS);
      if (Math.abs(this.scrollTarget - this.scroll) < 0.4) this.scroll = this.scrollTarget;
      this.track.style.transform = `translateX(${(this.centerOffset - this.scroll).toFixed(2)}px)`;

      if (this.clientX !== null) this.trackPointer(this.clientX);
      if (this.reducedMotion.matches) {
        this.intensity = 0;
      } else {
        this.intensity += (this.intensityTarget - this.intensity) * ease(MAGNIFY_EASE_MS);
        if (Math.abs(this.intensityTarget - this.intensity) < 0.002) this.intensity = this.intensityTarget;
      }

      this.syncTiles();
      this.applyTransforms();
      this.updateHovered();
      this.positionLabel();

      const settled = this.scroll === this.scrollTarget
        && (this.reducedMotion.matches || this.intensity === this.intensityTarget);
      if (!settled) this.wake();
    }

    pick(index) {
      const tile = this.tiles.get(index);
      const frame = tile?.querySelector('.strip-frame');
      if (frame && !this.reducedMotion.matches) {
        frame.animate(
          [{ transform: 'none' }, { transform: 'translateY(-12px)' }, { transform: 'none' }, { transform: 'translateY(-4px)' }, { transform: 'none' }],
          { duration: 420, easing: 'ease-out' },
        );
      }
      this.options.onPick(this.names[index]);
    }

    onPointerDown(e) {
      if (e.button !== 0) return;
      const tile = e.target.closest?.('.strip-tile');
      this.root.setPointerCapture(e.pointerId);
      const mouse = e.pointerType === 'mouse';
      if (mouse) this.trackPointer(e.clientX); // A quick click can arrive before the next frame.
      this.press = {
        id: e.pointerId,
        startX: e.clientX,
        lastX: e.clientX,
        lastTime: e.timeStamp,
        startScroll: this.scrollTarget,
        tileIndex: mouse ? this.nearestTile() : (tile ? Number(tile.dataset.index) : null),
        dragging: false,
        velocity: 0,
      };
    }

    onPointerMove(e) {
      const press = this.press;
      if (press && e.pointerId === press.id) {
        const dx = e.clientX - press.startX;
        if (!press.dragging && Math.abs(dx) >= DRAG_SLOP) press.dragging = true;
        if (press.dragging) {
          const dt = Math.max(1, e.timeStamp - press.lastTime);
          press.velocity = (press.lastX - e.clientX) / dt;
          press.lastX = e.clientX;
          press.lastTime = e.timeStamp;
          this.scrollTarget = this.clampScroll(press.startScroll - dx);
          this.scroll = this.scrollTarget;
        }
      }
      if (e.pointerType === 'mouse') {
        this.trackPointer(e.clientX);
        this.setHovering(true);
      }
      this.wake();
    }

    setHovering(on) {
      this.intensityTarget = on ? 1 : 0;
      this.root.classList.toggle('hovering', on);
    }

    onPointerUp(e) {
      const press = this.press;
      if (!press || e.pointerId !== press.id) return;
      this.press = null;
      if (press.dragging) {
        const recent = e.timeStamp - press.lastTime < 80;
        if (recent) this.scrollTarget = this.clampScroll(this.scrollTarget + press.velocity * MOMENTUM_MS);
        // The button may have been released away from the bar, with no leave event to follow.
        const box = this.root.getBoundingClientRect();
        const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
        if (e.pointerType === 'mouse' && !inside) this.setHovering(false);
      } else if (press.tileIndex !== null) {
        this.pick(press.tileIndex);
      }
      this.wake();
    }

    onPointerLeave(e) {
      if (this.press || e.pointerType !== 'mouse') return;
      this.setHovering(false);
      this.wake();
    }

    onWheel(e) {
      e.preventDefault();
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.scrollTarget = this.clampScroll(this.scrollTarget + delta * lines);
      this.wake();
    }
  }

  root.FilmStrip = FilmStrip;
})(window);
