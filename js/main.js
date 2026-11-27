/* main.js — bootstrap and game loop */
(function () {
  'use strict';
  const Engine = window.ChemEngine;

  const world = new Engine.World();
  const camera = new Engine.Camera();
  const canvas = document.getElementById('canvas');

  const state = {
    vp: { w: 1, h: 1 },
    tool: 'select',
    brushRadius: 60,
    brushPower: 400,
    mouse: { x: 0, y: 0, inside: false, down: false },
    selectionBox: { active: false, x1: 0, y1: 0, x2: 0, y2: 0 },
    spawn: { z: 26, formula: null, species: null, state: 'auto', temp: 293, count: 40, arrange: 'cluster' },
    mediumType: 'air', mediumTemp: 293,
    hovered: null, hoverGroup: null, hoverCompound: null,
    settings: { theme: 'green', units: 'K', ripples: true, grid: true, glow: true, forceStrength: 1,
                forceMultiplier: 1, nuclearEnabled: true, radiation: true, isotopeLabels: true,
                thirdBody: true, autoPause: false, timeScale: 1,
                keys: { select:'v', move:'m', force:'f', drop:'d', heat:'h', cold:'c',
                        track:'t', zoomIn:'+', zoomOut:'-', pan:'Space' } },
    forcePreview: null,
    timeScale: 1, elapsed: 0, tracked: null,
    paused: false
  };

  const renderer = new window.ChemRenderer.Renderer(canvas, world, camera, state);
  state.vp = renderer.vp;

  const tools = new window.ChemTools.ToolManager(canvas, world, camera, state, {});
  const ui = new window.ChemUI.UI(world, camera, tools, renderer, state);

  function resize() {
    renderer.resize();
    state.vp = renderer.vp;
  }
  window.addEventListener('resize', resize);

  // A small starter scene so there is something to play with immediately.
  world.spawn({ z: 26, count: 44, x: -230, y: 10, temp: 293, arrange: 'cluster' });
  world.spawn({ z: 29, count: 20, x: -230, y: 120, temp: 293, arrange: 'cluster' });
  world.spawn({ z: 8,  count: 36, x: 210, y: -40, temp: 90,  arrange: 'cloud' });
  world.spawn({ z: 1,  count: 24, x: 210, y: 90,  temp: 70,  arrange: 'cloud' });

  let last = performance.now();
  let fps = 60, fpsAcc = 0, fpsCount = 0, uiAcc = 0;

  function frame(now) {
    const rawDt = Math.max(0, (now - last) / 1000);
    const dt = Math.min(rawDt, 0.05);
    last = now;
    // FPS is a measurement of real frames; using the physics-clamped dt made a
    // slow 5 fps scene report a misleading 20 fps.
    fpsAcc += rawDt; fpsCount++;
    if (fpsAcc >= 0.5) { fps = fpsCount / fpsAcc; fpsAcc = 0; fpsCount = 0; }

    if (!state.paused) {
      tools.update(dt);
      // Chemistry and the clock scale with the preset; literal trajectories
      // (atom velocities and positions) always run in real time.
      const chemDt = dt * state.timeScale;
      world.step(dt, chemDt);
      state.elapsed += chemDt;
    }
    // Camera tracking keeps the followed atom or group centred.
    if (state.tracked && world.particles.indexOf(state.tracked) >= 0) {
      // Follow the whole bonded group, not just one atom, so compounds stay framed.
      const group = world.moleculeOf(state.tracked);
      let cx = 0, cy = 0;
      group.forEach(function (q) { cx += q.x; cy += q.y; });
      camera.x = cx / group.length;
      camera.y = cy / group.length;
    } else if (state.tracked) {
      state.tracked = null;
      const btn = document.getElementById('btn-track');
      if (btn) btn.classList.remove('active');
    }
    renderer.render();
    renderer.updateScaleBar(document.getElementById('scalebar-line'), document.getElementById('scalebar-label'));
    ui.refreshHover(); // live temperature / charge / stability while hovering
    ui.autoTick(rawDt); // debounced scene autosave without touching physics time

    uiAcc += dt;
    if (uiAcc > 0.25) {
      uiAcc = 0;
      ui.updateStatus(fps);
      ui.refreshInspector(false);
    }
    requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.settings.autoPause && !state.paused) ui.togglePause();
  });
  requestAnimationFrame(frame);

  // expose for debugging from the console
  window.ChemApp = { world: world, camera: camera, tools: tools, ui: ui, renderer: renderer, state: state };
})();
