/* renderer.js — multi-scale rendering (atomic / matter / macro) with cross-fade */
(function () {
  'use strict';
  const E = window.ChemElements;
  const clamp = window.ChemEngine.clamp;

  function hexRgb(hex) {
    if (hex[0] === 'r') {
      const m = hex.match(/[\d.]+/g);
      return m ? [+m[0], +m[1], +m[2]] : [255, 255, 255];
    }
    hex = hex.replace('#', '');
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    const v = parseInt(hex, 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function hexAlpha(hex, a) {
    const c = hexRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }
  function mix(a, b, t) {
    const A = hexRgb(a), B = hexRgb(b);
    return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * t) + ',' +
                    Math.round(A[1] + (B[1] - A[1]) * t) + ',' +
                    Math.round(A[2] + (B[2] - A[2]) * t) + ')';
  }
  function tempColor(base, temp) {
    let c = base;
    if (temp < 250) c = mix(c, '#2f6fd0', clamp((250 - temp) / 220, 0, 0.8));
    if (temp > 600) {
      c = mix(c, '#ff4a1a', clamp((temp - 600) / 1500, 0, 0.85));
      if (temp > 2600) c = mix(c, '#fff4d0', clamp((temp - 2600) / 3000, 0, 0.8));
    }
    return c;
  }
  function fmtT(k, state) {
    return E.formatTemp(k, (state.settings && state.settings.units) || 'K');
  }
  function glowOn(state) { return !state.settings || state.settings.glow !== false; }

  // Full ions get a numeric badge at every zoom. Fractional charges stay as
  // small delta labels only when the view is zoomed in or the atom is active,
  // so a dense scene does not turn into a wall of symbols.
  const RADIATION_COLOR = {
    alpha:'#ffb15c', 'beta-':'#69b8ff', 'beta+':'#ff7ac6',
    gamma:'#f4edb8', ec:'#bba8ff'
  };
  // Isotope badges are deliberately quiet: only an explicitly spawned isotope
  // carries one, and it is shown at high zoom or when the atom is active.
  function isotopeGlyph(p, show) {
    if (!show || !p.isotopeExplicit) return '';
    return E.isotopeLabel(p.z, p.massNumber, p.isomer);
  }
  function chargeGlyph(q, showPartial) {
    const a = Math.abs(q);
    if (a <= 0.05) return '';
    if (a >= 0.95) {
      const n = Math.round(q);
      if (n > 0) return n === 1 ? '+' : n + '+';
      return n === -1 ? '−' : Math.abs(n) + '−';
    }
    return showPartial ? (q > 0 ? 'δ+' : 'δ−') : '';
  }

  function Renderer(canvas, world, camera, state) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.world = world;
    this.camera = camera;
    this.state = state;
    this.vp = { w: 1, h: 1, dpr: 1 };
    this._scaleText = '';
    this.resize();
  }

  Renderer.prototype.resize = function () {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.vp = { w: rect.width, h: rect.height, dpr: dpr };
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  Renderer.prototype.render = function () {
    const ctx = this.ctx, vp = this.vp, cam = this.camera;
    // Screen-space ripple grouping: identical reactions within a generous
    // on-screen radius collapse into one ×N marker, even at moderate zoom.
    this.world.rippleRadius = clamp(170 / cam.zoom, 14, 9000);
    ctx.clearRect(0, 0, vp.w, vp.h);
    this.drawMedium();
    this.drawGrid();

    const z = cam.zoom;
    const aAtomic = clamp((z - 4) / 2.5, 0, 1);
    const aMacro = clamp((0.28 - z) / 0.16, 0, 1);
    const aMatter = 1 - Math.max(aAtomic, aMacro);

    if (aMacro > 0) { ctx.save(); ctx.globalAlpha = aMacro; this.drawMacro(); ctx.restore(); }
    if (aMatter > 0) { ctx.save(); ctx.globalAlpha = aMatter; this.drawMatter(); ctx.restore(); }
    if (aAtomic > 0) { ctx.save(); ctx.globalAlpha = aAtomic; this.drawAtomic(); ctx.restore(); }

    this.drawRadiation();
    this.drawEvents();
    this.drawOverlays();
  };

  /* ---------- faint background medium particles ---------- */
  Renderer.prototype.drawMedium = function () {
    const world = this.world, vp = this.vp, cam = this.camera, ctx = this.ctx;
    const info = world.mediumInfo();
    if (!info || !info.alpha || !world.mediumParticles.length) return;
    ctx.save();
    const base = ctx.globalAlpha;
    world.mediumParticles.forEach(function (m) {
      const s = cam.toScreen(m.x, m.y, vp);
      if (s.x < -20 || s.x > vp.w + 20 || s.y < -20 || s.y > vp.h + 20) return;
      const e = E.byZ.get(m.z);
      if (!e) return;
      const r = Math.max(0.8, m.radius * cam.zoom);
      const col = tempColor(e.color, m.temp);
      ctx.globalAlpha = base * info.alpha * (m.flash > 0.02 ? 1.8 : 1);
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = base;
    ctx.restore();
  };

  /* ---------- background grid + bounds ---------- */
  Renderer.prototype.drawGrid = function () {
    const ctx = this.ctx, vp = this.vp, cam = this.camera;
    if (!this.state.settings || this.state.settings.grid !== false) {
      let step = 50;
      while (step * cam.zoom < 28) step *= 5;
      while (step * cam.zoom > 140) step /= 5;
      const topLeft = cam.toWorld(0, 0, vp);
      const botRight = cam.toWorld(vp.w, vp.h, vp);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(70,120,96,0.10)';
      ctx.beginPath();
      for (let x = Math.floor(topLeft.x / step) * step; x < botRight.x; x += step) {
        const s = cam.toScreen(x, 0, vp);
        ctx.moveTo(s.x, 0); ctx.lineTo(s.x, vp.h);
      }
      for (let y = Math.floor(topLeft.y / step) * step; y < botRight.y; y += step) {
        const s = cam.toScreen(0, y, vp);
        ctx.moveTo(0, s.y); ctx.lineTo(vp.w, s.y);
      }
      ctx.stroke();
    }

    if (this.world.walls) {
      const b = this.world.bounds;
      const p1 = cam.toScreen(b.minX, b.minY, vp), p2 = cam.toScreen(b.maxX, b.maxY, vp);
      ctx.strokeStyle = 'rgba(92,255,157,0.28)';
      ctx.setLineDash([6, 5]);
      ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
      ctx.setLineDash([]);
    }
  };

  Renderer.prototype.visible = function (p) {
    const s = this.camera.toScreen(p.x, p.y, this.vp);
    const m = 120;
    return s.x > -m && s.x < this.vp.w + m && s.y > -m && s.y < this.vp.h + m;
  };

  /* ---------- MATTER LEVEL ---------- */
  Renderer.prototype.drawMatter = function () {
    const ctx = this.ctx, vp = this.vp, cam = this.camera, ps = this.world.particles;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    this.drawBonds(0.55);
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (!this.visible(p)) continue;
      const s = cam.toScreen(p.x, p.y, vp);
      const r = Math.max(1.1, p.radius * cam.zoom);
      const col = tempColor(E.byZ.get(p.z).color, p.temp);
      if (r < 2.2) {
        ctx.fillStyle = col;
        ctx.fillRect(s.x - r, s.y - r, r * 2, r * 2);
      } else {
        if (p.temp > 900 && glowOn(this.state)) {
          ctx.shadowColor = col; ctx.shadowBlur = Math.min(18, r * 1.4);
        }
        ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fillStyle = col; ctx.fill();
        ctx.shadowBlur = 0;
        ctx.lineWidth = 1;
        ctx.strokeStyle = p.phase === 'solid' ? 'rgba(255,255,255,0.35)' :
                          p.phase === 'liquid' ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)';
        ctx.stroke();
        if (r > 11) {
          ctx.fillStyle = 'rgba(0,0,0,0.75)';
          ctx.font = 'bold ' + Math.min(11, r * 0.85) + 'px monospace';
          ctx.fillText(E.byZ.get(p.z).symbol, s.x, s.y + 0.5);
        }
        const qLabel = chargeGlyph(p.charge, p === this.state.hovered || p.selected);
        if (qLabel) {
          ctx.fillStyle = p.charge > 0 ? '#ff9d5c' : '#69b8ff';
          ctx.font = 'bold 10px monospace';
          ctx.fillText(qLabel, s.x + r * 0.8, s.y - r * 0.8);
        }
      }
      const isoLabel = isotopeGlyph(p,
        (!this.state.settings || this.state.settings.isotopeLabels !== false) &&
        (p === this.state.hovered || p.selected || cam.zoom >= 3));
      if (isoLabel) {
        ctx.fillStyle = 'rgba(183,215,198,0.95)';
        ctx.font = 'bold 9px monospace';
        ctx.fillText(isoLabel, s.x - r - 12, s.y - r - 6);
      }
      if (p.selected) {
        ctx.strokeStyle = '#5cff9d'; ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(s.x, s.y, r + 4, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (p.flash > 0.02) {
        ctx.strokeStyle = 'rgba(255,220,120,' + (p.flash * 0.8) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(s.x, s.y, r + p.flash * 16, 0, Math.PI * 2); ctx.stroke();
      }
      if (this.state.hoverGroup && this.state.hoverGroup.has(p.id) && p !== this.state.hovered) {
        ctx.strokeStyle = 'rgba(255,200,87,0.45)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(s.x, s.y, r + 4, 0, Math.PI * 2); ctx.stroke();
      }
      if (p === this.state.hovered) {
        ctx.strokeStyle = '#ffc857'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(s.x, s.y, r + 8, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#ffc857'; ctx.font = '10px monospace';
        ctx.fillText(E.byZ.get(p.z).symbol, s.x, s.y - r - 14);
      }
    }
  };

  /* ---------- ATOMIC LEVEL ---------- */
  Renderer.prototype.drawAtomic = function () {
    const ctx = this.ctx, vp = this.vp, cam = this.camera, world = this.world;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const t = world.time;
    this.drawBonds(0.9);
    for (let i = 0; i < world.particles.length; i++) {
      const p = world.particles[i];
      if (!this.visible(p)) continue;
      const e = E.byZ.get(p.z);
      const s = cam.toScreen(p.x, p.y, vp);
      const nr = clamp(p.radius * cam.zoom * 0.40, 7, 34);
      const shells = E.shells(p.z);

      // electron shells
      for (let n = 0; n < shells.length; n++) {
        const orbit = nr + 12 + n * 15;
        if (orbit > Math.max(vp.w, vp.h)) break;
        ctx.strokeStyle = 'rgba(69,214,255,0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(s.x, s.y, orbit, 0, Math.PI * 2); ctx.stroke();
        const electrons = Math.min(shells[n], 18);
        const speed = 1.6 / Math.pow(n + 1, 0.8);
        for (let k = 0; k < electrons; k++) {
          const a = t * speed + (k / electrons) * Math.PI * 2 + n * 0.7;
          const ex = s.x + Math.cos(a) * orbit, ey = s.y + Math.sin(a) * orbit;
          ctx.fillStyle = '#9fe9ff';
          if (glowOn(this.state)) { ctx.shadowColor = '#45d6ff'; ctx.shadowBlur = 6; }
          ctx.beginPath(); ctx.arc(ex, ey, 2, 0, Math.PI * 2); ctx.fill();
          ctx.shadowBlur = 0;
        }
      }

      // nucleus
      const col = tempColor(e.color, p.temp);
      if (glowOn(this.state)) { ctx.shadowColor = col; ctx.shadowBlur = 12; }
      ctx.beginPath(); ctx.arc(s.x, s.y, nr, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.stroke();
      if (nr > 12) {
        ctx.fillStyle = '#08110d';
        ctx.font = 'bold ' + Math.min(15, nr * 0.95) + 'px monospace';
        ctx.fillText(e.symbol, s.x, s.y + 0.5);
      }
      const qLabel = chargeGlyph(p.charge, true);
      if (qLabel) {
        ctx.fillStyle = p.charge > 0 ? '#ff9d5c' : '#69b8ff';
        ctx.font = 'bold 13px monospace';
        ctx.fillText(qLabel, s.x + nr * 0.85, s.y - nr * 0.85);
      }
      const isoLabel = isotopeGlyph(p,
        (!this.state.settings || this.state.settings.isotopeLabels !== false) &&
        (p === this.state.hovered || p.selected || cam.zoom >= 9));
      if (isoLabel) {
        ctx.fillStyle = 'rgba(183,215,198,0.95)';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(isoLabel, s.x - nr - 14, s.y - nr - 8);
      }
      // nucleon dots (capped for readability)
      const dots = Math.min(p.z, 16);
      for (let k = 0; k < dots; k++) {
        const a = (k / dots) * Math.PI * 2 + p.spin;
        const rr = nr * 0.62;
        ctx.fillStyle = k % 2 ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.30)';
        ctx.beginPath(); ctx.arc(s.x + Math.cos(a) * rr, s.y + Math.sin(a) * rr, 1.4, 0, Math.PI * 2); ctx.fill();
      }

      if (p.selected) {
        ctx.strokeStyle = '#5cff9d'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(s.x, s.y, nr + 6, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      if (this.state.hoverGroup && this.state.hoverGroup.has(p.id) && p !== this.state.hovered) {
        ctx.strokeStyle = 'rgba(255,200,87,0.45)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(s.x, s.y, nr + 5, 0, Math.PI * 2); ctx.stroke();
      }
      if (p === this.state.hovered) {
        ctx.strokeStyle = '#ffc857'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(s.x, s.y, nr + 8, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(255,226,150,0.95)';
        ctx.font = 'bold 10px monospace';
        ctx.fillText((isoLabel ? isoLabel + ' ' : '') + e.name + ' [' + e.z + ']',
                     s.x, s.y + nr + 18);
        ctx.fillStyle = 'rgba(99,130,116,0.95)';
        ctx.fillText(p.phase.toUpperCase() + ' · ' + fmtT(p.temp, this.state), s.x, s.y + nr + 31);
      }
    }
  };

  /* ---------- MACRO LEVEL ---------- */
  Renderer.prototype.drawMacro = function () {
    const ctx = this.ctx, vp = this.vp, cam = this.camera, ps = this.world.particles, self = this;
    const cellWorld = Math.max(30, 78 / cam.zoom);
    const baseAlpha = ctx.globalAlpha;
    const groups = new Map();
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const key = Math.floor(p.x / cellWorld) + ',' + Math.floor(p.y / cellWorld);
      let g = groups.get(key);
      if (!g) { g = { x: 0, y: 0, n: 0, z: p.z, counts: {}, temp: 0, phases: {solid:0,liquid:0,gas:0}, sel: 0 }; groups.set(key, g); }
      g.x += p.x; g.y += p.y; g.n++; g.temp += p.temp;
      g.counts[p.z] = (g.counts[p.z] || 0) + 1;
      g.phases[p.phase]++; if (p.selected) g.sel++;
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    groups.forEach(function (g) {
      g.x /= g.n; g.y /= g.n; g.temp /= g.n;
      let domZ = g.z, best = 0;
      for (const k in g.counts) if (g.counts[k] > best) { best = g.counts[k]; domZ = +k; }
      const e = E.byZ.get(domZ);
      let phase = 'solid';
      if (g.phases.gas > g.phases.liquid && g.phases.gas > g.phases.solid) phase = 'gas';
      else if (g.phases.liquid > g.phases.solid) phase = 'liquid';
      const s = cam.toScreen(g.x, g.y, vp);
      if (s.x < -60 || s.x > vp.w + 60 || s.y < -60 || s.y > vp.h + 60) return;
      const rad = clamp(9 + Math.sqrt(g.n) * 3.2, 11, 46);
      const col = tempColor(e.color, g.temp);
      ctx.globalAlpha = baseAlpha * (phase === 'gas' ? 0.35 : (phase === 'liquid' ? 0.62 : 0.85));
      const grad = ctx.createRadialGradient(s.x - rad * 0.3, s.y - rad * 0.3, 1, s.x, s.y, rad);
      grad.addColorStop(0, mix(col, '#ffffff', 0.25));
      grad.addColorStop(1, col);
      ctx.beginPath(); ctx.arc(s.x, s.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = grad; ctx.fill();
      ctx.globalAlpha = baseAlpha;
      ctx.strokeStyle = g.sel ? '#5cff9d' : 'rgba(188,220,203,0.35)';
      ctx.lineWidth = g.sel ? 2 : 1;
      if (g.sel) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (rad > 15) {
        ctx.fillStyle = '#0a100e';
        ctx.font = 'bold ' + Math.min(13, rad * 0.42) + 'px monospace';
        ctx.fillText(e.symbol, s.x, s.y - 2);
        ctx.fillStyle = 'rgba(188,220,203,0.9)';
        ctx.font = '9px monospace';
        ctx.fillText(fmtT(g.temp, self.state), s.x, s.y + 10);
      }
    });
    // global scale annotation when very far out
    if (cam.zoom < 0.12) {
      ctx.fillStyle = 'rgba(99,130,116,0.55)';
      ctx.font = '11px monospace';
      ctx.textAlign = 'left';
      ctx.fillText('MACROSCOPIC VIEW :: ' + ps.length + ' atoms aggregated into bulk matter', 14, 24);
      ctx.textAlign = 'center';
    }
  };

  /* ---------- bonds + reaction flashes ---------- */
  Renderer.prototype.drawBonds = function (alpha) {
    const ctx = this.ctx, vp = this.vp, cam = this.camera, ps = this.world.particles;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.lineWidth = 2;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      for (let b = 0; b < p.bonds.length; b++) {
        const q = p.bonds[b];
        if (!q || q.id <= p.id) continue;
        const s1 = cam.toScreen(p.x, p.y, vp), s2 = cam.toScreen(q.x, q.y, vp);
        if ((s1.x < -40 && s2.x < -40) || (s1.x > vp.w + 40 && s2.x > vp.w + 40) ||
            (s1.y < -40 && s2.y < -40) || (s1.y > vp.h + 40 && s2.y > vp.h + 40)) continue;
        const meta = p.bondMeta[q.id];
        const order = meta && meta.order ? meta.order : 1;
        ctx.strokeStyle = E.bondColor(meta ? meta.type : 'covalent');
        if (glowOn(this.state)) { ctx.shadowColor = ctx.strokeStyle; ctx.shadowBlur = 5; }
        const dx = s2.x - s1.x, dy = s2.y - s1.y;
        const len = Math.max(1, Math.hypot(dx, dy));
        const ox = -dy / len * 2.2, oy = dx / len * 2.2;
        for (let o = 0; o < order; o++) {
          const shift = (o - (order - 1) / 2);
          ctx.beginPath();
          ctx.moveTo(s1.x + ox * shift, s1.y + oy * shift);
          ctx.lineTo(s2.x + ox * shift, s2.y + oy * shift);
          ctx.stroke();
        }
        ctx.shadowBlur = 0;
      }
    }
    ctx.restore();
  };

  /* ---------- nuclear tracers (visual only, never saved) ---------- */
  Renderer.prototype.drawRadiation = function () {
    if (this.state.settings && this.state.settings.radiation === false) return;
    const list = this.world.radiation;
    if (!list || !list.length) return;
    const ctx = this.ctx, vp = this.vp, cam = this.camera;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const s = cam.toScreen(r.x, r.y, vp);
      if (s.x < -60 || s.x > vp.w + 60 || s.y < -60 || s.y > vp.h + 60) continue;
      const a = clamp(1 - r.t / r.life, 0, 1);
      const col = RADIATION_COLOR[r.type] || '#ffffff';
      const o = cam.toScreen(r.ox == null ? r.x - r.vx * r.t : r.ox,
                             r.oy == null ? r.y - r.vy * r.t : r.oy, vp);
      const zoom = clamp(cam.zoom, 0.4, 4);
      // Expanding ring at the decay point makes even a single emission readable.
      ctx.globalAlpha = a * 0.5;
      ctx.strokeStyle = col; ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(o.x, o.y, 4 + (1 - a) * 16 * Math.min(2, zoom), 0, Math.PI * 2);
      ctx.stroke();
      // Short bright tail from the decay point, capped so gamma cannot draw a
      // screen-wide line at high time scale.
      const od = Math.hypot(s.x - o.x, s.y - o.y) || 1;
      const ux = (s.x - o.x) / od, uy = (s.y - o.y) / od;
      const tail = Math.min(60, od);
      ctx.globalAlpha = a * 0.8;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(s.x - ux * tail, s.y - uy * tail);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
      // Fading ghost glyphs along the direction of travel.
      const speed = Math.hypot(r.vx, r.vy) || 1;
      const trail = Math.min(42, speed * zoom * Math.min(0.35, r.life * 0.25));
      for (let g = 3; g >= 1; g--) {
        ctx.globalAlpha = a * (0.5 - g * 0.09);
        ctx.fillStyle = col;
        ctx.font = 'bold ' + Math.max(9, 12 - g) + 'px monospace';
        ctx.fillText(r.label, s.x - (r.vx / speed) * trail * (g / 3),
                             s.y - (r.vy / speed) * trail * (g / 3));
      }
      ctx.globalAlpha = a;
      if (glowOn(this.state)) { ctx.shadowColor = col; ctx.shadowBlur = 10; }
      ctx.fillStyle = col;
      ctx.font = 'bold 13px monospace';
      ctx.fillText(r.label, s.x, s.y);
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  };

  Renderer.prototype.drawEvents = function () {
    if (this.state.settings && this.state.settings.ripples === false) return;
    const ctx = this.ctx, vp = this.vp, cam = this.camera, events = this.world.events;
    if (!events.length) return;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    events.forEach(function (e) {
      const s = cam.toScreen(e.x, e.y, vp);
      const a = clamp(1 - e.t / 1.8, 0, 1);
      const count = e.count || 1;
      // Small, tidy ripples. The zoom factor is capped so switching to the
      // atomic view never turns a marker into a screen-filling circle.
      const grow = count > 1 ? 1 + Math.min(0.6, Math.log2(count) * 0.1) : 1;
      const screenR = Math.max(2, (2 + e.t * 11) * Math.min(2, cam.zoom) * grow);
      ctx.strokeStyle = 'rgba(255,200,87,' + (a * 0.9) + ')';
      ctx.lineWidth = count > 1 ? 2 : 1.5;
      ctx.beginPath(); ctx.arc(s.x, s.y, screenR, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(255,226,150,' + a + ')';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(count > 1 ? e.label + ' ×' + count : e.label, s.x, s.y - screenR - 6);
    });
    ctx.restore();
  };

  /* ---------- overlays ---------- */
  Renderer.prototype.drawOverlays = function () {
    const ctx = this.ctx, vp = this.vp, cam = this.camera, st = this.state;
    const info = this.world.mediumInfo();
    if (info) {
      ctx.fillStyle = 'rgba(99,130,116,0.65)';
      ctx.font = '10px monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText('MEDIUM :: ' + info.label.toUpperCase() + ' · ' +
                   fmtT(this.world.mediumTemp, st), 14, 12);
    }
    const tool = st.tool;
    // Only the brush follows the pointer. An active selection box or force arrow
    // must stay visible even when the drag crosses over a side panel.
    if (st.mouse.inside && (tool === 'heat' || tool === 'cold' || tool === 'drop')) {
      const r = Math.max(1, st.brushRadius * cam.zoom);
      const color = tool === 'heat' ? '#ff6b4a' : tool === 'cold' ? '#5ecbff' : '#5cff9d';
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(st.mouse.x, st.mouse.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = hexAlpha(color, 0.06);
      ctx.beginPath(); ctx.arc(st.mouse.x, st.mouse.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color;
      ctx.font = '10px monospace'; ctx.textAlign = 'center';
      ctx.fillText(tool.toUpperCase() + ' · ' + Math.round(st.brushRadius) + 'u', st.mouse.x, st.mouse.y - r - 8);
    }
    if (st.selectionBox && st.selectionBox.active) {
      const b = st.selectionBox;
      const x = Math.min(b.x1, b.x2), y = Math.min(b.y1, b.y2);
      const w = Math.abs(b.x2 - b.x1), h = Math.abs(b.y2 - b.y1);
      ctx.strokeStyle = '#5cff9d'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.strokeRect(x, y, w, h); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(92,255,157,0.07)'; ctx.fillRect(x, y, w, h);
    }
    const f = st.forcePreview;
    if (f) {
      const dx = f.tx - f.ox, dy = f.ty - f.oy;
      const len = Math.hypot(dx, dy);
      ctx.save();
      if (len > 2) {
        const ux = dx / len, uy = dy / len, head = 12;
        ctx.strokeStyle = '#ffc857'; ctx.lineWidth = 2; ctx.setLineDash([7, 4]);
        ctx.beginPath(); ctx.moveTo(f.ox, f.oy); ctx.lineTo(f.tx, f.ty); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(f.tx, f.ty);
        ctx.lineTo(f.tx - ux * head - uy * head * 0.55, f.ty - uy * head + ux * head * 0.55);
        ctx.lineTo(f.tx - ux * head + uy * head * 0.55, f.ty - uy * head - ux * head * 0.55);
        ctx.closePath(); ctx.fillStyle = '#ffc857'; ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255,200,87,0.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(f.ox, f.oy, 8, 0, Math.PI * 2); ctx.stroke();
      const mx = (f.ox + f.tx) / 2, my = (f.oy + f.ty) / 2;
      ctx.font = 'bold 11px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lines = [
        f.newtons.toFixed(1) + ' N' + (f.multiplier > 1 ? ' ×' + f.multiplier : ''),
        'Δv ≤ ' + f.dv.toFixed(1) + ' u/s',
        f.count + (f.count === 1 ? ' atom' : ' atoms')
      ];
      lines.forEach(function (line, i) {
        const y = my - 24 + i * 14;
        ctx.fillStyle = 'rgba(6,10,9,0.85)';
        const w = ctx.measureText(line).width + 8;
        ctx.fillRect(mx - w / 2, y - 7, w, 13);
        ctx.fillStyle = '#ffdc87'; ctx.fillText(line, mx, y);
      });
      ctx.restore();
    }
  };

  /* ---------- scale bar ---------- */
  function niceNumber(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  function scaleLabel(worldDist) {
    // 1 world unit ≈ 0.05 nm
    const nm = worldDist * 0.05;
    if (nm < 1) return (nm * 1000).toFixed(0) + ' pm';
    if (nm < 1000) return (nm < 10 ? nm.toFixed(1) : Math.round(nm)) + ' nm';
    if (nm < 1e6) return Math.round(nm / 1000) + ' µm';
    if (nm < 1e9) return Math.round(nm / 1e6) + ' mm';
    return (nm / 1e9).toFixed(1) + ' m';
  }
  Renderer.prototype.updateScaleBar = function (el, labelEl) {
    const targetWorld = 80 / this.camera.zoom;
    const dist = niceNumber(targetWorld);
    el.style.width = Math.round(dist * this.camera.zoom) + 'px';
    const text = scaleLabel(dist);
    if (text !== this._scaleText) {
      labelEl.textContent = text;
      // Keep the top-bar readout in the same place as the scale calculation so
      // it cannot show a stale hard-coded scale if a frame is skipped.
      const stat = document.getElementById('stat-scale');
      if (stat) stat.textContent = text;
      this._scaleText = text;
    }
  };

  window.ChemRenderer = { Renderer: Renderer, tempColor: tempColor, scaleLabel: scaleLabel };
})();
