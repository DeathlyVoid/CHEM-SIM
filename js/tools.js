/* tools.js — pointer/keyboard interaction and tool behaviors */
(function () {
  'use strict';
  const Engine = window.ChemEngine;
  const clamp = Engine.clamp;
  const DEFAULT_KEYS = {
    select:'v', move:'m', force:'f', drop:'d', heat:'h', cold:'c',
    track:'t', radiusUp:'', radiusDown:'', zoomIn:'+', zoomOut:'-', pan:'Space'
  };

  function ToolManager(canvas, world, camera, state, hooks) {
    this.canvas = canvas; this.world = world; this.camera = camera;
    this.state = state; this.hooks = hooks || {};
    this.active = 'select';
    this.drag = null;
    this.space = false;
    this.clipboard = [];
    this.pasteOffset = 0;
    this.dropTimer = 0;
    this.dropDist = 0;
    this.lastSpawn = null;
    this.bind();
  }

  ToolManager.prototype.localPos = function (ev) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };

  ToolManager.prototype.keyFor = function (action) {
    const keys = this.state.settings && this.state.settings.keys;
    const k = keys && keys[action];
    return (k == null ? DEFAULT_KEYS[action] : k) || '';
  };
  ToolManager.prototype.matchesKey = function (ev, action) {
    const k = this.keyFor(action);
    if (!k) return false;
    if (k.toLowerCase() === 'space') return ev.code === 'Space';
    return ev.key && ev.key.toLowerCase() === k.toLowerCase();
  };

  ToolManager.prototype.setForceMultiplier = function (value) {
    const n = clamp(Math.round(value), 1, 9);
    this.state.settings.forceMultiplier = n;
    if (this.drag && this.drag.mode === 'force') {
      this.updateForcePreview(this.state.mouse.x, this.state.mouse.y);
    }
    if (this.hooks.onForceMultiplier) this.hooks.onForceMultiplier(n);
    return n;
  };

  ToolManager.prototype.setTool = function (name) {
    // Switching tools mid-gesture used to leave held atoms frozen or a drop
    // brush spawning while its overlay was gone. End any gesture cleanly.
    this.releaseHeld();
    this.drag = null;
    this.state.mouse.down = false;
    this.active = name;
    this.state.tool = name;
    this.state.selectionBox.active = false;
    this.state.forcePreview = null;
    if (this.hooks.onTool) this.hooks.onTool(name);
  };

  ToolManager.prototype.releaseHeld = function () {
    if (!this.drag || !this.drag.offs) return;
    this.drag.offs.forEach(function (o) { o.q.held = false; });
  };

  // Manual panning wins over tracking. Otherwise the frame loop immediately
  // snaps the camera back and the canvas looks frozen while a target is followed.
  ToolManager.prototype.beginPan = function (p) {
    // A right-button pan during a left-button move used to orphan the held
    // atoms forever because the old drag (and its release list) was lost.
    this.releaseHeld();
    if (this.hooks.onTrack && this.state.tracked) this.hooks.onTrack(null);
    this.drag = { mode: 'pan', sx: p.x, sy: p.y };
  };

  ToolManager.prototype.bind = function () {
    const self = this, c = this.canvas;

    c.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    c.addEventListener('mousedown', function (ev) {
      const p = self.localPos(ev);
      self.state.mouse.x = p.x; self.state.mouse.y = p.y; self.state.mouse.down = true; self.state.mouse.inside = true;
      // Clicking the viewport must not leave the canvas focused. Keyboard
      // shortcuts are bound on window, so no focus grant is needed here.
      if (ev.button === 1 || self.space) {
        self.beginPan(p);
        ev.preventDefault(); return;
      }
      if (ev.button === 2) {
        self.beginPan(p);
        return;
      }
      const w = self.camera.toWorld(p.x, p.y, self.state.vp);
      switch (self.active) {
        case 'select':
          if (!ev.shiftKey) self.world.selectAll(false);
          self.state.selectionBox = { active: true, x1: p.x, y1: p.y, x2: p.x, y2: p.y };
          self.drag = { mode: 'select', shift: ev.shiftKey };
          break;
        case 'move': {
          const hit = self.pick(p.x, p.y);
          if (hit) {
            if (!hit.selected) { self.world.selectAll(false); hit.selected = true; }
            const sel = self.world.selected();
            // Hold every atom exactly where it is relative to the cursor and
            // mark it as held so world.step() cannot move it.
            const offs = sel.map(function (q) { q.held = true; q.vx = 0; q.vy = 0;
              return { q: q, dx: q.x - w.x, dy: q.y - w.y }; });
            self.drag = { mode: 'move', offs: offs };
          } else {
            self.beginPan(p);
          }
          break;
        }
        case 'force': {
          let targets = self.world.selected();
          if (!targets.length) {
            const hit = self.pick(p.x, p.y);
            if (!hit) { self.beginPan(p); break; }
            self.world.selectAll(false); hit.selected = true;
            targets = [hit];
            if (self.hooks.onSelection) self.hooks.onSelection();
          }
          let ox = 0, oy = 0;
          targets.forEach(function (q) { ox += q.x; oy += q.y; });
          ox /= targets.length; oy /= targets.length;
          const originScreen = self.camera.toScreen(ox, oy, self.state.vp);
          self.state.forceOriginX = originScreen.x;
          self.state.forceOriginY = originScreen.y;
          self.drag = { mode: 'force', targets: targets, ox: ox, oy: oy,
                        n: 0, dx: 0, dy: 0 };
          self.updateForcePreview(p.x, p.y);
          break;
        }
        case 'drop':
          self.spawnAt(w.x, w.y);
          self.drag = { mode: 'drop' };
          self.dropTimer = 0; self.dropDist = 0;
          break;
        case 'heat': case 'cold':
          // Remember the sign now: switching to another tool mid-drag must not
          // silently turn a heat ray into a cold ray.
          self.drag = { mode: 'ray', delta: self.active === 'heat' ? 1 : -1 };
          break;
      }
    });

    window.addEventListener('mousemove', function (ev) {
      const p = self.localPos(ev);
      const st = self.state;
      const inside = p.x >= 0 && p.y >= 0 && p.x <= st.vp.w && p.y <= st.vp.h;
      const dx = p.x - st.mouse.x, dy = p.y - st.mouse.y;
      st.mouse.x = p.x; st.mouse.y = p.y; st.mouse.inside = inside;
      if (self.hooks.onHover && inside) self.hooks.onHover(p.x, p.y);
      if (!self.drag) return;
      if (self.drag.mode === 'pan') {
        self.camera.panScreen(dx, dy);
      } else if (self.drag.mode === 'select') {
        st.selectionBox.x2 = p.x; st.selectionBox.y2 = p.y;
      } else if (self.drag.mode === 'move') {
        const w = self.camera.toWorld(p.x, p.y, st.vp);
        self.drag.offs.forEach(function (o) {
          o.q.x = w.x + o.dx; o.q.y = w.y + o.dy;
          o.q.vx = 0; o.q.vy = 0;
        });
      } else if (self.drag.mode === 'force') {
        self.updateForcePreview(p.x, p.y);
      } else if (self.drag.mode === 'drop') {
        // Spawn by distance, not by mouse-event count: a fast flick should lay a
        // trail and a high-polling mouse should not spray extra atoms.
        self.dropDist += Math.hypot(dx, dy);
        if (self.dropDist >= 22) {
          self.dropDist -= 22;
          const w = self.camera.toWorld(p.x, p.y, st.vp);
          self.spawnAt(w.x, w.y);
        }
      }
    });

    window.addEventListener('mouseup', function () {
      const st = self.state;
      st.mouse.down = false;
      if (self.drag && self.drag.mode === 'select' && st.selectionBox.active) {
        self.finishSelection();
      }
      if (self.drag && self.drag.mode === 'force') self.applyForceDrag();
      if (self.drag && self.drag.mode === 'move') self.releaseHeld();
      st.selectionBox.active = false;
      st.forcePreview = null;
      self.drag = null;
    });

    c.addEventListener('mouseleave', function () {
      self.state.mouse.inside = false;
      if (self.hooks.onLeave) self.hooks.onLeave();
    });
    c.addEventListener('mouseenter', function () { self.state.mouse.inside = true; });

    c.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      const st = self.state;
      // Line-mode wheels (Firefox) report ~3, pixel wheels ~100. Normalise so
      // zoom and brush steps feel the same on every device.
      let dy = ev.deltaY;
      if (ev.deltaMode === 1) dy *= 16;
      else if (ev.deltaMode === 2) dy *= st.vp.h;
      // Hold a key and turn the wheel to tune the brush instead of zooming.
      if (ev.altKey) {
        const step = Math.sign(dy) * (ev.shiftKey ? 50 : 5);
        if (ev.shiftKey) {
          st.brushPower = clamp(st.brushPower - step * 10, 50, 2000);
        } else {
          st.brushRadius = clamp(st.brushRadius - step, 10, 220);
        }
        if (self.hooks.onBrushChange) self.hooks.onBrushChange();
        return;
      }
      const p = self.localPos(ev);
      const factor = Math.pow(0.9985, dy);
      self.camera.zoomAt(p.x, p.y, factor, st.vp);
      if (self.hooks.onZoom) self.hooks.onZoom();
    }, { passive: false });

    window.addEventListener('keydown', function (ev) {
      const t = ev.target;
      const tag = (t && t.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      const interactive = typing || !!(t && (t.tagName === 'BUTTON' ||
                                             t.tagName === 'A' || t.isContentEditable));
      if (self.matchesKey(ev, 'pan') && !interactive) {
        self.space = true; ev.preventDefault();
      }
      // Escape should still clear the canvas/selection even if a button has
      // focus, so UI modal handlers can use it too.
      if (ev.key === 'Escape') {
        self.world.selectAll(false); self.state.selectionBox.active = false;
        self.state.forcePreview = null; self.releaseHeld(); self.drag = null;
        self.space = false;
        if (self.hooks.onTrack && self.state.tracked) self.hooks.onTrack(null);
        return;
      }
      // Number keys are the force multiplier even when the Force button still
      // has focus after a click. They must still be ignored while typing.
      const forceDigit = self.active === 'force' && !typing && /^[1-9]$/.test(ev.key);
      if (interactive && !forceDigit) return;
      const k = (ev.key || '').toLowerCase();
      if (ev.ctrlKey || ev.metaKey) {
        if (k === 'c') { self.copy(); ev.preventDefault(); }
        else if (k === 'v') { self.paste(); ev.preventDefault(); }
        else if (k === 'a') { self.world.selectAll(true); ev.preventDefault(); }
        // Let every other Ctrl/Cmd combination reach the browser untouched.
        return;
      }
      if (ev.altKey) return; // Alt is reserved for wheel brush adjustments.
      if (ev.key === 'Delete' || ev.key === 'Backspace') { self.deleteSelected(); ev.preventDefault(); return; }
      // With the force tool active, 1-9 choose how hard the next push will be.
      // The number keys stay free for every other tool and for text fields.
      if (forceDigit) {
        self.setForceMultiplier(Number(ev.key)); ev.preventDefault(); return;
      }
      const tools = ['select','move','force','drop','heat','cold'];
      for (let i = 0; i < tools.length; i++) {
        if (self.matchesKey(ev, tools[i])) { self.setTool(tools[i]); return; }
      }
      if (self.matchesKey(ev, 'track')) {
        const target = self.state.hovered || self.world.selected()[0] || null;
        // Match the button and the `track` command: pressing the key again on
        // the same target must turn tracking off.
        const next = self.state.tracked && target === self.state.tracked ? null : target;
        if (self.hooks.onTrack) self.hooks.onTrack(next);
        return;
      }
      const zx = self.state.mouse.inside ? self.state.mouse.x : self.state.vp.w / 2;
      const zy = self.state.mouse.inside ? self.state.mouse.y : self.state.vp.h / 2;
      if (self.matchesKey(ev, 'zoomIn')) { self.camera.zoomAt(zx, zy, 1.3, self.state.vp); if (self.hooks.onZoom) self.hooks.onZoom(); }
      if (self.matchesKey(ev, 'zoomOut')) { self.camera.zoomAt(zx, zy, 1/1.3, self.state.vp); if (self.hooks.onZoom) self.hooks.onZoom(); }
    });
    // Use the SAME remappable binding for keyup. Rebinding pan to "p" used to
    // leave `space` stuck true, so every later click panned the camera.
    window.addEventListener('keyup', function (ev) { if (self.matchesKey(ev, 'pan')) self.space = false; });
    // Alt-tabbing with a held key or drag used to leave the canvas stuck.
    window.addEventListener('blur', function () {
      self.space = false; self.state.mouse.down = false;
      self.releaseHeld(); self.drag = null; self.dropDist = 0;
      self.state.selectionBox.active = false; self.state.forcePreview = null;
    });
  };

  // Force arrow: magnitude comes from screen-drag distance so it feels the
  // same at every zoom level; direction comes from the live target centroid to
  // the cursor. Recomputing the centroid each move keeps the arrow attached to
  // the atoms being pushed instead of drifting away while the scene runs.
  ToolManager.prototype.updateForcePreview = function (sx, sy) {
    const d = this.drag;
    if (!d || d.mode !== 'force') return;
    const self = this;
    d.targets = d.targets.filter(function (p) { return self.world.particles.indexOf(p) >= 0; });
    if (!d.targets.length) { this.drag = null; this.state.forcePreview = null; return; }
    let ox = 0, oy = 0;
    d.targets.forEach(function (q) { ox += q.x; oy += q.y; });
    ox /= d.targets.length; oy /= d.targets.length;
    const o = this.camera.toScreen(ox, oy, this.state.vp);
    const cur = this.camera.toWorld(sx, sy, this.state.vp);
    const pxDist = Math.hypot(sx - o.x, sy - o.y);
    const st = this.state.settings || {};
    const strength = clamp(st.forceStrength == null ? 1 : st.forceStrength, 0.1, 5);
    const mult = clamp(Math.round(st.forceMultiplier || 1), 1, 9);
    const newtons = clamp(Math.round(pxDist * 1.5 * strength * mult), 0, 600 * mult);
    d.ox = ox; d.oy = oy;
    d.dx = cur.x - ox; d.dy = cur.y - oy;
    d.n = newtons; d.multiplier = mult;
    this.state.forceOriginX = o.x; this.state.forceOriginY = o.y;
    // Show the largest real Δv for a group: each atom receives the same impulse
    // but lighter atoms genuinely move faster than the average.
    let dv = 0;
    d.targets.forEach(function (q) {
      dv = Math.max(dv, newtons * Engine.FORCE_GAIN / Math.max(0.5, q.mass));
    });
    this.state.forcePreview = {
      ox: o.x, oy: o.y, tx: sx, ty: sy,
      newtons: newtons, dv: dv, count: d.targets.length, multiplier: mult
    };
  };

  ToolManager.prototype.applyForceDrag = function () {
    const d = this.drag;
    if (!d || d.mode !== 'force' || !d.n) return;
    const pushed = this.world.applyForce(d.targets, d.dx, d.dy, d.n);
    if (this.hooks.onToast) {
      this.hooks.onToast('force: ' + d.n + ' N ×' + (d.multiplier || 1) + ' → ' + pushed +
        ' atom' + (pushed === 1 ? '' : 's'));
    }
    if (this.hooks.onSelection) this.hooks.onSelection();
  };

  ToolManager.prototype.pick = function (sx, sy) {
    const st = this.state, cam = this.camera;
    let best = null, bestD = Infinity;
    for (let i = 0; i < this.world.particles.length; i++) {
      const p = this.world.particles[i];
      const s = cam.toScreen(p.x, p.y, st.vp);
      const d = Math.hypot(s.x - sx, s.y - sy);
      const r = Math.max(7, p.radius * cam.zoom);
      if (d < r && d < bestD) { best = p; bestD = d; }
    }
    return best;
  };

  ToolManager.prototype.finishSelection = function () {
    const b = this.state.selectionBox;
    const vp = this.state.vp, cam = this.camera;
    const a = cam.toWorld(Math.min(b.x1, b.x2), Math.min(b.y1, b.y2), vp);
    const z = cam.toWorld(Math.max(b.x1, b.x2), Math.max(b.y1, b.y2), vp);
    const shift = this.drag && this.drag.shift;
    // A click is not a zero-area box: select the atom under it as the help says.
    if (Math.abs(b.x2 - b.x1) < 3 && Math.abs(b.y2 - b.y1) < 3) {
      const hit = this.pick(b.x1, b.y1);
      if (!shift) this.world.selectAll(false);
      if (hit) hit.selected = true;
      if (this.hooks.onSelection) this.hooks.onSelection();
      return;
    }
    if (!shift) this.world.selectAll(false);
    this.world.particles.forEach(function (p) {
      if (p.x >= a.x && p.x <= z.x && p.y >= a.y && p.y <= z.y) p.selected = true;
    });
    if (this.hooks.onSelection) this.hooks.onSelection();
  };

  ToolManager.prototype.spawnAt = function (wx, wy) {
    const s = this.state.spawn;
    const opts = { z: s.z, count: s.count, x: wx, y: wy, temp: s.temp,
                   arrange: s.arrange, radius: this.state.brushRadius };
    const made = s.species
      ? this.world.spawnSpecies(s.species, opts)
      : (s.formula ? this.world.spawnMolecule(s.formula, opts) : this.world.spawn(opts));
    this.lastSpawn = made;
    if (!made.length && this.hooks.onToast) {
      // A tiny brush, a full particle cap and inert metals all produce zero
      // atoms. Don't blame one cause when any of them could be responsible.
      this.hooks.onToast('no atoms spawned · brush too small, cap reached, or inert metal');
    }
    if (this.hooks.onSpawn) this.hooks.onSpawn(made);
    return made;
  };

  ToolManager.prototype.update = function (dt) {
    if (this.drag && this.drag.mode === 'ray') {
      const st = this.state;
      const w = this.camera.toWorld(st.mouse.x, st.mouse.y, st.vp);
      const delta = (this.drag.delta || 1) * st.brushPower;
      this.world.applyRay(w.x, w.y, st.brushRadius, delta, dt);
    }
  };

  ToolManager.prototype.copy = function () {
    const sel = this.world.selected();
    this.clipboard = this.world.serializeParticles(sel);
    this.pasteOffset = 0;
    if (this.hooks.onToast) {
      this.hooks.onToast('copied ' + sel.length + ' atom' + (sel.length === 1 ? '' : 's') +
                        ' · ' + this.clipboard.bonds.length + ' bond(s)');
    }
  };

  ToolManager.prototype.paste = function () {
    if (!this.clipboard || !this.clipboard.atoms || !this.clipboard.atoms.length) {
      if (this.hooks.onToast) this.hooks.onToast('nothing to paste');
      return;
    }
    this.pasteOffset++;
    const off = 18 * this.pasteOffset;
    const self = this;
    this.world.selectAll(false);
    const made = this.world.append(this.clipboard, off, off);
    made.forEach(function (p) { p.selected = true; });
    if (this.hooks.onSelection) this.hooks.onSelection();
    if (this.hooks.onToast) {
      this.hooks.onToast('pasted ' + made.length + ' atom(s) · ' + this.clipboard.bonds.length + ' bond(s)');
    }
  };

  ToolManager.prototype.deleteSelected = function () {
    const world = this.world;
    const sel = world.selected();
    sel.forEach(function (p) { world.remove(p); });
    if (this.hooks.onSelection) this.hooks.onSelection();
    if (this.hooks.onToast && sel.length) this.hooks.onToast('deleted ' + sel.length + ' atom(s)');
  };

  window.ChemTools = { ToolManager: ToolManager };
})();
