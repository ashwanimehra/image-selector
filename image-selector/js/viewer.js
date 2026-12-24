// Displays one original image: scaled to fit, at true 1:1 pixels, or anywhere in between.
// Handles swipes, drag-to-pan, scroll-wheel zoom and two-finger pinch.
(function (root) {
  'use strict';

  const TAP_SLOP = 6;
  const DOUBLE_TAP_MS = 320;
  const MAX_SCALE = 4; // 400% of the image's real pixels.
  const WHEEL_SENSITIVITY = 0.002;
  const TRACKPAD_PINCH_SENSITIVITY = 0.01;

  class Viewer {
    // options: onZoomChange(), onDragStart(), onDrag(dx, dy), onDragEnd(dx, dy, msElapsed)
    // Leave the onDrag* callbacks out for a viewer that doesn't swipe.
    constructor(stage, options = {}) {
      this.stage = stage;
      this.options = options;
      this.entry = null;
      this.underEntry = null;
      this.zoom = null; // null means fit to the stage; otherwise a scale where 1 is 100%.
      this.panX = 0;
      this.panY = 0;
      this.dragX = 0;
      this.dragY = 0;
      this.pointer = null;
      this.pinch = null;
      this.activePointers = new Map();
      this.lastTap = 0;

      this.underLayer = document.createElement('div');
      this.underLayer.className = 'under-layer';
      this.photoLayer = document.createElement('div');
      this.photoLayer.className = 'photo-layer';
      stage.prepend(this.underLayer, this.photoLayer);

      stage.addEventListener('pointerdown', (e) => this.onPointerDown(e));
      stage.addEventListener('pointermove', (e) => this.onPointerMove(e));
      stage.addEventListener('pointerup', (e) => this.onPointerUp(e));
      stage.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
      stage.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
      this.resizeObserver = new ResizeObserver(() => this.layout());
      this.resizeObserver.observe(stage);
    }

    destroy() {
      this.resizeObserver.disconnect();
    }

    show(entry, underEntry = null) {
      this.entry = entry;
      this.zoom = null;
      this.panX = this.panY = this.dragX = this.dragY = 0;
      this.pointer = null;
      this.pinch = null;
      this.activePointers.clear();
      this.photoLayer.replaceChildren(...(entry ? [entry.img] : []));
      this.setUnder(underEntry);
      this.layout();
      this.options.onZoomChange?.();
    }

    setUnder(underEntry) {
      this.underEntry = underEntry;
      if (underEntry) underEntry.img.style.transform = '';
      this.underLayer.replaceChildren(...(underEntry ? [underEntry.img] : []));
      this.layout();
    }

    // Size in CSS pixels where one image pixel equals one physical screen pixel.
    nativeSize(entry) {
      const dpr = window.devicePixelRatio || 1;
      return { w: entry.w / dpr, h: entry.h / dpr };
    }

    // Small images are never enlarged just to fit: the fit scale tops out at 100%.
    fitScale(entry) {
      const { w, h } = this.nativeSize(entry);
      const box = this.stage.getBoundingClientRect();
      return Math.min(1, box.width / w, box.height / h);
    }

    get scale() {
      if (!this.entry) return 1;
      return this.zoom ?? this.fitScale(this.entry);
    }

    get zoomed() {
      return this.zoom !== null;
    }

    get maxScale() {
      return MAX_SCALE;
    }

    layout() {
      if (this.underEntry) {
        const { w, h } = this.nativeSize(this.underEntry);
        const s = this.fitScale(this.underEntry);
        this.underEntry.img.style.width = `${w * s}px`;
        this.underEntry.img.style.height = `${h * s}px`;
      }
      if (!this.entry) {
        this.stage.classList.remove('zoomed');
        return;
      }
      if (this.zoom !== null && this.zoom <= this.fitScale(this.entry)) this.zoom = null;
      const { w, h } = this.nativeSize(this.entry);
      const s = this.scale;
      this.entry.img.style.width = `${w * s}px`;
      this.entry.img.style.height = `${h * s}px`;
      this.clampPan();
      this.applyTransform();
      this.stage.classList.toggle('zoomed', this.zoomed);
    }

    clampPan() {
      if (!this.entry) return;
      const { w, h } = this.nativeSize(this.entry);
      const s = this.scale;
      // The photo can shift by half of what it has grown since fit. That's exactly the room
      // needed to hold any point steady under the cursor, and it shrinks to nothing at fit.
      const growth = (s - this.fitScale(this.entry)) / 2;
      const maxX = w * growth;
      const maxY = h * growth;
      this.panX = Math.max(-maxX, Math.min(maxX, this.panX));
      this.panY = Math.max(-maxY, Math.min(maxY, this.panY));
    }

    currentTransform() {
      const x = this.panX + this.dragX;
      const y = this.panY + this.dragY;
      const rotate = this.dragX * 0.02;
      return `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${rotate}deg)`;
    }

    applyTransform() {
      if (this.entry) this.entry.img.style.transform = this.currentTransform();
    }

    // Changes the scale while keeping the image point under (clientX, clientY) in place.
    // With no point given, zooms around the middle of the stage.
    setScale(target, clientX, clientY) {
      if (!this.entry) return;
      const fit = this.fitScale(this.entry);
      const next = Math.max(fit, Math.min(MAX_SCALE, target));
      const previous = this.scale;
      if (next === previous) return;
      const box = this.stage.getBoundingClientRect();
      const px = clientX === undefined ? 0 : clientX - (box.left + box.width / 2);
      const py = clientY === undefined ? 0 : clientY - (box.top + box.height / 2);
      const ratio = next / previous;
      this.panX = px - (px - this.panX) * ratio;
      this.panY = py - (py - this.panY) * ratio;
      this.zoom = next <= fit ? null : next;
      if (this.zoom === null) this.panX = this.panY = 0;
      this.layout();
      this.options.onZoomChange?.();
    }

    zoomBy(factor, clientX, clientY) {
      this.setScale(this.scale * factor, clientX, clientY);
    }

    // Switches between fit and 100% (or 200% for photos that already fit at 100%).
    toggleZoom(clientX, clientY) {
      if (!this.entry) return;
      if (this.zoomed) this.setScale(0, clientX, clientY);
      else this.setScale(this.fitScale(this.entry) < 1 ? 1 : 2, clientX, clientY);
    }

    panBy(dx, dy) {
      if (!this.zoomed) return;
      this.panX += dx;
      this.panY += dy;
      this.clampPan();
      this.applyTransform();
    }

    resetDrag() {
      this.dragX = this.dragY = 0;
      this.applyTransform();
    }

    onWheel(e) {
      if (!this.entry) return;
      e.preventDefault(); // Also stops the browser zooming the page on a trackpad pinch.
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const sensitivity = e.ctrlKey ? TRACKPAD_PINCH_SENSITIVITY : WHEEL_SENSITIVITY;
      this.zoomBy(Math.exp(-e.deltaY * lines * sensitivity), e.clientX, e.clientY);
    }

    startPinch() {
      const [a, b] = [...this.activePointers.values()];
      this.pinch = {
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        centerX: (a.x + b.x) / 2,
        centerY: (a.y + b.y) / 2,
        scale: this.scale,
      };
    }

    updatePinch() {
      const [a, b] = [...this.activePointers.values()];
      const centerX = (a.x + b.x) / 2;
      const centerY = (a.y + b.y) / 2;
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      this.panBy(centerX - this.pinch.centerX, centerY - this.pinch.centerY);
      this.setScale(this.pinch.scale * (distance / this.pinch.distance), centerX, centerY);
      this.pinch.centerX = centerX;
      this.pinch.centerY = centerY;
    }

    onPointerDown(e) {
      if (e.button !== 0 || !this.entry || e.target.closest('button')) return;
      this.stage.setPointerCapture(e.pointerId);
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 2) {
        // A second finger turns whatever was happening into a pinch, never a swipe.
        if (this.pointer?.moved && !this.zoomed) this.options.onDragEnd?.(0, 0, 1);
        this.pointer = null;
        this.lastTap = 0;
        this.startPinch();
        return;
      }
      if (this.activePointers.size > 2) return;
      this.pointer = { id: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, time: e.timeStamp, moved: false };
    }

    onPointerMove(e) {
      const tracked = this.activePointers.get(e.pointerId);
      if (!tracked) return;
      tracked.x = e.clientX;
      tracked.y = e.clientY;
      if (this.pinch) {
        if (this.activePointers.size === 2) this.updatePinch();
        return;
      }
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      const dx = e.clientX - p.startX;
      const dy = e.clientY - p.startY;
      if (!p.moved && Math.hypot(dx, dy) < TAP_SLOP) return;
      if (!p.moved) {
        p.moved = true;
        if (!this.zoomed) this.options.onDragStart?.();
      }
      if (this.zoomed) {
        this.panBy(e.clientX - p.lastX, e.clientY - p.lastY);
      } else if (this.options.onDrag) {
        this.dragX = dx;
        this.dragY = dy;
        this.applyTransform();
        this.options.onDrag(dx, dy);
      }
      p.lastX = e.clientX;
      p.lastY = e.clientY;
    }

    onPointerUp(e) {
      if (!this.activePointers.delete(e.pointerId)) return;
      if (this.pinch) {
        // Fingers lifting at the end of a pinch must not count as a swipe.
        if (this.activePointers.size < 2) this.pinch = null;
        return;
      }
      const p = this.pointer;
      if (!p || e.pointerId !== p.id) return;
      this.pointer = null;
      if (!p.moved) {
        if (e.timeStamp - this.lastTap < DOUBLE_TAP_MS) {
          this.lastTap = 0;
          this.toggleZoom(e.clientX, e.clientY);
        } else {
          this.lastTap = e.timeStamp;
        }
        return;
      }
      if (!this.zoomed) {
        this.options.onDragEnd?.(e.clientX - p.startX, e.clientY - p.startY, e.timeStamp - p.time);
      }
    }

    onPointerCancel(e) {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size < 2) this.pinch = null;
      if (!this.pointer || e.pointerId !== this.pointer.id) return;
      const dragged = this.pointer.moved && !this.zoomed;
      this.pointer = null;
      if (dragged) this.options.onDragEnd?.(0, 0, 1);
    }
  }

  root.Viewer = Viewer;
})(window);
