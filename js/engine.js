/* engine.js — camera, particles, world + particle physics. Attaches window.ChemEngine */
(function () {
  'use strict';
  const E = window.ChemElements;
  // Real index used by generic chemistry: only measured compounds get invented
  // as reaction products. Alloys are the exception because bulk solid solutions
  // are phases, not discrete molecules in a formula index.
  const REAL_COMPOUNDS = (E && E.REAL_COMPOUNDS) || {};

  function clamp(v, a, b) {
    // NaN slips through ordinary comparisons and would poison temperatures and
    // forces for the rest of the frame. Fall back to the safe lower bound.
    if (Number.isNaN(v)) return a;
    return v < a ? a : (v > b ? b : v);
  }

  // Display-only force calibration. p.mass is sqrt(atomic mass), so heavier
  // atoms gain less speed from the same push. 1 N ≈ FORCE_GAIN u/s for H.
  const FORCE_GAIN = 4;

  // The app lets the player raise or lower the foreground atom budget. Keep the
  // range bounded so a mistyped value cannot freeze the physics or fill storage.
  const MIN_ATOM_CAP = 100;
  const MAX_ATOM_CAP = 20000;

  // Physics calibration. Accelerations are in world units; these values are
  // tuned for stable 60 FPS with the spatial hash used below.
  const BOND_STIFFNESS = 150;
  const CORE_STIFFNESS = 420;
  // Vibrational damping (a dashpot along each bond). A real new bond sheds its
  // excess motion into a third body / the surroundings; without this term the
  // spring plus neighbour repulsion keeps pumping the pair until it snaps.
  const BOND_DAMP = 14;
  const ANGLE_STIFFNESS = 75;
  const LJ_EPSILON = 18;
  const METALLIC_COHESION = 26;
  // Bond energies use a kJ/mol-like unit. Their difference becomes kelvin here.
  const THERMO_SCALE = 0.8;
  // Freshly made bonds get a short grace period so a prepared molecule does
  // not shake itself apart on the very step it is created.
  const BOND_GRACE = 0.75;
  const NOBLE_Z = new Set([2, 10, 18, 36, 54, 86, 118]);
  function isNoble(p) { return !!(p && NOBLE_Z.has(p.z)); }
  // Nuclear events are visual-only tracers. They are deliberately separate from
  // the chemistry particle list: an alpha is not an atom that can bond, and a
  // gamma ray is not matter. Keeping them capped also bounds memory at high time
  // scales where a decay chain would otherwise emit thousands of glyphs.
  const MAX_RADIATION = 180;
  // Long enough to notice at normal speed, still short enough not to pile up.
  const RADIATION_LIFE = { alpha:1.8, 'beta-':1.6, 'beta+':1.6, gamma:1.1, ec:1.3 };
  function exponentialWait(halfLife) {
    if (!Number.isFinite(halfLife) || halfLife <= 0) return Infinity;
    return -Math.log(1 - Math.random()) * halfLife / Math.LN2;
  }
  // Charge carried away by each emission. Daughter atoms receive the opposite
  // delta, so parent charge + daughter change + radiation charge is conserved.
  const NUCLEAR_EMISSION = {
    alpha: { charge:2, nucleons:4 }, 'beta-': { charge:-1, nucleons:0 },
    'beta+': { charge:1, nucleons:0 }, gamma: { charge:0, nucleons:0 },
    ec: { charge:0, nucleons:0 }
  };
  // Noble / chemically inert metals do not form ordinary chemical bonds in a
  // sandbox at ordinary conditions. Gold is the classic example: it refuses to
  // oxidise or react, so it must never appear in an "oxide" or a mixed alloy.
  const INERT_METAL_Z = new Set([46, 47, 78, 79, 80]); // Pd, Ag, Pt, Au, Hg
  function isInertMetal(p) { return !!(p && INERT_METAL_Z.has(p.z)); }
  // Ionised helium can bind one proton (HeH+). Neutral helium cannot bind at all.
  function effectiveValence(p) {
    if (!p) return 0;
    if (p.z === 2 && Math.abs(p.charge) > 0.15) return 1;
    return p.valence;
  }
  // p.mass is sqrt(atomic mass), so the live heat capacity scales as A^0.25.
  // Keep product-stability estimates on the same scale; using sqrt(e.mass)
  // there made heavy products look far colder than they really become.
  function heatCapacityForZ(z) {
    const e = E.byZ.get(z);
    return 0.75 + Math.sqrt(Math.sqrt((e && e.mass) || 1)) * 0.18;
  }
  function heatCapacity(p) { return heatCapacityForZ(p.z); }

  // Highest stable oxidation-state magnitude for an element. Coordination
  // number must never inflate an atom's formal charge past what the element
  // can actually achieve: sodium is only ever +1, magnesium only +2.
  function oxidationCap(z, positive) {
    const e = E.byZ.get(z);
    if (!e) return 1;
    const vals = String(e.ox || '').split(',').map(Number).filter(function (v) {
      return isFinite(v) && (positive ? v > 0 : v < 0);
    });
    if (!vals.length) return 1;
    return positive ? Math.max.apply(null, vals) : -Math.min.apply(null, vals);
  }

  // Structured reactions with real stoichiometry and thermodynamics.
  //
  //   reactants/products : [{ f:speciesFormula, n:coefficient }]  (fully balanced)
  //   Tact               : ignition temperature, K. Below it the reaction is
  //                        forbidden however close the particles are.
  //   Ea                 : Arrhenius activation energy in kelvin; the rate is
  //                        rate * exp(-Ea/T), so it rises exponentially with T.
  //   dH                 : enthalpy change, kJ per reaction event. Negative is
  //                        exothermic (heat is released to products + neighbours);
  //                        positive is endothermic (the region cools).
  //   mode               : radical | synthesis | oxidation | redox | alloy
  //   surface/passivate  : oxide grows only on an exposed metal atom and then
  //                        shields the interior until breakdown/diffusion heat.
  //   target             : a required bonded species (e.g. an Fe2O3 grain).
  //
  // Species are written as element symbols for free atoms (H, O, Zn) or formulas
  // for bonded groups (H2O, Fe2O3). Reactant and product atoms are counted, so
  // mass is conserved by construction and excess atoms are never consumed.
  function sym(z) { const e = E.byZ.get(z); return e ? e.symbol : 'X'; }
  const REACTIONS = [
    // Radical recombination: free radicals recombine readily, even when cold.
    { id:'h2',   a:1,  b:1,  reactants:[{f:'H',n:2}],  products:[{f:'H2',n:1}],  Tact:20,  Ea:120,  dH:-436, rate:8,  label:'H + H -> H2',   mode:'radical' },
    { id:'cl2',  a:17, b:17, reactants:[{f:'Cl',n:2}], products:[{f:'Cl2',n:1}], Tact:20,  Ea:150,  dH:-243, rate:8,  label:'Cl + Cl -> Cl2', mode:'radical' },
    { id:'o2',   a:8,  b:8,  reactants:[{f:'O',n:2}],  products:[{f:'O2',n:1}],  Tact:20,  Ea:150,  dH:-498, rate:8,  label:'O + O -> O2',   mode:'radical' },
    { id:'n2',   a:7,  b:7,  reactants:[{f:'N',n:2}],  products:[{f:'N2',n:1}],  Tact:20,  Ea:180,  dH:-945, rate:8,  label:'N + N -> N2',   mode:'radical' },

    // Free-atom recombination / atom-transfer chemistry. These dH values are
    // GAS-PHASE atomisation-corrected enthalpies (bond energies), not the
    // textbook ΔH°f from H2/O2/Cl2 and solid metal. The molecular equations with
    // textbook enthalpies live in the compound block below.
    { id:'hcl',  a:1,  b:17, reactants:[{f:'H',n:1},{f:'Cl',n:1}], products:[{f:'HCl',n:1}], Tact:420, Ea:850,  dH:-431, rate:60, label:'H + Cl -> HCl', mode:'synthesis' },
    { id:'hf',   a:1,  b:9,  reactants:[{f:'H',n:1},{f:'F',n:1}],  products:[{f:'HF',n:1}],  Tact:350, Ea:700,  dH:-565, rate:60, label:'H + F -> HF',     mode:'synthesis' },
    { id:'hbr',  a:1,  b:35, reactants:[{f:'H',n:1},{f:'Br',n:1}], products:[{f:'HBr',n:1}], Tact:480, Ea:900,  dH:-366, rate:60, label:'H + Br -> HBr',   mode:'synthesis' },
    { id:'nacl', a:11, b:17, reactants:[{f:'Na',n:1},{f:'Cl',n:1}],products:[{f:'NaCl',n:1}],Tact:380, Ea:700,  dH:-412, rate:60, label:'Na + Cl -> NaCl (gas-phase ion pair)', mode:'synthesis' },
    { id:'h2o',  a:1,  b:8,  reactants:[{f:'H',n:2},{f:'O',n:1}],  products:[{f:'H2O',n:1}], Tact:650, Ea:1300, dH:-926, rate:60, label:'2 H + O -> H2O',   mode:'synthesis' },
    { id:'co',   a:6,  b:8,  reactants:[{f:'C',n:1},{f:'O',n:1}],  products:[{f:'CO',n:1}],  Tact:900, Ea:1700, dH:-1072,rate:60, label:'C + O -> CO',      mode:'synthesis' },
    { id:'mgo',  a:12, b:8,  reactants:[{f:'Mg',n:1},{f:'O',n:1}], products:[{f:'MgO',n:1}], Tact:900, Ea:1500, dH:-360, rate:60, label:'Mg + O -> MgO',    mode:'oxidation' },
    { id:'feo',  a:26, b:8,  reactants:[{f:'Fe',n:1},{f:'O',n:1}], products:[{f:'FeO',n:1}], Tact:1100,Ea:1900, dH:-400, rate:60, label:'Fe + O -> FeO',    mode:'oxidation' },
    { id:'fecl3',a:26, b:17, reactants:[{f:'Fe',n:1},{f:'Cl',n:3}],products:[{f:'FeCl3',n:1}],Tact:520, Ea:1000, dH:-1000,rate:60, label:'Fe + 3 Cl -> FeCl3', mode:'synthesis' },
    { id:'fe2o3',a:26, b:8,  reactants:[{f:'Fe',n:2},{f:'O',n:3}], products:[{f:'Fe2O3',n:1}],Tact:950, Ea:1900, dH:-2320,rate:60, label:'2 Fe + 3 O -> Fe2O3', mode:'oxidation' },
    { id:'nh3',  a:7,  b:1,  reactants:[{f:'N',n:1},{f:'H',n:3}],  products:[{f:'NH3',n:1}], Tact:650, Ea:1400, dH:-1170,rate:60, label:'N + 3 H -> NH3',    mode:'synthesis' },
    { id:'ch4',  a:6,  b:1,  reactants:[{f:'C',n:1},{f:'H',n:4}],  products:[{f:'CH4',n:1}], Tact:820, Ea:1600, dH:-1650,rate:60, label:'C + 4 H -> CH4',    mode:'synthesis' },

    // Surface passivation: a thin, self-limiting oxide film at low temperature.
    // Atomisation-corrected: free O radicals release more heat than O2.
    { id:'zno',  a:30, b:8,  reactants:[{f:'Zn',n:1},{f:'O',n:1}], products:[{f:'ZnO',n:1}], Tact:250, Ea:450, dH:-730,  rate:30, label:'Zn + O -> ZnO (passivating)', mode:'oxidation', surface:true, passivate:true },
    { id:'ta2o5',a:73, b:8,  reactants:[{f:'Ta',n:2},{f:'O',n:5}], products:[{f:'Ta2O5',n:1}],Tact:250, Ea:520, dH:-4120,rate:20, label:'2 Ta + 5 O -> Ta2O5 (passivating)', mode:'oxidation', surface:true, passivate:true },
    { id:'al2o3',a:13, b:8,  reactants:[{f:'Al',n:2},{f:'O',n:3}], products:[{f:'Al2O3',n:1}],Tact:250, Ea:480, dH:-2850,rate:20, label:'2 Al + 3 O -> Al2O3 (passivating)', mode:'oxidation', surface:true, passivate:true },
    // Uranium does form an oxide, but it is non-adherent and spalls: it never
    // becomes a protective film, so bulk oxidation is allowed once warm.
    { id:'uo2',  a:92, b:8,  reactants:[{f:'U',n:1},{f:'O',n:2}],  products:[{f:'UO2',n:1}], Tact:400, Ea:600, dH:-2120,rate:40, label:'U + 2 O -> UO2', mode:'oxidation' },
    // Cr and Mn use their common stable oxides, not the maximum-valence formulas
    // a naive valence product would invent (CrO3 / Mn2O7).
    { id:'cr2o3',a:24, b:8,  reactants:[{f:'Cr',n:2},{f:'O',n:3}],  products:[{f:'Cr2O3',n:1}], Tact:900, Ea:1600, dH:-2680,rate:30, label:'2 Cr + 3 O -> Cr2O3 (passivating)', mode:'oxidation', surface:true, passivate:true },
    { id:'mno2', a:25, b:8,  reactants:[{f:'Mn',n:1},{f:'O',n:2}],  products:[{f:'MnO2',n:1}],  Tact:650, Ea:1200, dH:-1300,rate:30, label:'Mn + 2 O -> MnO2 (passivating)', mode:'oxidation', surface:true, passivate:true },

    // Thermite / redox: need an intact oxide grain AND a real ignition source.
    // Real thermite is lit by a magnesium fuse (~1200 °C), not by simple contact.
    { id:'zn thermite', a:30, b:26, reactants:[{f:'Zn',n:3},{f:'Fe2O3',n:1}], products:[{f:'ZnO',n:3},{f:'Fe',n:2}], Tact:1180, Ea:2500, dH:-220, rate:60, label:'3 Zn + Fe2O3 -> 3 ZnO + 2 Fe', mode:'redox', target:'Fe2O3' },
    { id:'al thermite', a:13, b:26, reactants:[{f:'Al',n:2},{f:'Fe2O3',n:1}], products:[{f:'Al2O3',n:1},{f:'Fe',n:2}],Tact:1470, Ea:2800, dH:-852, rate:60, label:'2 Al + Fe2O3 -> Al2O3 + 2 Fe', mode:'redox', target:'Fe2O3' },
    { id:'u thermite',  a:92, b:26, reactants:[{f:'U',n:3},{f:'Fe2O3',n:2}], products:[{f:'UO2',n:3},{f:'Fe',n:4}],Tact:1200, Ea:2600, dH:-1607, rate:60, label:'3 U + 2 Fe2O3 -> 3 UO2 + 4 Fe', mode:'redox', target:'Fe2O3' },

    // Whole-molecule (compound + compound) reactions. These consume intact
    // spawned molecules rather than requiring them to dissociate into free
    // atoms first, so e.g. a cloud of H2 + Cl2 converts straight to HCl. Each
    // is still ignition-gated, Arrhenius-paced and atom-balanced. `compound:true`
    // makes the matcher use each group's full formula (H2, O2, CH4) instead of
    // the elemental label a free atom would report. H2/O2 uses its real
    // autoignition point (~800 K); the Haber-style NH3 recipe stays a simplified
    // demonstration because the real process also needs iron catalyst + pressure.
    { id:'cmp h2cl2', a:1,  b:17, reactants:[{f:'H2',n:1},{f:'Cl2',n:1}], products:[{f:'HCl',n:2}],                    Tact:420, Ea:850,  dH:-185, rate:60, label:'H2 + Cl2 -> 2 HCl',                 mode:'compound', compound:true },
    { id:'cmp h2o',   a:1,  b:8,  reactants:[{f:'H2',n:2},{f:'O2',n:1}],   products:[{f:'H2O',n:2}],                    Tact:800, Ea:1300, dH:-572, rate:60, label:'2 H2 + O2 -> 2 H2O',               mode:'compound', compound:true },
    { id:'cmp nh3',   a:7,  b:1,  reactants:[{f:'N2',n:1},{f:'H2',n:3}],   products:[{f:'NH3',n:2}],                    Tact:650, Ea:1400, dH:-92,  rate:60, label:'N2 + 3 H2 -> 2 NH3',               mode:'compound', compound:true, pressureBar:200 },
    { id:'cmp ch4',   a:6,  b:8,  reactants:[{f:'CH4',n:1},{f:'O2',n:2}],  products:[{f:'CO2',n:1},{f:'H2O',n:2}],      Tact:850, Ea:1600, dH:-890, rate:60, label:'CH4 + 2 O2 -> CO2 + 2 H2O',       mode:'compound', compound:true },
    { id:'cmp co2',   a:6,  b:8,  reactants:[{f:'CO',n:2},{f:'O2',n:1}],   products:[{f:'CO2',n:2}],                    Tact:900, Ea:1500, dH:-566, rate:60, label:'2 CO + O2 -> 2 CO2',               mode:'compound', compound:true },
    { id:'cmp co',    a:6,  b:8,  reactants:[{f:'C',n:1},{f:'O2',n:1}],    products:[{f:'CO2',n:1}],                    Tact:900, Ea:1500, dH:-394, rate:60, label:'C + O2 -> CO2',                   mode:'compound', compound:true },

    // Zero-barrier gas-phase acid/base association. NH3 and HCl are both real
    // catalogue molecules at 293 K: ΔH ≈ -176 kJ/mol, ΔS ≈ -285 J/mol/K, so
    // ΔG ≈ -91 kJ/mol and the white smoke forms on contact without ignition.
    // The reverse rule only becomes favourable near NH4Cl's decomposition point.
    { id:'cmp nh3hcl', a:7, b:1,  reactants:[{f:'NH3',n:1},{f:'HCl',n:1}],  products:[{f:'NH4Cl',n:1}],             Tact:0,   Ea:0,    dH:-176, rate:120, instant:true, label:'NH3 + HCl -> NH4Cl',             mode:'compound', compound:true },
    { id:'cmp nh4cl decomp', a:7, b:1, reactants:[{f:'NH4Cl',n:1}],        products:[{f:'NH3',n:1},{f:'HCl',n:1}], Tact:611, Ea:900, dH:176,  rate:60,  label:'NH4Cl -> NH3 + HCl',             mode:'compound', compound:true, reverse:true },

    // Metal + O2 molecules with textbook ΔH°f values. Free-atom rules above
    // carry atomisation-corrected heats; these consume an intact O2 group, so
    // the equation and the enthalpy finally describe the same reaction.
    { id:'mol mgo',  a:12, b:8, reactants:[{f:'Mg',n:2},{f:'O2',n:1}], products:[{f:'MgO',n:2}],   Tact:900,  Ea:1500, dH:-1204,rate:60, label:'2 Mg + O2 -> 2 MgO',   mode:'compound', compound:true },
    { id:'mol feo',  a:26, b:8, reactants:[{f:'Fe',n:2},{f:'O2',n:1}], products:[{f:'FeO',n:2}],   Tact:1100, Ea:1900, dH:-544, rate:60, label:'2 Fe + O2 -> 2 FeO',   mode:'compound', compound:true },
    { id:'mol fe2o3',a:26, b:8, reactants:[{f:'Fe',n:4},{f:'O2',n:3}], products:[{f:'Fe2O3',n:2}], Tact:950,  Ea:1900, dH:-1648,rate:60, label:'4 Fe + 3 O2 -> 2 Fe2O3', mode:'compound', compound:true },
    { id:'mol zno',  a:30, b:8, reactants:[{f:'Zn',n:2},{f:'O2',n:1}], products:[{f:'ZnO',n:2}],   Tact:250,  Ea:450,  dH:-696, rate:30, label:'2 Zn + O2 -> 2 ZnO (passivating)', mode:'compound', compound:true, surface:true, passivate:true },
    { id:'mol ta2o5',a:73, b:8, reactants:[{f:'Ta',n:4},{f:'O2',n:5}], products:[{f:'Ta2O5',n:2}], Tact:250,  Ea:520,  dH:-4092,rate:20, label:'4 Ta + 5 O2 -> 2 Ta2O5 (passivating)', mode:'compound', compound:true, surface:true, passivate:true },
    { id:'mol al2o3',a:13, b:8, reactants:[{f:'Al',n:4},{f:'O2',n:3}], products:[{f:'Al2O3',n:2}], Tact:250,  Ea:480,  dH:-3351,rate:20, label:'4 Al + 3 O2 -> 2 Al2O3 (passivating)', mode:'compound', compound:true, surface:true, passivate:true },
    { id:'mol uo2',  a:92, b:8, reactants:[{f:'U',n:1},{f:'O2',n:1}], products:[{f:'UO2',n:1}],    Tact:400,  Ea:600,  dH:-1085,rate:40, label:'U + O2 -> UO2',   mode:'compound', compound:true },
    { id:'mol cr2o3',a:24, b:8, reactants:[{f:'Cr',n:4},{f:'O2',n:3}], products:[{f:'Cr2O3',n:2}],  Tact:900,  Ea:1600, dH:-2278,rate:30, label:'4 Cr + 3 O2 -> 2 Cr2O3 (passivating)', mode:'compound', compound:true, surface:true, passivate:true },
    { id:'mol mno2', a:25, b:8, reactants:[{f:'Mn',n:1},{f:'O2',n:1}], products:[{f:'MnO2',n:1}],    Tact:650,  Ea:1200, dH:-520, rate:30, label:'Mn + O2 -> MnO2 (passivating)', mode:'compound', compound:true, surface:true, passivate:true }
  ];
  // Reactive metals with a stoichiometric oxide must use their named oxidation
  // rule; a generic 1:1 metal+oxygen bond would invent impossible formulas.
  const OXIDE_METALS = new Set(Object.keys(E.METAL_OXIDES).map(Number));
  // Protective oxide scales are extended solid networks. Their survival is
  // governed by METAL_OXIDES[].breakdown, not by a molecular decomposition
  // temperature; applying both gates made hot manganese refuse to oxidise.
  const NETWORK_OXIDE_FORMULAS = new Set(Object.keys(E.METAL_OXIDES).map(function (z) {
    return E.METAL_OXIDES[z].oxide;
  }));
  // The medium is a global environment, not a paintbrush. Each preset spawns a
  // faint cloud of real background particles that exchange heat and nudge the
  // foreground atoms. `count` is the number of background atoms in the volume.
  const MEDIUM_TYPES = {
    vacuum: { label:'Vacuum', color:'#4b5b66', drag:1.000, cool:0.00, temp:3,   liquid:false,
              count:0,   zs:[],                 speed:0,  alpha:0.00 },
    air:    { label:'Air',    color:'#4a8fa8', drag:0.985, cool:0.10, temp:293, liquid:false,
              count:170, zs:[7,8,8,14],         speed:34, alpha:0.16 },
    water:  { label:'Water',  color:'#2f6fd0', drag:0.900, cool:0.85, temp:293, liquid:true,
              count:320, zs:[8,8,1,1],          speed:16, alpha:0.20 },
    oil:    { label:'Oil',    color:'#a8862f', drag:0.860, cool:0.45, temp:293, liquid:true,
              count:280, zs:[6,6,1,1,1],        speed:12, alpha:0.24 }
  };
  function pairKey(a, b) { return Math.min(a, b) * 119 + Math.max(a, b); }
  const REACTIONS_BY_PAIR = new Map();
  const NAMED_PAIRS = new Set();
  const COMPOUND_Z = new Set();
  REACTIONS.forEach(function (r) {
    const key = pairKey(r.a, r.b);
    NAMED_PAIRS.add(key);
    if (r.mode === 'compound') { COMPOUND_Z.add(r.a); COMPOUND_Z.add(r.b); }
    if (!REACTIONS_BY_PAIR.has(key)) REACTIONS_BY_PAIR.set(key, []);
    REACTIONS_BY_PAIR.get(key).push({ rule: r, swapped: false });
    if (r.a !== r.b) REACTIONS_BY_PAIR.get(key).push({ rule: r, swapped: true });
  });
  // Whole-molecule recipes win for their element pair: if intact H2 + Cl2 are
  // touching, convert them directly rather than letting a free-atom rule tear
  // them apart first. Bigger specific recipes (Fe2O3, thermite) also outrank
  // smaller ones (FeO) so a stray two-body guess cannot steal their atoms.
  REACTIONS_BY_PAIR.forEach(function (list) {
    list.sort(function (x, y) {
      const cx = x.rule.compound ? 1 : 0, cy = y.rule.compound ? 1 : 0;
      if (cx !== cy) return cy - cx;
      const nx = x.rule.reactants.reduce(function (s, r) { return s + r.n; }, 0);
      const ny = y.rule.reactants.reduce(function (s, r) { return s + r.n; }, 0);
      return ny - nx;
    });
  });
  const SIGMA_CACHE = new Float32Array(119 * 119);
  const LENGTH_CACHE = new Float32Array(119 * 119 * 4);
  const GENERIC_RULES = new Map();
  // Element-pair facts (formula, name, activation data) never change at
  // runtime. Cache them once so the reaction scan stops rebuilding the same
  // generic recipe for thousands of cold particle pairs every frame.
  const GENERIC_TEMPLATES = new Map();
  const SINGLE_DESCRIPTIONS = new Map();
  const PRODUCT_STABILITY_CACHE = new Map();
  const PRODUCT_BUILD_CACHE = new Map();
  let PRODUCT_TEST_WORLD = null;

  // Numeric spatial-hash key. String keys ("x,y") are rebuilt tens of
  // thousands of times per frame in dense scenes; integer keys are not.
  function cellKey(cx, cy) { return (cx + 32768) * 65536 + (cy + 32768); }

  function gcd2(a, b) { while (b) { const t = a % b; a = b; b = t; } return a; }

  // Arrhenius rate constant. Hard-gated by Tact in react(), this only describes
  // how steeply the rate climbs once the reaction is thermodynamically allowed.
  function arrhenius(rule, T) {
    return (rule.rate || 60) * Math.exp(-(rule.Ea || 0) / Math.max(1, T));
  }
  // Effective local temperature including the collision's kinetic energy, so a
  // high-energy impact can ignite a reaction even just below the bulk threshold.
  function effectiveTemp(p, q) {
    // Ignition is governed by the LOCAL TEMPERATURE, which is what the heat
    // tool raises. The engine's thermal jitter produces large instantaneous
    // collision energies even when cold, so using those to supply activation
    // would let a room-temperature mixture ignite itself. A high-energy heat
    // source works by heating the region above Tact; collision energy remains
    // relevant only to mechanical bond breaking (see updateBonds).
    return Math.max(p.temp, q.temp);
  }

  // Build a conservative generic reaction for element pairs with no named rule.
  // A non-metal compound must appear in the downloaded real-compound index; the
  // old valence-only generator invented chemistry such as CrO3, Mn2O7 and other
  // plausible-looking formulas that are not the phases that actually form.
  // Alloys stay phase-based and require one molten component in react().
  // Only particle state that can vary (ionised helium, bonded groups) is left
  // for the wrapper. Everything derived from the element pair is cached.
  function genericTemplate(za, zb) {
    const cacheKey = za * 119 + zb;
    const cached = GENERIC_TEMPLATES.get(cacheKey);
    if (cached) return cached;
    const key = pairKey(za, zb);
    let result = { blocked: true };
    if (!NAMED_PAIRS.has(key)) {
      const ea = E.byZ.get(za), eb = E.byZ.get(zb);
      if (ea && eb) {
        const ma = E.isMetal(ea), mb = E.isMetal(eb);
        const alloy = ma && mb;
        const va = Math.max(1, ea.valence || 1), vb = Math.max(1, eb.valence || 1);
        const g = gcd2(va, vb), na = vb / g, nb = va / g;
        if (na + nb <= 14) { // runaway combinatorics; not a real small molecule
          let firstZ = za, secondZ = zb, fa = na, fb = nb;
          // Formula order: metal first; otherwise the less electronegative element.
          if (!ma && mb || (!ma && !mb && (ea.en == null ? 99 : ea.en) > (eb.en == null ? 99 : eb.en))) {
            firstZ = zb; secondZ = za; fa = nb; fb = na;
          }
          let formula = sym(firstZ) + (fa > 1 ? fa : '') + sym(secondZ) + (fb > 1 ? fb : '');
          // An indexed protective oxide is the phase that really grows; never
          // substitute the maximum-valence stoichiometry for that metal.
          let oxygenMetal = null;
          if (!alloy && (za === 8 || zb === 8)) {
            const mz = za === 8 ? zb : za;
            oxygenMetal = E.METAL_OXIDES[mz] || null;
            if (oxygenMetal) formula = oxygenMetal.oxide;
          }
          if (!alloy && !REAL_COMPOUNDS[formula]) formula = null; // no invented compounds
          if (formula) {
            const parts = E.parseCatalogueFormula ? E.parseCatalogueFormula(formula) : null;
            if (parts && parts.length >= 2) {
              const need = {};
              parts.forEach(function (x) { need[x.z] = (need[x.z] || 0) + 1; });
              const real = REAL_COMPOUNDS[formula];
              const label = alloy ? E.nameForFormula(formula) + ' formation'
                                  : (real && real.name ? real.name : E.nameForFormula(formula)) + ' synthesis';
              result = {
                blocked: false, key: key, need: need, formula: formula, label: label,
                Tact: alloy ? Math.min(ea.melt || 1500, eb.melt || 1500)
                            : (real && real.melt ? Math.max(150, real.melt * 0.25) : 150),
                Ea: 260, dH: -E.bondEnergy(za, zb) * 0.6, rate: 30,
                mode: alloy ? 'alloy' : 'synthesis',
                surface: !!oxygenMetal && !!oxygenMetal.passive,
                passivate: !!oxygenMetal && !!oxygenMetal.passive
              };
            }
          }
        }
      }
    }
    GENERIC_TEMPLATES.set(cacheKey, result);
    return result;
  }

  function genericRuleFor(world, p, q) {
    const t = genericTemplate(p.z, q.z);
    if (t.blocked) return [];
    // Ionised helium is the only element whose usable valence depends on live
    // particle state, so keep this check outside the cached template.
    if (!effectiveValence(p) || !effectiveValence(q)) return [];
    function reactantSpec(particle) {
      const label = speciesLabel(world, particle);
      const lp = E.parseCatalogueFormula ? E.parseCatalogueFormula(label) : null;
      if (!lp || lp.some(function (x) { return x.z !== particle.z; })) return null;
      const per = lp.length;
      if (!t.need[particle.z] || t.need[particle.z] % per) return null;
      return { f: label, n: t.need[particle.z] / per };
    }
    const rp = reactantSpec(p), rq = reactantSpec(q);
    if (!rp || !rq) return []; // cannot supply the balanced stoichiometry from these groups
    const rule = {
      id:'generic:' + t.key, a:p.z, b:q.z,
      reactants:[rp, rq],
      products:[{ f:t.formula, n:1 }],
      Tact:t.Tact, Ea:t.Ea, dH:t.dH, rate:t.rate,
      label:t.label, mode:t.mode,
      surface:t.surface, passivate:t.passivate,
      generic: true
    };
    return [{ rule: rule, swapped: false }];
  }

  // A free atom is labelled by its symbol; a bonded multi-element group by its
  // formula. A same-element cluster (a metal lattice, O2) counts as that element
  // so a surface metal atom can still take part in oxidation / alloying.
  function speciesLabel(world, particle) {
    if (!particle.bonds.length) return sym(particle.z);
    const desc = E.describeMolecule(world.moleculeOf(particle));
    if (desc && desc.zs.length > 1) return desc.formula;
    return sym(particle.z);
  }

  /* ---------------- Camera ---------------- */
  function Camera() {
    this.x = 0; this.y = 0; this.zoom = 1.1;
    this.min = 0.02; this.max = 34;
  }
  Camera.prototype.toScreen = function (wx, wy, vp) {
    return { x: (wx - this.x) * this.zoom + vp.w / 2, y: (wy - this.y) * this.zoom + vp.h / 2 };
  };
  Camera.prototype.toWorld = function (sx, sy, vp) {
    return { x: (sx - vp.w / 2) / this.zoom + this.x, y: (sy - vp.h / 2) / this.zoom + this.y };
  };
  Camera.prototype.zoomAt = function (sx, sy, factor, vp) {
    const before = this.toWorld(sx, sy, vp);
    this.zoom = clamp(this.zoom * factor, this.min, this.max);
    const after = this.toWorld(sx, sy, vp);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
  };
  Camera.prototype.panScreen = function (dx, dy) {
    this.x -= dx / this.zoom; this.y -= dy / this.zoom;
  };

  /* ---------------- Particle ---------------- */
  let NEXT_ID = 1;
  function Particle(z, x, y, temp, massNumber, isomer) {
    const e = E.byZ.get(z) || E.byZ.get(1);
    this.id = NEXT_ID++;
    // A reaction scan can still hold a reference to an atom removed earlier in
    // the same frame. Particles start outside a world; add() marks them live
    // and remove() marks them stale so applyReaction can reject both cases
    // instead of "consuming" one atom twice and spawning replacements.
    this.removed = true;
    this.z = e.z;
    this.x = x; this.y = y;
    this.vx = 0; this.vy = 0;
    // Never let a bad caller inject NaN/Infinity or an impossible temperature
    // into the simulation — it would propagate into jitter and phase logic.
    this.temp = clamp(temp == null ? 293 : temp, 1, 8000);
    this.phase = E.phaseAt(this.z, this.temp);
    this.radius = clamp(3.2 + e.period * 0.9 - e.group * 0.06, 3, 9);
    this.mass = Math.sqrt(e.mass);
    this.flash = 0;
    this.bonds = [];
    this.bondMeta = {};
    this.charge = 0;
    // Noble gases really have zero covalent capacity — do not turn 0 into 1.
    this.valence = e.valence == null ? 0 : e.valence;
    this.en = e.en == null ? 1.3 : e.en;
    this._metal = E.isMetal(e);
    this.reactCooldown = 0;
    this.selected = false;
    this.spin = Math.random() * Math.PI * 2;
    this.fixed = false;
    this.held = false; // move tool: ignore physics and stay under the cursor
    this.unstable = false;   // antibonding attempt / exotic ion in a dense medium
    this.decayAt = 0;        // simulation time at which an unstable group falls apart
    this.stability = 'stable'; // stable | excited | unstable | decaying
    // Surface / passivation state for reactive metals.
    this.surface = true;     // exposed to gas or empty space (few metal neighbours)
    this.passivated = false; // already carries a protective oxide film
    this.shielded = false;   // sits beneath a passivating film (low-T bulk blocked)
    // Nuclear identity. The neutral element still drives all chemistry; these
    // fields only drive isotope labels, decay timing and radiation events.
    this.massNumber = Number.isInteger(massNumber)
      ? clamp(massNumber, 1, 294) : E.commonMassNumber(this.z);
    this.isomer = isomer || '';
    this.isotopeExplicit = massNumber != null || !!isomer;
    this.nuclearHalfLife = Infinity;
    this.nuclearTimer = Infinity;
    this.resetNuclearClock();
  }
  Particle.prototype.resetNuclearClock = function () {
    // Ordinary chemical atoms are stable for the sandbox's chemistry rules.
    // Only an explicitly spawned isotope (or a daughter of one) runs a nuclear
    // clock, so heating iron, uranium or actinium never silently changes the
    // element balance of a chemistry experiment.
    if (!this.isotopeExplicit) {
      this.nuclearHalfLife = Infinity;
      this.nuclearTimer = Infinity;
      return;
    }
    const info = E.isotopeInfo(this.z, this.massNumber, this.isomer);
    this.nuclearHalfLife = info ? info.demoHalfLife : Infinity;
    this.nuclearTimer = info ? exponentialWait(info.demoHalfLife) : Infinity;
  };
  // Transmutation happens in place so selection, tracking and camera state stay
  // attached to the atom. Every element-derived field is rebuilt from the new Z.
  Particle.prototype.setIsotope = function (z, a, isomer, explicit) {
    this.z = E.byZ.get(z) ? z : this.z;
    this.massNumber = Number.isInteger(a) ? clamp(a, 1, 294) : E.commonMassNumber(this.z);
    this.isomer = isomer || '';
    this.isotopeExplicit = explicit !== false;
    const e = E.byZ.get(this.z);
    this.radius = clamp(3.2 + e.period * 0.9 - e.group * 0.06, 3, 9);
    this.mass = Math.sqrt(e.mass);
    this.valence = e.valence == null ? 0 : e.valence;
    this.en = e.en == null ? 1.3 : e.en;
    this._metal = E.isMetal(e);
    this.phase = E.phaseAt(this.z, this.temp);
    this.resetNuclearClock();
  };
  Particle.prototype.clone = function () {
    const p = new Particle(this.z, this.x, this.y, this.temp);
    p.vx = this.vx; p.vy = this.vy;
    p.phase = this.phase; p.radius = this.radius;
    p.charge = this.charge;
    p.valence = this.valence;
    p.en = this.en;
    p.unstable = this.unstable; p.decayAt = this.decayAt; p.stability = this.stability;
    p.surface = this.surface; p.passivated = this.passivated; p.shielded = this.shielded;
    p.massNumber = this.massNumber; p.isomer = this.isomer;
    p.isotopeExplicit = this.isotopeExplicit;
    // A copy is a fresh atom: keep the isotope, restart its private clock. Two
    // pasted 14C atoms decaying on the same frame would look like a bug.
    p.resetNuclearClock();
    p.selected = true;
    return p;
  };

  /* ---------------- World ---------------- */
  function World() {
    this.particles = [];
    this.grid = new Map();
    this.gridSize = 34;
    this.ambient = 293;
    this.gravity = false;
    this.walls = true;
    this.ambientCooling = true;
    this.bounds = { minX: -900, maxX: 900, minY: -560, maxY: 560 };
    this.time = 0;
    this.cap = 3500;
    this.heatPulse = 0;
    this.events = [];
    this.reactionCount = 0;
    this.phaseTimer = 0;
    this.reactTimer = 0;
    // Global medium: faint background atoms, never painted and never counted
    // as foreground matter (stats, cap, save and copy ignore this array).
    this.mediumParticles = [];
    this.mediumType = 'vacuum'; // the app selects a real medium at startup
    this.mediumTemp = 293;
    this.mediumTimer = 0;
    this.rippleRadius = 70; // world units; renderer updates it from camera zoom
    this.thirdBody = true; // realistic termolecular stabilisation (UI can relax it)
    this.nuclearEnabled = true; // UI setting; chemistry stays unchanged when off
    this.radiation = []; // visual tracers only · never saved or counted as atoms
    this.setMedium('vacuum');
  }

  World.prototype.mediumInfo = function () {
    return MEDIUM_TYPES[this.mediumType] || MEDIUM_TYPES.vacuum;
  };
  // Switch environment. Background particles are rebuilt so changing from air
  // to water visibly changes the density of faint atoms behind the scene.
  World.prototype.setMedium = function (type) {
    if (!MEDIUM_TYPES[type]) type = 'air';
    this.mediumType = type;
    const info = MEDIUM_TYPES[type], b = this.bounds;
    const list = [];
    for (let i = 0; i < info.count; i++) {
      const z = info.zs[i % info.zs.length];
      const e = E.byZ.get(z);
      const a = Math.random() * Math.PI * 2;
      list.push({
        z: z,
        x: b.minX + Math.random() * (b.maxX - b.minX),
        y: b.minY + Math.random() * (b.maxY - b.minY),
        vx: Math.cos(a) * info.speed * (0.3 + Math.random() * 0.7),
        vy: Math.sin(a) * info.speed * (0.3 + Math.random() * 0.7),
        temp: this.mediumTemp,
        radius: e && e.period ? 2.2 + e.period * 0.18 : 3,
        flash: 0
      });
    }
    this.mediumParticles = list;
    return list;
  };
  World.prototype.setMediumTemp = function (t) {
    this.mediumTemp = clamp(t, 1, 8000);
    this.mediumParticles.forEach(function (m) { m.temp = this.mediumTemp; }, this);
  };
  // Global descriptor used by the old drag/cooling code paths.
  World.prototype.mediumAt = function () {
    return { type: this.mediumType, temp: this.mediumTemp };
  };

  // Merge identical reactions that happen close together into one event so a
  // busy chain reaction shows a single "×N" ripple instead of dozens. The
  // cluster radius tracks zoom: far out, a whole field of H+H events becomes
  // one ripple; up close, each event gets its own marker.
  World.prototype.emit = function (x, y, label, formula, name) {
    const key = label + '|' + (formula || '');
    const radius = this.rippleRadius || 70;
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (e.key === key && e.t < 1.5 && Math.hypot(e.x - x, e.y - y) < radius) {
        const n = (e.count || 1) + 1;
        e.x += (x - e.x) / n; e.y += (y - e.y) / n;
        e.count = n;
        return e;
      }
    }
    const ev = { x: x, y: y, label: label, formula: formula || null, name: name || null,
                 key: key, t: 0, count: 1 };
    this.events.push(ev);
    return ev;
  };

  // One-shot impulse used by the force tool.
  World.prototype.applyForce = function (list, dirX, dirY, newtons) {
    const len = Math.hypot(dirX, dirY);
    if (!len || !newtons || !list || !list.length) return 0;
    const ux = dirX / len, uy = dirY / len;
    const impulse = newtons * FORCE_GAIN;
    let pushed = 0;
    list.forEach(function (p) {
      if (!p || p.fixed || p.held) return;
      p.vx += ux * impulse / p.mass;
      p.vy += uy * impulse / p.mass;
      p.flash = Math.max(p.flash, 0.6);
      pushed++;
    });
    return pushed;
  };

  // How many distinct reaction pathways this rule set can produce. Named
  // recipes take priority for their element pair, so the universal rule only
  // adds pathways for pairs without a named recipe.
  World.prototype.reactionPotential = function () {
    const pairKey = function (a, b) { return Math.min(a, b) + ':' + Math.max(a, b); };
    const namedPairs = new Set();
    REACTIONS.forEach(function (r) { namedPairs.add(pairKey(r.a, r.b)); });

    let genericPairs = 0, genericOnly = 0;
    const list = E.list;
    // j starts at i so same-element pairs (C+C, Na+Na, …) are included too.
    for (let i = 0; i < list.length; i++) {
      for (let j = i; j < list.length; j++) {
        const a = list[i], b = list[j];
        // Inert metals and noble gases form no bonds, so counting them as
        // possible pathways overstated the chemistry the engine can do.
        if (a.valence > 0 && b.valence > 0 &&
            !isInertMetal(a) && !isInertMetal(b) &&
            !NOBLE_Z.has(a.z) && !NOBLE_Z.has(b.z)) {
          genericPairs++;
          if (!namedPairs.has(pairKey(a.z, b.z))) genericOnly++;
        }
      }
    }
    return {
      named: REACTIONS.length,
      namedPairs: namedPairs.size,
      genericPairs: genericPairs,
      genericOnly: genericOnly,
      total: REACTIONS.length + genericOnly
    };
  };

  World.prototype.add = function (p) { p.removed = false; this.particles.push(p); return p; };
  World.prototype.remove = function (p) {
    if (!p || p.removed) return;
    p.removed = true;
    // Deleting the oxide film must uncover the metal underneath. Do this when
    // the oxide is actually removed, not on every surface pass, so a freshly
    // placed product does not make the shield flicker off.
    let oxideSite = null;
    if (p.bonds.length) {
      const group = this.moleculeOf(p);
      if (group.some(function (q) { return q.z === 8; }) &&
          group.some(function (q) { return q.z !== 8; })) {
        oxideSite = { x: p.x, y: p.y };
      }
    }
    const i = this.particles.indexOf(p);
    if (i >= 0) this.particles.splice(i, 1);
    if (oxideSite) {
      const self = this, r2 = 42 * 42;
      this.particles.forEach(function (q) {
        const dx = q.x - oxideSite.x, dy = q.y - oxideSite.y;
        if (dx * dx + dy * dy <= r2 && E.isMetal(E.byZ.get(q.z))) {
          q.shielded = false; q.passivated = false;
        }
      });
    }
    // break bonds in both directions (also reverses charge transfer)
    p.bonds.slice().forEach(function (q) { self_break(p, q); });
    function self_break(a, b) {
      const i = a.bonds.indexOf(b);
      if (i >= 0) a.bonds.splice(i, 1);
      const j = b.bonds.indexOf(a);
      if (j >= 0) b.bonds.splice(j, 1);
      const meta = a.bondMeta[b.id];
      if (meta && meta.transfer) {
        // Reverse exactly what formation recorded. Recomputing from EN ignores
        // oxidation caps when a cation is over-coordinated, leaving stray charge.
        const donor = meta.transfer.donor === a.id ? a : b;
        const acceptor = donor === a ? b : a;
        donor.charge -= meta.transfer.amount;
        acceptor.charge += meta.transfer.amount;
      } else if (meta && (meta.type === 'ionic' || meta.type === 'polar covalent')) {
        // Legacy saves without a transfer record still get the old fallback.
        const enA = E.byZ.get(a.z).en == null ? 1.3 : E.byZ.get(a.z).en;
        const enB = E.byZ.get(b.z).en == null ? 1.3 : E.byZ.get(b.z).en;
        const donor = enA < enB ? a : b, acceptor = enA < enB ? b : a;
        const amt = (meta.type === 'ionic' ? 1 : 0.35) * (meta.order || 1);
        donor.charge -= amt; acceptor.charge += amt;
      }
      delete a.bondMeta[b.id]; delete b.bondMeta[a.id];
    }
    p.bonds.length = 0;
  };

  // Change the foreground atom budget immediately. Removing an atom through
  // World.remove also breaks its bonds and reverses any charge it carried, so
  // lowering the cap cannot leave orphaned bonds or half-transferred ions.
  World.prototype.setCap = function (value) {
    const raw = Number(value);
    const next = Math.round(clamp(Number.isFinite(raw) ? raw : this.cap,
                                  MIN_ATOM_CAP, MAX_ATOM_CAP));
    this.cap = next;
    let removed = 0;
    while (this.particles.length > this.cap) {
      this.remove(this.particles[this.particles.length - 1]);
      removed++;
    }
    return removed;
  };

  function networkBond(type) { return type === 'ionic' || type === 'metallic'; }

  // Covalent valence is strict: H=1, O=2, N=3, C=4, and no bond order may
  // exceed the remaining electron capacity. Ionic and metallic contacts are
  // lattice/network links. They use their own coordination capacity so bulk
  // metals and salts are not forced into fake discrete "molecules".
  World.prototype.bondUse = function (p, includeNetwork) {
    let used = 0;
    for (let i = 0; i < p.bonds.length; i++) {
      const meta = p.bondMeta[p.bonds[i].id];
      if (!includeNetwork && meta && networkBond(meta.type)) continue;
      used += meta && meta.order ? meta.order : 1;
    }
    return used;
  };
  World.prototype.networkUse = function (p) {
    let used = 0;
    for (let i = 0; i < p.bonds.length; i++) {
      const meta = p.bondMeta[p.bonds[i].id];
      if (meta && networkBond(meta.type)) used++;
    }
    return used;
  };
  World.prototype.bondCapacity = function (p, type, other) {
    const v = effectiveValence(p);
    if (type === 'metallic') return clamp(v + 3, 4, 12);
    if (type === 'ionic') {
      const en = p.en;
      const oen = other ? other.en : 1.3;
      // Cations can coordinate several anions; anions keep their valence.
      return en < oen ? clamp(v * 2 + 2, 2, 8) : Math.max(1, v);
    }
    return v;
  };
  World.prototype.available = function (p) {
    return Math.max(0, effectiveValence(p) - this.bondUse(p, false));
  };
  World.prototype.networkAvailable = function (p, type, other) {
    return Math.max(0, this.bondCapacity(p, type, other) - this.networkUse(p));
  };
  World.prototype.bonded = function (a, b) {
    return !!(a && b && a.bonds.indexOf(b) >= 0);
  };
  World.prototype.bondOrder = function (a, b) {
    const meta = a && a.bondMeta && a.bondMeta[b.id];
    return meta && meta.order ? meta.order : 0;
  };
  // Mark a short-lived excited state. Tooltips read `stability` live; the
  // decay pass below breaks any bond that is still unstable after its timer.
  World.prototype.markUnstable = function (a, b, seconds) {
    const until = this.time + (seconds || 0.3);
    [a, b].forEach(function (p) {
      if (!p) return;
      p.unstable = true; p.decayAt = Math.max(p.decayAt, until); p.stability = 'unstable';
      p.flash = Math.max(p.flash, 0.6);
    });
  };

  // A rejected antibonding attempt still has a physical effect: the two
  // closed-shell particles push apart instead of silently ignoring each other.
  World.prototype.repel = function (a, b, strength) {
    if (!a || !b || a === b) return;
    let dx = b.x - a.x, dy = b.y - a.y;
    let d = Math.hypot(dx, dy);
    if (d < 0.001) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d = Math.hypot(dx, dy) || 1; }
    const ux = dx / d, uy = dy / d, s = strength || 40;
    if (!a.fixed && !a.held) { a.vx -= ux * s / a.mass; a.vy -= uy * s / a.mass; }
    if (!b.fixed && !b.held) { b.vx += ux * s / b.mass; b.vy += uy * s / b.mass; }
    a.flash = Math.max(a.flash, 0.5); b.flash = Math.max(b.flash, 0.5);
  };
  World.prototype.thirdBodyNear = function (a, b, radius) {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, r2 = (radius || 55) * (radius || 55);
    let best = null, bestD = Infinity;
    const list = this.particles;
    for (let i = 0; i < list.length; i++) {
      const q = list[i];
      if (q === a || q === b || q.fixed || q.held) continue;
      const dx = q.x - mx, dy = q.y - my, d2 = dx * dx + dy * dy;
      if (d2 < r2 && d2 < bestD) { bestD = d2; best = q; }
    }
    return best;
  };

  // Form (or strengthen) a bond. Covalent bonds may be double/triple via
  // `order`; ionic/metallic lattice links stay single and never count against
  // covalent valence. Neutral noble gases have no covalent capacity: a bond
  // attempt repels them. Ionised helium is the one stable exception (HeH+).
  World.prototype.formBond = function (a, b, wantedOrder, opts) {
    if (!a || !b || a === b) return null;
    opts = opts || {};
    // Ammonium salts need an N–Cl ionic contact even though the generic
    // nonmetal rule calls N–Cl covalent. Only curated spawn topologies may
    // override the type; normal chemistry still uses the element rule.
    const type = opts.type || E.bondType(a.z, b.z);
    const lattice = networkBond(type);
    // Noble metals stay monatomic: no oxides, no mixed alloys, no fake salts.
    // They still sit next to other metals but never form a chemical bond.
    if (isInertMetal(a) || isInertMetal(b)) {
      if (!opts.quiet) this.repel(a, b, 30);
      return null;
    }
    const heliumIon = (a.z === 2 && a.charge > 0.15) || (b.z === 2 && b.charge > 0.15);
    if (!lattice && isNoble(a) && !heliumIon || !lattice && isNoble(b) && !heliumIon) {
      if (!opts.quiet) {
        this.repel(a, b, 55);
        this.markUnstable(a, b, 0.25);
        this.emit((a.x + b.x) / 2, (a.y + b.y) / 2, 'antibonding · closed shell repelled', null);
      }
      return null;
    }
    const current = this.bondOrder(a, b);
    const want = lattice ? 1 : clamp(wantedOrder || 1, 1, 3);
    if (current >= want) return null;
    const add = current ? want - current : want;
    if (lattice) {
      if (this.networkAvailable(a, type, b) < 1 || this.networkAvailable(b, type, a) < 1) return null;
    } else if (this.available(a) < add || this.available(b) < add) {
      return null;
    }
    const energy = E.bondEnergy(a.z, b.z) * want * (type === 'ionic' ? 1.15 : (type === 'metallic' ? 0.8 : 1));
    if (!current) {
      a.bonds.push(b); b.bonds.push(a);
      // Dissipative capture: a real pair sheds its relative motion into the
      // third body as it settles at bond length. Without this the spring snap
      // looks like a hard collision and immediately breaks the fresh bond.
      const len = bondLengthForZ(a.z, b.z, want);
      let dx = b.x - a.x, dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d < 0.001) { dx = 1; dy = 0; d = 1; }
      const ux = dx / d, uy = dy / d, shift = (d - len) * 0.5;
      if (!a.fixed && !a.held) { a.x += ux * shift; a.y += uy * shift; }
      if (!b.fixed && !b.held) { b.x -= ux * shift; b.y -= uy * shift; }
      // A third body carries away most of the relative collision energy; even
      // in vacuum enough radiates away that the pair can settle. `damp` is the
      // fraction of RELATIVE velocity kept, so it must be small, not 0.85.
      const cvx = (a.vx + b.vx) / 2, cvy = (a.vy + b.vy) / 2;
      const thirdThere = this.thirdBody !== false && !!this.thirdBodyNear(a, b, 60);
      const damp = thirdThere ? 0.10 : 0.20;
      if (!a.fixed && !a.held) { a.vx = cvx + (a.vx - cvx) * damp; a.vy = cvy + (a.vy - cvy) * damp; }
      if (!b.fixed && !b.held) { b.vx = cvx + (b.vx - cvx) * damp; b.vy = cvy + (b.vy - cvy) * damp; }
    }
    const meta = { type: type, energy: energy, order: want, grace: opts.grace == null ? BOND_GRACE : opts.grace };
    if (heliumIon) { meta.special = 'HeH+'; meta.type = type === 'covalent' ? 'polar covalent' : type; }
    a.bondMeta[b.id] = meta;
    b.bondMeta[a.id] = meta;
    // Electron transfer / partial charge from electronegativity difference,
    // limited by the real oxidation states of both elements and remembered on
    // the bond so breaking it reverses exactly what formation transferred.
    const enA = a.en, enB = b.en;
    if (!opts.noCharge && (type === 'ionic' || type === 'polar covalent' || opts.transfer)) {
      let donor, acceptor, amount;
      if (opts.transfer && opts.transfer.donor && opts.transfer.acceptor) {
        // Curated ions do not follow raw electronegativity: Br and I are a
        // little less electronegative than N, but ammonium halides are still
        // [NH4]+ X-. The forced direction is stored so bond breaking reverses
        // exactly the same transfer.
        donor = opts.transfer.donor; acceptor = opts.transfer.acceptor;
        amount = Math.max(0, Number(opts.transfer.amount) || 0);
      } else {
        donor = enA < enB ? a : b; acceptor = enA < enB ? b : a;
        const full = (type === 'ionic' ? 1 : 0.35) * (current ? add : want);
        const donorRoom = Math.max(0, oxidationCap(donor.z, true) - Math.max(0, donor.charge));
        const acceptorRoom = Math.max(0, oxidationCap(acceptor.z, false) - Math.max(0, -acceptor.charge));
        amount = Math.min(full, donorRoom, acceptorRoom);
      }
      if (amount > 0) {
        donor.charge += amount; acceptor.charge -= amount;
        meta.transfer = { donor: donor.id, amount: amount };
      }
    }
    if (heliumIon) {
      const he = a.z === 2 ? a : b;
      const h = he === a ? b : a;
      // Keep the pair's net charge on He and leave the proton neutral. Usually
      // the player ionised He first (+1), but a charged hydrogen must not make
      // charge appear or disappear when the bond forms.
      const net = he.charge + h.charge;
      he.charge = Math.max(0.4, net);
      h.charge = 0;
      he.stability = 'stable';
      a.stability = b.stability = 'stable';
    }
    // Formation is exothermic overall, but the newly formed pair must shed the
    // excess energy or it immediately breaks again. Cool the participants by
    // an atom-type-dependent amount and hand the energy to a third body; with
    // no third body it radiates away. This is what stops O2 form/break loops.
    if (!opts.noThermo && !current) {
      const cool = energy * 0.055;
      a.temp = clamp(a.temp - cool / heatCapacity(a), 1, 8000);
      b.temp = clamp(b.temp - cool / heatCapacity(b), 1, 8000);
      const third = this.thirdBody !== false ? this.thirdBodyNear(a, b, 60) : null;
      if (third) third.temp = clamp(third.temp + cool * 0.7 / heatCapacity(third), 1, 8000);
    }
    return meta;
  };
  World.prototype.breakBond = function (a, b) {
    const i = a.bonds.indexOf(b);
    if (i < 0) return;
    a.bonds.splice(i, 1);
    const j = b.bonds.indexOf(a);
    if (j >= 0) b.bonds.splice(j, 1);
    const meta = a.bondMeta[b.id];
    // Reverse exactly the charge that formation transferred. Recomputing it
    // from electronegativity ignores oxidation caps and leaks charge.
    if (meta && meta.transfer) {
      const donor = meta.transfer.donor === a.id ? a : b;
      const acceptor = donor === a ? b : a;
      donor.charge -= meta.transfer.amount;
      acceptor.charge += meta.transfer.amount;
    }
    // Dissociation is endothermic: the fragments must absorb roughly the full
    // bond energy to climb out of the well, so they cool. A 3.5% rebate let a
    // form/break cycle bank the remaining 96.5% as free heat once atom-level
    // reaction enthalpies were corrected to real bond energies. No outward
    // kick — that would manufacture kinetic energy from nothing.
    if (meta && meta.special !== 'HeH+') {
      const absorbed = (meta.energy || E.bondEnergy(a.z, b.z)) * 0.8;
      a.temp = clamp(a.temp - absorbed / heatCapacity(a), 1, 8000);
      b.temp = clamp(b.temp - absorbed / heatCapacity(b), 1, 8000);
    }
    if (meta) {
      a.stability = b.stability = 'stable';
      // A freshly separated pair must not re-bond on the very next reaction
      // pass. That endless form/break cycle was a source of free heat.
      a.reactCooldown = Math.max(a.reactCooldown || 0, 0.45);
      b.reactCooldown = Math.max(b.reactCooldown || 0, 0.45);
    }
    delete a.bondMeta[b.id]; delete b.bondMeta[a.id];
  };
  World.prototype.clear = function () {
    this.particles.forEach(function (p) { p.bonds.length = 0; p.removed = true; });
    this.particles.length = 0;
    this.events.length = 0;
    // A cleared canvas is a clean experiment: old reaction totals and the
    // chemistry clock must not linger in the status bar.
    this.reactionCount = 0;
    this.time = 0;
    this.heatPulse = 0;
    this.phaseTimer = 0;
    this.reactTimer = 0;
    this.mediumTimer = 0;
  };
  // Connected component of bonded atoms — a molecule / compound.
  World.prototype.moleculeOf = function (p) {
    if (!p) return null;
    const seen = new Set([p.id]), out = [p], stack = [p];
    while (stack.length) {
      const cur = stack.pop();
      for (let i = 0; i < cur.bonds.length; i++) {
        const q = cur.bonds[i];
        if (q && !seen.has(q.id)) { seen.add(q.id); out.push(q); stack.push(q); }
      }
    }
    return out;
  };

  World.prototype.selected = function () { return this.particles.filter(function (p) { return p.selected; }); };
  World.prototype.selectAll = function (on) {
    this.particles.forEach(function (p) { p.selected = on !== false; });
  };

  World.prototype.spawn = function (opts) {
    // A missing/invalid z used to become Particle(undefined), which silently
    // spawned hydrogen. Coerce once so every entry point gets the same atom.
    const z = E.byZ.get(opts.z) ? opts.z : 1;
    const count = opts.count == null ? 1 : Math.max(0, opts.count);
    const x = opts.x || 0, y = opts.y || 0;
    const temp = opts.temp == null ? 293 : opts.temp;
    const arrange = opts.arrange || 'cluster';
    const e = E.byZ.get(z);
    const probe = new Particle(z, 0, 0, temp, opts.massNumber, opts.isomer);
    const r = probe.radius;
    const out = [];
    const room = this.cap - this.particles.length;
    let n = Math.max(0, Math.min(count, room));
    // "single" means one atom per click/point, not a stack of `count` copies.
    // It still obeys the world cap: repeated clicks must not grow forever.
    if (arrange === 'single') n = Math.min(1, room);
    // A brush radius (when supplied) is a hard boundary: tune spacing to fit,
    // and if even the tightest safe spacing will not fit, spawn fewer atoms
    // instead of leaking them outside the circle the user drew.
    const safeSep = r * 5 + 6, minSep = r * 2 + 2;
    let sep = safeSep, cloudRad = Math.sqrt(n) * sep;
    // A single placement is one atom/copy regardless of brush size; skipping
    // the packing step also stops a wide brush from multiplying it again.
    if (opts.radius > 0 && arrange !== 'single') {
      if (opts.radius <= r + 2) {
        // A brush smaller than one atom can only hold a single centred atom.
        n = 1; sep = 0; cloudRad = 0;
      } else {
        const usable = opts.radius - r - 2;
        sep = Math.min(sep, usable / Math.max(1, Math.sqrt(n)));
        if (sep < minSep) {
          n = Math.max(1, Math.floor((usable / minSep) * (usable / minSep)));
          sep = minSep;
        }
        cloudRad = Math.min(Math.sqrt(n) * sep, usable);
      }
    }
    for (let i = 0; i < n; i++) {
      let px = x, py = y, vx = 0, vy = 0;
      if (arrange === 'single') {
        px = x; py = y;
      } else if (arrange === 'grid') {
        const cols = Math.ceil(Math.sqrt(n));
        px = x + ((i % cols) - (cols - 1) / 2) * sep;
        py = y + (Math.floor(i / cols) - (Math.ceil(n / cols) - 1) / 2) * sep;
      } else if (arrange === 'cloud') {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * cloudRad;
        px = x + Math.cos(a) * d; py = y + Math.sin(a) * d;
        vx = Math.cos(a) * (12 + Math.random() * 24);
        vy = Math.sin(a) * (12 + Math.random() * 24);
      } else { // cluster: golden-angle spiral spreads atoms evenly, no overlap
        const rad = sep * Math.sqrt(i + 0.5);
        const a = i * 2.399963229728653;
        px = x + Math.cos(a) * rad; py = y + Math.sin(a) * rad;
      }
      const p = this.add(new Particle(z, px, py, temp, opts.massNumber, opts.isomer));
      p.vx = vx; p.vy = vy;
      if (Number.isFinite(opts.charge)) p.charge = opts.charge;
      out.push(p);
    }
    return out;
  };

  // Ion/isotope spawn syntax. The parser returns a NEUTRAL formula plus display
  // metadata, so compounds, discoveries and reactions never see a fake formula
  // like "OH-". A full charge is placed on one representative atom; the hover
  // readout uses the group's net charge for the chemical name.
  World.prototype.spawnSpecies = function (species, opts) {
    const sp = E.parseSpecies(species);
    if (!sp || !sp.parts.length) return [];
    opts = opts || {};
    if (sp.parts.length === 1) {
      return this.spawn({
        z: sp.parts[0].z, count: opts.count, x: opts.x, y: opts.y, temp: opts.temp,
        arrange: opts.arrange, radius: opts.radius, charge: sp.charge,
        massNumber: sp.massNumber, isomer: sp.isomer
      });
    }
    const neutral = E.describeMolecule(sp.parts).formula;
    // HeH+ is the one curated ion whose bond cannot form until the noble gas
    // is charged. Pre-charge it inside spawnMolecule, then skip the normal
    // after-the-fact charge below so the group still has exactly +1.
    const heliumIon = sp.charge > 0.15 && sp.parts.some(function (part) { return part.z === 2; });
    const made = this.spawnMolecule(neutral, heliumIon
      ? Object.assign({}, opts, { preChargeZ: 2, preCharge: sp.charge }) : opts);
    if (!made.length) return made;
    // Apply the isotope to the first atom of that element in each copy.
    const firstByZ = new Map();
    sp.parts.forEach(function (part, i) {
      if (!firstByZ.has(part.z)) firstByZ.set(part.z, i);
    });
    const size = sp.parts.length;
    for (let c = 0; c < made.length / size; c++) {
      const group = made.slice(c * size, (c + 1) * size);
      if (sp.massNumber != null) {
        const idx = firstByZ.get(sp.parts[0].z);
        if (idx != null && group[idx]) {
          group[idx].massNumber = sp.massNumber;
          group[idx].isomer = sp.isomer;
          group[idx].isotopeExplicit = true;
          group[idx].resetNuclearClock();
        }
      }
      // Non-hydrogen centre first: NH4+ lands on N, OH- on O, NO3- on N.
      let target = group.find(function (p) { return p.z !== 1; }) || group[0];
      if (target && !heliumIon) target.charge += sp.charge;
    }
    return made;
  };

  // Build a connected bond graph that satisfies the available valence without
  // ever exceeding it. Double/triple bonds are represented as `order` on one
  // bond entry. Used both for spawning molecules and reaction products.
  function buildTopology(valences, zs) {
    const n = valences.length;
    const bonds = new Map();
    if (n < 2) return bonds;
    function key(a, b) { return Math.min(a, b) + ':' + Math.max(a, b); }
    const used = valences.slice();
    const netUsed = new Array(n).fill(0);
    const get = function (i, j) { return bonds.get(key(i, j)) || 0; };
    const remaining = function (i) { return used[i]; };
    // Ionic and metallic contacts are non-directional single lattice links;
    // only covalent pairs can have double/triple bonds. Requesting an ionic
    // double bond used to make formBond (which forces lattice order 1) fail
    // validation, so entries such as MgO could never be spawned.
    const bondKind = function (i, j) { return E.bondType(zs[i], zs[j]); };
    const maxOrder = function (i, j) { return networkBond(bondKind(i, j)) ? 1 : 3; };
    // Match formBond/bondCapacity exactly: an ionic cation can coordinate more
    // anions, anions keep a small capacity, metals get a metallic coordination
    // shell. Otherwise a topology can request links formBond will refuse.
    const netCap = function (i, j) {
      const type = bondKind(i, j), v = valences[i];
      if (type === 'metallic') return clamp(v + 3, 4, 12);
      if (type === 'ionic') {
        const en = E.byZ.get(zs[i]).en, oen = E.byZ.get(zs[j]).en;
        return (en == null ? 1.3 : en) < (oen == null ? 1.3 : oen)
          ? clamp(v * 2 + 2, 2, 8) : Math.max(1, v);
      }
      return 0;
    };
    const can = function (i, j) {
      if (get(i, j) >= maxOrder(i, j)) return false;
      if (networkBond(bondKind(i, j))) {
        return netUsed[i] < netCap(i, j) && netUsed[j] < netCap(j, i);
      }
      return remaining(i) > 0 && remaining(j) > 0;
    };
    const add = function (i, j) {
      bonds.set(key(i, j), get(i, j) + 1);
      // Ionic/metallic links coordinate atoms in a lattice without spending
      // covalent valence. They use their own coordination budget instead, so a
      // zero-valence bulk metal can still form a UZn12 lattice.
      if (networkBond(bondKind(i, j))) { netUsed[i]++; netUsed[j]++; }
      else { used[i]--; used[j]--; }
    };
    function pairScore(i, j) {
      const ea = E.byZ.get(zs[i]), eb = E.byZ.get(zs[j]);
      const type = E.bondType(zs[i], zs[j]);
      // Nonmetal high-valence atoms bond to each other (C–C, N–N, S–S), but
      // metal–metal links are penalised when a nonmetal partner is available.
      const sameHigh = !E.isMetal(ea) && !E.isMetal(eb) &&
                       valences[i] >= 2 && valences[j] >= 2 ? 25 : 0;
      const different = zs[i] !== zs[j] ? 20 : 0;
      const ionic = type === 'ionic' ? 12 : 0;
      const metallic = type === 'metallic' ? -18 : 0;
      return valences[i] * 6 + valences[j] * 6 + sameHigh + different + ionic + metallic - get(i, j) * 4;
    }
    const order = valences.map(function (v, i) { return i; }).sort(function (a, b) {
      return valences[b] - valences[a] || zs[a] - zs[b];
    });
    const root = order[0], connected = [root], pending = order.slice(1);
    // Grow a spanning tree, always attaching the atom with the best available
    // partner. This gives Fe2O3 Fe–O bridges instead of an artificial Fe–Fe core.
    while (pending.length) {
      let bestI = -1, bestJ = -1, bestScore = -Infinity;
      for (let a = 0; a < pending.length; a++) {
        const i = pending[a];
        for (let b = 0; b < connected.length; b++) {
          const j = connected[b];
          if (!can(i, j)) continue;
          const score = pairScore(i, j);
          if (score > bestScore) { bestScore = score; bestI = a; bestJ = j; }
        }
      }
      if (bestI < 0) break;
      add(pending[bestI], bestJ);
      connected.push(pending[bestI]);
      pending.splice(bestI, 1);
    }
    // Strengthen or add bonds until valence is satisfied. Existing bonds get
    // a bonus, so CO2 doubles its C–O bonds and N2 becomes a triple bond.
    let changed = true;
    while (changed) {
      changed = false;
      let pick = null, pickScore = -Infinity;
      for (let i = 0; i < n; i++) {
        if (!remaining(i)) continue;
        for (let j = i + 1; j < n; j++) {
          if (!can(i, j)) continue;
          const score = pairScore(i, j) + (get(i, j) ? 18 : 0) + Math.min(remaining(i), remaining(j)) * 2;
          if (score > pickScore) { pickScore = score; pick = [i, j]; }
        }
      }
      if (pick) { add(pick[0], pick[1]); changed = true; }
    }
    return bonds;
  }

  // Highest temperature at which a reaction's products can stay together, plus
  // their heat capacity so the gate can also test the temperature AFTER the
  // exothermic enthalpy is injected. Above that limit a fresh covalent molecule
  // is torn apart by the very heat that allowed the reaction, producing an
  // endless form/break loop (most obviously O + O -> O2 in 6000 K water). Ionic
  // and metallic networks are excluded: they are bulk phases with their own
  // melt/breakdown rules, not discrete bonds with a simple dissociation limit.
  function productStability(rule) {
    if (PRODUCT_STABILITY_CACHE.has(rule.id)) return PRODUCT_STABILITY_CACHE.get(rule.id);
    let limit = Infinity, cap = 0;
    rule.products.forEach(function (spec) {
      const parts = E.parseCatalogueFormula ? E.parseCatalogueFormula(spec.f) : null;
      if (!parts) return;
      let groupCap = 0;
      parts.forEach(function (x) { groupCap += heatCapacityForZ(x.z); });
      cap += groupCap * Math.max(1, spec.n || 1);
      if (parts.length < 2) return; // isolated atoms have no bond to lose
      const zs = parts.map(function (x) { return x.z; });
      const valences = zs.map(function (z) {
        const e = E.byZ.get(z);
        return e && e.valence != null ? e.valence : 0;
      });
      buildTopology(valences, zs).forEach(function (order, key) {
        const pair = key.split(':').map(Number);
        const za = zs[pair[0]], zb = zs[pair[1]];
        const type = E.bondType(za, zb);
        if (networkBond(type)) return;
        const energy = E.bondEnergy(za, zb) * order *
                       (type === 'ionic' ? 1.15 : (type === 'metallic' ? 0.8 : 1));
        limit = Math.min(limit, 600 + energy * 2);
      });
      // A measured decomposition point is a harder limit than the generic bond
      // estimate. Only discrete solids are capped here: a gas is stable above
      // its boiling point, and bulk oxide films already use their own breakdown
      // temperature instead of a molecular dissociation limit.
      const th = E.compoundThermo && E.compoundThermo(spec.f);
      if (th && th.measured && th.state === 'solid' && th.decompositionTemp &&
          !NETWORK_OXIDE_FORMULAS.has(spec.f)) {
        limit = Math.min(limit, th.decompositionTemp);
      }
    });
    const profile = { limit: limit, cap: cap };
    PRODUCT_STABILITY_CACHE.set(rule.id, profile);
    return profile;
  }

  // Reaction entropy is derived once from standard molar entropies. Units are
  // kJ/mol/K so ΔH - TΔS stays in kJ/mol like the existing dH field.
  const REACTION_DS_CACHE = new WeakMap();
  function reactionEntropy(rule) {
    if (rule.dS != null) return rule.dS;
    if (REACTION_DS_CACHE.has(rule)) return REACTION_DS_CACHE.get(rule);
    let s = 0, known = true;
    const add = function (spec, sign) {
      const th = E.compoundThermo && E.compoundThermo(spec.f);
      if (!th || th.entropy == null) { known = false; return; }
      s += sign * (spec.n || 1) * th.entropy / 1000;
    };
    rule.products.forEach(function (spec) { add(spec, 1); });
    rule.reactants.forEach(function (spec) { add(spec, -1); });
    let result = known ? s : null;
    // Haber's demo models an industrial compressed vessel. Four moles of gas
    // become two, so raising the pressure lowers the reactants' entropy more
    // than the product's and keeps ΔG negative at the ignition temperature.
    // 0.008314 kJ/mol/K is the gas constant in the units used here.
    if (result != null && rule.pressureBar > 1) {
      let gasDelta = 0;
      function countGas(spec, sign) {
        const th = E.compoundThermo && E.compoundThermo(spec.f);
        if (th && th.state === 'gas') gasDelta += sign * (spec.n || 1);
      }
      rule.products.forEach(function (spec) { countGas(spec, 1); });
      rule.reactants.forEach(function (spec) { countGas(spec, -1); });
      result -= 0.008314 * Math.log(rule.pressureBar) * gasDelta;
    }
    REACTION_DS_CACHE.set(rule, result);
    return result;
  }

  // Spontaneity gate. Rules without measured entropy keep the older
  // enthalpy-only behaviour rather than inventing a free-energy result.
  function gibbsAllowed(rule, T) {
    const dS = reactionEntropy(rule);
    if (dS == null) return true;
    return (rule.dH || 0) - T * dS < 0;
  }

  function activationTemp(rule) {
    return rule.activation_temp == null ? rule.Tact : rule.activation_temp;
  }

  // Rest lengths use real covalent radii (pm) scaled into simulation units.
  function bondLengthForZ(zA, zB, order) {
    const lo = Math.min(zA, zB), hi = Math.max(zA, zB);
    const key = (lo * 119 + hi) * 4 + (order - 1);
    let length = LENGTH_CACHE[key];
    if (length) return length;
    const a = E.byZ.get(zA), b = E.byZ.get(zB);
    const crA = a && a.cr ? a.cr : 80, crB = b && b.cr ? b.cr : 80;
    length = clamp(4.5 + (crA + crB) * 0.075 - (order - 1) * 0.7, 7, 24);
    LENGTH_CACHE[key] = length;
    return length;
  }

  // VSEPR-ish target angles. Two double bonds on carbon are linear (CO2),
  // two single bonds on oxygen are bent (H2O), three bonds on nitrogen are
  // pyramidal (NH3), and four bonds spread out (CH4).
  function idealAngleFor(z, neighborZs, orders) {
    const DEG = Math.PI / 180;
    const n = neighborZs.length, e = E.byZ.get(z);
    let sum = 0;
    for (let i = 0; i < orders.length; i++) sum += orders[i] || 1;
    if (n >= 4) return 109.5 * DEG;
    if (n === 3) return (e && e.group === 15 && sum <= 3 ? 107 : 120) * DEG;
    if (n === 2) {
      if (sum >= 4) return Math.PI;
      if (z === 8 || z === 16 || z === 34) return 104.5 * DEG;
      if (e && e.group === 15) return 120 * DEG;
      if (z === 6) return 120 * DEG;
      if (e && e.cat === 'halogen') return Math.PI;
      return Math.PI;
    }
    return Math.PI;
  }

  World.prototype.bondRestLength = function (a, b) {
    const meta = a.bondMeta[b.id];
    return bondLengthForZ(a.z, b.z, meta && meta.order ? meta.order : 1);
  };
  World.prototype.vdwSigma = function (a, b) {
    const lo = Math.min(a.z, b.z), hi = Math.max(a.z, b.z);
    const key = lo * 119 + hi;
    let sigma = SIGMA_CACHE[key];
    if (sigma) return sigma;
    const ea = E.byZ.get(a.z), eb = E.byZ.get(b.z);
    const crA = ea && ea.cr ? ea.cr : 80, crB = eb && eb.cr ? eb.cr : 80;
    const radiusSum = a.radius + b.radius;
    const covalentSum = (crA + crB) * 0.14 + radiusSum * 0.35;
    // Covalent radii are in pm, not world units. Cap σ near the drawn atoms
    // so heavy elements do not generate enormous repulsion at contact.
    const cap = Math.min(26, radiusSum * 1.5 + 6);
    sigma = clamp(covalentSum, radiusSum + 1, cap);
    SIGMA_CACHE[key] = sigma;
    return sigma;
  };
  World.prototype.idealAngle = function (p, q, r) {
    const mq = p.bondMeta[q.id], mr = p.bondMeta[r.id];
    return idealAngleFor(p.z, [q.z, r.z], [mq && mq.order || 1, mr && mr.order || 1]);
  };

  // Offline assertion used by spawnMolecule and available to tests: every
  // intended bond exists at the requested order, and no covalent capacity is
  // exceeded. Network (ionic/metallic) links are deliberately excluded.
  World.prototype.validateGroup = function (group, intended) {
    if (!group || !group.length) return false;
    if (group.length === 1) return !intended || !intended.size;
    const self = this;
    let okAll = true;
    if (intended) intended.forEach(function (o, key) {
      const pair = key.split(':').map(Number);
      if (self.bondOrder(group[pair[0]], group[pair[1]]) !== o) okAll = false;
    });
    group.forEach(function (p) {
      if (self.bondUse(p, false) > effectiveValence(p)) okAll = false;
      if (isNoble(p) && p.bonds.some(function (q) {
            const m = p.bondMeta[q.id];
            // HeH+ is the one covalent bond a (now ionised) noble gas may keep.
            return (!m || !networkBond(m.type)) && !(m && m.special === 'HeH+');
          })) okAll = false;
    });
    // Connectivity: a molecule must be one connected component.
    const seen = new Set([group[0].id]), stack = [group[0]];
    while (stack.length) {
      const cur = stack.pop();
      cur.bonds.forEach(function (q) {
        if (q && group.indexOf(q) >= 0 && !seen.has(q.id)) { seen.add(q.id); stack.push(q); }
      });
    }
    return okAll && seen.size === group.length;
  };

  // Spawn complete, already-bonded molecules from a formula such as H2O.
  // The topology builder gives O2 a double bond, N2 a triple bond, CO2 two
  // double bonds, CH4 four single bonds, etc., while never exceeding valence.
  World.prototype.spawnMolecule = function (formula, opts) {
    opts = opts || {};
    // Build the spelling used by the real index so hover, search and discovery
    // show the same formula even when a command types KNO3 as NO3K.
    const canonical = E.canonicalFormulaFor ? E.canonicalFormulaFor(formula) : formula;
    const parts = E.parseCatalogueFormula ? E.parseCatalogueFormula(canonical) : null;
    if (!parts || !parts.length) return [];
    const count = opts.count == null ? 1 : Math.max(0, opts.count);
    const x = opts.x || 0, y = opts.y || 0;
    const temp = opts.temp == null ? 293 : opts.temp;
    const room = this.cap - this.particles.length;
    const totalAtoms = parts.length;
    const made = [];
    let n = Math.max(0, Math.min(count, Math.floor(room / totalAtoms)));
    // "single" means exactly one whole molecule at the requested point, but it
    // cannot push the world past its atom cap.
    if (opts.arrange === 'single') n = Math.min(1, Math.floor(room / totalAtoms));
    if (!n) return made;
    const spacing = bondLengthForZ(parts[0].z, parts[Math.min(1, parts.length - 1)].z, 1);
    // Use real valences. Noble gases genuinely have zero capacity, so a
    // catalogue entry containing one is rejected by validateGroup below.
    const valences = parts.map(function (part) {
      const e = E.byZ.get(part.z);
      return e && e.valence != null ? e.valence : 0;
    });
    const zs = parts.map(function (part) { return part.z; });
    // Reaction products already know their whole-molecule description here.
    // Computing their phase from `parts` is O(molecule); the old unconditional
    // updateMoleculePhases() below rescanned the entire world per product.
    const desc = E.describeMolecule ? E.describeMolecule(parts) : null;
    const productPhase = desc && E.moleculePhase ? E.moleculePhase(desc, temp) : null;

    // NH4+ is a four-coordinate nitrogen centre, and NH4Cl is [NH4]+ Cl-, not
    // a five-coordinate nitrogen molecule. The generic valence builder reads
    // N as three-bonded and leaves one hydrogen stranded, so make the ammonium
    // topology explicitly and give the halide contact an ionic bond type.
    const ionicBonds = new Set();
    const neutralBonds = new Set();
    let bonds0;
    const ammoniumSalt = /^NH4(Cl|Br|I|F)$/.test(canonical) && parts.length === 6 &&
      zs[0] === 7 && zs[1] === 1 && zs[2] === 1 && zs[3] === 1 && zs[4] === 1;
    const ammoniumIon = canonical === 'NH4' && parts.length === 5 &&
      zs[0] === 7 && zs[1] === 1 && zs[2] === 1 && zs[3] === 1 && zs[4] === 1;
    const ammonium = ammoniumSalt || ammoniumIon;
    // HeH+ is the only covalent bond a noble gas can keep, and only while it
    // is ionised. Give helium one temporary valence slot for this curated ion.
    const heliumHydride = parts.length === 2 &&
      ((zs[0] === 2 && zs[1] === 1) || (zs[0] === 1 && zs[1] === 2));
    const heliumIndex = zs.indexOf(2);
    if (ammonium) {
      valences[0] = 4; // four N–H bonds; the halide contact is a network link
      bonds0 = new Map();
      for (let i = 1; i <= 4; i++) {
        bonds0.set('0:' + i, 1);
        // Formal charges belong on N and Cl, not as partial charges on every
        // N–H link. The ionic contact below transfers one electron exactly.
        neutralBonds.add('0:' + i);
      }
      if (ammoniumSalt) {
        bonds0.set('0:5', 1);
        ionicBonds.add('0:5');
      }
    } else if (heliumHydride) {
      valences[heliumIndex] = 1;
      bonds0 = new Map([['0:1', 1]]);
    } else {
      bonds0 = buildTopology(valences, zs);
    }

    for (let m = 0; m < n; m++) {
      const bonds = new Map(bonds0);
      const adj = parts.map(function () { return []; });
      bonds.forEach(function (o, k) {
        const pair = k.split(':').map(Number);
        adj[pair[0]].push({ i: pair[1], o: o });
        adj[pair[1]].push({ i: pair[0], o: o });
      });
      let center = 0;
      adj.forEach(function (list, i) {
        const score = list.reduce(function (s, e) { return s + e.o; }, 0) * 10 + valences[i];
        const best = adj[center].reduce(function (s, e) { return s + e.o; }, 0) * 10 + valences[center];
        if (score > best) center = i;
      });
      const pos = parts.map(function () { return null; });
      const angle = parts.map(function () { return 0; });
      const parent = parts.map(function () { return -1; });
      pos[center] = { x: 0, y: 0 };
      angle[center] = -Math.PI / 2;
      const queue = [center];
      while (queue.length) {
        const i = queue.shift();
        const kids = adj[i].filter(function (e) { return !pos[e.i]; });
        if (!kids.length) continue;
        const away = angle[i];
        let dirs;
        if (kids.length === 1) {
          dirs = [away];
        } else if (kids.length === 2) {
          const target = idealAngleFor(zs[i], kids.map(function (e) { return zs[e.i]; }),
                                       kids.map(function (e) { return e.o; }));
          dirs = [away - target / 2, away + target / 2];
        } else {
          const step = Math.PI * 2 / kids.length;
          dirs = kids.map(function (_, k) {
            return away - step * (kids.length - 1) / 2 + k * step;
          });
        }
        kids.forEach(function (e, k) {
          const a = dirs[k];
          const d = bondLengthForZ(zs[i], zs[e.i], e.o);
          pos[e.i] = { x: pos[i].x + Math.cos(a) * d, y: pos[i].y + Math.sin(a) * d };
          angle[e.i] = a;
          parent[e.i] = i;
          queue.push(e.i);
        });
      }
      // Defensive: an impossible formula can produce a disconnected bond graph
      // that the layout walker cannot reach. Reject it cleanly instead of
      // reading coordinates from an unset position (which used to crash).
      if (pos.some(function (pt) { return !pt; })) return made;
      // A small random rotation keeps repeated molecules from looking cloned.
      const rot = (Math.random() - 0.5) * 0.6, cr = Math.cos(rot), sr = Math.sin(rot);
      pos.forEach(function (pt) {
        const rx = pt.x * cr - pt.y * sr, ry = pt.x * sr + pt.y * cr;
        pt.x = rx; pt.y = ry;
      });
      // Center the finished shape on its own middle, not on the first atom.
      // A diatomic such as Cl2 was otherwise treated as if it reached a whole
      // bond length to one side, so even a generous brush only fitted one copy.
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      pos.forEach(function (pt) {
        minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
        minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
      });
      const ccx = (minX + maxX) / 2, ccy = (minY + maxY) / 2;
      pos.forEach(function (pt) { pt.x -= ccx; pt.y -= ccy; });
      // How much room one whole molecule needs, including the drawn atom discs.
      // Copies must be placed at least this far apart or the new bonds tear apart
      // on the first physics step (which looks like "it spawned unbonded").
      let molR = 4;
      pos.forEach(function (pt, i) {
        const e = E.byZ.get(zs[i]);
        const ar = e ? clamp(3.2 + e.period * 0.9 - e.group * 0.06, 3, 9) : 4;
        molR = Math.max(molR, Math.hypot(pt.x, pt.y) + ar);
      });
      let sep = Math.max(spacing * 0.9, molR * 0.9);
      // Keep every copy inside the brush radius when one is supplied. Tighten
      // spacing first; if that would overlap whole molecules, spawn fewer of
      // them rather than leaking atoms outside the circle.
      let cloudRad = Math.sqrt(n) * sep * 1.4;
      if (opts.radius > 0 && opts.arrange !== 'single') {
        if (opts.radius <= molR) {
          // A brush smaller than one molecule can only hold a single centred
          // copy; no placement trick can make a bonded molecule physically fit.
          n = 1; sep = 0; cloudRad = 0;
        } else {
          const usable = opts.radius - molR;
          sep = Math.min(sep, usable / Math.max(1, Math.sqrt(n)));
          if (sep < molR) {
            n = Math.max(1, Math.floor((usable / molR) * (usable / molR)));
            sep = molR;
          }
          cloudRad = Math.min(cloudRad, usable);
        }
      }
      let ox = x, oy = y;
      if (opts.arrange === 'single') {
        // One exact copy at the requested point, with no spiral offset.
      } else if (opts.arrange === 'cloud') {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * cloudRad;
        ox += Math.cos(ang) * rad; oy += Math.sin(ang) * rad;
      } else if (opts.arrange === 'grid') {
        const cols = Math.ceil(Math.sqrt(n));
        ox += ((m % cols) - (cols - 1) / 2) * sep;
        oy += (Math.floor(m / cols) - Math.ceil(n / cols) / 2) * sep;
      } else { // cluster: sunflower spiral spreads n copies evenly in a disc
        const rad = sep * Math.sqrt(m + 0.5);
        const theta = m * 2.399963229728653; // golden angle
        ox += Math.cos(theta) * rad; oy += Math.sin(theta) * rad;
      }
      const group = parts.map(function (part, i) {
        const p = this.add(new Particle(part.z, ox + pos[i].x, oy + pos[i].y, temp));
        if (productPhase) p.phase = productPhase;
        if (ammonium && i === 0) p.valence = 4;
        if (heliumHydride && i === heliumIndex) p.valence = 1;
        // HeH+ needs the helium to already be ionised when the bond forms;
        // neutral helium has zero valence and formBond would reject it.
        if (opts.preChargeZ && p.z === opts.preChargeZ && Number.isFinite(opts.preCharge)) {
          p.charge = opts.preCharge;
        }
        p.flash = 0.5;
        p.reactCooldown = 0.6;
        made.push(p);
        return p;
      }, this);
      bonds.forEach(function (o, k) {
        const pair = k.split(':').map(Number);
        this.formBond(group[pair[0]], group[pair[1]], o, {
          quiet:true, noThermo:!!opts.noThermo,
          noCharge:neutralBonds.has(k),
          grace:opts.grace == null ? BOND_GRACE : opts.grace,
          type: ionicBonds.has(k) ? 'ionic' : undefined,
          transfer: ammonium && ionicBonds.has(k)
            ? { donor: group[0], acceptor: group[5], amount: 1 } : undefined
        });
      }, this);
      // Never hand back a half-bonded molecule. If the topology failed, roll
      // this copy back completely; callers can trust every returned group.
      if (!this.validateGroup(group, bonds)) {
        group.forEach(function (p) {
          const i = made.indexOf(p);
          if (i >= 0) made.splice(i, 1);
          this.remove(p);
        }, this);
      }
    }
    if (!opts.skipPhaseUpdate) this.updateMoleculePhases();
    return made;
  };

  World.prototype.applyRay = function (x, y, radius, deltaTemp, dt) {
    if (!(radius > 0)) return 0;
    let touched = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const dx = p.x - x, dy = p.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      const falloff = 1 - Math.sqrt(d2) / radius;
      p.temp = clamp(p.temp + deltaTemp * falloff * dt, 1, 8000);
      p.flash = Math.max(p.flash, 0.4);
      touched++;
    }
    // rays also heat or cool the background medium particles they pass through
    const media = this.mediumParticles;
    for (let i = 0; i < media.length; i++) {
      const m = media[i];
      const dx = m.x - x, dy = m.y - y, d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      m.temp = clamp(m.temp + deltaTemp * (1 - Math.sqrt(d2) / radius) * dt, 1, 8000);
      m.flash = 0.6;
    }
    if (touched) this.heatPulse = 1;
    return touched;
  };

  World.prototype.buildGrid = function () {
    const grid = this.grid;
    const pool = this._cellPool || (this._cellPool = []);
    let pooled = 0;
    grid.forEach(function (cell) { cell.length = 0; pool[pooled++] = cell; });
    grid.clear();
    const g = this.gridSize;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p._i = i;
      const key = cellKey(Math.floor(p.x / g), Math.floor(p.y / g));
      let cell = grid.get(key);
      if (!cell) { cell = pool[pooled++] || []; grid.set(key, cell); }
      cell.push(p);
    }
  };

  // Phase is a property of the molecule, not of the isolated element. Water
  // is liquid at 293 K even though hydrogen and oxygen atoms are not.
  World.prototype.updateMoleculePhases = function () {
    const ps = this.particles;
    // Use particle identity, not stale `_i` indices: a reaction splices the
    // array before new products are spawned, so numeric indices can still point
    // at the wrong atom for the rest of this pass.
    const seen = new Set();
    for (let i = 0; i < ps.length; i++) {
      if (seen.has(ps[i].id)) continue;
      const p = ps[i];
      let mol, desc;
      if (!p.bonds.length) {
        // Unbonded atoms dominate dense scenes; their description never changes.
        mol = [p];
        desc = SINGLE_DESCRIPTIONS.get(p.z);
        if (!desc) {
          desc = E.describeMolecule(mol);
          SINGLE_DESCRIPTIONS.set(p.z, desc);
        }
      } else {
        mol = this.moleculeOf(p);
        desc = E.describeMolecule(mol);
      }
      let temp = 0;
      for (let k = 0; k < mol.length; k++) {
        const q = mol[k];
        seen.add(q.id);
        temp += q.temp;
      }
      const phase = E.moleculePhase(desc, temp / mol.length);
      for (let k = 0; k < mol.length; k++) {
        const q = mol[k];
        if (q.phase !== phase) { q.phase = phase; q.flash = Math.max(q.flash, 0.6); }
      }
    }
  };

  // Angular springs between bonds sharing an atom. This is what keeps H2O
  // bent, CO2 linear, NH3 pyramidal-ish and CH4 spread out instead of flat.
  World.prototype.applyAngleForces = function (ax, ay) {
    const ps = this.particles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i], nb = p.bonds;
      if (nb.length < 2) continue;
      for (let a = 0; a < nb.length - 1; a++) {
        for (let b = a + 1; b < nb.length; b++) {
          const q = nb[a], r = nb[b];
          const mq = p.bondMeta[q.id], mr = p.bondMeta[r.id];
          if (!mq || !mr || networkBond(mq.type) || networkBond(mr.type)) continue;
          const qj = q._i, rj = r._i;
          if (qj == null || rj == null || qj < 0 || rj < 0) continue;
          let dq = Math.hypot(q.x - p.x, q.y - p.y), dr = Math.hypot(r.x - p.x, r.y - p.y);
          if (dq < 0.001 || dr < 0.001) continue;
          const ux = (q.x - p.x) / dq, uy = (q.y - p.y) / dq;
          const vx = (r.x - p.x) / dr, vy = (r.y - p.y) / dr;
          const current = Math.acos(clamp(ux * vx + uy * vy, -1, 1));
          const error = this.idealAngle(p, q, r) - current;
          if (Math.abs(error) < 0.015) continue;
          const mag = clamp(error * ANGLE_STIFFNESS, -120, 120);
          const sign = (ux * vy - uy * vx) >= 0 ? 1 : -1;
          // Tangents that rotate q and r away from (or toward) each other.
          // Dividing by each arm length makes r × F equal and opposite for the
          // two arms, so a pure bend applies zero net torque to the molecule.
          const tqx = sign * uy / dq, tqy = -sign * ux / dq;
          const trx = -sign * vy / dr, try_ = sign * vx / dr;
          ax[qj] += tqx * mag; ay[qj] += tqy * mag;
          ax[rj] += trx * mag; ay[rj] += try_ * mag;
          ax[i] -= (tqx + trx) * mag; ay[i] -= (tqy + try_) * mag;
        }
      }
    }
  };

  // Collision kinetic energy in the centre-of-mass frame, plus the thermal
  // contribution. Used to decide whether a collision can cross a barrier.
  World.prototype.collisionEnergy = function (p, q) {
    const rvx = p.vx - q.vx, rvy = p.vy - q.vy;
    const reduced = (p.mass * q.mass) / Math.max(0.01, p.mass + q.mass);
    // Thermal contribution is deliberately small: 500 K must not shake a
    // hydrogen molecule apart, but 1500-3000 K can cross real barriers.
    return 0.5 * reduced * (rvx * rvx + rvy * rvy) +
           Math.max(0, (p.temp + q.temp) / 2 - 250) * 0.8;
  };
  World.prototype.brokenBondEnergy = function (list) {
    const seen = new Set();
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      for (let k = 0; k < p.bonds.length; k++) {
        const q = p.bonds[k];
        const key = Math.min(p.id, q.id) + ':' + Math.max(p.id, q.id);
        if (seen.has(key)) continue;
        seen.add(key);
        const meta = p.bondMeta[q.id];
        total += (meta && meta.energy) || E.bondEnergy(p.z, q.z);
      }
    }
    return total;
  };
  World.prototype.activationForBond = function (p, q, meta) {
    const energy = (meta && meta.energy) || E.bondEnergy(p.z, q.z);
    return { temp: 600 + energy * 2, energy: energy * 2.2 };
  };
  World.prototype.distributeHeat = function (x, y, energy, exclude, kick) {
    if (!energy) return;
    const radius = 70, r2 = radius * radius;
    const targets = [];
    let totalWeight = 0;
    // Share a FIXED energy budget over nearby matter. Adding the same
    // temperature rise to every atom made a dense cluster manufacture heat:
    // ten neighbours received ten times the reaction's enthalpy.
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (exclude && exclude.has(p.id)) continue;
      if (p.fixed || p.held) continue;
      const dx = p.x - x, dy = p.y - y, d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      const falloff = 1 - Math.sqrt(d2) / radius;
      const weight = heatCapacity(p) * falloff * 0.3;
      if (weight <= 0) continue;
      targets.push({ p:p, falloff:falloff, weight:weight });
      totalWeight += weight;
    }
    if (!totalWeight) return;
    const scale = energy / totalWeight;
    targets.forEach(function (t) {
      // ΔT = share of energy / heat capacity, so Σ(c·ΔT) = energy.
      t.p.temp = clamp(t.p.temp + t.weight * scale / heatCapacity(t.p), 1, 8000);
      if (kick !== false) {
        const push = Math.sqrt(Math.max(0, energy) * t.falloff) * 0.35 / t.p.mass;
        const a = Math.random() * Math.PI * 2;
        t.p.vx += Math.cos(a) * push; t.p.vy += Math.sin(a) * push;
      }
      t.p.flash = Math.max(t.p.flash, t.falloff * 0.5);
    });
  };

  // Symmetric pair force used by the half-neighbourhood scan below.
  // pi / qi are indices into the acceleration scratch arrays.
  function applyPairForce(p, q, pi, qi, ax, ay, g, vdwSigma) {
    const dx = q.x - p.x, dy = q.y - p.y;
    let d2 = dx * dx + dy * dy;
    if (d2 < 0.0001) d2 = 0.0001;
    // Coulomb interaction between formal/partial charges. Same signs push
    // apart; opposite signs pull into alternating ionic lattices.
    if (p.charge && q.charge) {
      const d = Math.sqrt(d2);
      const f = 160 * p.charge * q.charge / Math.max(25, d2) / d;
      ax[pi] -= dx * f; ay[pi] -= dy * f;
      if (qi >= 0) { ax[qi] += dx * f; ay[qi] += dy * f; }
    }
    if (p.bondMeta[q.id]) return; // bonded pairs use bond springs
    // Coulomb was applied above; LJ never reaches past one grid cell.
    if (d2 > g * g) return;
    // Lennard-Jones style hard core + van der Waals attraction.
    const sigma = vdwSigma(p, q);
    const cutoff = Math.min(sigma * 2.6, g);
    if (d2 > cutoff * cutoff) return;
    const d = Math.sqrt(d2);
    let epsilon = LJ_EPSILON;
    if (p.phase === 'solid' && q.phase === 'solid') epsilon *= 1.6;
    else if (p.phase === 'gas' || q.phase === 'gas') epsilon *= 0.35;
    else epsilon *= 0.9;
    const s = clamp(sigma / d, 0.15, 1.35);
    const s6 = s * s * s * s * s * s, s12 = s6 * s6;
    let coefficient = epsilon * (2 * s12 - s6) / d;
    if (d > sigma) coefficient *= (p.phase === 'gas' || q.phase === 'gas') ? 0.25 : 1;
    ax[pi] -= dx * coefficient; ay[pi] -= dy * coefficient;
    if (qi >= 0) { ax[qi] += dx * coefficient; ay[qi] += dy * coefficient; }
    // Metals have non-directional cohesion: extra attraction packs them into
    // dense crystal grids without imposing bond angles.
    if (p._metal && q._metal && p.phase !== 'gas' && q.phase !== 'gas' &&
        d < sigma * 1.8) {
      const target = sigma * 0.96;
      const mf = (d - target) * METALLIC_COHESION / d;
      ax[pi] += dx * mf; ay[pi] += dy * mf;
      if (qi >= 0) { ax[qi] -= dx * mf; ay[qi] -= dy * mf; }
    }
  }
  const HALF_NEIGHBOURS = [[1, 0], [-1, 1], [0, 1], [1, 1]];

  // Background atoms drift like the medium they represent and slowly return
  // to the selected medium temperature after a heat ray passes through them.
  World.prototype.updateMedium = function (dt, chemDt) {
    const info = this.mediumInfo(), list = this.mediumParticles;
    if (!list.length) return;
    const b = this.bounds, maxSpeed = info.speed * 2;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      m.vx += (Math.random() * 2 - 1) * info.speed * dt * 2.5;
      m.vy += (Math.random() * 2 - 1) * info.speed * dt * 2.5;
      const sp = Math.hypot(m.vx, m.vy);
      if (sp > maxSpeed) { m.vx *= maxSpeed / sp; m.vy *= maxSpeed / sp; }
      m.x += m.vx * dt; m.y += m.vy * dt;
      if (m.x < b.minX || m.x > b.maxX) { m.x = clamp(m.x, b.minX, b.maxX); m.vx *= -0.7; }
      if (m.y < b.minY || m.y > b.maxY) { m.y = clamp(m.y, b.minY, b.maxY); m.vy *= -0.7; }
      m.temp += (this.mediumTemp - m.temp) * Math.min(1, 0.25 * chemDt);
      m.flash *= Math.pow(0.05, dt);
    }
  };

  // Medium atoms are real particles: they displace nearby matter and exchange
  // heat with it. Runs at 20 Hz; the foreground grid was built this step.
  World.prototype.mediumInteract = function (dt, chemDt) {
    this.mediumTimer += chemDt;
    if (this.mediumTimer < 0.05 || !this.mediumParticles.length || !this.grid.size) return;
    const step = Math.min(this.mediumTimer, 0.25);
    this.mediumTimer = 0;
    const info = this.mediumInfo(), g = this.grid, gsz = this.gridSize;
    const cool = info.cool;
    for (let i = 0; i < this.mediumParticles.length; i++) {
      const m = this.mediumParticles[i];
      const cx = Math.floor(m.x / gsz), cy = Math.floor(m.y / gsz);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const cell = g.get(cellKey(cx + ox, cy + oy));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const p = cell[k];
            const dx = p.x - m.x, dy = p.y - m.y;
            const reach = p.radius + 1.5;
            const d2 = dx * dx + dy * dy;
            if (d2 > reach * reach || d2 < 0.0001) continue;
            const d = Math.sqrt(d2), ux = dx / d, uy = dy / d;
            const overlap = reach - d;
            // Displacement is gentle: background atoms are faint, light and
            // mostly get out of the way rather than shoving matter around.
            if (!p.fixed && !p.held) {
              p.x += ux * overlap * 0.06; p.y += uy * overlap * 0.06;
              p.vx += ux * overlap * 0.08; p.vy += uy * overlap * 0.08;
            }
            m.x -= ux * overlap * 0.5; m.y -= uy * overlap * 0.5;
            m.vx = m.vx * 0.8 + p.vx * 0.2; m.vy = m.vy * 0.8 + p.vy * 0.2;
            // Enthalpy exchange. Liquids exchange strongly, gases weakly.
            const dT = (m.temp - p.temp) * Math.min(0.4, cool * step);
            p.temp = clamp(p.temp + dT, 1, 8000);
            m.temp = clamp(m.temp - dT * 0.15, 1, 8000);
          }
        }
      }
    }
  };

  /* ---------------- nuclear decay ---------------- */
  World.prototype.updateRadiation = function (dt) {
    const list = this.radiation;
    if (!list.length) return;
    for (let i = list.length - 1; i >= 0; i--) {
      const r = list[i];
      r.t += dt;
      r.x += r.vx * dt; r.y += r.vy * dt;
      if (r.t >= r.life) list.splice(i, 1);
    }
  };

  World.prototype.emitRadiation = function (p, mode, label, emitted) {
    const speed = mode === 'alpha' ? 34 : (mode === 'gamma' ? 130 : 78);
    const angle = Math.random() * Math.PI * 2;
    if (this.radiation.length >= MAX_RADIATION) this.radiation.shift();
    this.radiation.push({
      x: p.x, y: p.y, ox: p.x, oy: p.y,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      type: mode, label: label || mode, charge: emitted.charge,
      nucleons: emitted.nucleons, t: 0,
      life: RADIATION_LIFE[mode] || 0.6
    });
  };

  World.prototype.chooseDecay = function (p) {
    const list = E.isotopeDecays(p.z, p.massNumber, p.isomer);
    if (!list.length) return null;
    const roll = Math.random();
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
      acc += list[i].branch;
      if (roll <= acc) return list[i];
    }
    return list[list.length - 1];
  };

  World.prototype.applyNuclearDecay = function (p, rule) {
    if (!p || p.removed || !rule) return false;
    const from = E.isotopeLabel(p.z, p.massNumber, p.isomer);
    // A nucleus changing element cannot remain inside the old molecule. Break
    // bonds first so charge transfer is reversed against the ORIGINAL element,
    // then apply the nuclear charge change to the now-isolated atom.
    const self = this;
    p.bonds.slice().forEach(function (q) {
      if (!q) return;
      if (q.id < p.id) self.breakBond(q, p); else self.breakBond(p, q);
    });
    const emitted = NUCLEAR_EMISSION[rule.mode] || { charge:0, nucleons:0 };
    p.charge -= emitted.charge; // daughter + emission keeps total charge exact
    p.setIsotope(rule.to.z, rule.to.a, rule.to.isomer, true);
    p.flash = 1;
    p.reactCooldown = Math.max(p.reactCooldown, 0.4);
    const to = E.isotopeLabel(p.z, p.massNumber, p.isomer);
    this.emitRadiation(p, rule.mode, rule.radiation, emitted);
    this.emit(p.x, p.y, E.emissionText(rule.mode, false) + ' decay · ' + from + ' → ' + to,
              from + '→' + to, E.byZ.get(p.z).name);
    return true;
  };

  // Manual trigger for demos and commands. It uses the exact same branch
  // selection, transmutation and emission path as a natural decay, so charge
  // and nucleon conservation are never bypassed.
  World.prototype.forceDecay = function (p) {
    if (!p || p.removed || !p.isotopeExplicit || this.nuclearEnabled === false) return false;
    const rule = this.chooseDecay(p);
    if (!rule || !this.applyNuclearDecay(p, rule)) return false;
    p.nuclearTimer = exponentialWait(p.nuclearHalfLife);
    return true;
  };

  World.prototype.updateNuclearDecay = function (chemDt) {
    if (!(chemDt > 0)) return;
    const ps = this.particles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (!p || p.removed || !Number.isFinite(p.nuclearTimer)) continue;
      p.nuclearTimer -= chemDt;
      let guard = 0;
      while (p.nuclearTimer <= 0 && guard < 12 && !p.removed) {
        const rule = this.chooseDecay(p);
        if (!rule) { p.nuclearTimer = Infinity; break; }
        this.applyNuclearDecay(p, rule);
        p.nuclearTimer += exponentialWait(p.nuclearHalfLife);
        guard++;
      }
      // At a year-per-second a whole chain can finish in one frame. Reseed once
      // instead of spinning every subsequent frame with a negative timer.
      if (p.nuclearTimer <= 0 || guard >= 12) {
        p.nuclearTimer = exponentialWait(p.nuclearHalfLife);
      }
    }
  };

  World.prototype.step = function (dt, chemDt) {
    dt = Math.min(dt, 0.05);
    chemDt = chemDt == null ? dt : Math.max(0, Math.min(chemDt, 3.2e8));
    this.time += chemDt;
    this.heatPulse *= Math.pow(0.02, dt);
    this.updateMedium(dt, chemDt);
    // Radiation uses real frame time so glyphs last the same on screen at every
    // chemistry speed. Decay uses chemical time and inherits the time selector.
    this.updateRadiation(dt);
    if (this.nuclearEnabled !== false) this.updateNuclearDecay(chemDt);
    const ps = this.particles;
    const n = ps.length;
    if (!n) return;

    this.buildGrid();
    this.mediumInteract(dt, chemDt);
    const grid = this.grid, g = this.gridSize;
    const bounds = this.bounds;

    // The environment is global, so its descriptor and damping factor are
    // constants for this step. The old code built a fresh {type,temp} object
    // for every particle and a four-entry drag object every frame.
    const mediumType = this.mediumType;
    const mediumInfo = MEDIUM_TYPES[mediumType] || MEDIUM_TYPES.vacuum;
    const mediumActive = !!mediumInfo && mediumType !== 'vacuum';
    const mediumLiquid = !!mediumInfo && !!mediumInfo.liquid;
    const mediumCool = mediumInfo && mediumInfo.cool > 0 ? mediumInfo.cool : 0;
    const mediumTemp = this.mediumTemp;

    // Reuse the acceleration scratch across frames to avoid GC churn.
    if (!this._ax || this._ax.length < n) {
      this._ax = new Float32Array(n); this._ay = new Float32Array(n);
    }
    const ax = this._ax, ay = this._ay;
    ax.fill(0, 0, n); ay.fill(0, 0, n);

    for (let i = 0; i < n; i++) {
      const p = ps[i];
      const phaseScale = p.phase === 'solid' ? 0.35 : (p.phase === 'liquid' ? 1 : 2.4);
      // Equipartition: at the same temperature every species carries the same
      // kinetic energy, so lighter atoms must move faster. Dividing by mass
      // here (p.mass is sqrt atomic mass) gives v ∝ 1/sqrt(A).
      const jit = 30 * Math.sqrt(Math.max(p.temp, 1) / 300) * phaseScale / p.mass;
      ax[i] += (Math.random() * 2 - 1) * jit;
      ay[i] += (Math.random() * 2 - 1) * jit;
      if (this.gravity && !p.fixed) ay[i] += 65;
      if (mediumLiquid && p.phase === 'gas' && !p.fixed) ay[i] -= 100;
    }

    // Half-neighbourhood scan: each cell pairs with itself and four forward
    // neighbours, so every adjacent pair is handled exactly once instead of
    // twice with an id check. Grid was built before any motion this frame.
    const sigmaFn = this.vdwSigma;
    grid.forEach(function (cell, key) {
      const row = Math.floor(key / 65536);
      const cx = row - 32768, cy = (key - row * 65536) - 32768;
      // pairs inside this cell
      for (let a = 0; a < cell.length; a++) {
        const p = cell[a], pi = p._i;
        for (let b = a + 1; b < cell.length; b++) {
          const q = cell[b];
          applyPairForce(p, q, pi, q._i, ax, ay, g, sigmaFn);
        }
      }
      // pairs with forward neighbour cells
      for (let h = 0; h < HALF_NEIGHBOURS.length; h++) {
        const off = HALF_NEIGHBOURS[h];
        const other = grid.get(cellKey(cx + off[0], cy + off[1]));
        if (!other) continue;
        for (let a = 0; a < cell.length; a++) {
          const p = cell[a], pi = p._i;
          for (let b = 0; b < other.length; b++) {
            const q = other[b];
            applyPairForce(p, q, pi, q._i, ax, ay, g, sigmaFn);
          }
        }
      }
    });

    // bond springs hold reacted molecules together
    for (let i = 0; i < n; i++) {
      const p = ps[i];
      for (let b = 0; b < p.bonds.length; b++) {
        const q = p.bonds[b];
        if (!q || q.id <= p.id) continue;
        const qj = q._i;
        if (qj == null || qj < 0 || qj >= n) continue;
        const dx = q.x - p.x, dy = q.y - p.y;
        const d = Math.max(0.001, Math.sqrt(dx * dx + dy * dy));
        const rest = this.bondRestLength(p, q);
        const core = Math.min(rest * 0.72, (p.radius + q.radius) * 0.8);
        let f = (d - rest) * BOND_STIFFNESS / d;
        // f > 0 pulls the atoms together, so the short-range Pauli core must
        // SUBTRACT: a deep overlap has to push them apart, never attract.
        if (d < core) f -= (core - d) * CORE_STIFFNESS / d;
        // Dissipate radial vibration into the surroundings (third body). Moving
        // apart gives a restoring pull; moving together gives a opposing push.
        const rvx = q.vx - p.vx, rvy = q.vy - p.vy;
        const radial = (rvx * dx + rvy * dy) / d;
        f += radial * BOND_DAMP / d;
        ax[i] += dx * f; ay[i] += dy * f;
        ax[qj] -= dx * f; ay[qj] -= dy * f;
      }
    }

    this.applyAngleForces(ax, ay);

    // dt is constant for the whole step, so cache the per-step damping.
    const dampSolid = Math.pow(0.84, dt * 60);
    const dampLiquid = Math.pow(0.93, dt * 60);
    const dampGas = Math.pow(0.988, dt * 60);
    const flashDecay = Math.pow(0.05, dt);
    const mediumDrag = mediumInfo ? Math.pow(mediumInfo.drag, dt * 60) : 1;
    for (let i = 0; i < n; i++) {
      const p = ps[i];
      if (p.fixed || p.held) { p.vx = 0; p.vy = 0; continue; }
      p.vx += ax[i] * dt; p.vy += ay[i] * dt;
      const damp = p.phase === 'solid' ? dampSolid : (p.phase === 'liquid' ? dampLiquid : dampGas);
      p.vx *= damp; p.vy *= damp;
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy), maxSpeed = 420;
      if (speed > maxSpeed) { p.vx *= maxSpeed / speed; p.vy *= maxSpeed / speed; }
      p.x += p.vx * dt; p.y += p.vy * dt;

      if (this.walls) {
        if (p.x < bounds.minX + p.radius) { p.x = bounds.minX + p.radius; p.vx = Math.abs(p.vx) * 0.55; }
        if (p.x > bounds.maxX - p.radius) { p.x = bounds.maxX - p.radius; p.vx = -Math.abs(p.vx) * 0.55; }
        if (p.y < bounds.minY + p.radius) { p.y = bounds.minY + p.radius; p.vy = Math.abs(p.vy) * 0.55; }
        if (p.y > bounds.maxY - p.radius) { p.y = bounds.maxY - p.radius; p.vy = -Math.abs(p.vy) * 0.55; }
      }
      if (mediumActive) {
        p.vx *= mediumDrag; p.vy *= mediumDrag;
        if (mediumCool > 0) p.temp += (mediumTemp - p.temp) * Math.min(1, mediumCool * dt);
      } else if (this.ambientCooling) {
        p.temp += (this.ambient - p.temp) * Math.min(1, 0.10 * dt);
      }
      // Molecular phase is recomputed for the whole bonded group below.
      p.flash *= flashDecay;
      // Reaction time may run far faster than the frame clock; cooldowns must
      // use the same chemical clock or they vanish at high time scales.
      if (p.reactCooldown > 0) p.reactCooldown -= chemDt;
      p.spin += dt * (0.5 + Math.sqrt(p.temp) / 60);
    }

    // Whole-molecule phase is expensive for large lattices; 10 Hz is far
    // faster than any visible melt/boil transition needs. These clocks use
    // chemical time, so a time-scale preset speeds them up without changing
    // the literal trajectories computed above.
    this.phaseTimer += chemDt;
    if (this.phaseTimer >= 0.1) {
      this.phaseTimer = 0;
      this.updateMoleculePhases();
    }

    for (let i = this.events.length - 1; i >= 0; i--) {
      this.events[i].t += chemDt;
      if (this.events[i].t > 1.8) this.events.splice(i, 1);
    }
    this.updateBonds(dt, chemDt);
    this.updateStability(chemDt);
    this.protonTransfer();
    // Reactions are stochastic, so a 10 Hz scan with accumulated time gives
    // the same average rates while freeing frame budget for the force pass.
    // Large time scales run several short scans instead of one enormous one.
    this.reactTimer += chemDt;
    if (this.reactTimer >= 0.1) {
      const budget = Math.min(this.reactTimer, 20);
      this.reactTimer = 0;
      // Full reaction scans are the most expensive part of a frame. At 1 year/s
      // a dense 3500-atom scene cannot afford 20 complete BFS scans every frame;
      // scale the pass count with population while still advancing the clock.
      const populationCap = Math.max(1, Math.ceil(this.particles.length / 400));
      const passes = Math.max(1, Math.min(20, Math.round(budget / 0.1), populationCap));
      for (let i = 0; i < passes; i++) this.react(budget / passes);
    }
  };

  World.prototype.updateBonds = function (dt, chemDt) {
    chemDt = chemDt == null ? dt : chemDt;
    const ps = this.particles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      for (let k = p.bonds.length - 1; k >= 0; k--) {
        const q = p.bonds[k];
        if (!q || q.id <= p.id) continue;
        const meta = p.bondMeta[q.id];
        if (meta && meta.grace > 0) meta.grace -= chemDt;
        // Grace protects prepared molecules from numerical jitters, but real
        // heat or a hard collision still breaks a bond immediately.
        // Inlined from activationForBond(): one object per bond per frame was
        // pure GC churn in large lattices. The public helper stays for callers.
        const energy = (meta && meta.energy) || E.bondEnergy(p.z, q.z);
        const actTemp = 600 + energy * 2;
        const actEnergy = energy * 2.2;
        const temp = (p.temp + q.temp) / 2;
        const settling = meta && meta.grace > 0;
        // A freshly formed bond is still shedding its formation energy into a
        // third body. During that settling window only genuine extreme heat can
        // break it — otherwise a dense cluster's numerical jitter restarts the
        // endless form/break loop that third-body stabilisation is meant to end.
        const ce = this.collisionEnergy(p, q);
        // A bound pair's relative motion is mostly internal vibration driven
        // by the same temperature that feeds collisionEnergy(). Without this
        // gate a 480 K ZnO film was shaken apart by its own hot neighbours,
        // even though its dissociation temperature is above 2000 K. Real
        // thermal rupture is handled by `temp`; a purely mechanical hit must
        // be either near that activation range or genuinely extreme.
        const mechanical = ce > actEnergy * (settling ? 4 : 1) &&
          (temp > actTemp * 0.55 || ce > actEnergy * 8);
        const breaks = temp > actTemp || mechanical;
        if (breaks) {
          this.breakBond(p, q);
          this.emit((p.x + q.x) / 2, (p.y + q.y) / 2,
                    'bond broken · ' + Math.round(actEnergy) + ' kJ', null);
        }
      }
    }
  };

  // Exotic ions such as HeH+ are only stable in vacuum. In a dense medium a
  // neutral collision takes the proton and leaves helium closed-shell again.
  World.prototype.protonTransfer = function () {
    if (this.mediumType !== 'vacuum') {
      const ps = this.particles;
      for (let i = 0; i < ps.length; i++) {
        const he = ps[i];
        if (he.z !== 2 || he.charge <= 0.15) continue;
        const h = he.bonds.find(function (q) { return q.z === 1 && q.bondMeta[he.id] && q.bondMeta[he.id].special === 'HeH+'; });
        if (!h) continue;
        const target = this.thirdBodyNear(he, h, 22);
        if (!target || isNoble(target)) continue;
        if (this.available(target) < 1 || h.reactCooldown > 0 || he.reactCooldown > 0) continue;
        const net = he.charge + h.charge; // the +1 must follow the proton
        this.breakBond(he, h);
        he.charge = 0; he.stability = 'stable';
        h.charge = 0;
        if (this.formBond(h, target, 1, { quiet:true, grace:0.4, noThermo:true, noCharge:true })) {
          target.charge += net;
          this.emit(h.x, h.y, 'proton transfer · HeH+ + ' + E.byZ.get(target.z).symbol,
                    E.describeMolecule([h, target]).formula, E.describeMolecule([h, target]).name);
        }
        h.reactCooldown = he.reactCooldown = 0.6;
        target.reactCooldown = 0.6;
      }
    }
    return;
  };

  // Decay any deliberately unstable state (a rejected antibonding attempt or
  // an exotic ion in a dense medium) once its timer expires.
  World.prototype.updateStability = function (chemDt) {
    const ps = this.particles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (!p.unstable) continue;
      if (this.time < p.decayAt) { p.stability = 'excited'; continue; }
      const mol = this.moleculeOf(p).slice();
      mol.forEach(function (q) {
        q.bonds.slice().forEach(function (r) { if (q.id < r.id) this.breakBond(q, r); }, this);
        q.unstable = false; q.stability = 'stable';
      }, this);
      const mx = mol.reduce(function (s, q) { return s + q.x; }, 0) / mol.length;
      const my = mol.reduce(function (s, q) { return s + q.y; }, 0) / mol.length;
      mol.forEach(function (q) {
        const dx = q.x - mx, dy = q.y - my, d = Math.hypot(dx, dy) || 1;
        if (!q.fixed && !q.held) {
          q.vx += dx / d * (45 + Math.random() * 35) / q.mass;
          q.vy += dy / d * (45 + Math.random() * 35) / q.mass;
        }
      });
      if (mol.length > 1) this.emit(mx, my, 'unstable molecule decayed', null);
    }
  };

  /* ---------------- surface, stoichiometry & reaction application ---------------- */

  // A metal atom is a SURFACE atom when it has fewer than five close metal
  // neighbours. Interior atoms are shielded from low-temperature oxygen by any
  // oxide film on the layer above them (set by a passivating reaction).
  World.prototype.neighborsOf = function (p, radius) {
    const out = [], g = this.gridSize, r2 = radius * radius;
    const cx = Math.floor(p.x / g), cy = Math.floor(p.y / g);
    const span = Math.ceil(radius / g);
    for (let ox = -span; ox <= span; ox++) {
      for (let oy = -span; oy <= span; oy++) {
        const cell = this.grid.get(cellKey(cx + ox, cy + oy));
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const q = cell[k];
          if (q === p) continue;
          const dx = q.x - p.x, dy = q.y - p.y;
          if (dx * dx + dy * dy <= r2) out.push(q);
        }
      }
    }
    return out;
  };

  World.prototype.updateSurfaces = function () {
    const ps = this.particles;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const e = E.byZ.get(p.z);
      if (!e || !E.isMetal(e)) { p.surface = true; continue; }
      const oxide = E.METAL_OXIDES[p.z];
      // Above the oxide's breakdown/diffusion temperature the film no longer
      // protects the bulk, so shielding is lifted and oxygen can penetrate.
      // Deleted films are handled in remove(), not here: clearing on a missing
      // neighbour during reaction product placement made shields flicker.
      if (oxide && p.temp >= oxide.breakdown) { p.shielded = false; p.passivated = false; }
      let metalNeighbours = 0;
      // Only first-shell contacts count. A wide radius would mark every atom
      // in a small cluster as "buried" and kill all low-temperature passivation.
      const near = this.neighborsOf(p, (p.radius + 2) * 1.5);
      for (let k = 0; k < near.length; k++) {
        const ne = E.byZ.get(near[k].z);
        if (ne && E.isMetal(ne)) metalNeighbours++;
      }
      p.surface = metalNeighbours < 5;
    }
  };

  World.prototype.speciesOf = function (p) { return speciesLabel(this, p); };

  // Full formula of the whole group a particle belongs to, including
  // same-element molecules (H2, O2, Cl2). `speciesOf` deliberately reports a
  // bare element symbol for those so a surface metal atom can still take part
  // in oxidation; compound-level recipes need the molecule identity instead.
  World.prototype.fullSpeciesOf = function (p) {
    if (!p || !p.bonds.length) return sym(p.z);
    const desc = E.describeMolecule(this.moleculeOf(p));
    return desc ? desc.formula : sym(p.z);
  };

  // Locate a bonded group (or free atom) whose reaction label matches, near a
  // point, without reusing atoms already reserved for this reaction.
  World.prototype.findGroupNear = function (label, x, y, radius, taken) {
    const g = this.gridSize, r2 = radius * radius;
    const cx = Math.floor(x / g), cy = Math.floor(y / g);
    const span = Math.ceil(radius / g);
    const seen = new Set();
    for (let ox = -span; ox <= span; ox++) {
      for (let oy = -span; oy <= span; oy++) {
        const cell = this.grid.get(cellKey(cx + ox, cy + oy));
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const r = cell[k];
          if (taken.indexOf(r) >= 0 || seen.has(r.id)) continue;
          let mol = r.bonds.length ? this.moleculeOf(r) : [r];
          let clash = false;
          for (let m = 0; m < mol.length; m++) {
            if (seen.has(mol[m].id) || taken.indexOf(mol[m]) >= 0) { clash = true; break; }
          }
          if (clash) continue;
          mol.forEach(function (m) { seen.add(m.id); });
          if (this.speciesOf(r) !== label && this.fullSpeciesOf(r) !== label) continue;
          // An elemental label (e.g. "O") wants ONE atom; a molecule formula
          // (e.g. "Fe2O3", "H2") wants the entire bonded group.
          if (label === sym(r.z) && mol.length > 1) { mol = [r]; }
          let gx = 0, gy = 0;
          for (let m = 0; m < mol.length; m++) { gx += mol[m].x; gy += mol[m].y; }
          gx /= mol.length; gy /= mol.length;
          if ((gx - x) * (gx - x) + (gy - y) * (gy - y) <= r2) return mol.slice();
        }
      }
    }
    return null;
  };

  // Assemble the COMPLETE reactant set for a rule around the seed pair p/q.
  // `swapped` swaps which seed plays which reactant species. Nothing is consumed
  // here; the caller confirms the candidate before applyReaction() removes it.
  World.prototype.gatherReactants = function (rule, p, q, swapped) {
    const need = rule.reactants.map(function (r) { return { f: r.f, n: r.n }; });
    const taken = [];
    function consume(label, group) {
      for (let i = 0; i < need.length; i++) {
        if (need[i].f === label && need[i].n > 0) {
          need[i].n--;
          group.forEach(function (x) { if (taken.indexOf(x) < 0) taken.push(x); });
          return true;
        }
      }
      return false;
    }
    const pa = swapped ? q : p, pb = swapped ? p : q;
    // Radical recombination is for free radicals only. Without this check a
    // stable H2 was "reacted" into itself, moving the molecule and breaking the
    // later whole-molecule H2 + Cl2 ignition test.
    if (rule.mode === 'radical' &&
        (pa.bonds.length || pb.bonds.length)) return null;
    // A seed atom may be part of a bonded species (e.g. an Fe inside an Fe2O3
    // grain for thermite). The whole molecule must be reserved, not just that
    // one atom, otherwise conservation fails and the oxide is only half eaten.
    let molA = pa.bonds.length ? this.moleculeOf(pa) : [pa];
    const labelOf = rule.compound ?
      function (x) { return this.fullSpeciesOf(x); }.bind(this) :
      function (x) { return this.speciesOf(x); }.bind(this);
    const labelA = labelOf(pa);
    // Elemental labels want one atom even when that atom is part of an O2
    // molecule or a metal lattice. Compound formulas (Fe2O3, H2O) still need
    // their whole group. Without this distinction O2 could never oxidise Zn.
    if (labelA === sym(pa.z) && molA.length > 1) molA = [pa];
    if (!consume(labelA, molA)) return null;
    if (molA.indexOf(pb) < 0) {
      let molB = pb.bonds.length ? this.moleculeOf(pb) : [pb];
      const labelB = labelOf(pb);
      if (labelB === sym(pb.z) && molB.length > 1) molB = [pb];
      if (!consume(labelB, molB)) return null;
    }
    if (rule.target) {
      const isTarget = function (x) {
        return E.describeMolecule(this.moleculeOf(x)).formula === rule.target;
      };
      if (!isTarget.call(this, pa) && !isTarget.call(this, pb)) return null;
    }
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    const radius = Math.max(64, (p.radius + q.radius) * 6);
    for (let i = 0; i < need.length; i++) {
      let guard = 0;
      while (need[i].n > 0 && guard++ < 24) {
        const grp = this.findGroupNear(need[i].f, mx, my, radius, taken);
        if (!grp) return null;
        // findGroupNear deliberately allows a bonded atom for oxygen rules;
        // radicals must never pull an atom out of a stable molecule.
        if (rule.mode === 'radical' && grp.some(function (x) { return x.bonds.length; })) return null;
        need[i].n--;
        grp.forEach(function (x) { if (taken.indexOf(x) < 0) taken.push(x); });
      }
      if (need[i].n > 0) return null;
    }
    return taken;
  };

  // Defensive element-by-element check: a reaction may only run when the atoms
  // it consumes exactly equal the atoms it creates.
  World.prototype.reactionBalanced = function (rule, participants) {
    const have = {};
    participants.forEach(function (p) { have[p.z] = (have[p.z] || 0) + 1; });
    const want = {};
    rule.products.forEach(function (spec) {
      const parts = E.parseCatalogueFormula(spec.f);
      if (!parts) return;
      parts.forEach(function (x) { want[x.z] = (want[x.z] || 0) + spec.n; });
    });
    const keys = Object.keys(have).concat(Object.keys(want).filter(function (k) { return !(k in have); }));
    for (let i = 0; i < keys.length; i++) if ((have[keys[i]] || 0) !== (want[keys[i]] || 0)) return false;
    return true;
  };

  // A balanced recipe is still unsafe if its product cannot actually be built:
  // formBond() rejects noble/inert elements and impossible valences, and the
  // atom cap can refuse a product. Test once per formula in a detached world so
  // a heated reaction never consumes atoms it cannot give back.
  World.prototype.productBuildable = function (formula) {
    if (PRODUCT_BUILD_CACHE.has(formula)) return PRODUCT_BUILD_CACHE.get(formula);
    const canonical = E.canonicalFormulaFor ? E.canonicalFormulaFor(formula) : formula;
    const parts = E.parseCatalogueFormula ? E.parseCatalogueFormula(canonical) : null;
    let ok = false;
    if (parts && parts.length) {
      let test = PRODUCT_TEST_WORLD;
      if (!test) test = PRODUCT_TEST_WORLD = new World();
      test.clear();
      const made = test.spawnMolecule(canonical, {
        count: 1, x: 0, y: 0, temp: 293, arrange: 'single',
        noThermo: true, grace: 0.35, skipPhaseUpdate: true
      });
      ok = made.length === parts.length && test.validateGroup(made);
      made.slice().forEach(function (p) { test.remove(p); });
    }
    PRODUCT_BUILD_CACHE.set(formula, ok);
    return ok;
  };

  // Consume the reactants and build the balanced products as real, bonded
  // groups. Reaction enthalpy (a real energy source) warms the products and a
  // share spreads to neighbours so hot, exothermic reactions can propagate.
  World.prototype.applyReaction = function (rule, participants, mx, my, Te) {
    // Every reactant must still be a distinct, live atom. A stale grid entry or
    // duplicate participant would otherwise be counted twice, removed once and
    // leave an extra spawned atom behind when the heat tool triggers a reaction.
    const seen = new Set();
    for (let i = 0; i < participants.length; i++) {
      const r = participants[i];
      if (!r || r.removed || seen.has(r.id)) return null;
      seen.add(r.id);
    }
    if (!this.reactionBalanced(rule, participants)) return null;
    // Never consume reactants for a product formula we cannot build, and never
    // spend atoms the current cap cannot return. A corrupt save, an inert metal
    // or a future typo must not erase matter when atoms are heated.
    let expectedAtoms = 0;
    for (let i = 0; i < rule.products.length; i++) {
      const spec = rule.products[i];
      const canonical = E.canonicalFormulaFor ? E.canonicalFormulaFor(spec.f) : spec.f;
      const parts = E.parseCatalogueFormula(canonical);
      if (!parts || !parts.length || !this.productBuildable(spec.f)) return null;
      expectedAtoms += parts.length * spec.n;
    }
    const room = this.cap - (this.particles.length - participants.length);
    if (expectedAtoms > room) return null;
    let mvx = 0, mvy = 0, mt = 0;
    participants.forEach(function (r) {
      mvx += r.vx * r.mass; mvy += r.vy * r.mass; mt += r.mass;
    });
    if (mt > 0) { mvx /= mt; mvy /= mt; }

    // Detach participants from anything outside the reaction before removal.
    const set = new Set(participants.map(function (p) { return p.id; }));
    participants.slice().forEach(function (r) {
      r.bonds.slice().forEach(function (q) {
        if (!set.has(q.id) && r.id < q.id) this.breakBond(r, q);
      }, this);
    }, this);

    // Passivation state is transferred to the oxide product site.
    const passivate = !!rule.passivate;

    participants.forEach(function (r) { this.remove(r); }, this);
    const made = [], productGroups = [];
    for (let s = 0; s < rule.products.length; s++) {
      const spec = rule.products[s];
      for (let k = 0; k < spec.n; k++) {
        // Spawn at the reaction centre first, then place the finished group on
        // a ring below. Random ±3.5 unit offsets used to make several products
        // overlap; the resulting Lennard-Jones repulsion tore a hot HCl apart
        // even though 835 K is far below its dissociation temperature.
        const grp = this.spawnMolecule(spec.f, {
          x: mx, y: my, count: 1, temp: Te, arrange: 'single',
          noThermo: true, grace: 0.35, skipPhaseUpdate: true
        });
        const groupMade = [];
        grp.forEach(function (p) {
          p.vx = mvx; p.vy = mvy; p.flash = 1; p.reactCooldown = 0.8;
          made.push(p); groupMade.push(p);
        });
        if (groupMade.length) productGroups.push(groupMade);
      }
    }
    if (!made.length) return null;

    // Lay products out around the reaction centre using their real radii. This
    // adds no kinetic energy (the enthalpy is already in product temperature):
    // it only stops two freshly made molecules from being born inside one
    // another. Equal spacing also keeps the scene readable at high zoom-outs.
    const layouts = productGroups.map(function (group) {
      let cx = 0, cy = 0;
      group.forEach(function (p) { cx += p.x; cy += p.y; });
      cx /= group.length; cy /= group.length;
      let rad = 4;
      group.forEach(function (p) {
        rad = Math.max(rad, Math.hypot(p.x - cx, p.y - cy) + p.radius);
      });
      return { group: group, cx: cx, cy: cy, rad: rad };
    });
    // Existing atoms near the reaction centre are the other source of overlap.
    // Pick the least crowded nearby spot for a single product instead of always
    // dropping it exactly between its former reactants. Multi-product reactions
    // use a ring whose spacing is derived from the largest real product radius.
    const productIds = new Set(made.map(function (p) { return p.id; }));
    const nearby = [];
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (productIds.has(p.id)) continue;
      const dx = p.x - mx, dy = p.y - my;
      if (dx * dx + dy * dy < 3600) nearby.push(p);
    }
    function overlapCost(info, tx, ty) {
      let cost = 0;
      info.group.forEach(function (p) {
        const ax = tx + (p.x - info.cx), ay = ty + (p.y - info.cy);
        for (let i = 0; i < nearby.length; i++) {
          const q = nearby[i], need = p.radius + q.radius + 1;
          const dx = ax - q.x, dy = ay - q.y, d2 = dx * dx + dy * dy;
          if (d2 >= need * need) continue;
          const depth = need - Math.sqrt(d2);
          cost += depth * depth;
        }
      });
      return cost;
    }
    if (layouts.length === 1) {
      const info = layouts[0];
      let best = { x: mx, y: my, cost: overlapCost(info, mx, my) };
      const step = Math.max(5, info.rad * 0.9);
      [step, step * 2].forEach(function (r) {
        for (let k = 0; k < 8; k++) {
          const ang = k * Math.PI / 4;
          const x = mx + Math.cos(ang) * r, y = my + Math.sin(ang) * r;
          const cost = overlapCost(info, x, y);
          if (cost < best.cost) best = { x: x, y: y, cost: cost };
        }
      });
      info.group.forEach(function (p) {
        p.x += best.x - info.cx;
        p.y += best.y - info.cy;
      });
    } else if (layouts.length > 1) {
      const maxRad = layouts.reduce(function (m, l) { return Math.max(m, l.rad); }, 4);
      const ring = Math.max(12, maxRad * 2.4,
        (maxRad * 2 + 2) / (2 * Math.sin(Math.PI / layouts.length)));
      layouts.forEach(function (info, i) {
        const ang = (Math.PI * 2 * i) / layouts.length - Math.PI / 2;
        const tx = mx + Math.cos(ang) * ring, ty = my + Math.sin(ang) * ring;
        info.group.forEach(function (p) {
          p.x += tx - info.cx;
          p.y += ty - info.cy;
        });
      });
    }

    const released = -(rule.dH || 0); // kJ; positive = exothermic
    let cap = 0;
    made.forEach(function (p) { cap += heatCapacity(p); });
    const productTemp = clamp(Te + released * 0.55 / Math.max(0.1, cap), 1, 8000);
    made.forEach(function (p) { p.temp = productTemp; });
    if (released > 0) this.distributeHeat(mx, my, released * 0.25, set, false);

    if (passivate) {
      participants.forEach(function (r) {
        if (!E.METAL_OXIDES[r.z]) return;
        const near = this.neighborsOf(r, 42);
        near.forEach(function (n) {
          if (E.isMetal(E.byZ.get(n.z))) { n.shielded = true; n.passivated = true; }
        });
      }, this);
    }

    // Emit one event per product molecule. Describing every product atom as one
    // group produced meaningless formulas such as "CO2H4O2" for combustion.
    productGroups.forEach(function (group) {
      const desc = E.describeMolecule(group);
      if (desc && desc.formula) this.emit(mx, my, rule.label, desc.formula, desc.name);
    }, this);
    this.reactionCount++;
    return made;
  };

  World.prototype.react = function (dt) {
    if (!this.particles.length) return;
    const self = this;
    // step() already built the spatial grid for the force pass; it is only a
    // few world units stale, well inside the reaction radius, so reuse it.
    if (!this.grid.size) this.buildGrid();
    this.updateSurfaces();
    const g = this.gridSize;
    // Priority: 0 = synthesis & redox, 1 = oxidation, 2 = alloy/generic,
    // 3 = radical recombination (H2/O2/N2). Simple diatomics are deliberately
    // LAST so their free atoms stay available for a richer named reaction
    // (e.g. 2 Fe + 3 O must build Fe2O3, not let the oxygens pair into O2).
    const found = [[], [], [], []];

    function rankOf(rule) {
      if (rule.mode === 'radical') return 3;
      if (rule.generic || rule.mode === 'alloy') return 2;
      return rule.mode === 'oxidation' ? 1 : 0;
    }

    // One spatial scan. For each nearby pair, try every rule registered for
    // that element pair, honour ignition temperature, phase state, passivation
    // and the Arrhenius rate. Only the best candidate per atom is kept.
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.held || p.reactCooldown > 0) continue;
      const cx = Math.floor(p.x / g), cy = Math.floor(p.y / g);
      // Whole-molecule recipes need a slightly wider search cell than atomic
      // contacts; otherwise drifting H2/Cl2 can miss each other by a few units
      // after the heat tool is applied.
      const span = COMPOUND_Z.has(p.z) ? 2 : 1;
      let bestRank = 5, best = null;
      for (let ox = -span; ox <= span; ox++) {
        for (let oy = -span; oy <= span; oy++) {
          const cell = this.grid.get(cellKey(cx + ox, cy + oy));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const q = cell[k];
            if (q.id <= p.id || q.held || q.reactCooldown > 0) continue;
            const dx = q.x - p.x, dy = q.y - p.y;
            const pk = pairKey(p.z, q.z);
            let entries = REACTIONS_BY_PAIR.get(pk);
            if (!entries) entries = genericRuleFor(this, p, q);
            if (!entries || !entries.length) continue;
            let range = Math.max((p.radius + q.radius) * 3.2,
                                 Math.min(28, this.vdwSigma(p, q) * 1.2));
            if (entries.some(function (e) { return e.rule.mode === 'compound'; })) {
              range = Math.max(range, 52);
            }
            if (dx * dx + dy * dy > range * range) continue;
            const Te = effectiveTemp(p, q);
            // Once a complete whole-molecule recipe is applicable, it owns this
            // encounter. Letting a free-atom rule win its own probability roll
            // first used to tear H2 + Cl2 into HCl + H + Cl and duplicate atoms.
            let compoundCandidate = false;
            for (let ri = 0; ri < entries.length; ri++) {
              const entry = entries[ri], rule = entry.rule;
              const isCompound = rule.mode === 'compound';
              if (compoundCandidate && !isCompound) continue;
              if (Te < activationTemp(rule)) continue;
              // Spontaneity: ΔG = ΔH - TΔS must be negative at the local
              // temperature. This is what makes NH3 + HCl happen at 293 K while
              // stopping the reverse until NH4Cl is actually unstable.
              if (!gibbsAllowed(rule, Te)) continue;
              // The reverse of bond breaking: if the products would be hotter
              // than their own dissociation temperature — either from the
              // medium or from the exothermic enthalpy about to be released —
              // a new molecule cannot survive. Forming it would only feed the
              // endless form/break loop.
              const stability = productStability(rule);
              if (stability.limit < Infinity) {
                const released = Math.max(0, -(rule.dH || 0));
                const productT = Te + released * 0.55 / Math.max(0.1, stability.cap);
                if (productT > stability.limit) continue;
              }
              // Solid metals never inter-alloy: one component must be molten.
              if (rule.mode === 'alloy') {
                const ea = E.byZ.get(p.z), eb = E.byZ.get(q.z);
                if (Te < (ea && ea.melt || 1500) && Te < (eb && eb.melt || 1500)) continue;
              }
              // Arrhenius kinetics: a probability, not an instant conversion.
              // Roll before the expensive group search; a rejected candidate
              // needs no BFS and no reactant arrays at all.
              const prob = rule.instant ? 1 : clamp(arrhenius(rule, Te) * dt, 0, 1);
              if (prob < 1 && Math.random() > prob) continue;
              const participants = this.gatherReactants(rule, p, q, entry.swapped);
              if (!participants) continue;
              // Surface passivation: at low temperature only an exposed,
              // unoxidised metal atom can take oxygen; interior atoms beneath a
              // film are blocked until the oxide's breakdown temperature.
              let allowed = true;
              for (let pi = 0; pi < participants.length; pi++) {
                const r = participants[pi], oxData = E.METAL_OXIDES[r.z];
                if (!oxData || Te >= oxData.breakdown) continue;
                if (rule.passivate || rule.mode === 'oxidation') {
                  if (!r.surface || r.passivated || r.shielded) { allowed = false; break; }
                }
              }
              if (!allowed) continue;
              if (isCompound) compoundCandidate = true;
              const rank = rankOf(rule);
              if (rank >= bestRank) continue;
              bestRank = rank;
              best = { rule: rule, participants: participants,
                       mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, Te: Te };
              if (rank === 0) break;
            }
            if (best && bestRank === 0) break;
          }
          if (best && bestRank === 0) break;
        }
        if (best && bestRank === 0) break;
      }
      if (best) found[bestRank].push(best);
    }

    // Resolve conflicts in priority order: an atom can take part in only one
    // reaction per scan, so excess nearby atoms stay untouched and unreacted.
    const used = new Set(), chosen = [];
    for (let pass = 0; pass < found.length; pass++) {
      for (let i = 0; i < found[pass].length; i++) {
        const c = found[pass][i];
        let free = true;
        for (let k = 0; k < c.participants.length; k++) {
          if (used.has(c.participants[k].id)) { free = false; break; }
        }
        if (!free) continue;
        c.participants.forEach(function (r) { used.add(r.id); });
        chosen.push(c);
      }
    }
    chosen.forEach(function (c) {
      self.applyReaction(c.rule, c.participants, c.mx, c.my, c.Te);
    });
  };

  // Save / copy format keeps bonds, bond meta and charge, not just a pile of
  // atoms. Indices refer to the `atoms` array, so selected subsets work too.
  World.prototype.serializeParticles = function (list) {
    const atoms = list.map(function (p) {
      return { z:p.z, x:p.x, y:p.y, vx:p.vx, vy:p.vy, temp:p.temp, phase:p.phase,
               charge:p.charge, radius:p.radius, valence:p.valence,
               unstable:!!p.unstable, stability:p.stability || 'stable',
               surface:!!p.surface, passivated:!!p.passivated, shielded:!!p.shielded,
               massNumber:p.massNumber, isomer:p.isomer || '',
               isotopeExplicit:!!p.isotopeExplicit, nuclearTimer:p.nuclearTimer };
    });
    const index = new Map();
    list.forEach(function (p, i) { index.set(p.id, i); });
    const bonds = [];
    list.forEach(function (p, i) {
      p.bonds.forEach(function (q) {
        const j = index.get(q.id);
        if (j == null || j < i) return;
        const meta = p.bondMeta[q.id] || {};
        bonds.push({ a:i, b:j, type:meta.type || 'covalent', order:meta.order || 1,
                     energy:meta.energy || E.bondEnergy(p.z, q.z), special:meta.special || null,
                     grace:meta.grace == null ? BOND_GRACE : meta.grace,
                     transfer:meta.transfer
                       ? { donorIndex:index.get(meta.transfer.donor), amount:meta.transfer.amount }
                       : null });
      });
    });
    return { atoms: atoms, bonds: bonds };
  };
  World.prototype.serialize = function () {
    return { medium:this.mediumType, mediumTemp:this.mediumTemp,
             data:this.serializeParticles(this.particles) };
  };
  World.prototype.append = function (data, offsetX, offsetY) {
    return this.restoreData(data, offsetX || 0, offsetY || 0, false);
  };
  World.prototype.restore = function (data) {
    return this.restoreData(data, 0, 0, true);
  };
  World.prototype.restoreData = function (data, offsetX, offsetY, clearFirst) {
    if (!data || !Array.isArray(data.atoms)) return [];
    if (clearFirst) this.clear();
    const self = this;
    // Loading or pasting also obeys the current atom budget. Bonds pointing at
    // atoms beyond the kept prefix are simply skipped below.
    const room = Math.max(0, this.cap - (clearFirst ? 0 : this.particles.length));
    const kept = data.atoms.slice(0, room);
    const made = kept.map(function (a) {
      const savedMass = Number.isInteger(a.massNumber) ? a.massNumber : null;
      const p = self.add(new Particle(a.z, a.x + offsetX, a.y + offsetY, a.temp,
                                      savedMass, typeof a.isomer === 'string' ? a.isomer : ''));
      p.vx = a.vx || 0; p.vy = a.vy || 0;
      p.phase = a.phase || E.phaseAt(p.z, p.temp);
      if (a.radius) p.radius = a.radius;
      p.valence = a.valence == null ? p.valence : a.valence;
      p.charge = a.charge || 0;
      p.unstable = !!a.unstable; p.stability = a.stability || 'stable';
      p.surface = a.surface == null ? true : !!a.surface;
      p.passivated = !!a.passivated; p.shielded = !!a.shielded;
      p.isotopeExplicit = a.isotopeExplicit == null ? savedMass != null : !!a.isotopeExplicit;
      if (Number.isFinite(a.nuclearTimer) && a.nuclearTimer >= 0) p.nuclearTimer = a.nuclearTimer;
      p.reactCooldown = 0.4;
      return p;
    });
    (data.bonds || []).forEach(function (b) {
      const a = made[b.a], c = made[b.b];
      if (!a || !c) return;
      // A saved bond keeps whatever settling time it had left. Restoring full
      // grace made copied molecules immune to breaking for longer every time.
      const meta = { type:b.type || 'covalent', order:b.order || 1,
                     energy:b.energy || E.bondEnergy(a.z, c.z),
                     grace:b.grace == null ? BOND_GRACE : clamp(b.grace, 0, BOND_GRACE) };
      if (b.special) meta.special = b.special;
      // Remember which atom donated charge when the bond formed. Otherwise a
      // restored ionic bond reverses the wrong charge (or none) when it breaks.
      if (b.transfer && made[b.transfer.donorIndex]) {
        meta.transfer = { donor:made[b.transfer.donorIndex].id, amount:b.transfer.amount };
      }
      if (!a.bonds.includes(c)) { a.bonds.push(c); c.bonds.push(a); }
      a.bondMeta[c.id] = meta; c.bondMeta[a.id] = meta;
    });
    if (data.medium) {
      this.setMedium(data.medium);
      if (data.mediumTemp) this.setMediumTemp(data.mediumTemp);
    }
    this.updateMoleculePhases();
    return made;
  };

  World.prototype.stats = function () {
    const sel = this.selected();
    const s = { count: sel.length, masses: {}, phases: { solid: 0, liquid: 0, gas: 0 }, temp: 0 };
    sel.forEach(function (p) {
      s.masses[p.z] = (s.masses[p.z] || 0) + 1;
      s.phases[p.phase]++;
      s.temp += p.temp;
    });
    s.temp = s.count ? s.temp / s.count : 0;
    return s;
  };

  window.ChemEngine = { Camera: Camera, Particle: Particle, World: World, clamp: clamp,
    FORCE_GAIN: FORCE_GAIN, MIN_ATOM_CAP: MIN_ATOM_CAP, MAX_ATOM_CAP: MAX_ATOM_CAP,
    REACTIONS: REACTIONS, MEDIUM_TYPES: MEDIUM_TYPES,
    isNoble: isNoble, effectiveValence: effectiveValence, networkBond: networkBond,
    BOND_GRACE: BOND_GRACE };
})();
