/* ui.js — panels, periodic table, spawn controls, help, command line */
(function () {
  'use strict';
  const E = window.ChemElements;
  const clamp = window.ChemEngine.clamp;
  const $ = function (id) { return document.getElementById(id); };

  // Static catalogue for the inline command completer. It duplicates the
  // command switch only at the level of names and descriptions; the switch
  // stays the single place where commands actually execute.
  const COMMAND_HELP = [
    { cmd:'help', usage:'help', insert:'help', desc:'open the quick-start guide' },
    { cmd:'spawn', usage:'spawn H2O 400 20 cloud', insert:'spawn ', desc:'spawn atoms, molecules, ions or isotopes' },
    { cmd:'spawn', usage:'spawn ^14C 8', insert:'spawn ^14C 8', desc:'radioactive carbon-14 example' },
    { cmd:'element', usage:'element U', insert:'element ', desc:'select an element from the periodic table' },
    { cmd:'compound', usage:'compound H2O', insert:'compound ', desc:'select a catalogued compound' },
    { cmd:'count', usage:'count 20', insert:'count ', desc:'set atoms placed per click' },
    { cmd:'temp', usage:'temp 800', insert:'temp ', desc:'set the spawn temperature' },
    { cmd:'heat', usage:'heat 900', insert:'heat ', desc:'heat the selection or all atoms' },
    { cmd:'cool', usage:'cool 100', insert:'cool ', desc:'cool the selection or all atoms' },
    { cmd:'state', usage:'state gas', insert:'state ', desc:'set solid, liquid or gas phase' },
    { cmd:'charge', usage:'charge -1', insert:'charge ', desc:'set charge on selected atoms' },
    { cmd:'force', usage:'force 200 1 0', insert:'force ', desc:'push atoms with a force in newtons' },
    { cmd:'select', usage:'select all', insert:'select ', desc:'select all, none, or an element symbol' },
    { cmd:'tool', usage:'tool force', insert:'tool ', desc:'select move force drop heat cold' },
    { cmd:'zoom', usage:'zoom atomic', insert:'zoom ', desc:'atomic / matter / wide view or a number' },
    { cmd:'medium', usage:'medium air', insert:'medium ', desc:'vacuum, air, water or oil environment' },
    { cmd:'mediumtemp', usage:'mediumtemp 293', insert:'mediumtemp ', desc:'set the environment temperature' },
    { cmd:'mediumclear', usage:'mediumclear', insert:'mediumclear', desc:'reset the environment to vacuum' },
    { cmd:'timescale', usage:'timescale 60', insert:'timescale ', desc:'speed up chemistry: 1 / 60 / hour / day / year' },
    { cmd:'gravity', usage:'gravity on', insert:'gravity ', desc:'toggle gravity on or off' },
    { cmd:'walls', usage:'walls on', insert:'walls ', desc:'toggle container walls' },
    { cmd:'ambient', usage:'ambient off', insert:'ambient ', desc:'toggle ambient cooling' },
    { cmd:'isotopes', usage:'isotopes on', insert:'isotopes ', desc:'turn isotope decay on or off (aliases: decay, nuclear)' },
    { cmd:'isotopes', usage:'isotopes now', insert:'isotopes now', desc:'force a visible alpha, beta or gamma decay' },
    { cmd:'track', usage:'track', insert:'track', desc:'follow the hovered or selected atom' },
    { cmd:'pause', usage:'pause', insert:'pause', desc:'pause the simulation' },
    { cmd:'resume', usage:'resume', insert:'resume', desc:'resume the simulation' },
    { cmd:'save', usage:'save', insert:'save', desc:'save the current world to a slot' },
    { cmd:'load', usage:'load', insert:'load', desc:'load a saved world' },
    { cmd:'clear', usage:'clear', insert:'clear', desc:'clear the scene' }
  ];
  const COMMAND_NAMES = new Set(COMMAND_HELP.map(function (c) { return c.cmd; })
    .concat(['molecule', 'time', 'decay', 'nuclear', 'isotope']));
  UI.COMMAND_HELP = COMMAND_HELP;

  function UI(world, camera, tools, renderer, state) {
    this.world = world; this.camera = camera; this.tools = tools;
    this.renderer = renderer; this.state = state;
    this.toastTimer = null;
    this.history = []; this.histIdx = 0;
    this.suggestions = []; this.suggestIdx = -1;
    this.lastInspectorSig = '';
    this.saves = {};
    this.autoElapsed = 0;
    this.autoSig = '';
    this.restoring = false;
    this.loadSettings();
    this.loadDiscoveries();
    this.loadQuest();
    this.loadSaves();
    this.buildPeriodicTable();
    this.buildInspector();
    this.bind();
    this.renderQuest();
    this.applySettings();
    this.renderCompoundIndex();
    this.reactionPotential = this.world.reactionPotential();
    this.updateReactionCounts();
    this.selectElement(26); // start on iron
    this.updateSpawnUI();
    this.updateAutosaveStatus();
    this.autoSig = this.sceneSignature();
  }

  /* ---------------- daily quest ---------------- */
  // One simple quest per calendar day: make a compound. Saved locally so it
  // survives closing the browser, and reset automatically the next day.
  UI.prototype.questDateKey = function () {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
           '-' + String(d.getDate()).padStart(2, '0');
  };

  UI.prototype.loadQuest = function () {
    let q = null;
    try { q = JSON.parse(localStorage.getItem('chemsim-daily-quest') || 'null'); } catch (err) { q = null; }
    const today = this.questDateKey();
    this.quest = q && q.date === today && q.done
      ? { date: today, done: true }
      : { date: today, done: false };
    this.saveQuest();
  };

  UI.prototype.saveQuest = function () {
    try { localStorage.setItem('chemsim-daily-quest', JSON.stringify(this.quest)); } catch (err) { /* storage may be disabled */ }
  };

  UI.prototype.renderQuest = function () {
    const host = $('daily-quest');
    if (!host || !this.quest) return;
    host.classList.toggle('done', !!this.quest.done);
    $('quest-date').textContent = this.quest.date;
    $('quest-count').textContent = this.quest.done ? 'COMPLETE' : '0 / 1';
    $('quest-fill').style.width = this.quest.done ? '100%' : '0%';
    $('quest-hint').textContent = this.quest.done
      ? 'Done for today — a fresh quest appears tomorrow.'
      : 'Spawn a bonded molecule from the Compound Index, or react atoms to make one.';
  };

  UI.prototype.completeQuest = function () {
    if (!this.quest || this.quest.done) return false;
    this.quest.done = true;
    this.saveQuest();
    this.renderQuest();
    this.toast('DAILY QUEST COMPLETE :: make a compound');
    return true;
  };

  /* ---------------- settings ---------------- */
  UI.prototype.temp = function (k) {
    return E.formatTemp(k, (this.state.settings && this.state.settings.units) || 'K');
  };

  // Compact thermodynamic readout for a whole compound. Measured values get no
  // prefix; estimated values are marked so a guess never masquerades as data.
  UI.prototype.compoundThermoTitle = function (formula) {
    if (!E.compoundThermo || !formula) return '';
    const t = E.compoundThermo(formula);
    const mark = t.measured ? '' : '~';
    const h = t.enthalpy == null ? '?' :
      (t.enthalpy > 0 ? '+' : '') + t.enthalpy.toFixed(1) + ' kJ/mol';
    const s = t.entropy == null ? '?' : t.entropy.toFixed(1) + ' J/mol/K';
    const d = t.decompositionTemp == null ? 'none known' :
      Math.round(t.decompositionTemp) + ' K';
    return 'Hf ' + mark + h + ' · S ' + mark + s + ' · decomp ' + d +
           ' · 293 K ' + t.state;
  };

  UI.prototype.compoundThermoLine = function (formula) {
    if (!E.compoundThermo || !formula) return '';
    const t = E.compoundThermo(formula);
    const mark = t.measured ? '' : '~';
    const h = t.enthalpy == null ? '?' :
      (t.enthalpy > 0 ? '+' : '') + t.enthalpy.toFixed(1) + ' kJ/mol';
    const s = t.entropy == null ? '?' : t.entropy.toFixed(1) + ' J/mol·K';
    const d = t.decompositionTemp == null ? '?' : Math.round(t.decompositionTemp) + ' K';
    return '<span class="dim">Hf <b>' + mark + h + '</b> · S <b>' + mark + s +
           '</b> · decomp <b>' + d + '</b> · 293 K ' + t.state + '</span>';
  };

  UI.DEFAULT_SETTINGS = {
    theme: 'green', units: 'K', ripples: true, grid: true, glow: true, forceStrength: 1,
    forceMultiplier: 1, nuclearEnabled: true, radiation: true, isotopeLabels: true,
    thirdBody: true, autoPause: false, confirmClear: true, maxAtoms: 3500,
    timeScale: 1, medium: 'air', mediumTemp: 293,
    keys: { select:'v', move:'m', force:'f', drop:'d', heat:'h', cold:'c',
            track:'t', zoomIn:'+', zoomOut:'-', pan:'Space' }
  };

  // One place to keep the medium buttons, slider and readout in step with the
  // real engine state. Without this a reload could show "air" while physics ran
  // in water, then silently overwrite the saved choice.
  UI.prototype.syncMediumUI = function () {
    const label = $('medium-temp-val');
    document.querySelectorAll('.medium-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.medium === this.state.mediumType);
    }, this);
    if ($('medium-temp')) $('medium-temp').value = this.state.mediumTemp;
    if (label) label.textContent = this.temp(this.state.mediumTemp);
  };

  UI.TIME_PRESETS = [1, 60, 3600, 86400, 31536000];
  UI.SCENE_KEY = 'chemsim-scene';
  UI.SAVES_KEY = 'chemsim-saves';
  UI.SAVE_VERSION = 1;
  UI.ATOM_CAP_MIN = window.ChemEngine.MIN_ATOM_CAP;
  UI.ATOM_CAP_MAX = window.ChemEngine.MAX_ATOM_CAP;

  UI.prototype.loadSettings = function () {
    const defaults = UI.DEFAULT_SETTINGS;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('chemsim-settings') || '{}') || {}; } catch (err) { saved = {}; }
    Object.keys(defaults).forEach(function (k) {
      if (k !== 'keys' && saved[k] == null) saved[k] = defaults[k];
    });
    if (!saved.keys || typeof saved.keys !== 'object') saved.keys = {};
    Object.keys(defaults.keys).forEach(function (k) {
      const kk = saved.keys[k];
      if (typeof kk !== 'string' || ['Shift','Control','Alt','Meta'].indexOf(kk) >= 0) {
        saved.keys[k] = defaults.keys[k];
      }
    });
    // A hand-edited or old localStorage value must not kill startup or leave a
    // blank selector. Coerce every scalar to the type the rest of the app uses.
    const num = function (v, fallback) {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    saved.forceStrength = clamp(num(saved.forceStrength, 1), 0.1, 5);
    saved.forceMultiplier = Math.round(clamp(num(saved.forceMultiplier, 1), 1, 9));
    saved.maxAtoms = Math.round(clamp(num(saved.maxAtoms, defaults.maxAtoms),
      UI.ATOM_CAP_MIN, UI.ATOM_CAP_MAX));
    saved.timeScale = UI.TIME_PRESETS.indexOf(num(saved.timeScale, 1)) >= 0
      ? num(saved.timeScale, 1) : 1;
    if (!['green','cyan','amber','rose'].includes(saved.theme)) saved.theme = defaults.theme;
    if (!['K','C','F'].includes(saved.units)) saved.units = defaults.units;
    ['ripples','grid','glow','nuclearEnabled','radiation','isotopeLabels',
     'thirdBody','autoPause','confirmClear'].forEach(function (k) {
      saved[k] = typeof saved[k] === 'boolean' ? saved[k] : defaults[k];
    });
    this.state.settings = saved;
    this.world.setCap(saved.maxAtoms);
    this.state.timeScale = saved.timeScale;
    this.state.elapsed = 0;
    this.state.tracked = null;
    // The engine starts in vacuum; the app always selects a real environment.
    const medium = window.ChemEngine.MEDIUM_TYPES[saved.medium] ? saved.medium : 'air';
    const mediumTemp = Number(saved.mediumTemp);
    this.state.mediumType = medium;
    this.state.mediumTemp = clamp(isFinite(mediumTemp) ? mediumTemp : 293, 1, 6000);
    this.world.setMedium(medium);
    this.world.setMediumTemp(this.state.mediumTemp);
    this.syncMediumUI();
  };

  UI.prototype.applySettings = function () {
    const s = this.state.settings;
    document.body.dataset.theme = s.theme;
    $('set-theme').value = s.theme;
    $('set-units').value = s.units;
    $('set-ripples').checked = s.ripples !== false;
    $('set-grid').checked = s.grid !== false;
    $('set-glow').checked = s.glow !== false;
    if ($('set-nuclear')) $('set-nuclear').checked = s.nuclearEnabled !== false;
    if ($('set-radiation')) $('set-radiation').checked = s.radiation !== false;
    if ($('set-isotopes')) $('set-isotopes').checked = s.isotopeLabels !== false;
    $('set-thirdbody').checked = s.thirdBody !== false;
    $('set-autopause').checked = !!s.autoPause;
    $('set-clearconfirm').checked = s.confirmClear !== false;
    if ($('set-cap')) {
      $('set-cap').value = s.maxAtoms;
      $('set-cap').min = UI.ATOM_CAP_MIN;
      $('set-cap').max = UI.ATOM_CAP_MAX;
      $('set-cap-val').textContent = s.maxAtoms.toLocaleString();
    }
    this.world.thirdBody = s.thirdBody !== false;
    this.world.nuclearEnabled = s.nuclearEnabled !== false;
    $('set-force').value = Math.round(s.forceStrength * 100);
    $('set-force-val').textContent = s.forceStrength.toFixed(1) + '×';
    if ($('force-mult-val')) $('force-mult-val').textContent = '×' + (s.forceMultiplier || 1);
    this.syncMediumUI();
    if ($('time-scale')) $('time-scale').value = String(this.state.timeScale);
    const self = this;
    Object.keys(s.keys).forEach(function (action) {
      const el = $('key-' + action);
      if (el) el.value = s.keys[action] || '';
    });
    // Toolbar badges follow remapped keys so the UI never advertises a stale
    // shortcut. The help overlay is labelled as showing the defaults.
    function badgeKey(v) { return v === 'Space' ? 'SPACE' : (v || '—').toUpperCase(); }
    document.querySelectorAll('#toolbar .tool[data-tool]').forEach(function (b) {
      const k = b.querySelector('kbd');
      if (k) k.textContent = badgeKey(s.keys[b.dataset.tool]);
    });
    const trackK = $('btn-track') && $('btn-track').querySelector('kbd');
    if (trackK) trackK.textContent = badgeKey(s.keys.track);
  };

  UI.prototype.formatElapsed = function (sec) {
    if (sec < 60) return sec.toFixed(1) + ' s';
    if (sec < 3600) return Math.floor(sec / 60) + ' m ' + Math.floor(sec % 60) + ' s';
    if (sec < 86400) return Math.floor(sec / 3600) + ' h ' + Math.floor((sec % 3600) / 60) + ' m';
    if (sec < 31536000) return Math.floor(sec / 86400) + ' d ' + Math.floor((sec % 86400) / 3600) + ' h';
    return (sec / 31536000).toFixed(2) + ' yr';
  };

  UI.prototype.saveSettings = function () {
    this.state.settings.timeScale = this.state.timeScale;
    this.state.settings.medium = this.state.mediumType;
    this.state.settings.mediumTemp = this.state.mediumTemp;
    try { localStorage.setItem('chemsim-settings', JSON.stringify(this.state.settings)); } catch (err) { /* storage may be disabled */ }
  };

  UI.prototype.syncBrush = function () {
    const s = this.state;
    if ($('brush-radius')) { $('brush-radius').value = s.brushRadius; $('brush-val').textContent = Math.round(s.brushRadius); }
    if ($('brush-power')) { $('brush-power').value = s.brushPower; $('power-val').textContent = Math.round(s.brushPower); }
  };

  UI.prototype.setTimeScale = function (rate) {
    this.state.timeScale = rate;
    if ($('time-scale')) $('time-scale').value = String(rate);
    this.saveSettings();
    const names = ['1 s/s','1 min/s','1 hour/s','1 day/s','1 year/s'];
    const label = names[UI.TIME_PRESETS.indexOf(rate)] || '1 s/s';
    this.toast('time scale: ' + label);
  };

  UI.prototype.setAtomCap = function (value) {
    const raw = Number(value);
    const next = Math.round(clamp(Number.isFinite(raw) ? raw : UI.DEFAULT_SETTINGS.maxAtoms,
      UI.ATOM_CAP_MIN, UI.ATOM_CAP_MAX));
    const removed = this.world.setCap(next);
    this.state.settings.maxAtoms = next;
    if ($('set-cap')) $('set-cap').value = next;
    if ($('set-cap-val')) $('set-cap-val').textContent = next.toLocaleString();
    this.saveSettings();
    if (removed) {
      this.resetWorldUI();
      this.toast('atom limit: ' + next.toLocaleString() + ' · removed ' + removed + ' atoms');
    } else {
      this.toast('atom limit: ' + next.toLocaleString());
    }
    return removed;
  };

  UI.prototype.clearZoomActive = function () {
    document.querySelectorAll('[data-zoom]').forEach(function (b) { b.classList.remove('active'); });
  };

  UI.prototype.setMedium = function (type) {
    if (!window.ChemEngine.MEDIUM_TYPES[type]) return;
    this.state.mediumType = type;
    this.world.setMedium(type);
    this.syncMediumUI();
    this.saveSettings();
    this.toast('medium: ' + window.ChemEngine.MEDIUM_TYPES[type].label);
  };

  UI.prototype.setMediumTemp = function (t) {
    this.state.mediumTemp = clamp(t, 1, 6000);
    this.world.setMediumTemp(this.state.mediumTemp);
    this.syncMediumUI();
    this.saveSettings();
  };

  /* ---------------- compound index ---------------- */
  UI.prototype.loadDiscoveries = function () {
    let data = null;
    try { data = JSON.parse(localStorage.getItem('chemsim-compounds') || 'null'); } catch (err) { data = null; }
    const raw = data && typeof data === 'object' ? data : {};
    // Old saved data can contain formulas that are no longer in the catalogue.
    // Drop them so counts and search never dereference an undefined name.
    this.discovered = {};
    Object.keys(raw).forEach(function (f) {
      if (E.COMPOUND_CATALOGUE[f]) this.discovered[f] = raw[f];
    }, this);
    this.newlyFound = [];
    this.seenEvents = new WeakSet();
  };

  UI.prototype.saveDiscoveries = function () {
    try { localStorage.setItem('chemsim-compounds', JSON.stringify(this.discovered)); } catch (err) { /* storage may be disabled */ }
  };

  UI.prototype.discover = function (formula, name) {
    // The index tracks real compounds the model can describe, not random
    // valence-created clusters or bulk metals like "Fe30".
    const catalogue = E.COMPOUND_CATALOGUE;
    if (!formula || !catalogue[formula]) return false;
    name = catalogue[formula];
    if (this.discovered[formula]) {
      this.discovered[formula].count++;
      this.saveDiscoveries();
      // Truthy so the index label refreshes its ×N without a duplicate toast.
      return true;
    }
    this.discovered[formula] = { name: name, count: 1, at: Date.now() };
    this.newlyFound.push(formula);
    this.saveDiscoveries();
    this.renderCompoundIndex();
    this.toast('discovered: ' + name + ' (' + formula + ')');
    return true;
  };

  // Distinct real compounds currently on the canvas. Unlike the permanent
  // discovery count, this is a live measure and falls to zero on "clear".
  UI.prototype.compoundsInWorld = function () {
    const self = this, counted = new Set(), formulas = new Set();
    this.world.particles.forEach(function (p) {
      // Background medium atoms live in world.mediumParticles, never in
      // world.particles. p._medium is only the drag/cooling descriptor the
      // physics pass attaches to FOREGROUND atoms, so it must not hide them.
      if (counted.has(p.id)) return;
      const group = self.world.moleculeOf(p);
      group.forEach(function (q) { counted.add(q.id); });
      if (group.length < 2) return;
      const d = E.describeMolecule(group);
      // H2/O2/Cl2 are catalogue compounds too, even though every atom is the
      // same element. Only count formulas the index actually knows about.
      if (d && d.formula && E.COMPOUND_CATALOGUE[d.formula]) formulas.add(d.formula);
    });
    return formulas.size;
  };

  UI.prototype.updateIndexCount = function () {
    const found = Object.keys(this.discovered).length;
    const inWorld = this.compoundsInWorld();
    const total = Object.keys(E.COMPOUND_CATALOGUE).length;
    this.lastInWorld = inWorld;
    $('index-count').textContent = found + ' found · ' + inWorld + ' in world · ' + total + ' catalogue';
  };

  UI.prototype.renderCompoundIndex = function () {
    const self = this, host = $('compound-index');
    this.updateIndexCount();
    const query = ($('compound-search') && $('compound-search').value || '').trim().toLowerCase();
    let entries;
    if (query) {
      entries = Object.keys(E.COMPOUND_CATALOGUE).filter(function (f) {
        const name = E.COMPOUND_CATALOGUE[f].toLowerCase();
        return f.toLowerCase().indexOf(query.replace(/\s/g, '')) >= 0 || name.indexOf(query) >= 0;
      }).sort();
    } else {
      entries = Object.keys(this.discovered).sort(function (a, b) {
        return (this.discovered[b].at || 0) - (this.discovered[a].at || 0);
      }.bind(this));
    }
    if (!entries.length) {
      host.innerHTML = '<span class="dim">' +
        (query ? 'no compounds match that search' :
                 'hover a bonded group or make a reaction to discover compounds…') + '</span>';
      return;
    }
    host.innerHTML = entries.map(function (f) {
      const d = this.discovered[f];
      const fresh = d && this.newlyFound.indexOf(f) >= 0 ? ' fresh' : '';
      const selected = this.state.spawn.formula === f ? ' selected' : '';
      const known = d ? ' · found ' + d.count + '×' : ' · catalogue';
      const label = E.COMPOUND_CATALOGUE[f];
      const thermo = this.compoundThermoTitle(f);
      return '<div class="comp-card' + fresh + selected + '" data-formula="' + f +
             '" title="' + label + known + (thermo ? ' · ' + thermo : '') + '">' +
             '<b>' + this.formulaSub(f) + '</b><span>' + label + '</span><small>' +
             (d ? '×' + d.count : 'new') + '</small></div>';
    }.bind(this)).join('');
    host.querySelectorAll('.comp-card').forEach(function (card) {
      card.addEventListener('click', function () { self.selectCompound(card.dataset.formula); });
    });
  };

  UI.prototype.selectCompound = function (formula) {
    if (!formula || !E.COMPOUND_CATALOGUE[formula]) return;
    this.state.spawn.formula = formula;
    this.state.spawn.species = null;
    if ($('spawn-species')) $('spawn-species').value = '';
    this.elButtons.forEach(function (b) { b.classList.remove('selected'); });
    this.updateSpawnUI();
    this.renderCompoundIndex();
    this.toast('spawn compound: ' + formula + ' · ' + E.COMPOUND_CATALOGUE[formula]);
  };

  UI.prototype.formulaSub = function (f) {
    return f.replace(/(\d+)/g, '<sub>$1</sub>');
  };

  UI.prototype.updateReactionCounts = function () {
    if (!this.reactionPotential) this.reactionPotential = this.world.reactionPotential();
    if ($('possible-reactions')) $('possible-reactions').textContent = this.reactionPotential.total;
    if ($('named-recipes')) $('named-recipes').textContent = this.reactionPotential.named + ' named reactions';
    if ($('possible-pairs')) $('possible-pairs').textContent = this.reactionPotential.genericOnly;
    if ($('possible-compounds')) $('possible-compounds').textContent = Object.keys(E.COMPOUND_CATALOGUE).length;
  };

  /* ---------------- periodic table ---------------- */
  UI.prototype.buildPeriodicTable = function () {
    const self = this;
    ['periodic-table', 'periodic-table-big'].forEach(function (id) {
      const host = $(id);
      if (!host) return;
      host.innerHTML = '';
      E.list.forEach(function (e) {
        const b = document.createElement('div');
        b.className = 'el';
        b.dataset.z = e.z;
        b.style.gridColumn = e.group;
        b.style.gridRow = e.period;
        b.style.borderColor = e.color + '55';
        b.title = e.z + ' · ' + e.name + ' · ' + self.temp(e.melt) + ' → ' + self.temp(e.boil);
        b.innerHTML = '<span class="z">' + e.z + '</span><span class="s" style="color:' + e.color + '">' +
                      e.symbol + '</span><span class="n">' + e.name + '</span>';
        b.addEventListener('click', function () {
          self.selectElement(e.z);
          if (id === 'periodic-table-big') $('table-overlay').classList.add('hidden');
        });
        host.appendChild(b);
      });
      [[9, '57–71'], [10, '89–103']].forEach(function (row) {
        const ph = document.createElement('div');
        ph.className = 'el placeholder';
        ph.style.gridColumn = 1; ph.style.gridRow = row[0];
        ph.innerHTML = '<span style="font-size:7px">' + row[1] + '</span>';
        host.appendChild(ph);
      });
    });

    ['legend', 'legend-big'].forEach(function (id) {
      const legend = $(id);
      if (!legend) return;
      legend.innerHTML = '';
      Object.keys(E.categories).forEach(function (k) {
        const c = E.categories[k];
        const s = document.createElement('span');
        s.innerHTML = '<i style="background:' + c.color + '"></i>' + c.label;
        legend.appendChild(s);
      });
    });
    this.elButtons = Array.prototype.slice.call(
      document.querySelectorAll('#periodic-table .el[data-z], #periodic-table-big .el[data-z]')
    );
  };

  UI.prototype.selectElement = function (z) {
    const e = E.byZ.get(z);
    if (!e) return;
    this.state.spawn.z = z;
    this.state.spawn.formula = null;
    this.state.spawn.species = null;
    if ($('spawn-species')) $('spawn-species').value = '';
    $('spawn-element').textContent = e.symbol;
    $('spawn-element').style.color = e.color;
    this.elButtons.forEach(function (b) {
      b.classList.toggle('selected', +b.dataset.z === z);
    });
    this.updateDetail(e);
    this.updateSpawnUI();
    // A previously selected compound card is no longer the spawn source.
    this.renderCompoundIndex();
  };

  UI.prototype.updateDetail = function (e) {
    const shells = E.shells(e.z).join(', ');
    const melt = e.melt == null ? '?' : this.temp(e.melt);
    const boil = e.boil == null ? '?' : this.temp(e.boil);
    const chosen = this.state.spawn.species ? E.parseSpecies(this.state.spawn.species) : null;
    const alreadyIsotope = !!(chosen && chosen.isotope && chosen.parts[0].z === e.z);
    const isotopes = alreadyIsotope ? [] : E.decayIsotopes(e.z);
    const isoNote = isotopes.length
      ? '<p class="dim iso-note">Periodic-table ' + e.symbol +
        ' uses ' + E.isotopeLabel(e.z, E.commonMassNumber(e.z), '') +
        ' as ordinary matter and will not decay. For radioactive ' + e.symbol +
        ', pick <b>' + isotopes.join('</b>, <b>') +
        '</b> from the isotope preset / quick buttons, or type <code>spawn ' +
        isotopes[0].toLowerCase() + ' 8</code>.</p>'
      : '';
    $('el-z').textContent = 'Z=' + e.z;
    const html =
      '<div class="sym" style="color:' + e.color + '">' + e.symbol + '</div>' +
      '<div class="name">' + e.name + '</div>' +
      '<div class="dim">' + e.catLabel + ' · period ' + e.period + '</div>' +
      '<table>' +
      '<tr><td>atomic mass</td><td>' + e.mass + ' u</td></tr>' +
      '<tr><td>melting point</td><td>' + melt + '</td></tr>' +
      '<tr><td>boiling point</td><td>' + boil + '</td></tr>' +
      '<tr><td>electron shells</td><td>' + shells + '</td></tr>' +
      '<tr><td>electronegativity</td><td>' + (e.en == null ? '—' : e.en.toFixed(2)) + '</td></tr>' +
      '<tr><td>valence (max bonds)</td><td>' + e.valence + '</td></tr>' +
      '<tr><td>oxidation states</td><td>' + e.ox + '</td></tr>' +
      '<tr><td>ionisation energy</td><td>' + e.ie + ' kJ/mol</td></tr>' +
      '<tr><td>electron affinity</td><td>' + e.ea + ' kJ/mol</td></tr>' +
      '<tr><td>covalent radius</td><td>' + e.cr + ' pm</td></tr>' +
      '<tr><td>phase @ ' + this.temp(293) + '</td><td>' + E.phaseAt(e.z, 293) + '</td></tr>' +
      '</table>' + isoNote;
    $('element-detail').innerHTML = html;
    if ($('element-detail-big')) $('element-detail-big').innerHTML = html;
  };

  /* ---------------- spawn controls ---------------- */
  UI.prototype.updateSpawnUI = function () {
    const s = this.state.spawn;
    document.querySelectorAll('.iso-chip').forEach(function (b) {
      b.classList.toggle('active', b.dataset.species === s.species);
    });
    $('spawn-state').value = s.state;
    $('spawn-temp').value = Math.round(s.temp);
    $('spawn-temp-val').textContent = this.temp(s.temp);
    $('spawn-count').value = s.count;
    $('spawn-count-val').textContent = s.count;
    $('spawn-arrange').value = s.arrange;
    if (s.species) {
      const parsed = E.parseSpecies(s.species);
      $('spawn-element').textContent = s.species.replace('-', '−');
      $('spawn-element').style.color = parsed && parsed.isotope ? '#b7d7c6' : 'var(--amber)';
      if ($('spawn-species-note')) {
        if (parsed && parsed.isotope) {
          $('spawn-species-note').textContent = E.isotopeDescription(
            parsed.parts[0].z, parsed.massNumber, parsed.isomer);
        } else if (parsed) {
          const d = E.describeMolecule(parsed.parts, parsed.charge);
          $('spawn-species-note').textContent = d ? d.name + ' · neutral formula stays ' + d.formula : '';
        } else $('spawn-species-note').textContent = '';
      }
      const base = parsed ? E.byZ.get(parsed.parts[0].z) : E.byZ.get(s.z);
      this.updateDetail(base);
    } else if (s.formula) {
      $('spawn-element').textContent = s.formula;
      $('spawn-element').style.color = 'var(--amber)';
      if ($('spawn-species-note')) $('spawn-species-note').textContent = 'Leaves formulas neutral; charge is display metadata.';
      this.updateCompoundDetail(s.formula);
    } else {
      $('spawn-element').textContent = E.byZ.get(s.z).symbol;
      $('spawn-element').style.color = E.byZ.get(s.z).color;
      if ($('spawn-species-note')) $('spawn-species-note').textContent = 'Leaves formulas neutral; charge is display metadata.';
      this.updateDetail(E.byZ.get(s.z));
    }
  };

  UI.prototype.phaseTempFor = function (phase, formula, z) {
    let melt, boil;
    const real = formula && E.COMPOUND_PHASES[formula];
    if (real) {
      melt = real.melt; boil = real.boil;
    } else {
      const el = E.byZ.get(z || 1);
      melt = el && el.melt; boil = el && el.boil;
    }
    if (phase === 'solid') return clamp((melt || 1000) - 60, 1, 6000);
    if (phase === 'liquid') return clamp(((melt || 500) + (boil || 2000)) / 2, 1, 6000);
    return clamp((boil || 2000) + 120, 1, 6000);
  };
  UI.prototype.spawnPhaseTemp = function (phase) {
    const s = this.state.spawn;
    const sp = s.species ? E.parseSpecies(s.species) : null;
    if (!sp) return this.phaseTempFor(phase, s.formula, s.z);
    return this.phaseTempFor(phase, E.describeMolecule(sp.parts).formula, sp.parts[0].z);
  };

  UI.prototype.updateCompoundDetail = function (formula) {
    const parts = E.parseCatalogueFormula(formula) || [];
    const desc = E.describeMolecule(parts);
    if (!desc) return;
    const th = E.compoundThermo && E.compoundThermo(formula);
    const mark = th && th.measured ? '' : '~';
    const thermoRows = th && th.enthalpy != null
      ? '<tr><td>formation enthalpy</td><td>' + mark +
        (th.enthalpy > 0 ? '+' : '') + th.enthalpy.toFixed(1) + ' kJ/mol</td></tr>' +
        '<tr><td>entropy @293 K</td><td>' + mark +
        (th.entropy == null ? '?' : th.entropy.toFixed(1) + ' J/mol·K') + '</td></tr>' +
        '<tr><td>decomposition limit</td><td>' +
        (th.decompositionTemp == null ? 'none known' :
         Math.round(th.decompositionTemp) + ' K') + '</td></tr>' +
        '<tr><td>state @293 K</td><td>' + (th.state || 'unknown') + '</td></tr>'
      : '';
    $('el-z').textContent = 'CPD';
    const symbols = desc.zs.map(function (z) {
      const e = E.byZ.get(z);
      return '<span style="color:' + e.color + '">' + e.symbol + '</span> ×' + desc.counts[z];
    }).join(' · ');
    const html =
      '<div class="sym" style="color:var(--amber);font-size:18px">' + this.formulaSub(formula) + '</div>' +
      '<div class="name">' + desc.name + '</div>' +
      '<div class="dim">' + (desc.known ? 'named compound' : 'systematic compound') + '</div>' +
      '<table>' +
      '<tr><td>atoms per molecule</td><td>' + desc.atoms + '</td></tr>' +
      '<tr><td>composition</td><td>' + symbols + '</td></tr>' +
      '<tr><td>bond type</td><td>' + desc.type + '</td></tr>' +
      '<tr><td>phase @ spawn temp</td><td>' + E.moleculePhase(desc, this.state.spawn.temp) + '</td></tr>' +
      '<tr><td>spawn temperature</td><td>' + this.temp(this.state.spawn.temp) + '</td></tr>' +
      thermoRows +
      '</table>';
    $('element-detail').innerHTML = html;
    if ($('element-detail-big')) $('element-detail-big').innerHTML = html;
  };

  UI.prototype.buildInspector = function () {
    const host = $('inspector');
    host.innerHTML =
      '<div id="insp-sum" class="dim">select atoms to inspect</div>' +
      '<div id="insp-controls" class="hidden">' +
      '<label class="field">temperature <span id="insp-temp-val" class="val"></span>' +
      '<input type="range" id="insp-temp" min="1" max="8000" value="293"></label>' +
      '<div class="viewbtns">' +
      '<button class="btn small" data-phase="solid">solid</button>' +
      '<button class="btn small" data-phase="liquid">liquid</button>' +
      '<button class="btn small" data-phase="gas">gas</button>' +
      '</div>' +
      '<div class="field charge-label">charge on selection</div>' +
      '<div class="viewbtns charge-row">' +
      '<button class="btn small" data-charge="-2">−2</button>' +
      '<button class="btn small" data-charge="-1">−1</button>' +
      '<button class="btn small" data-charge="0">0</button>' +
      '<button class="btn small" data-charge="1">+1</button>' +
      '<button class="btn small" data-charge="2">+2</button>' +
      '</div>' +
      '<button id="insp-delete" class="btn danger wide">delete selection</button>' +
      '<div class="hintbox">Charge <b>He +1</b> in a <b>vacuum</b>, then drop in hydrogen to build <b>HeH+</b>. Neutral helium refuses to bond and pushes atoms away instead.</div>' +
      '</div>';
    const self = this;
    $('insp-temp').addEventListener('input', function () {
      const v = +this.value;
      $('insp-temp-val').textContent = self.temp(v);
      self.world.selected().forEach(function (p) { p.temp = v; p.phase = E.phaseAt(p.z, v); p.flash = 0.6; });
      self.refreshInspector(true);
    });
    host.querySelectorAll('[data-phase]').forEach(function (b) {
      b.addEventListener('click', function () {
        const phase = b.dataset.phase, e = null;
        self.world.selected().forEach(function (p) {
          const el = E.byZ.get(p.z);
          let t = p.temp;
          if (phase === 'solid') t = (el.melt || 1000) - 60;
          else if (phase === 'liquid') t = ((el.melt || 500) + (el.boil || 2000)) / 2;
          else t = (el.boil || 2000) + 120;
          p.temp = clamp(t, 1, 8000); p.phase = phase; p.flash = 1;
        });
        self.refreshInspector(true);
      });
    });
    host.querySelectorAll('[data-charge]').forEach(function (b) {
      b.addEventListener('click', function () {
        const q = +b.dataset.charge;
        self.world.selected().forEach(function (p) { p.charge = q; p.flash = 0.7; });
        self.refreshInspector(true);
        self.toast('charge ' + (q > 0 ? '+' : '') + q + ' applied to ' + self.world.selected().length + ' atom(s)');
      });
    });
    $('insp-delete').addEventListener('click', function () { self.tools.deleteSelected(); });
  };

  UI.prototype.refreshInspector = function (force) {
    const s = this.world.stats();
    const selSig = this.world.selected();
    const netQ = selSig.reduce(function (t, p) { return t + p.charge; }, 0);
    const stab = selSig.some(function (p) { return p.stability === 'unstable'; }) ? 'unstable' :
                 selSig.some(function (p) { return p.stability === 'excited'; }) ? 'excited' : 'stable';
    const isotopeCounts = {};
    selSig.forEach(function (p) {
      if (!p.isotopeExplicit) return;
      const label = E.isotopeLabel(p.z, p.massNumber, p.isomer);
      isotopeCounts[label] = (isotopeCounts[label] || 0) + 1;
    });
    const isoKeys = Object.keys(isotopeCounts);
    const isoSig = isoKeys.map(function (k) { return k + '×' + isotopeCounts[k]; }).join(',');
    const sig = s.count + '|' + Math.round(s.temp) + '|' + netQ.toFixed(1) + '|' + stab + '|' +
                Object.keys(s.masses).join(',') + '|' + isoSig;
    if (!force && sig === this.lastInspectorSig) return;
    this.lastInspectorSig = sig;
    $('insp-controls').classList.toggle('hidden', s.count === 0);
    if (!s.count) {
      $('insp-sum').innerHTML = '<span class="dim">select atoms to inspect</span>';
      return;
    }
    const comp = Object.keys(s.masses).map(function (z) {
      return E.byZ.get(+z).symbol + '×' + s.masses[z];
    }).join('  ');
    const sel = this.world.selected();
    const firstIso = sel.find(function (p) { return p.isotopeExplicit; });
    let plus = 0, minus = 0, neutral = 0;
    const bonds = { ionic: 0, 'polar covalent': 0, covalent: 0, metallic: 0 };
    sel.forEach(function (p) {
      if (p.charge > 0.05) plus++; else if (p.charge < -0.05) minus++; else neutral++;
    });
    sel.forEach(function (p) {
      p.bonds.forEach(function (q) {
        if (q.id <= p.id) return;
        const meta = p.bondMeta[q.id];
        const t = meta ? meta.type : 'covalent';
        if (bonds[t] != null) bonds[t]++;
      });
    });
    $('insp-sum').innerHTML =
      '<b>' + s.count + '</b> atom' + (s.count === 1 ? '' : 's') + '<br>' +
      'avg temp: <b>' + this.temp(s.temp) + '</b><br>' +
      'phases: S' + s.phases.solid + ' / L' + s.phases.liquid + ' / G' + s.phases.gas + '<br>' +
      'charges: <b>+' + plus + ' / −' + minus + ' / ' + neutral + ' neutral</b> · net <b>' +
        (netQ > 0 ? '+' : '') + netQ.toFixed(1) + '</b><br>' +
      'stability: <b class="stab-' + stab + '">' + stab.toUpperCase() + '</b><br>' +
      (isoKeys.length
        ? 'isotopes: <b>' + isoKeys.map(function (k) {
            return k + '×' + isotopeCounts[k];
          }).join(' · ') + '</b><br>' +
          (firstIso ? '<span class="dim">' + E.isotopeDescription(
            firstIso.z, firstIso.massNumber, firstIso.isomer) + '</span><br>' : '')
        : '') +
      'bonds: ionic ' + bonds.ionic + ' · polar ' + bonds['polar covalent'] +
      ' · covalent ' + bonds.covalent + ' · metallic ' + bonds.metallic + '<br>' +
      '<span class="dim">' + comp + '</span>';
    const tempVal = Math.round(s.temp);
    $('insp-temp-val').textContent = this.temp(tempVal);
    if (document.activeElement !== $('insp-temp')) $('insp-temp').value = clamp(tempVal, 1, 8000);
  };

  /* ---------------- binding ---------------- */
  UI.prototype.bind = function () {
    const self = this, s = this.state;

    document.querySelectorAll('.tool[data-tool]').forEach(function (b) {
      b.addEventListener('click', function () { self.tools.setTool(b.dataset.tool); });
    });
    this.tools.hooks.onTool = function (name) {
      document.querySelectorAll('.tool[data-tool]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.tool === name);
      });
    };
    this.tools.hooks.onSelection = function () { self.refreshInspector(true); };
    this.tools.hooks.onSpawn = function (made) {
      self.refreshInspector(true);
      if (made && made.length && self.state.spawn.formula) self.completeQuest();
    };
    this.tools.hooks.onToast = function (m) { self.toast(m); };
    this.tools.hooks.onForceMultiplier = function (n) {
      const badge = $('force-mult-val');
      if (badge) badge.textContent = '×' + n;
      self.saveSettings();
      self.toast('force multiplier: ×' + n + ' · drag farther or release for a bigger push');
    };
    this.tools.hooks.onHover = function (x, y) { self.showHover(x, y); };
    this.tools.hooks.onBrushChange = function () { self.syncBrush(); };
    this.tools.hooks.onTrack = function (p) {
      const changed = s.tracked !== p;
      s.tracked = p;
      const btn = $('btn-track');
      if (btn) btn.classList.toggle('active', !!p);
      if (!changed) return;
      if (p) self.toast('tracking ' + E.byZ.get(p.z).symbol);
      else self.toast('tracking off');
    };
    this.tools.hooks.onZoom = function () { self.clearZoomActive(); };
    this.tools.hooks.onLeave = function () {
      s.hovered = null; s.hoverGroup = null; s.hoverCompound = null;
      self.lastHoverFormula = null;
      $('tooltip').classList.add('hidden');
    };

    document.querySelectorAll('[data-zoom]').forEach(function (b) {
      b.addEventListener('click', function () { self.setZoomPreset(b.dataset.zoom); });
    });

    $('brush-radius').addEventListener('input', function () {
      s.brushRadius = +this.value; $('brush-val').textContent = this.value;
    });
    $('brush-power').addEventListener('input', function () {
      s.brushPower = +this.value; $('power-val').textContent = this.value;
    });
    $('time-scale').addEventListener('change', function () {
      self.setTimeScale(+this.value);
    });
    $('btn-track').addEventListener('click', function () {
      const target = s.hovered || self.world.selected()[0] || s.tracked;
      self.tools.hooks.onTrack(s.tracked && target === s.tracked ? null : target);
    });

    document.querySelectorAll('.medium-btn').forEach(function (b) {
      b.addEventListener('click', function () { self.setMedium(b.dataset.medium); });
    });
    $('medium-temp').addEventListener('input', function () {
      self.setMediumTemp(+this.value);
    });
    $('opt-gravity').addEventListener('change', function () { self.world.gravity = this.checked; });
    $('opt-walls').addEventListener('change', function () { self.world.walls = this.checked; });
    $('opt-ambient').addEventListener('change', function () { self.world.ambientCooling = this.checked; });

    if ($('spawn-species')) {
      $('spawn-species').addEventListener('change', function () {
        const value = this.value;
        const parsed = value ? E.parseSpecies(value) : null;
        if (value && !parsed) {
          self.toast('unrecognised species — try H+, OH- or ^14C');
          this.value = '';
          return;
        }
        s.spawn.species = value || null;
        if (parsed) {
          s.spawn.formula = null;
          if (parsed.parts.length === 1) s.spawn.z = parsed.parts[0].z;
          self.elButtons.forEach(function (b) { b.classList.remove('selected'); });
        }
        self.updateSpawnUI();
        self.renderCompoundIndex();
      });
      document.querySelectorAll('.iso-chip').forEach(function (b) {
        b.addEventListener('click', function () {
          const sel = $('spawn-species');
          sel.value = b.dataset.species;
          sel.dispatchEvent(new Event('change', { bubbles:true }));
        });
      });
    }
    $('spawn-state').addEventListener('change', function () {
      s.spawn.state = this.value;
      if (this.value !== 'auto') {
        s.spawn.temp = self.spawnPhaseTemp(this.value);
        self.updateSpawnUI();
      }
    });
    $('spawn-temp').addEventListener('input', function () {
      s.spawn.temp = +this.value; s.spawn.state = 'auto'; self.updateSpawnUI();
    });
    $('spawn-count').addEventListener('input', function () {
      s.spawn.count = +this.value; self.updateSpawnUI();
    });
    $('spawn-arrange').addEventListener('change', function () {
      s.spawn.arrange = this.value;
    });
    $('btn-spawn').addEventListener('click', function () {
      const made = self.tools.spawnAt(0, 0);
      // spawnAt already toasts when a tiny brush or the particle cap blocks it.
      if (!made.length) return;
      const label = s.spawn.species || s.spawn.formula || E.byZ.get(s.spawn.z).symbol;
      self.toast('spawned ' + made.length + ' atoms of ' + label);
    });

    const filterElements = function (q) {
      q = (q || '').trim().toLowerCase();
      self.elButtons.forEach(function (b) {
        const e = E.byZ.get(+b.dataset.z);
        const match = !q || e.symbol.toLowerCase() === q || e.name.toLowerCase().indexOf(q) >= 0 || String(e.z) === q;
        b.classList.toggle('dimmed', !match);
      });
    };
    ['element-search', 'element-search-big'].forEach(function (id) {
      $(id).addEventListener('input', function () {
        filterElements(this.value);
        const other = $(id === 'element-search' ? 'element-search-big' : 'element-search');
        if (other) other.value = this.value;
      });
    });

    $('compound-search').addEventListener('input', function () { self.renderCompoundIndex(); });

    const toggle = function (btn, panel) {
      $(btn).addEventListener('click', function () {
        const hidden = $(panel).classList.toggle('hidden');
        this.textContent = hidden ? 'show' : 'hide';
      });
    };
    toggle('btn-toggle-table', 'periodic-table');
    toggle('btn-toggle-spawn', 'spawn-config');
    toggle('btn-toggle-inspect', 'inspector');

    // settings menu
    $('btn-settings').addEventListener('click', function () { $('settings-overlay').classList.remove('hidden'); });
    $('btn-close-settings').addEventListener('click', function () { $('settings-overlay').classList.add('hidden'); });
    $('settings-overlay').addEventListener('click', function (ev) {
      if (ev.target === $('settings-overlay')) $('settings-overlay').classList.add('hidden');
    });
    window.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      ['clear-overlay','help-overlay','settings-overlay','table-overlay','saves-overlay'].forEach(function (id) {
        const o = $(id);
        if (o) o.classList.add('hidden');
      });
    });
    $('set-theme').addEventListener('change', function () {
      s.settings.theme = this.value; self.applySettings(); self.saveSettings();
    });
    $('set-units').addEventListener('change', function () {
      s.settings.units = this.value; self.saveSettings();
      self.syncMediumUI(); self.updateSpawnUI(); self.refreshInspector(true); self.renderCompoundIndex();
    });
    [['set-ripples', 'ripples'], ['set-grid', 'grid'], ['set-glow', 'glow'],
     ['set-nuclear', 'nuclearEnabled'], ['set-radiation', 'radiation'],
     ['set-isotopes', 'isotopeLabels'], ['set-thirdbody', 'thirdBody'],
     ['set-autopause', 'autoPause'], ['set-clearconfirm', 'confirmClear']].forEach(function (pair) {
      if (!$(pair[0])) return;
      $(pair[0]).addEventListener('change', function () {
        s.settings[pair[1]] = this.checked;
        if (pair[1] === 'thirdBody') self.world.thirdBody = this.checked;
        if (pair[1] === 'nuclearEnabled') self.world.nuclearEnabled = this.checked;
        self.saveSettings();
      });
    });
    $('set-force').addEventListener('input', function () {
      s.settings.forceStrength = +this.value / 100;
      $('set-force-val').textContent = s.settings.forceStrength.toFixed(1) + '×';
      self.saveSettings();
    });
    $('set-cap').addEventListener('change', function () { self.setAtomCap(this.value); });
    Object.keys(s.settings.keys).forEach(function (action) {
      const el = $('key-' + action);
      if (!el) return;
      el.addEventListener('keydown', function (ev) {
        // Let Tab/Escape leave the field. Backspace/Delete mean "no shortcut",
        // which is how the settings panel says a binding can be disabled.
        if (ev.key === 'Tab' || ev.key === 'Escape') return;
        if (['Shift','Control','Alt','Meta'].indexOf(ev.key) >= 0) {
          ev.preventDefault(); self.toast('use a letter, number or Space'); return;
        }
        ev.preventDefault();
        let k = ev.key === ' ' ? 'Space' : ev.key;
        if (ev.key === 'Backspace' || ev.key === 'Delete') k = '';
        if (k) {
          Object.keys(s.settings.keys).forEach(function (other) {
            if (other === action) return;
            if ((s.settings.keys[other] || '').toLowerCase() === k.toLowerCase()) {
              s.settings.keys[other] = '';
              const oe = $('key-' + other);
              if (oe) oe.value = '';
              self.toast('cleared duplicate shortcut on ' + other);
            }
          });
        }
        s.settings.keys[action] = k;
        el.value = k;
        self.saveSettings();
        self.applySettings();
      });
    });
    $('btn-reset-settings').addEventListener('click', function () {
      if (!confirm('Reset all settings, including shortcuts and the time scale?')) return;
      s.settings = JSON.parse(JSON.stringify(UI.DEFAULT_SETTINGS));
      self.state.timeScale = 1;
      self.applySettings(); self.saveSettings(); self.updateSpawnUI(); self.refreshInspector(true);
      self.toast('settings reset');
    });

    // full-size periodic table
    $('btn-expand-table').addEventListener('click', function () { $('table-overlay').classList.remove('hidden'); });
    $('btn-close-table').addEventListener('click', function () { $('table-overlay').classList.add('hidden'); });
    $('table-overlay').addEventListener('click', function (ev) {
      if (ev.target === $('table-overlay')) $('table-overlay').classList.add('hidden');
    });

    // draggable divider for the periodic-table panel
    (function () {
      const handle = $('resize-handle');
      let dragging = false;
      handle.addEventListener('mousedown', function (ev) {
        dragging = true; handle.classList.add('dragging'); ev.preventDefault();
      });
      window.addEventListener('mousemove', function (ev) {
        if (!dragging) return;
        const w = Math.round(window.innerWidth - ev.clientX - 6);
        const max = Math.min(window.innerWidth - 420, 1100);
        document.documentElement.style.setProperty('--rightw', clamp(w, 360, max) + 'px');
        window.dispatchEvent(new Event('resize'));
      });
      window.addEventListener('mouseup', function () {
        if (!dragging) return;
        dragging = false; handle.classList.remove('dragging');
        try { localStorage.setItem('chemsim-rightw', getComputedStyle(document.documentElement).getPropertyValue('--rightw')); } catch (err) { /* ignore */ }
      });
      try {
        const saved = localStorage.getItem('chemsim-rightw');
        if (saved) document.documentElement.style.setProperty('--rightw', saved.trim());
      } catch (err) { /* ignore */ }
    })();

    $('btn-help').addEventListener('click', function () { $('help-overlay').classList.remove('hidden'); });
    $('btn-close-help').addEventListener('click', function () { $('help-overlay').classList.add('hidden'); });
    $('help-overlay').addEventListener('click', function (ev) {
      if (ev.target === $('help-overlay')) $('help-overlay').classList.add('hidden');
    });

    $('btn-pause').addEventListener('click', function () { self.togglePause(); });
    $('btn-save').addEventListener('click', function () { self.saveWorld(); });
    $('btn-load').addEventListener('click', function () { self.loadWorld(); });
    $('btn-saves').addEventListener('click', function () { self.openSaves(); });
    $('btn-close-saves').addEventListener('click', function () { self.closeSaves(); });
    $('btn-saves-cancel').addEventListener('click', function () { self.closeSaves(); });
    $('btn-slot-save').addEventListener('click', function () {
      self.saveSlot(($('save-slot-name') || {}).value);
    });
    $('btn-slot-load').addEventListener('click', function () {
      self.loadSlot(($('save-slot-name') || {}).value);
    });
    $('btn-slot-export').addEventListener('click', function () {
      self.exportSave(($('save-slot-name') || {}).value);
    });
    $('btn-saves-export').addEventListener('click', function () { self.exportSave(null); });
    $('btn-saves-import').addEventListener('click', function () {
      if ($('import-save-file')) $('import-save-file').click();
    });
    if ($('import-save-file')) {
      $('import-save-file').addEventListener('change', function () {
        self.importSaveFile(this.files && this.files[0]);
        this.value = '';
      });
    }
    $('saves-overlay').addEventListener('click', function (ev) {
      if (ev.target === $('saves-overlay')) self.closeSaves();
    });
    window.addEventListener('pagehide', function () { self.autosaveWorld(true); });
    $('btn-clear').addEventListener('click', function () { self.requestClear(); });
    $('btn-close-clear').addEventListener('click', function () { self.closeClearDialog(); });
    $('btn-clear-cancel').addEventListener('click', function () { self.closeClearDialog(); });
    $('btn-clear-once').addEventListener('click', function () {
      self.closeClearDialog(); self.clearWorld();
    });
    $('btn-clear-always').addEventListener('click', function () { self.clearWithoutAsking(); });
    $('clear-overlay').addEventListener('click', function (ev) {
      if (ev.target === $('clear-overlay')) self.closeClearDialog();
    });

    this.bindCommands();
  };

  UI.prototype.showHover = function (x, y) {
    const p = this.tools.pick(x, y);
    this.state.hovered = p;
    this.hoverX = x; this.hoverY = y;
    if (!p) {
      this.state.hoverGroup = null; this.state.hoverCompound = null;
      this.lastHoverFormula = null;
      $('tooltip').classList.add('hidden');
      return;
    }
    const mol = this.world.moleculeOf(p);
    const netQ = mol.reduce(function (t, q) { return t + q.charge; }, 0);
    const desc = E.describeMolecule(mol, netQ);
    if (mol.length > 1 && desc && this.lastHoverFormula !== desc.formula) {
      this.lastHoverFormula = desc.formula;
      this.discover(desc.formula, desc.name);
    }
    this.state.hoverGroup = mol.length > 1 ? new Set(mol.map(function (q) { return q.id; })) : null;
    this.state.hoverCompound = desc;
    this.refreshHover();
  };

  // Called every frame so temperature and stability update while the mouse is
  // held still over a hot or reacting group.
  UI.prototype.refreshHover = function () {
    const tip = $('tooltip'), p = this.state.hovered;
    if (!p || this.state.mouse.inside === false || this.world.particles.indexOf(p) < 0) {
      tip.classList.add('hidden');
      this.state.hovered = null; this.state.hoverGroup = null; this.state.hoverCompound = null;
      this.lastHoverFormula = null;
      return;
    }
    const mol = this.world.moleculeOf(p);
    // Recompute every frame: a reaction can change the group's formula while
    // the pointer stays perfectly still. Charge is display metadata; the
    // neutral formula is still the catalogue/discovery key.
    let netQ = 0, stab = 'stable';
    mol.forEach(function (q) {
      netQ += q.charge;
      if (q.stability === 'unstable') stab = 'unstable';
      else if (q.stability === 'excited' && stab !== 'unstable') stab = 'excited';
    });
    const desc = E.describeMolecule(mol, netQ);
    this.state.hoverCompound = desc;
    const qLabel = Math.abs(netQ) < 0.05 ? 'neutral' : (netQ > 0 ? '+' : '−') + Math.abs(netQ).toFixed(1);
    let stabLabel = '<span class="stab-' + stab + '">' + stab.toUpperCase() + '</span>';
    // Reactive metals report whether they are an exposed surface atom (which
    // can grow a thin oxide film) or buried bulk (shielded until breakdown).
    if (E.METAL_OXIDES[p.z] && E.isMetal(E.byZ.get(p.z))) {
      const surf = p.passivated ? 'PASSIVATED' : (p.shielded ? 'BULK / SHIELDED' :
                   (p.surface ? 'SURFACE' : 'BULK'));
      stabLabel += ' <span class="dim">· ' + surf + '</span>';
    }
    const e = E.byZ.get(p.z);
    if (mol.length > 1 && desc) {
      const parts = desc.zs.map(function (z) {
        return E.byZ.get(z).symbol + '×' + desc.counts[z];
      }).join(' · ');
      let temp = 0, phases = { solid: 0, liquid: 0, gas: 0 };
      mol.forEach(function (q) { temp += q.temp; phases[q.phase]++; });
      temp /= mol.length;
      let ph = 'solid';
      if (phases.gas > phases.liquid && phases.gas > phases.solid) ph = 'gas';
      else if (phases.liquid > phases.solid) ph = 'liquid';
      const isoLabels = mol.filter(function (q) { return q.isotopeExplicit; }).map(function (q) {
        return E.isotopeLabel(q.z, q.massNumber, q.isomer);
      });
      const isoLine = isoLabels.length
        ? '<br><span class="dim">isotopes ' + isoLabels.slice(0, 4).join(' · ') +
          (isoLabels.length > 4 ? ' +' + (isoLabels.length - 4) : '') + '</span>'
        : '';
      const bulk = desc.type === 'metallic' || desc.type === 'element';
      const kind = bulk
        ? (desc.type === 'metallic' ? 'metallic solid' : 'elemental solid')
        : (desc.type === 'compound' ? 'compound' : 'molecule');
      const typeCol = E.bondColor(desc.type === 'compound' ? 'polar covalent' : desc.type);
      const heading = bulk
        ? '<b style="color:' + typeCol + '">' + desc.name + '</b>'
        : '<b style="color:' + typeCol + '">' + (desc.displayFormula || desc.formula) +
          '</b>  <b>' + desc.name + '</b>';
      tip.innerHTML = heading + '<br>' +
        '<span class="dim">' + (bulk ? '' : parts + ' · ') + mol.length + ' atoms · ' +
        kind + ' · ' + ph + ' · <b>' + this.temp(temp) + '</b></span><br>' +
        '<span class="dim">net charge <b>' + qLabel + '</b> · state ' + stabLabel + '</span>' +
        isoLine +
        (!bulk && desc.formula && E.COMPOUND_CATALOGUE[desc.formula]
          ? '<br>' + this.compoundThermoLine(desc.formula) : '');
    } else {
      const ion = Math.abs(p.charge) >= 0.95 && Number.isInteger(Math.round(p.charge))
        ? E.describeMolecule([p], Math.round(p.charge)) : null;
      tip.innerHTML = '<b style="color:' + e.color + '">' + e.symbol + '</b> ' +
        (ion ? ion.displayFormula : e.name) + ' · Z' + e.z + ' · ' + p.phase + ' · <b>' +
        this.temp(p.temp) + '</b><br>' +
        '<span class="dim">charge <b>' + (p.charge > 0.05 ? '+' : '') + p.charge.toFixed(1) +
        '</b> · state ' + stabLabel + '</span>' +
        (ion ? '<br><span class="dim">' + ion.name + '</span>' : '') +
        (p.isotopeExplicit
          ? '<br><span class="dim">' + E.isotopeDescription(p.z, p.massNumber, p.isomer) + '</span>'
          : '');
    }
    const stage = $('stage');
    const rect = stage ? stage.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
    let tx = this.hoverX + 14, ty = this.hoverY + 14;
    const tw = tip.offsetWidth || 200, th = tip.offsetHeight || 80;
    if (tx + tw > rect.width - 8) tx = this.hoverX - tw - 14;
    if (ty + th > rect.height - 8) ty = this.hoverY - th - 14;
    tip.style.left = Math.max(6, tx) + 'px';
    tip.style.top = Math.max(6, ty) + 'px';
    tip.classList.remove('hidden');
  };

  // Clear/load must also clear things that live in the UI, not only the World:
  // the chemistry clock, reaction total, hovered atom and stale formula card.
  UI.prototype.resetWorldUI = function () {
    this.state.elapsed = 0;
    this.state.hovered = null;
    this.state.hoverGroup = null;
    this.state.hoverCompound = null;
    this.lastHoverFormula = null;
    const tip = $('tooltip');
    if (tip) tip.classList.add('hidden');
    this.refreshInspector(true);
    this.renderCompoundIndex();
  };

  UI.prototype.closeClearDialog = function () {
    const overlay = $('clear-overlay');
    if (overlay) overlay.classList.add('hidden');
  };

  UI.prototype.requestClear = function () {
    if (!this.state.settings.confirmClear) { this.clearWorld(); return; }
    const overlay = $('clear-overlay');
    if (!overlay) { this.clearWorld(); return; }
    overlay.classList.remove('hidden');
    const cancel = $('btn-clear-cancel');
    if (cancel) cancel.focus();
  };

  UI.prototype.clearWithoutAsking = function () {
    this.state.settings.confirmClear = false;
    this.applySettings();
    this.saveSettings();
    this.closeClearDialog();
    this.clearWorld();
    this.toast('clear confirmation off · turn it back on in settings');
  };

  /* ---------------- save slots / autosave ---------------- */
  UI.prototype.loadSaves = function () {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(UI.SAVES_KEY) || 'null'); } catch (err) { data = null; }
    this.saves = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    Object.keys(this.saves).forEach(function (name) {
      if (!this.saves[name] || typeof this.saves[name] !== 'object') delete this.saves[name];
    }, this);
  };

  UI.prototype.saveSaves = function () {
    try { localStorage.setItem(UI.SAVES_KEY, JSON.stringify(this.saves)); } catch (err) { /* storage may be disabled */ }
  };

  UI.prototype.sceneSignature = function () {
    return this.world.particles.length + '|' + this.world.reactionCount + '|' + this.world.cap +
      '|' + this.state.mediumType + '|' + Math.round(this.state.mediumTemp) +
      '|' + Math.floor(this.state.elapsed);
  };

  UI.prototype.makeSnapshot = function (name) {
    const snap = this.world.serialize();
    return {
      version: UI.SAVE_VERSION,
      name: name || 'slot',
      savedAt: new Date().toISOString(),
      elapsed: this.state.elapsed,
      medium: snap.medium,
      mediumTemp: snap.mediumTemp,
      data: snap.data,
      camera: { x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom },
      spawn: {
        z: this.state.spawn.z, formula: this.state.spawn.formula,
        species: this.state.spawn.species,
        state: this.state.spawn.state, temp: this.state.spawn.temp,
        count: this.state.spawn.count, arrange: this.state.spawn.arrange
      },
      settings: {
        timeScale: this.state.timeScale,
        forceStrength: this.state.settings.forceStrength,
        forceMultiplier: this.state.settings.forceMultiplier,
        maxAtoms: this.state.settings.maxAtoms,
        nuclearEnabled: this.state.settings.nuclearEnabled,
        radiation: this.state.settings.radiation,
        isotopeLabels: this.state.settings.isotopeLabels
      },
      discoveries: this.discovered
    };
  };

  // Saves and imported files are untrusted input. Keep only values the engine
  // can safely use, and drop broken bonds instead of letting restore() throw.
  UI.prototype.sanitizeSnapshot = function (raw) {
    if (!raw || typeof raw !== 'object') return null;
    const src = raw.data ? raw : { data: raw };
    if (!src.data || !Array.isArray(src.data.atoms)) return null;
    const finite = function (v, fallback) {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    const atoms = [];
    src.data.atoms.forEach(function (a) {
      if (!a || !Number.isInteger(a.z) || a.z < 1 || a.z > 118) return;
      const x = finite(a.x, 0), y = finite(a.y, 0);
      if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) return;
      atoms.push({
        z: a.z, x: x, y: y,
        vx: finite(a.vx, 0), vy: finite(a.vy, 0),
        temp: clamp(finite(a.temp, 293), 1, 8000),
        phase: a.phase, charge: finite(a.charge, 0),
        radius: finite(a.radius, 0), valence: finite(a.valence, a.valence),
        unstable: !!a.unstable, stability: a.stability || 'stable',
        surface: a.surface == null ? true : !!a.surface,
        passivated: !!a.passivated, shielded: !!a.shielded,
        massNumber: Number.isInteger(a.massNumber)
          ? clamp(a.massNumber, 1, 294) : E.commonMassNumber(a.z),
        isomer: typeof a.isomer === 'string' && /^m?$/.test(a.isomer) ? a.isomer : '',
        isotopeExplicit: !!a.isotopeExplicit,
        nuclearTimer: finite(a.nuclearTimer, -1)
      });
    });
    const bonds = [];
    (src.data.bonds || []).forEach(function (b) {
      if (!b) return;
      const a = b.a, c = b.b;
      if (!Number.isInteger(a) || !Number.isInteger(c) || a < 0 || c < 0 ||
          a >= atoms.length || c >= atoms.length || a === c) return;
      const bond = {
        a: a, b: c, type: b.type || 'covalent', order: b.order || 1,
        energy: finite(b.energy, 0) || undefined,
        special: b.special || null,
        grace: finite(b.grace, window.ChemEngine.BOND_GRACE)
      };
      if (b.transfer && Number.isInteger(b.transfer.donorIndex) &&
          b.transfer.donorIndex >= 0 && b.transfer.donorIndex < atoms.length) {
        bond.transfer = { donorIndex: b.transfer.donorIndex, amount: finite(b.transfer.amount, 0) };
      }
      bonds.push(bond);
    });
    const cam = src.camera || {};
    const sp = src.spawn || {};
    const set = src.settings || {};
    const species = typeof sp.species === 'string' && sp.species.length <= 24 &&
      E.parseSpecies(sp.species) ? sp.species : null;
    return {
      version: UI.SAVE_VERSION,
      name: String(src.name || 'save').slice(0, 40),
      savedAt: src.savedAt || new Date().toISOString(),
      elapsed: Math.max(0, finite(src.elapsed, 0)),
      medium: window.ChemEngine.MEDIUM_TYPES[src.medium] ? src.medium : 'air',
      mediumTemp: clamp(finite(src.mediumTemp, 293), 1, 6000),
      data: { atoms: atoms, bonds: bonds },
      camera: {
        x: finite(cam.x, 0), y: finite(cam.y, 0),
        zoom: clamp(finite(cam.zoom, 1.1), this.camera.min, this.camera.max)
      },
      spawn: {
        z: sp.z, formula: sp.formula, species: species,
        state: sp.state, temp: sp.temp, count: sp.count, arrange: sp.arrange
      },
      settings: {
        timeScale: set.timeScale, forceStrength: set.forceStrength,
        forceMultiplier: set.forceMultiplier, maxAtoms: set.maxAtoms,
        nuclearEnabled: typeof set.nuclearEnabled === 'boolean' ? set.nuclearEnabled : null,
        radiation: typeof set.radiation === 'boolean' ? set.radiation : null,
        isotopeLabels: typeof set.isotopeLabels === 'boolean' ? set.isotopeLabels : null
      },
      discoveries: src.discoveries && typeof src.discoveries === 'object' ? src.discoveries : null
    };
  };

  UI.prototype.applySnapshot = function (snap) {
    const self = this;
    this.restoring = true;
    try {
      const made = this.world.restore(snap.data);
      this.state.mediumType = snap.medium;
      this.state.mediumTemp = snap.mediumTemp;
      this.world.setMedium(snap.medium);
      this.world.setMediumTemp(snap.mediumTemp);
      this.camera.x = snap.camera.x; this.camera.y = snap.camera.y;
      this.camera.zoom = snap.camera.zoom;
      this.state.elapsed = snap.elapsed;

      const sp = snap.spawn || {};
      if (sp.species && E.parseSpecies(sp.species)) {
        const parsed = E.parseSpecies(sp.species);
        this.state.spawn.species = sp.species;
        this.state.spawn.formula = null;
        if (parsed.parts.length === 1) this.state.spawn.z = parsed.parts[0].z;
        if ($('spawn-species')) $('spawn-species').value = sp.species;
      } else if (sp.formula && E.COMPOUND_CATALOGUE[sp.formula]) {
        this.state.spawn.species = null;
        this.state.spawn.formula = sp.formula;
        if ($('spawn-species')) $('spawn-species').value = '';
      } else if (Number.isInteger(sp.z) && sp.z >= 1 && sp.z <= E.list.length) {
        this.state.spawn.species = null;
        this.state.spawn.formula = null; this.state.spawn.z = sp.z;
        if ($('spawn-species')) $('spawn-species').value = '';
      }
      if (sp.state) this.state.spawn.state = sp.state;
      const count = Number(sp.count);
      if (Number.isFinite(count)) this.state.spawn.count = Math.round(clamp(count, 1, 2000));
      const temp = Number(sp.temp);
      if (Number.isFinite(temp)) this.state.spawn.temp = clamp(temp, 1, 8000);
      if (sp.arrange) this.state.spawn.arrange = sp.arrange;

      const set = snap.settings || {};
      if (UI.TIME_PRESETS.indexOf(Number(set.timeScale)) >= 0) this.state.timeScale = Number(set.timeScale);
      const strength = Number(set.forceStrength);
      if (Number.isFinite(strength)) this.state.settings.forceStrength = clamp(strength, 0.1, 5);
      const mult = Number(set.forceMultiplier);
      if (Number.isFinite(mult)) this.state.settings.forceMultiplier = Math.round(clamp(mult, 1, 9));
      const cap = Number(set.maxAtoms);
      if (Number.isFinite(cap)) {
        const next = Math.round(clamp(cap, UI.ATOM_CAP_MIN, UI.ATOM_CAP_MAX));
        this.state.settings.maxAtoms = next;
        if (this.world.cap !== next) this.world.setCap(next);
      }
      ['nuclearEnabled', 'radiation', 'isotopeLabels'].forEach(function (k) {
        if (typeof set[k] === 'boolean') self.state.settings[k] = set[k];
      });
      if (snap.discoveries) {
        Object.keys(snap.discoveries).forEach(function (f) {
          const d = snap.discoveries[f];
          if (!E.COMPOUND_CATALOGUE[f] || !d || typeof d !== 'object') return;
          const prev = self.discovered[f];
          self.discovered[f] = {
            name: E.COMPOUND_CATALOGUE[f],
            count: Math.max(prev ? prev.count || 0 : 0, Number(d.count) || 0, 1),
            at: Math.max(prev ? prev.at || 0 : 0, Number(d.at) || 0)
          };
        });
        this.saveDiscoveries();
      }
      this.applySettings();
      this.saveSettings();
      this.syncBrush();
      this.updateSpawnUI();
      this.resetWorldUI();
      this.autoSig = this.sceneSignature();
      this.autoElapsed = 0;
      const skipped = (snap.data.atoms || []).length - made.length;
      return { made: made, skipped: skipped };
    } finally {
      this.restoring = false;
    }
  };

  UI.prototype.saveWorld = function () {
    try {
      const snap = this.sanitizeSnapshot(this.makeSnapshot('autosave'));
      localStorage.setItem(UI.SCENE_KEY, JSON.stringify(snap));
      this.autoSig = this.sceneSignature(); this.autoElapsed = 0;
      this.updateAutosaveStatus();
      this.toast('saved ' + snap.data.atoms.length + ' atoms · ' + snap.data.bonds.length + ' bonds');
    } catch (err) { this.toast('save failed: ' + err.message); }
  };

  UI.prototype.loadWorld = function () {
    try {
      const raw = localStorage.getItem(UI.SCENE_KEY);
      if (!raw) { this.toast('no saved scene'); return; }
      const snap = this.sanitizeSnapshot(JSON.parse(raw));
      if (!snap) { this.toast('saved scene is unreadable'); return; }
      const result = this.applySnapshot(snap);
      this.toast('loaded ' + result.made.length + ' atoms' +
        (result.skipped > 0 ? ' · ' + result.skipped + ' skipped by atom limit' : ''));
    } catch (err) { this.toast('load failed: ' + err.message); }
  };

  UI.prototype.autosaveWorld = function (force) {
    if (this.restoring) return;
    try {
      const snap = this.sanitizeSnapshot(this.makeSnapshot('autosave'));
      localStorage.setItem(UI.SCENE_KEY, JSON.stringify(snap));
      this.autoSig = this.sceneSignature(); this.autoElapsed = 0;
      this.updateAutosaveStatus();
      if (force) return true;
    } catch (err) { /* storage may be full or disabled; manual save reports it */ }
    return false;
  };

  UI.prototype.autoTick = function (dt) {
    this.autoElapsed += dt;
    const changed = this.sceneSignature() !== this.autoSig;
    if ((changed && this.autoElapsed >= 2) || this.autoElapsed >= 20) this.autosaveWorld(false);
  };

  UI.prototype.uniqueSaveName = function (base) {
    const clean = String(base || 'slot').trim().slice(0, 40) || 'slot';
    if (!this.saves[clean]) return clean;
    let n = 2;
    while (this.saves[clean + ' ' + n]) n++;
    return clean + ' ' + n;
  };

  UI.prototype.saveSlot = function (name) {
    try {
      const slot = String(name || '').trim().slice(0, 40) || 'slot';
      const snap = this.sanitizeSnapshot(this.makeSnapshot(slot));
      this.saves[slot] = snap;
      this.saveSaves();
      this.renderSaves();
      this.toast('saved slot "' + slot + '" · ' + snap.data.atoms.length + ' atoms');
    } catch (err) { this.toast('save failed: ' + err.message); }
  };

  UI.prototype.loadSlot = function (name) {
    const snap = this.sanitizeSnapshot(this.saves[name]);
    if (!snap) { this.toast('slot is unreadable'); return; }
    const result = this.applySnapshot(snap);
    this.closeSaves();
    this.toast('loaded slot "' + name + '" · ' + result.made.length + ' atoms' +
      (result.skipped > 0 ? ' · ' + result.skipped + ' skipped by atom limit' : ''));
  };

  UI.prototype.deleteSlot = function (name) {
    if (!this.saves[name]) return;
    delete this.saves[name];
    this.saveSaves();
    this.renderSaves();
    this.toast('deleted slot "' + name + '"');
  };

  UI.prototype.openSaves = function () {
    const overlay = $('saves-overlay');
    if (!overlay) return;
    this.renderSaves();
    overlay.classList.remove('hidden');
    const input = $('save-slot-name');
    if (input) { input.value = ''; input.focus(); }
  };

  UI.prototype.closeSaves = function () {
    const overlay = $('saves-overlay');
    if (overlay) overlay.classList.add('hidden');
  };

  UI.prototype.renderSaves = function () {
    const host = $('saves-list');
    if (!host) return;
    host.innerHTML = '';
    this.updateAutosaveStatus();
    const names = Object.keys(this.saves).sort(function (a, b) {
      return new Date(this.saves[b].savedAt || 0) - new Date(this.saves[a].savedAt || 0);
    }.bind(this));
    if (!names.length) {
      const empty = document.createElement('div');
      empty.className = 'dim';
      empty.textContent = 'No named slots yet. Type a name and press “save slot”.';
      host.appendChild(empty);
      return;
    }
    const self = this;
    names.forEach(function (name) {
      const snap = self.saves[name];
      const row = document.createElement('div');
      row.className = 'save-row';
      const info = document.createElement('div');
      info.className = 'save-info';
      const title = document.createElement('b');
      title.textContent = name;
      const meta = document.createElement('small');
      const atoms = snap.data && snap.data.atoms ? snap.data.atoms.length : 0;
      const when = new Date(snap.savedAt || 0);
      meta.textContent = atoms + ' atoms · ' + (isNaN(when.getTime()) ? 'unknown date' : when.toLocaleString());
      info.appendChild(title); info.appendChild(document.createElement('br')); info.appendChild(meta);
      const actions = document.createElement('div');
      actions.className = 'save-actions';
      const addButton = function (label, cls, fn) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn small ' + cls; b.textContent = label;
        b.addEventListener('click', fn);
        actions.appendChild(b);
      };
      addButton('load', '', function () { self.loadSlot(name); });
      addButton('file', '', function () { self.exportSave(name); });
      addButton('del', 'danger', function () { self.deleteSlot(name); });
      row.appendChild(info); row.appendChild(actions);
      host.appendChild(row);
    });
  };

  UI.prototype.updateAutosaveStatus = function () {
    const el = $('autosave-status');
    if (!el) return;
    try {
      const raw = localStorage.getItem(UI.SCENE_KEY);
      if (!raw) { el.textContent = 'no autosave yet'; return; }
      const snap = JSON.parse(raw);
      const n = snap.data && snap.data.atoms ? snap.data.atoms.length : 0;
      const when = new Date(snap.savedAt || 0);
      el.textContent = n + ' atoms · ' + (isNaN(when.getTime()) ? 'unknown date' : when.toLocaleString());
    } catch (err) { el.textContent = 'autosave unreadable'; }
  };

  UI.prototype.exportSave = function (name) {
    try {
      const src = name ? this.saves[name] : this.makeSnapshot('autosave');
      const snap = this.sanitizeSnapshot(src);
      if (!snap) { this.toast('nothing to export'); return; }
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = String(snap.name || 'save').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'save';
      a.href = url; a.download = 'chemsim-' + slug + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      this.toast('exported "' + snap.name + '"');
    } catch (err) { this.toast('export failed: ' + err.message); }
  };

  UI.prototype.importSaveFile = function (file) {
    if (!file) return;
    const self = this;
    const read = file.text ? file.text() : new Promise(function (resolve, reject) {
      const r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error || new Error('read failed')); };
      r.readAsText(file);
    });
    read.then(function (text) {
      const snap = self.sanitizeSnapshot(JSON.parse(text));
      if (!snap) { self.toast('that file is not a CHEM//SIM save'); return; }
      const base = snap.name !== 'save' ? snap.name : file.name.replace(/\.[^.]+$/, '');
      const name = self.uniqueSaveName(base);
      snap.name = name;
      self.saves[name] = snap;
      self.saveSaves();
      self.renderSaves();
      self.toast('imported slot "' + name + '" · ' + snap.data.atoms.length + ' atoms');
    }).catch(function (err) { self.toast('import failed: ' + err.message); });
  };

  UI.prototype.clearWorld = function () {
    this.world.clear();
    this.resetWorldUI();
    this.autosaveWorld(false);
    this.toast('world cleared');
  };

  UI.prototype.togglePause = function () {
    this.state.paused = !this.state.paused;
    $('stat-paused').classList.toggle('hidden', !this.state.paused);
    $('btn-pause').textContent = this.state.paused ? '|> resume' : '|| pause';
  };

  UI.prototype.setZoomPreset = function (name) {
    const zoom = name === 'atomic' ? 13 : name === 'wide' ? 0.06 : 1.1;
    this.camera.zoom = zoom;
    document.querySelectorAll('[data-zoom]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.zoom === name);
    });
    this.toast('zoom: ' + name);
  };

  /* ---------------- command line ---------------- */
  function parseFormula(str) {
    // e.g. H2O -> [{z:1,n:2},{z:8,n:1}]
    const re = /([A-Za-z][a-z]?)(\d*)/g;
    const out = [];
    let m, lastIndex = 0;
    while ((m = re.exec(str)) !== null) {
      const norm = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
      const e = E.bySymbol.get(norm.toLowerCase());
      if (!e) return null;
      const n = m[2] ? parseInt(m[2], 10) : 1;
      // Reject absurd subscripts before materialising an atom array: a typo
      // like H999999999 used to freeze the tab before the cap check ran.
      if (!Number.isSafeInteger(n) || n < 1 || n > 1000) return null;
      out.push({ z: e.z, n: n });
      // exec() resets re.lastIndex to 0 when the loop's final call fails, so
      // remember the last SUCCESSFUL match before testing for trailing junk.
      lastIndex = re.lastIndex;
    }
    // "H2O!" and "NaCl???" must not silently spawn H2O / NaCl.
    if (lastIndex !== str.length) return null;
    return out.length ? out : null;
  }

  // parseFloat('900abc') silently becomes 900. Commands should report a typo
  // instead of applying a completely different temperature or force.
  function strictNumber(str) {
    return str != null && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(str) ? Number(str) : NaN;
  }

  UI.prototype.hideCommandSuggestions = function () {
    const host = $('cmd-suggest'), input = $('cmd-input');
    this.suggestions = []; this.suggestIdx = -1;
    if (input) input.setAttribute('aria-expanded', 'false');
    if (!host) return;
    host.innerHTML = '';
    host.classList.add('hidden');
  };

  UI.prototype.renderCommandSuggestions = function () {
    const host = $('cmd-suggest');
    if (!host) return;
    const self = this;
    host.innerHTML = '';
    this.suggestions.forEach(function (entry, i) {
      const row = document.createElement('div');
      row.className = 'cmd-suggest-row' + (i === self.suggestIdx ? ' active' : '');
      row.setAttribute('role', 'option');
      const name = document.createElement('b');
      name.textContent = entry.usage;
      const desc = document.createElement('span');
      desc.textContent = ' → ' + entry.desc;
      row.appendChild(name); row.appendChild(desc);
      // mousedown keeps the input focused instead of blurring before click.
      row.addEventListener('mousedown', function (ev) {
        ev.preventDefault();
        self.acceptCommandSuggestion(entry);
      });
      host.appendChild(row);
    });
    host.classList.toggle('hidden', this.suggestions.length === 0);
    $('cmd-input').setAttribute('aria-expanded', this.suggestions.length ? 'true' : 'false');
  };

  UI.prototype.updateCommandSuggestions = function (value) {
    const q = value.trim().toLowerCase();
    if (!q) { this.hideCommandSuggestions(); return; }
    // Command-name prefixes outrank a word that merely appears in a
    // description, so "isoto" completes to isotopes, not "spawn ... isotopes".
    const matches = COMMAND_HELP.map(function (entry) {
      const cmd = entry.cmd.toLowerCase(), usage = entry.usage.toLowerCase();
      const hay = cmd + ' ' + usage + ' ' + entry.desc.toLowerCase();
      let score = 99;
      if (cmd.indexOf(q) === 0) score = 0;
      else if (usage.indexOf(q) === 0) score = 1;
      else if (cmd.indexOf(q) >= 0) score = 2;
      else if (usage.indexOf(q) >= 0) score = 3;
      else if (hay.indexOf(q) >= 0) score = 4;
      return { entry: entry, score: score };
    }).filter(function (m) { return m.score < 99; })
      .sort(function (a, b) { return a.score - b.score; })
      .slice(0, 8);
    this.suggestions = matches.map(function (m) { return m.entry; });
    this.suggestIdx = this.suggestions.length ? 0 : -1;
    this.renderCommandSuggestions();
  };

  UI.prototype.acceptCommandSuggestion = function (entry) {
    if (!entry) return;
    const input = $('cmd-input');
    input.value = entry.insert;
    this.hideCommandSuggestions();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  };

  UI.prototype.bindCommands = function () {
    const self = this, input = $('cmd-input');
    input.addEventListener('input', function () {
      self.histIdx = self.history.length;
      self.updateCommandSuggestions(input.value);
    });
    input.addEventListener('blur', function () { self.hideCommandSuggestions(); });
    input.addEventListener('keydown', function (ev) {
      const host = $('cmd-suggest');
      const open = self.suggestions.length > 0 && host && !host.classList.contains('hidden');
      if (open && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
        ev.preventDefault();
        const dir = ev.key === 'ArrowDown' ? 1 : -1;
        self.suggestIdx = (self.suggestIdx + dir + self.suggestions.length) % self.suggestions.length;
        self.renderCommandSuggestions();
        return;
      }
      if (open && ev.key === 'Escape') {
        ev.preventDefault();
        self.hideCommandSuggestions();
        return;
      }
      if (open && ev.key === 'Tab') {
        ev.preventDefault();
        self.acceptCommandSuggestion(self.suggestions[self.suggestIdx >= 0 ? self.suggestIdx : 0]);
        return;
      }
      if (ev.key === 'Enter') {
        const cmd = input.value.trim();
        const first = cmd.split(/\s+/)[0].toLowerCase();
        // A bare prefix like "isoto" completes; a real command (even with
        // arguments) still runs immediately instead of being rewritten.
        if (open && cmd && !cmd.includes(' ') && !COMMAND_NAMES.has(first)) {
          ev.preventDefault();
          self.acceptCommandSuggestion(self.suggestions[self.suggestIdx >= 0 ? self.suggestIdx : 0]);
          return;
        }
        self.hideCommandSuggestions();
        if (cmd) {
          self.history.push(cmd);
          if (self.history.length > 100) self.history.shift();
          self.histIdx = self.history.length;
          self.runCommand(cmd);
        }
        input.value = '';
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (self.histIdx > 0) { self.histIdx--; input.value = self.history[self.histIdx]; }
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (self.histIdx < self.history.length - 1) { self.histIdx++; input.value = self.history[self.histIdx]; }
        else { self.histIdx = self.history.length; input.value = ''; }
      }
    });
  };

  UI.prototype.runCommand = function (line) {
    const parts = line.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const a = parts.slice(1);
    const world = this.world, self = this, s = this.state;
    switch (cmd) {
      case 'help':
        $('help-overlay').classList.remove('hidden');
        this.toast('commands: spawn · compound · decay · heat · charge · medium · timescale · track · zoom · save · load');
        break;
      case 'spawn': {
        const species = E.parseSpecies(a[0] || '');
        const useSpecies = !!(species && (species.ion || species.isotope));
        const parsed = useSpecies ? species.parts : parseFormula(a[0] || '');
        if (!parsed) { this.toast('unknown formula — try: spawn h2o 400 12 or spawn ^14c 20'); break; }
        const requestedAtoms = parsed.reduce(function (sum, f) { return sum + (f.n || 1); }, 0);
        if (requestedAtoms > world.cap) { this.toast('particle cap reached (' + world.cap + ')'); break; }
        const flat = [];
        parsed.forEach(function (f) { for (let k = 0; k < f.n; k++) flat.push({ z: f.z }); });
        const canonical = useSpecies ? species.formula : E.describeMolecule(flat).formula;
        let phase = null, temp = NaN, count = NaN, arrange = 'cluster';
        let idx = 1;
        const PHASES = ['solid','liquid','gas','auto'];
        const ARRANGES = ['cluster','grid','cloud','single'];
        // Ions/isotopes are usually spawned by count ("spawn ^14c 20"). A lone
        // number there is a count; a full command still reads temp then count
        // ("spawn ^14c 800 20"). Ordinary formulas keep the documented
        // temperature-first order.
        if (useSpecies && a.length === 2 && /^\d+$/.test(a[1])) {
          count = parseInt(a[1], 10);
          idx = 2;
        }
        if (idx < a.length && PHASES.indexOf(a[idx].toLowerCase()) >= 0) { phase = a[idx].toLowerCase(); idx++; }
        if (idx < a.length && !isNaN(strictNumber(a[idx]))) { temp = strictNumber(a[idx]); idx++; }
        if (idx < a.length && /^\d+$/.test(a[idx])) { count = parseInt(a[idx], 10); idx++; }
        if (idx < a.length && ARRANGES.indexOf(a[idx].toLowerCase()) >= 0) { arrange = a[idx].toLowerCase(); idx++; }
        if (idx < a.length) {
          this.toast('spawn usage: spawn FORMULA [solid|liquid|gas|auto] [K] [count] [cluster|grid|cloud|single]');
          break;
        }
        const tempGiven = !isNaN(temp);
        if (!tempGiven) temp = this.state.spawn.temp;
        if (isNaN(count) || count < 1) count = this.state.spawn.count;
        const totalAtoms = flat.length;
        if (world.particles.length + totalAtoms * count > world.cap) {
          this.toast('particle cap reached (' + world.cap + ')'); break;
        }
        let t = temp;
        if (phase && phase !== 'auto' && !tempGiven) {
          t = this.phaseTempFor(phase, canonical, flat[0].z);
        }
        const opts = { count: count, x: 0, y: 0, temp: t,
                       arrange: arrange, radius: this.state.brushRadius };
        const made = useSpecies ? world.spawnSpecies(a[0], opts)
                                : world.spawnMolecule(canonical, opts);
        if (!useSpecies && made.length && E.COMPOUND_CATALOGUE[canonical]) {
          this.discover(canonical, E.COMPOUND_CATALOGUE[canonical]);
          this.completeQuest();
        }
        const label = useSpecies ? a[0].replace('-', '−') : canonical;
        this.toast(made.length
          ? 'spawned ' + made.length + ' atoms of ' + label
          : 'no atoms spawned · brush too small or cap reached');
        this.refreshInspector(true);
        break;
      }
      case 'heat': case 'cool': {
        const t = strictNumber(a[0]);
        const targets = world.selected().length ? world.selected() : world.particles;
        if (isNaN(t)) { this.toast('usage: ' + cmd + ' <kelvin>'); break; }
        const target = clamp(t, 1, 8000);
        targets.forEach(function (p) {
          // "cool" can only lower temperature; using it with a larger number
          // used to heat atoms, which is the opposite of what it promises.
          p.temp = cmd === 'cool' ? Math.min(p.temp, target) : target;
          p.phase = E.phaseAt(p.z, p.temp); p.flash = 0.8;
        });
        this.toast((cmd === 'cool' ? 'cooled toward ' : 'heated to ') +
                   this.temp(target) + ' (' + targets.length + ' atoms)');
        this.refreshInspector(true);
        break;
      }
      case 'state': {
        const ph = a[0];
        if (!['solid','liquid','gas'].includes(ph)) { this.toast('usage: state solid|liquid|gas'); break; }
        const targets = world.selected().length ? world.selected() : world.particles;
        targets.forEach(function (p) {
          const el = E.byZ.get(p.z);
          const t = ph === 'solid' ? (el.melt || 1000) - 60 :
                    ph === 'liquid' ? ((el.melt || 500) + (el.boil || 2000)) / 2 :
                    (el.boil || 2000) + 120;
          p.temp = clamp(t, 1, 8000); p.phase = ph; p.flash = 1;
        });
        this.toast(ph + ' :: ' + targets.length + ' atoms');
        this.refreshInspector(true);
        break;
      }
      case 'charge': {
        const q = strictNumber(a[0]);
        if (isNaN(q)) { this.toast('usage: charge <value>  e.g. charge 1 or charge -1'); break; }
        const amount = clamp(q, -4, 4);
        const targets = world.selected().length ? world.selected() : world.particles;
        targets.forEach(function (p) { p.charge = amount; });
        this.toast('charge ' + amount + ' set on ' + targets.length + ' atom(s)');
        this.refreshInspector(true);
        break;
      }
      case 'force': {
        const requested = parseFloat(a[0]);
        const n = clamp(isNaN(requested) ? 100 : requested, 0, 600);
        const dx = isNaN(parseFloat(a[1])) ? 1 : parseFloat(a[1]);
        const dy = isNaN(parseFloat(a[2])) ? 0 : parseFloat(a[2]);
        const targets = world.selected().length ? world.selected() : world.particles;
        const pushed = world.applyForce(targets, dx, dy, n);
        const note = (isNaN(requested) ? ' (default 100)' : n !== requested ? ' (clamped to 0–600)' : '');
        this.toast('force ' + n + ' N [' + dx + ',' + dy + ']' + note + ' → ' +
                   pushed + ' atom' + (pushed === 1 ? '' : 's'));
        break;
      }
      case 'select':
        if (a[0] === 'all') { world.selectAll(true); }
        else if (a[0] === 'none') { world.selectAll(false); }
        else if (E.bySymbol.get((a[0] || '').toLowerCase())) {
          const z = E.bySymbol.get(a[0].toLowerCase()).z;
          world.particles.forEach(function (p) { p.selected = p.z === z; });
        } else this.toast('usage: select all|none|<element symbol>');
        this.refreshInspector(true);
        break;
      case 'tool': {
        const keys = s.settings.keys;
        const map = { select:'select', move:'move', force:'force', drop:'drop', heat:'heat', cold:'cold' };
        Object.keys(keys).forEach(function (k) { if (map[keys[k]] == null) map[keys[k]] = map[k]; });
        const name = map[a[0]] || map[(a[0] || '').toLowerCase()];
        if (name) { self.tools.setTool(name); this.toast('tool: ' + name); }
        else this.toast('tools: select move force drop heat cold');
        break;
      }
      case 'zoom': {
        if (a[0] === 'atomic' || a[0] === 'matter' || a[0] === 'wide') self.setZoomPreset(a[0]);
        else {
          const z = strictNumber(a[0]);
          if (!isNaN(z)) {
            this.camera.zoom = clamp(z, this.camera.min, this.camera.max);
            this.clearZoomActive();
            this.toast('zoom: ' + this.camera.zoom.toFixed(2));
          } else this.toast('usage: zoom atomic|matter|wide|<number>');
        }
        break;
      }
      case 'element': {
        const e = E.bySymbol.get((a[0] || '').toLowerCase());
        if (e) { this.selectElement(e.z); this.toast('element: ' + e.name); }
        else this.toast('unknown element');
        break;
      }
      case 'compound': case 'molecule': {
        const parsed = parseFormula(a[0] || '');
        if (!parsed) { this.toast('usage: compound H2O'); break; }
        const requestedAtoms = parsed.reduce(function (sum, f) { return sum + f.n; }, 0);
        if (requestedAtoms > world.cap) { this.toast('particle cap reached (' + world.cap + ')'); break; }
        const flat = [];
        parsed.forEach(function (f) { for (let k = 0; k < f.n; k++) flat.push({ z: f.z }); });
        const formula = E.describeMolecule(flat).formula;
        if (!E.COMPOUND_CATALOGUE[formula]) { this.toast('not in compound catalogue: ' + formula); break; }
        this.selectCompound(formula);
        break;
      }
      case 'count': {
        const n = strictNumber(a[0]);
        if (isNaN(n) || n < 1) { this.toast('usage: count 1–300'); break; }
        const effective = clamp(Math.round(n), 1, 300);
        this.state.spawn.count = effective;
        this.updateSpawnUI();
        this.toast('count: ' + effective + (effective !== n ? ' (clamped to 1–300)' : ''));
        break;
      }
      case 'temp': {
        const t = strictNumber(a[0]);
        if (isNaN(t)) { this.toast('usage: temp <kelvin>'); break; }
        const capped = clamp(t, 1, 6000);
        this.state.spawn.temp = capped; this.state.spawn.state = 'auto';
        this.updateSpawnUI(); this.toast('spawn temp: ' + this.temp(capped));
        break;
      }
      case 'gravity': case 'walls': case 'ambient': {
        const token = (a[0] || '').toLowerCase();
        const ON = ['on','true','1','yes'];
        const OFF = ['off','false','0','no'];
        let on;
        if (ON.indexOf(token) >= 0) on = true;
        else if (OFF.indexOf(token) >= 0) on = false;
        else { this.toast('usage: ' + cmd + ' on|off'); break; }
        if (cmd === 'gravity') { world.gravity = on; $('opt-gravity').checked = on; }
        if (cmd === 'walls') { world.walls = on; $('opt-walls').checked = on; }
        if (cmd === 'ambient') { world.ambientCooling = on; $('opt-ambient').checked = on; }
        this.toast(cmd + ': ' + (on ? 'on' : 'off'));
        break;
      }
      case 'medium': {
        if (!window.ChemEngine.MEDIUM_TYPES[(a[0] || '').toLowerCase()]) {
          this.toast('medium: vacuum | air | water | oil'); break;
        }
        this.setMedium(a[0].toLowerCase());
        break;
      }
      case 'mediumtemp': {
        const t = strictNumber(a[0]);
        if (isNaN(t)) { this.toast('usage: mediumtemp <kelvin>'); break; }
        this.setMediumTemp(t); this.toast('medium temp: ' + this.temp(this.state.mediumTemp));
        break;
      }
      case 'mediumclear': this.setMedium('vacuum'); break;
      case 'timescale': case 'time': {
        const presets = { '1':1, '60':60, '3600':3600, '86400':86400, '31536000':31536000 };
        const rate = presets[a[0]];
        if (rate == null) { this.toast('timescale: 1 | 60 | 3600 | 86400 | 31536000'); break; }
        this.setTimeScale(rate);
        break;
      }
      case 'track': {
        const target = a[0] === 'off' ? null : (s.hovered || world.selected()[0] || s.tracked);
        if (s.tracked === target || (!target && !s.tracked)) self.tools.hooks.onTrack(null);
        else self.tools.hooks.onTrack(target);
        break;
      }
      case 'decay': case 'nuclear': case 'isotope': case 'isotopes': {
        const v = (a[0] || '').toLowerCase();
        const noun = (cmd === 'isotope' || cmd === 'isotopes') ? 'isotope decay' : 'nuclear decay';
        if (v === 'now') {
          if (world.nuclearEnabled === false) {
            this.toast(noun + ' is off — type ' + cmd + ' on first');
            break;
          }
          const picked = world.selected().filter(function (p) { return p.isotopeExplicit && !p.removed; });
          const targets = picked.length ? picked : world.particles.filter(function (p) {
            return p.isotopeExplicit && !p.removed;
          });
          let forced = 0;
          targets.forEach(function (p) { if (world.forceDecay(p)) forced++; });
          this.toast(forced
            ? 'forced ' + forced + ' decay' + (forced === 1 ? '' : 's') + ' · watch for α/β/γ tracers'
            : 'select or spawn an explicit isotope first — try spawn ^14c 6');
          break;
        }
        if (v !== 'on' && v !== 'off') { this.toast('usage: ' + cmd + ' on|off|now'); break; }
        this.state.settings.nuclearEnabled = v === 'on';
        this.world.nuclearEnabled = v === 'on';
        this.applySettings(); this.saveSettings();
        this.toast(noun + ' ' + v + ' · only explicit isotopes decay');
        break;
      }
      case 'pause': this.togglePause(); break;
      case 'resume': if (this.state.paused) this.togglePause(); break;
      case 'clear': this.requestClear(); break;
      case 'save': this.saveWorld(); break;
      case 'load': this.loadWorld(); break;
      default:
        this.toast('unknown command: ' + cmd + ' (try help)');
    }
  };

  UI.prototype.toast = function (msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    const self = this;
    this.toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2600);
  };

  UI.prototype.updateStatus = function (fps) {
    $('stat-particles').textContent = this.world.particles.length + ' atom' + (this.world.particles.length === 1 ? '' : 's');
    $('stat-fps').textContent = Math.round(fps) + ' fps';
    $('stat-reactions').textContent = this.world.reactionCount + ' reaction' + (this.world.reactionCount === 1 ? '' : 's');
    $('stat-elapsed').textContent = this.formatElapsed(this.state.elapsed || 0);

    const today = this.questDateKey();
    if (this.quest.date !== today) {
      this.quest = { date: today, done: false };
      this.saveQuest();
      this.renderQuest();
    }

    // Keep the live "in world" count in step with spawning, reactions and clear.
    // Only the small count label changes here; rebuilding the whole index on
    // every 0.25 s status tick would make searching feel sluggish.
    if (this.compoundsInWorld() !== this.lastInWorld) this.updateIndexCount();

    // A reaction event carries the product formula + name; file it in the index.
    const self = this;
    let added = false;
    this.world.events.forEach(function (e) {
      if (!e.formula || !e.name || self.seenEvents.has(e)) return;
      self.seenEvents.add(e);
      if (E.COMPOUND_CATALOGUE[e.formula]) self.completeQuest();
      if (self.discover(e.formula, e.name)) added = true;
    });
    if (added) this.renderCompoundIndex();

    this.updateReactionCounts();
  };

  window.ChemUI = { UI: UI };
})();
