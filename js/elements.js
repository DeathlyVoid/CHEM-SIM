/* elements.js — periodic table data + helpers. Attaches window.ChemElements */
(function () {
  'use strict';

  // Downloaded real-compound index (Wikidata formula/name/melting/boiling/density).
  // It is a separate classic script so file:// works with no fetch or server.
  const REAL_COMPOUNDS = (window.ChemCompoundData && window.ChemCompoundData.index) || {};
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // [Z, symbol, name, mass, melting(K), boiling(K), category, group, period]
  // Unknown melting/boiling points are null. Lanthanides/actinides use layout rows 9/10.
  const RAW = [
    [1,'H','Hydrogen',1.008,13.99,20.27,'nonmetal',1,1],
    [2,'He','Helium',4.0026,0.95,4.22,'noble',18,1],
    [3,'Li','Lithium',6.94,453.65,1615,'alkali',1,2],
    [4,'Be','Beryllium',9.0122,1560,2742,'alkaline',2,2],
    [5,'B','Boron',10.81,2349,4200,'metalloid',13,2],
    [6,'C','Carbon',12.011,3823,4098,'nonmetal',14,2],
    [7,'N','Nitrogen',14.007,63.15,77.36,'nonmetal',15,2],
    [8,'O','Oxygen',15.999,54.36,90.20,'nonmetal',16,2],
    [9,'F','Fluorine',18.998,53.48,85.03,'halogen',17,2],
    [10,'Ne','Neon',20.180,24.56,27.07,'noble',18,2],
    [11,'Na','Sodium',22.990,370.94,1156,'alkali',1,3],
    [12,'Mg','Magnesium',24.305,923,1363,'alkaline',2,3],
    [13,'Al','Aluminium',26.982,933.47,2743,'post',13,3],
    [14,'Si','Silicon',28.085,1687,3538,'metalloid',14,3],
    [15,'P','Phosphorus',30.974,317.3,553.7,'nonmetal',15,3],
    [16,'S','Sulfur',32.06,388.36,717.8,'nonmetal',16,3],
    [17,'Cl','Chlorine',35.45,171.6,239.11,'halogen',17,3],
    [18,'Ar','Argon',39.948,83.8,87.3,'noble',18,3],
    [19,'K','Potassium',39.098,336.53,1032,'alkali',1,4],
    [20,'Ca','Calcium',40.078,1115,1757,'alkaline',2,4],
    [21,'Sc','Scandium',44.956,1814,3109,'transition',3,4],
    [22,'Ti','Titanium',47.867,1941,3560,'transition',4,4],
    [23,'V','Vanadium',50.942,2183,3407,'transition',5,4],
    [24,'Cr','Chromium',51.996,2180,2944,'transition',6,4],
    [25,'Mn','Manganese',54.938,1519,2334,'transition',7,4],
    [26,'Fe','Iron',55.845,1811,3134,'transition',8,4],
    [27,'Co','Cobalt',58.933,1768,3200,'transition',9,4],
    [28,'Ni','Nickel',58.693,1728,3186,'transition',10,4],
    [29,'Cu','Copper',63.546,1357.77,2835,'transition',11,4],
    [30,'Zn','Zinc',65.38,692.68,1180,'transition',12,4],
    [31,'Ga','Gallium',69.723,302.91,2673,'post',13,4],
    [32,'Ge','Germanium',72.630,1211.4,3106,'metalloid',14,4],
    [33,'As','Arsenic',74.922,887,1090,'metalloid',15,4],
    [34,'Se','Selenium',78.971,494,958,'nonmetal',16,4],
    [35,'Br','Bromine',79.904,265.8,331.8,'halogen',17,4],
    [36,'Kr','Krypton',83.798,115.79,119.93,'noble',18,4],
    [37,'Rb','Rubidium',85.468,312.46,961,'alkali',1,5],
    [38,'Sr','Strontium',87.62,1050,1655,'alkaline',2,5],
    [39,'Y','Yttrium',88.906,1799,3609,'transition',3,5],
    [40,'Zr','Zirconium',91.224,2128,4682,'transition',4,5],
    [41,'Nb','Niobium',92.906,2750,5017,'transition',5,5],
    [42,'Mo','Molybdenum',95.95,2896,4912,'transition',6,5],
    [43,'Tc','Technetium',98,2430,4538,'transition',7,5],
    [44,'Ru','Ruthenium',101.07,2607,4423,'transition',8,5],
    [45,'Rh','Rhodium',102.91,2237,3968,'transition',9,5],
    [46,'Pd','Palladium',106.42,1828,3236,'transition',10,5],
    [47,'Ag','Silver',107.87,1234.93,2435,'transition',11,5],
    [48,'Cd','Cadmium',112.41,594.22,1040,'transition',12,5],
    [49,'In','Indium',114.82,429.75,2345,'post',13,5],
    [50,'Sn','Tin',118.71,505.08,2875,'post',14,5],
    [51,'Sb','Antimony',121.76,903.78,1860,'metalloid',15,5],
    [52,'Te','Tellurium',127.60,722.66,1261,'metalloid',16,5],
    [53,'I','Iodine',126.90,386.85,457.4,'halogen',17,5],
    [54,'Xe','Xenon',131.29,161.4,165.03,'noble',18,5],
    [55,'Cs','Caesium',132.91,301.59,944,'alkali',1,6],
    [56,'Ba','Barium',137.33,1000,2170,'alkaline',2,6],
    [57,'La','Lanthanum',138.91,1193,3737,'lanthanide',3,9],
    [58,'Ce','Cerium',140.12,1068,3716,'lanthanide',4,9],
    [59,'Pr','Praseodymium',140.91,1208,3793,'lanthanide',5,9],
    [60,'Nd','Neodymium',144.24,1297,3347,'lanthanide',6,9],
    [61,'Pm','Promethium',145,1315,3273,'lanthanide',7,9],
    [62,'Sm','Samarium',150.36,1345,2067,'lanthanide',8,9],
    [63,'Eu','Europium',151.96,1099,1802,'lanthanide',9,9],
    [64,'Gd','Gadolinium',157.25,1585,3546,'lanthanide',10,9],
    [65,'Tb','Terbium',158.93,1629,3503,'lanthanide',11,9],
    [66,'Dy','Dysprosium',162.50,1680,2840,'lanthanide',12,9],
    [67,'Ho','Holmium',164.93,1734,2993,'lanthanide',13,9],
    [68,'Er','Erbium',167.26,1802,3141,'lanthanide',14,9],
    [69,'Tm','Thulium',168.93,1818,2223,'lanthanide',15,9],
    [70,'Yb','Ytterbium',173.05,1097,1469,'lanthanide',16,9],
    [71,'Lu','Lutetium',174.97,1925,3675,'lanthanide',17,9],
    [72,'Hf','Hafnium',178.49,2506,4876,'transition',4,6],
    [73,'Ta','Tantalum',180.95,3290,5731,'transition',5,6],
    [74,'W','Tungsten',183.84,3695,5828,'transition',6,6],
    [75,'Re','Rhenium',186.21,3459,5869,'transition',7,6],
    [76,'Os','Osmium',190.23,3306,5012,'transition',8,6],
    [77,'Ir','Iridium',192.22,2739,4701,'transition',9,6],
    [78,'Pt','Platinum',195.08,2041,4098,'transition',10,6],
    [79,'Au','Gold',196.97,1337,3129,'transition',11,6],
    [80,'Hg','Mercury',200.59,234.32,629.88,'transition',12,6],
    [81,'Tl','Thallium',204.38,577,1746,'post',13,6],
    [82,'Pb','Lead',207.2,600.61,2022,'post',14,6],
    [83,'Bi','Bismuth',208.98,544.7,1837,'post',15,6],
    [84,'Po','Polonium',209,527,1235,'post',16,6],
    [85,'At','Astatine',210,575,610,'halogen',17,6],
    [86,'Rn','Radon',222,202,211.5,'noble',18,6],
    [87,'Fr','Francium',223,300,950,'alkali',1,7],
    [88,'Ra','Radium',226,973,2010,'alkaline',2,7],
    [89,'Ac','Actinium',227,1323,3471,'actinide',3,10],
    [90,'Th','Thorium',232.04,2115,5061,'actinide',4,10],
    [91,'Pa','Protactinium',231.04,1841,4027,'actinide',5,10],
    [92,'U','Uranium',238.03,1405,4404,'actinide',6,10],
    [93,'Np','Neptunium',237,917,4273,'actinide',7,10],
    [94,'Pu','Plutonium',244,912.5,3505,'actinide',8,10],
    [95,'Am','Americium',243,1449,2880,'actinide',9,10],
    [96,'Cm','Curium',247,1613,3383,'actinide',10,10],
    [97,'Bk','Berkelium',247,1259,2900,'actinide',11,10],
    [98,'Cf','Californium',251,1173,1743,'actinide',12,10],
    [99,'Es','Einsteinium',252,1133,1269,'actinide',13,10],
    [100,'Fm','Fermium',257,1800,null,'actinide',14,10],
    [101,'Md','Mendelevium',258,1100,null,'actinide',15,10],
    [102,'No','Nobelium',259,1100,null,'actinide',16,10],
    [103,'Lr','Lawrencium',266,1900,null,'actinide',17,10],
    [104,'Rf','Rutherfordium',267,2400,null,'transition',4,7],
    [105,'Db','Dubnium',268,null,null,'transition',5,7],
    [106,'Sg','Seaborgium',269,null,null,'transition',6,7],
    [107,'Bh','Bohrium',270,null,null,'transition',7,7],
    [108,'Hs','Hassium',269,null,null,'transition',8,7],
    [109,'Mt','Meitnerium',278,null,null,'transition',9,7],
    [110,'Ds','Darmstadtium',281,null,null,'transition',10,7],
    [111,'Rg','Roentgenium',282,null,null,'transition',11,7],
    [112,'Cn','Copernicium',285,null,null,'transition',12,7],
    [113,'Nh','Nihonium',286,null,null,'post',13,7],
    [114,'Fl','Flerovium',289,null,null,'post',14,7],
    [115,'Mc','Moscovium',290,null,null,'post',15,7],
    [116,'Lv','Livermorium',293,null,null,'post',16,7],
    [117,'Ts','Tennessine',294,null,null,'halogen',17,7],
    [118,'Og','Oganesson',294,null,null,'noble',18,7]
  ];

  const CAT = {
    alkali:      {label:'Alkali metal',       color:'#ff8a5c'},
    alkaline:    {label:'Alkaline earth',     color:'#ffcf5c'},
    transition:  {label:'Transition metal',   color:'#5cff9d'},
    post:        {label:'Post-transition',    color:'#7fd1b9'},
    metalloid:   {label:'Metalloid',          color:'#b388ff'},
    nonmetal:    {label:'Nonmetal',           color:'#45d6ff'},
    halogen:     {label:'Halogen',            color:'#ff6bd6'},
    noble:       {label:'Noble gas',          color:'#9d7bff'},
    lanthanide:  {label:'Lanthanide',         color:'#ffb05c'},
    actinide:    {label:'Actinide',           color:'#ff5c8a'},
    unknown:     {label:'Unknown',            color:'#888888'}
  };
  // Elements that form a metallic lattice rather than discrete molecules.
  const METALS = new Set(['alkali', 'alkaline', 'transition', 'post', 'lanthanide', 'actinide']);
  function isMetal(e) { return !!(e && METALS.has(e.cat)); }

  // CPK-inspired overrides, brightened so they read on a dark background.
  const CPK = {
    1:'#e8f7ff',2:'#c7f5ff',3:'#cc80ff',4:'#a8ff33',5:'#ffb5b5',6:'#9aa8a4',
    7:'#6b86ff',8:'#ff6060',9:'#8de04a',10:'#b3e3f5',11:'#c77dff',12:'#9dff33',
    13:'#cbb5b5',14:'#f0c8a0',15:'#ff9a33',16:'#ffe23a',17:'#5fe85f',18:'#80d1e3',
    19:'#b07bff',20:'#7dff5c',26:'#ff8c4a',29:'#e09a4a',30:'#a0a3d0',47:'#e0e0e0',
    53:'#c77dff',79:'#ffd63a',80:'#c9c9e0',92:'#ff7bb0'
  };

  // [electronegativity(Pauling), typical valence, common oxidation states,
  //  first ionisation energy (kJ/mol), electron affinity (kJ/mol), covalent radius (pm)]
  const FUNDAMENTALS = [
    [2.20,1,'+1,-1',1312,73,31],       [null,0,'0',2372,0,28],
    [0.98,1,'+1',520,60,128],          [1.57,2,'+2',900,0,96],
    [2.04,3,'+3',801,27,84],           [2.55,4,'+4,-4,+2',1086,122,76],
    [3.04,3,'-3,+3,+5',1402,0,71],     [3.44,2,'-2,-1',1314,141,66],
    [3.98,1,'-1',1681,328,57],         [null,0,'0',2081,0,58],
    [0.93,1,'+1',496,53,166],          [1.31,2,'+2',738,0,141],
    [1.61,3,'+3',578,42,121],          [1.90,4,'+4,-4',787,134,111],
    [2.19,3,'-3,+3,+5',1012,72,107],   [2.58,2,'-2,+4,+6',1000,200,105],
    [3.16,1,'-1,+1,+5,+7',1251,349,102],[null,0,'0',1521,0,106],
    [0.82,1,'+1',419,48,203],          [1.00,2,'+2',590,2,176],
    [1.36,3,'+3',633,18,170],          [1.54,4,'+4,+3',659,7,160],
    [1.63,5,'+5,+4,+3',651,50,153],    [1.66,6,'+6,+3',653,64,139],
    [1.55,7,'+7,+4,+2',717,0,139],     [1.83,3,'+3,+2',763,16,132],
    [1.88,3,'+3,+2',760,64,126],       [1.91,2,'+2',737,112,124],
    [1.90,1,'+2,+1',746,119,132],      [1.65,2,'+2',906,0,122],
    [1.81,3,'+3',579,29,122],          [2.01,4,'+4,+2',762,119,120],
    [2.18,3,'-3,+3,+5',947,78,119],    [2.55,2,'-2,+4,+6',941,195,120],
    [2.96,1,'-1,+1,+5',1140,325,120],  [3.00,0,'0',1351,0,116],
    [0.82,1,'+1',403,47,220],          [0.95,2,'+2',550,5,215],
    [1.22,3,'+3',600,29,190],          [1.33,4,'+4',640,50,175],
    [1.60,5,'+5',652,102,164],         [2.16,6,'+6,+4',684,72,154],
    [1.90,7,'+7',702,53,147],          [2.20,3,'+4,+3',710,101,141],
    [2.28,3,'+3',720,109,138],         [2.20,2,'+2',804,54,139],
    [1.93,1,'+1',731,126,145],         [1.69,2,'+2',868,0,144],
    [1.78,3,'+3',558,29,142],          [1.96,4,'+4,+2',709,107,139],
    [2.05,3,'-3,+3,+5',834,101,139],   [2.10,2,'-2,+4,+6',869,190,138],
    [2.66,1,'-1,+1,+5,+7',1008,295,139],[2.60,0,'0',1170,0,140],
    [0.79,1,'+1',376,46,244],          [0.89,2,'+2',503,14,215],
    [1.10,3,'+3',538,45,207],          [1.12,3,'+3,+4',534,55,204],
    [1.13,3,'+3',527,50,203],          [1.14,3,'+3',533,50,201],
    [1.13,3,'+3',545,50,199],          [1.17,3,'+3,+2',545,50,198],
    [1.20,3,'+3,+2',547,50,198],       [1.20,3,'+3',593,50,196],
    [1.10,3,'+3',566,50,194],          [1.22,3,'+3',573,50,192],
    [1.23,3,'+3',581,50,192],          [1.24,3,'+3',589,50,189],
    [1.25,3,'+3',597,50,190],          [1.10,3,'+3,+2',603,50,187],
    [1.27,3,'+3',524,50,187],          [1.30,4,'+4',659,50,175],
    [1.50,5,'+5',761,50,170],          [2.36,6,'+6,+4',770,79,162],
    [1.90,7,'+7',760,50,151],          [2.20,4,'+4,+8',840,50,144],
    [2.20,3,'+3,+4',880,50,141],       [2.28,4,'+4,+2',870,205,136],
    [2.54,3,'+3,+1',890,223,136],      [2.00,2,'+2,+1',1007,0,132],
    [1.62,3,'+3,+1',589,20,145],       [2.33,4,'+4,+2',716,35,146],
    [2.02,3,'+3,+5',703,91,148],       [2.00,2,'+4,+2',812,183,140],
    [2.20,1,'-1,+1',899,270,150],      [2.20,0,'0',1037,0,150],
    [0.70,1,'+1',380,47,260],          [0.90,2,'+2',509,10,221],
    [1.10,3,'+3',499,50,215],          [1.30,4,'+4',587,50,206],
    [1.50,5,'+5',568,50,200],          [1.38,6,'+6,+4',598,50,196],
    [1.36,5,'+5,+4',605,50,196],       [1.28,6,'+6,+4',585,50,201],
    [1.13,3,'+3',578,50,198],          [1.28,3,'+3',581,50,198],
    [1.30,3,'+3',590,50,198],          [1.30,3,'+3',600,50,198],
    [1.30,3,'+3',610,50,198],          [1.30,3,'+3',620,50,198],
    [1.30,3,'+3',635,50,198],          [1.30,3,'+3',642,50,198],
    [1.30,3,'+3',470,50,198],          [1.30,4,'+4',580,50,200],
    [1.30,5,'+5',590,50,200],          [1.30,6,'+6',600,50,200],
    [1.30,7,'+7',610,50,200],          [1.30,8,'+8',620,50,200],
    [1.30,6,'+6',630,50,200],          [1.30,6,'+6',640,50,200],
    [1.30,3,'+3',650,50,200],          [1.30,2,'+2',660,50,200],
    [1.30,3,'+3',670,50,200],          [1.30,4,'+4',680,50,200],
    [1.30,5,'+5',690,50,200],          [1.30,6,'+6',700,50,200],
    [1.30,7,'-1,+1',710,50,200],       [1.30,0,'0',720,0,200]
  ];

  const ELEMENTS = RAW.map(function (r, i) {
    const f = FUNDAMENTALS[i] || [1.3, 3, '+3', 600, 50, 190];
    return {
      z: r[0], symbol: r[1], name: r[2], mass: r[3],
      melt: r[4], boil: r[5], cat: r[6], group: r[7], period: r[8],
      color: CPK[r[0]] || CAT[r[6]].color,
      catLabel: CAT[r[6]].label,
      en: f[0], valence: f[1], ox: f[2], ie: f[3], ea: f[4], cr: f[5]
    };
  });

  function bondType(zA, zB) {
    const a = byZ.get(zA), b = byZ.get(zB);
    if (!a || !b) return 'covalent';
    // Chemistry first, electronegativity second. A bare EN threshold wrongly
    // called HF and SiF4 "ionic" while calling FeO "polar covalent".
    if (isMetal(a) && isMetal(b)) return 'metallic';
    if (isMetal(a) || isMetal(b)) return 'ionic'; // metal + nonmetal = salt
    if (a.en == null || b.en == null) return 'covalent';
    const d = Math.abs(a.en - b.en);
    // Two nonmetals share electrons: even a very polar molecule such as HF is
    // covalent, never an ionic lattice.
    return d >= 0.4 ? 'polar covalent' : 'covalent';
  }
  function bondEnergy(zA, zB) {
    const a = byZ.get(zA), b = byZ.get(zB);
    if (!a || !b) return 300;
    if (zA === zB && isMetal(a)) return Math.round(240 + a.valence * 40);
    const d = (a.en == null || b.en == null) ? 0 : Math.abs(a.en - b.en);
    return Math.round(300 + d * 180 + (a.valence + b.valence) * 20);
  }
  function bondColor(type) {
    if (type === 'ionic') return '#ff9d5c';
    if (type === 'polar covalent') return '#b388ff';
    if (type === 'metallic') return '#d6e0e8';
    return '#9fe9ff';
  }

  /* ---------------- thermodynamics / kinetics data ---------------- */
  // Oxide scale that forms on each reactive metal. `m`:`o` is the true metal:oxy-
  // gen stoichiometry of that oxide. `passive` metals grow a thin, self-limiting
  // surface film at low temperature; `breakdown` is the K above which oxygen can
  // diffuse through that film and the BULK may oxidise. Refractory/valuable
  // metals have very high breakdown points; uranium is pyrophoric (low one).
  const METAL_OXIDES = {
    13:{ oxide:'Al2O3', m:2, o:3, passive:true,  breakdown:1300 },
    22:{ oxide:'TiO2',  m:1, o:2, passive:true,  breakdown:1200 },
    24:{ oxide:'Cr2O3', m:2, o:3, passive:true,  breakdown:1300 },
    25:{ oxide:'MnO2',  m:1, o:2, passive:true,  breakdown:900  },
    26:{ oxide:'Fe2O3', m:2, o:3, passive:true,  breakdown:1000 },
    30:{ oxide:'ZnO',   m:1, o:1, passive:true,  breakdown:900  },
    40:{ oxide:'ZrO2',  m:1, o:2, passive:true,  breakdown:1500 },
    41:{ oxide:'Nb2O5', m:2, o:5, passive:true,  breakdown:1500 },
    42:{ oxide:'MoO3',  m:1, o:3, passive:true,  breakdown:1000 },
    73:{ oxide:'Ta2O5', m:2, o:5, passive:true,  breakdown:1600 },
    74:{ oxide:'WO3',   m:1, o:3, passive:true,  breakdown:1100 },
    92:{ oxide:'UO2',   m:1, o:2, passive:false, breakdown:600  }
  };

  // Known intermetallic phases for a few important binary systems. Keys are
  // Keyed by sorted atomic numbers (`min:max`); each entry stores `lo`/`hi` =
  // the count of the lower-Z / higher-Z metal in that formula. The engine picks
  // the phase whose ratio is closest to the observed one; in between phases it
  // is a solid solution.
  const INTERMETALLICS = {
    '30:92': [{ f:'UZn12', lo:12, hi:1 }, { f:'U2Zn17', lo:17, hi:2 }], // Zn–U
    '13:29': [{ f:'AlCu2', lo:1, hi:2 },  { f:'Al2Cu', lo:2, hi:1 }],   // Al–Cu
    '13:28': [{ f:'AlNi3', lo:1, hi:3 },  { f:'AlNi', lo:1, hi:1 }, { f:'Al3Ni', lo:3, hi:1 }],
    '13:22': [{ f:'AlTi3', lo:1, hi:3 },  { f:'AlTi', lo:1, hi:1 }, { f:'Al3Ti', lo:3, hi:1 }],
    '6:26':  [{ f:'Fe3C', lo:1, hi:3 }],                                // cementite
    '24:26': [{ f:'FeCr', lo:1, hi:1 }]                                 // stainless solid solution
  };

  // Name a two-metal group from its real atomic ratio, not a generic "X–Y alloy".
  // zA/countA is the most abundant element (callers pass `ordered`), so the
  // human-readable name and the printed ratio both run highest-count first.
  function intermetallicName(zA, zB, countA, countB) {
    const ea = byZ.get(zA), eb = byZ.get(zB);
    if (!ea || !eb) return 'alloy';
    const lo = Math.min(zA, zB), hi = Math.max(zA, zB);
    const cLo = zA === lo ? countA : countB;
    const cHi = zA === hi ? countA : countB;
    const phases = INTERMETALLICS[lo + ':' + hi];
    const target = cLo / Math.max(1, cHi);
    if (phases && phases.length) {
      let best = null, bestErr = Infinity;
      phases.forEach(function (ph) {
        const ratio = ph.lo / Math.max(1, ph.hi);
        const err = Math.abs(Math.log(ratio / target));
        if (err < bestErr) { bestErr = err; best = ph; }
      });
      // Only claim a named phase when the ratio is genuinely close (within ~25%).
      if (best && bestErr < 0.22) return best.f + ' intermetallic';
    }
    if (target > 0.6 && target < 1.6) return ea.name + '–' + eb.name.toLowerCase() + ' solid solution';
    return ea.name + '–' + eb.name.toLowerCase() + ' alloy (' + countA + ':' + countB + ')';
  }

  const byZ = new Map(ELEMENTS.map(function (e) { return [e.z, e]; }));
  const bySym = new Map(ELEMENTS.map(function (e) { return [e.symbol.toLowerCase(), e]; }));

  // Electron shells via the Aufbau (Madelung) filling order -> count per shell n.
  const ORBITALS = [
    [1,0,2],[2,0,2],[2,1,6],[3,0,2],[3,1,6],[4,0,2],[3,2,10],[4,1,6],[5,0,2],
    [4,2,10],[5,1,6],[6,0,2],[4,3,14],[5,2,10],[6,1,6],[7,0,2],[5,3,14],[6,2,10],[7,1,6],[8,0,2]
  ];
  const shellCache = new Map();
  function shells(z) {
    if (shellCache.has(z)) return shellCache.get(z).slice();
    let left = z;
    const counts = {};
    for (let i = 0; i < ORBITALS.length && left > 0; i++) {
      const n = ORBITALS[i][0], cap = ORBITALS[i][2];
      const take = Math.min(cap, left);
      counts[n] = (counts[n] || 0) + take;
      left -= take;
    }
    const max = Math.max.apply(null, Object.keys(counts).map(Number));
    const arr = [];
    for (let n = 1; n <= max; n++) arr.push(counts[n] || 0);
    shellCache.set(z, arr);
    return arr.slice();
  }

  function phaseAt(z, tempK) {
    const e = byZ.get(z);
    if (!e) return 'solid';
    const m = e.melt == null ? 1500 : e.melt;
    const b = e.boil == null ? m + 2000 : e.boil;
    if (tempK < m) return 'solid';
    if (tempK < b) return 'liquid';
    return 'gas';
  }

  // Display temperature in the unit chosen in settings. Sim always runs in K.
  function formatTemp(k, unit) {
    if (k == null || isNaN(k)) return '?';
    unit = unit || 'K';
    if (unit === 'C') return Math.round(k - 273.15) + ' °C';
    if (unit === 'F') return Math.round((k - 273.15) * 9 / 5 + 32) + ' °F';
    return Math.round(k) + ' K';
  }
  function fmtTemp(k) {
    if (k == null || isNaN(k)) return '?';
    return Math.round(k) + ' K / ' + Math.round(k - 273.15) + ' °C';
  }

  function search(q) {
    q = (q || '').trim().toLowerCase();
    if (!q) return [];
    return ELEMENTS.filter(function (e) {
      return e.symbol.toLowerCase() === q || e.name.toLowerCase().indexOf(q) === 0 ||
             e.name.toLowerCase().indexOf(q) >= 0 || String(e.z) === q;
    }).slice(0, 12);
  }

  /* ---------------- compounds ---------------- */
  // Known names keyed by formula. Anything else gets a systematic name.
  const COMPOUND_NAMES = {
    H2:'Hydrogen gas', O2:'Oxygen gas', N2:'Nitrogen gas', Cl2:'Chlorine gas',
    F2:'Fluorine gas', Br2:'Bromine gas', I2:'Iodine', O3:'Ozone',
    H2O:'Water', H2O2:'Hydrogen peroxide', NaCl:'Sodium chloride', KCl:'Potassium chloride',
    HCl:'Hydrogen chloride', HF:'Hydrogen fluoride', HBr:'Hydrogen bromide', HI:'Hydrogen iodide',
    CO:'Carbon monoxide', CO2:'Carbon dioxide', MgO:'Magnesium oxide',
    FeO:'Iron(II) oxide', Fe2O3:'Iron(III) oxide', FeCl3:'Iron(III) chloride', CaO:'Calcium oxide',
    NH3:'Ammonia', CH4:'Methane', C2H6:'Ethane', C2H4:'Ethene', C2H2:'Ethyne',
    NaOH:'Sodium hydroxide', KOH:'Potassium hydroxide', MgCl2:'Magnesium chloride',
    SO2:'Sulfur dioxide', SO3:'Sulfur trioxide', NO:'Nitric oxide', NO2:'Nitrogen dioxide',
    H2S:'Hydrogen sulfide', LiF:'Lithium fluoride', HCN:'Hydrogen cyanide', CaCO3:'Calcium carbonate',
    BH3:'Borane', B2H6:'Diborane', SiH4:'Silane', H2Se:'Hydrogen selenide',
    ZnO:'Zinc oxide', Al2O3:'Aluminium oxide', TiO2:'Titanium dioxide',
    Ta2O5:'Tantalum(V) oxide', UO2:'Uranium dioxide', ZrO2:'Zirconium dioxide',
    Nb2O5:'Niobium(V) oxide', MoO3:'Molybdenum(VI) oxide', WO3:'Tungsten(VI) oxide',
    UZn12:'Uranium zincide (UZn12)', U2Zn17:'Uranium zincide (U2Zn17)',
    Fe3C:'Cementite (Fe3C)'
  };

  // Real-world names are authoritative. Checked before any systematic rule so
  // common molecules never end up with a clumsy generated "-ide" label.
  const COMMON_NAMES = {
    H2O:   'Water',
    NH3:   'Ammonia',
    N2H4:  'Hydrazine',
    N2H2:  'Diazene',
    CH4:   'Methane',
    HCl:   'Hydrogen chloride',
    H2O2:  'Hydrogen peroxide',
    CO2:   'Carbon dioxide',
    CO:    'Carbon monoxide',
    Fe2O3: 'Iron(III) oxide (Rust)',
    FeCl3: 'Iron(III) chloride'
  };
  Object.assign(COMPOUND_NAMES, COMMON_NAMES);

  // Ions keep a NEUTRAL formula key so catalogue, discovery and reaction
  // matching never change. The charge is display metadata only.
  const ION_NAMES = {
    'H:+': 'hydrogen ion (proton)', 'H:-': 'hydride ion',
    'OH:-': 'hydroxide ion', 'H3O:+': 'hydronium ion',
    'NH4:+': 'ammonium ion', 'HeH:+': 'helium hydride ion',
    'CO3:-2': 'carbonate ion', 'HCO3:-': 'hydrogen carbonate ion',
    'SO4:-2': 'sulfate ion', 'SO3:-2': 'sulfite ion',
    'NO3:-': 'nitrate ion', 'NO2:-': 'nitrite ion',
    'CN:-': 'cyanide ion', 'O2:-': 'superoxide ion', 'O2:-2': 'peroxide ion',
    'Na:+': 'sodium ion', 'K:+': 'potassium ion', 'Li:+': 'lithium ion',
    'Mg:+2': 'magnesium ion', 'Ca:+2': 'calcium ion', 'Zn:+2': 'zinc ion',
    'Cu:+': 'copper(I) ion', 'Cu:+2': 'copper(II) ion',
    'Fe:+2': 'iron(II) ion', 'Fe:+3': 'iron(III) ion',
    'Cl:-': 'chloride ion', 'F:-': 'fluoride ion',
    'Br:-': 'bromide ion', 'I:-': 'iodide ion',
    'O:-2': 'oxide ion', 'S:-2': 'sulfide ion', 'N:-3': 'nitride ion'
  };
  // formulaOf() writes a few compositions in Hill order. Ions have their own
  // conventional spelling, so map only the display label, never lookup keys.
  const ION_ALIASES = { HO:'OH', HHe:'HeH' };
  // Commands are typed in lowercase far more often than in textbook case, but
  // greedy symbol normalisation turns "nh4+" into Nh4+ (nihonium). Resolve known
  // ions first so the conventional spelling survives the lowercase command.
  const LOWERCASE_ION_TEXT = Object.create(null);
  Object.keys(ION_NAMES).forEach(function (key) {
    const colon = key.lastIndexOf(':');
    const formula = key.slice(0, colon);
    const suffix = key.slice(colon + 1).match(/^([+-])(\d+)?$/);
    if (!suffix) return;
    const text = suffix[2] ? formula + '^' + suffix[2] + suffix[1] : formula + suffix[1];
    LOWERCASE_ION_TEXT[text.toLowerCase()] = text;
  });

  function formulaChargeSuffix(q) {
    const n = Math.round(q);
    if (!n) return '';
    return (n > 0 ? '+' : '-') + (Math.abs(n) === 1 ? '' : Math.abs(n));
  }
  function displayChargeSuffix(q) {
    return formulaChargeSuffix(q).replace('-', '−');
  }
  function genericIonName(f, q) {
    const mag = Math.abs(q);
    if (f.zs.length === 1) {
      const z = f.zs[0], e = byZ.get(z);
      if (z === 1) return q > 0 ? 'hydrogen ion (proton)' : 'hydride ion';
      if (q > 0) {
        return e.name.toLowerCase() + (mag > 1 && ROMAN[mag] ? '(' + ROMAN[mag] + ')' : '') + ' ion';
      }
      return (ROOT[z] || e.name.toLowerCase()) + 'ide ion';
    }
    return (ION_ALIASES[f.formula] || f.formula) + formulaChargeSuffix(q) + ' ion';
  }

  /* ---------------- isotopes + nuclear decay ---------------- */
  // Compact local dataset. Half-lives are real values in seconds; the sandbox
  // deliberately compresses them for display. Only isotopes that actually decay
  // need an entry: everything else is treated as stable.
  function formatHalfLife(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return 'stable';
    if (sec < 60) return sec.toFixed(sec < 10 ? 2 : 1) + ' s';
    if (sec < 3600) return (sec / 60).toFixed(1) + ' min';
    if (sec < 86400) return (sec / 3600).toFixed(1) + ' h';
    const year = 31557600;
    if (sec < year) return (sec / 86400).toFixed(1) + ' d';
    if (sec < year * 1000) return (sec / year).toFixed(sec < year * 10 ? 2 : 1) + ' yr';
    if (sec < year * 1e6) return (sec / (year * 1000)).toFixed(2) + ' kyr';
    if (sec < year * 1e9) return (sec / (year * 1e6)).toFixed(2) + ' Myr';
    return (sec / (year * 1e9)).toFixed(2) + ' Gyr';
  }
  // A 5,730-year half-life would never be seen in a browser session. Compress
  // the WAIT, never the physics: branching, daughter isotopes and emitted charge
  // are still exact. Longer real half-lives get longer (capped) demo waits.
  function nuclearDemoHalfLife(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return Infinity;
    // A 5,730-year wait used to average ~38 real seconds, which felt like
    // "nothing happens". Keep the ordering by real half-life but make the
    // slowest isotope decay within a few seconds of a normal session.
    return clamp(1 + Math.log10(sec + 1) * 0.45, 1.2, 5);
  }
  function decay(z, a, halfLife, mode, to, branch, radiation, isomer) {
    return {
      z: z, a: a, isomer: isomer || '', halfLife: halfLife, mode: mode,
      to: { z: to[0], a: to[1], isomer: to[2] || '' },
      branch: branch == null ? 1 : branch, radiation: radiation || mode,
      halfText: formatHalfLife(halfLife), demoHalfLife: nuclearDemoHalfLife(halfLife)
    };
  }
  const ISOTOPE_DATA = [
    // Light / common lab isotopes.
    decay(1, 3, 3.887e8, 'beta-', [2, 3], 1, 'β−'),
    decay(6, 14, 1.808e11, 'beta-', [7, 14], 1, 'β−'),
    decay(9, 18, 6586, 'beta+', [8, 18], 1, 'β+'),
    decay(11, 22, 8.21e7, 'beta+', [10, 22], 0.906, 'β+'),
    decay(11, 22, 8.21e7, 'ec', [10, 22], 0.094, 'ν'),
    decay(19, 40, 3.938e16, 'beta-', [20, 40], 0.893, 'β−'),
    decay(19, 40, 3.938e16, 'ec', [18, 40], 0.107, 'ν'),
    decay(27, 60, 1.663e8, 'beta-', [28, 60], 1, 'β−'),
    decay(37, 87, 1.57e18, 'beta-', [38, 87], 1, 'β−'),
    decay(38, 90, 9.08e8, 'beta-', [39, 90], 1, 'β−'),
    decay(39, 90, 2.31e5, 'beta-', [40, 90], 1, 'β−'),
    decay(43, 99, 6.66e12, 'beta-', [44, 99], 1, 'β−'),
    decay(43, 99, 21600, 'gamma', [43, 99], 1, 'γ', 'm'),
    decay(55, 137, 9.52e8, 'beta-', [56, 137, 'm'], 0.946, 'β−'),
    decay(55, 137, 9.52e8, 'beta-', [56, 137], 0.054, 'β−'),
    decay(56, 137, 153, 'gamma', [56, 137], 1, 'γ', 'm'),

    // Uranium series: U-238 -> stable Pb-206.
    decay(92, 238, 1.409e17, 'alpha', [90, 234], 1, 'α'),
    decay(90, 234, 2.082e6, 'beta-', [91, 234, 'm'], 1, 'β−'),
    decay(91, 234, 70.2, 'beta-', [92, 234], 1, 'β−', 'm'),
    decay(92, 234, 7.743e12, 'alpha', [90, 230], 1, 'α'),
    decay(90, 230, 2.378e12, 'alpha', [88, 226], 1, 'α'),
    decay(88, 226, 5.05e10, 'alpha', [86, 222], 1, 'α'),
    decay(86, 222, 3.304e5, 'alpha', [84, 218], 1, 'α'),
    decay(84, 218, 186, 'alpha', [82, 214], 1, 'α'),
    decay(82, 214, 1608, 'beta-', [83, 214], 1, 'β−'),
    decay(83, 214, 1194, 'beta-', [84, 214], 0.9998, 'β−'),
    decay(83, 214, 1194, 'alpha', [81, 210], 0.0002, 'α'),
    decay(84, 214, 1.64e-4, 'alpha', [82, 210], 1, 'α'),
    decay(82, 210, 7.0e8, 'beta-', [83, 210], 1, 'β−'),
    decay(83, 210, 4.33e5, 'beta-', [84, 210], 1, 'β−'),
    decay(84, 210, 1.195e7, 'alpha', [82, 206], 1, 'α'),

    // Actinium series: U-235 -> stable Pb-207.
    decay(92, 235, 2.222e16, 'alpha', [90, 231], 1, 'α'),
    decay(90, 231, 9.18e4, 'beta-', [91, 231], 1, 'β−'),
    decay(91, 231, 1.033e12, 'alpha', [89, 227], 1, 'α'),
    decay(89, 227, 6.87e8, 'beta-', [90, 227], 0.986, 'β−'),
    decay(89, 227, 6.87e8, 'alpha', [87, 223], 0.014, 'α'),
    decay(90, 227, 1.616e6, 'alpha', [88, 223], 1, 'α'),
    decay(88, 223, 9.85e5, 'alpha', [86, 219], 1, 'α'),
    decay(86, 219, 3.96, 'alpha', [84, 215], 1, 'α'),
    decay(84, 215, 1.78e-3, 'alpha', [82, 211], 1, 'α'),
    decay(82, 211, 2166, 'beta-', [83, 211], 1, 'β−'),
    decay(83, 211, 128, 'alpha', [81, 207], 1, 'α'),
    decay(81, 207, 286, 'beta-', [82, 207], 1, 'β−'),

    // Thorium series: Th-232 -> stable Pb-208.
    decay(90, 232, 4.43e17, 'alpha', [88, 228], 1, 'α'),
    decay(88, 228, 1.814e8, 'beta-', [89, 228], 1, 'β−'),
    decay(89, 228, 2.214e4, 'beta-', [90, 228], 1, 'β−'),
    decay(90, 228, 6.03e7, 'alpha', [88, 224], 1, 'α'),
    decay(88, 224, 3.16e5, 'alpha', [86, 220], 1, 'α'),
    decay(86, 220, 55.6, 'alpha', [84, 216], 1, 'α'),
    decay(84, 216, 0.145, 'alpha', [82, 212], 1, 'α'),
    decay(82, 212, 3.83e4, 'beta-', [83, 212], 1, 'β−'),
    decay(83, 212, 3633, 'beta-', [84, 212], 0.64, 'β−'),
    decay(83, 212, 3633, 'alpha', [81, 208], 0.36, 'α'),
    decay(84, 212, 3e-7, 'alpha', [82, 208], 1, 'α'),
    decay(81, 208, 183, 'beta-', [82, 208], 1, 'β−'),

    // Long-lived transuranics often used as classroom examples.
    decay(93, 237, 6.76e13, 'alpha', [91, 233], 1, 'α'),
    decay(94, 239, 7.60e11, 'alpha', [92, 235], 1, 'α'),
    decay(95, 241, 1.365e10, 'alpha', [93, 237], 1, 'α'),
    decay(96, 244, 5.73e8, 'alpha', [94, 240], 1, 'α')
  ];
  function isotopeKey(z, a, isomer) { return z + ':' + a + (isomer || ''); }
  function isotopeDecays(z, a, isomer) {
    const key = isotopeKey(z, a, isomer);
    return ISOTOPE_DATA.filter(function (d) { return isotopeKey(d.z, d.a, d.isomer) === key; });
  }
  function isotopeInfo(z, a, isomer) {
    const list = isotopeDecays(z, a, isomer);
    return list.length ? list[0] : null;
  }
  // Most abundant isotope (or longest-lived for elements with no stable form).
  // Display labels only appear when the user requested one or a decay produced
  // one, so an ordinary carbon atom stays a clean "C" on the canvas.
  const COMMON_A = {
    H:1, He:4, Li:7, Be:9, B:11, C:12, N:14, O:16, F:19, Ne:20, Na:23, Mg:24,
    Al:27, Si:28, P:31, S:32, Cl:35, Ar:40, K:39, Ca:40, Sc:45, Ti:48, V:51,
    Cr:52, Mn:55, Fe:56, Co:59, Ni:58, Cu:63, Zn:64, Ga:69, Ge:74, As:75,
    Se:80, Br:79, Kr:84, Rb:85, Sr:88, Y:89, Zr:90, Nb:93, Mo:98, Tc:98,
    Ru:102, Rh:103, Pd:106, Ag:107, Cd:114, In:115, Sn:120, Sb:121, Te:130,
    I:127, Xe:132, Cs:133, Ba:138, La:139, Ce:140, Pr:141, Nd:144, Pm:145,
    Sm:152, Eu:153, Gd:158, Tb:159, Dy:164, Ho:165, Er:166, Tm:169, Yb:174,
    Lu:175, Hf:180, Ta:181, W:184, Re:187, Os:192, Ir:193, Pt:195, Au:197,
    Hg:202, Tl:205, Pb:208, Bi:209, Po:209, At:210, Rn:222, Fr:223, Ra:226,
    Ac:227, Th:232, Pa:231, U:238, Np:237, Pu:239, Am:243, Cm:247, Bk:247,
    Cf:251, Es:252, Fm:257, Md:258, No:259, Lr:266, Rf:267, Db:268, Sg:269,
    Bh:270, Hs:269, Mt:278, Ds:281, Rg:282, Cn:285, Nh:286, Fl:289, Mc:290,
    Lv:293, Ts:294, Og:294
  };
  function commonMassNumber(z) {
    const e = byZ.get(z);
    const a = e && COMMON_A[e.symbol];
    return Number.isInteger(a) ? a : Math.max(1, Math.round((e && e.mass) || z * 2));
  }
  function isotopeLabel(z, a, isomer) {
    const e = byZ.get(z);
    if (!e || !Number.isInteger(a)) return '';
    return '^' + a + (isomer || '') + e.symbol;
  }
  function isotopeDescription(z, a, isomer) {
    const info = isotopeInfo(z, a, isomer);
    if (!info) return isotopeLabel(z, a, isomer) + ' · no listed decay';
    const paths = isotopeDecays(z, a, isomer).map(function (d) {
      const pct = d.branch < 0.9999 ? ' · ' + Math.round(d.branch * 100) + '%' : '';
      return emissionText(d.mode, false) + ' → ' + isotopeLabel(d.to.z, d.to.a, d.to.isomer) + pct;
    }).join(' / ');
    return isotopeLabel(z, a, isomer) + ' · real t½ ' + info.halfText +
           ' · ' + paths + ' · demo t½ ~' + info.demoHalfLife.toFixed(1) + ' s';
  }
  // Neutrinos carry no charge or nucleons, so they stay out of the visual
  // tracer list, but the text should not pretend beta decay is a two-body
  // decay. The short form is what the flying glyph shows.
  function emissionText(mode, short) {
    if (mode === 'beta-') return short ? 'β−' : 'β− + ν̄e';
    if (mode === 'beta+') return short ? 'β+' : 'β+ + νe';
    if (mode === 'ec') return short ? 'ν' : 'EC + νe';
    return mode === 'gamma' ? 'γ' : mode;
  }
  // Unique explicitly-spawnable isotopes of an element, in table order. The
  // periodic table spawns ordinary matter, so this is what the UI points to
  // when a user expects uranium (or another radioelement) to decay.
  function decayIsotopes(z) {
    const seen = new Set(), out = [];
    ISOTOPE_DATA.forEach(function (d) {
      if (d.z !== z) return;
      const key = isotopeKey(z, d.a, d.isomer);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(isotopeLabel(z, d.a, d.isomer));
    });
    return out;
  }

  // Real indexed formulas get their downloaded name too. Hand-curated names
  // above stay authoritative (e.g. "Water", "Iron(III) oxide (Rust)").
  Object.keys(REAL_COMPOUNDS).forEach(function (f) {
    if (!COMPOUND_NAMES[f]) COMPOUND_NAMES[f] = REAL_COMPOUNDS[f].name;
  });

  // Real melting/boiling points (K) for the compounds the model can make.
  // These drive molecular phase changes, not the melting point of the
  // separate elements (water must stay liquid at 293 K, for example).
  const COMPOUND_PHASES = {
    H2:   { melt:13.99,  boil:20.27 },  O2:  { melt:54.36, boil:90.20 },
    N2:   { melt:63.15,  boil:77.36 },  Cl2: { melt:171.6, boil:239.11 },
    F2:   { melt:53.48,  boil:85.03 },  Br2: { melt:265.8, boil:331.8 },
    I2:   { melt:386.85, boil:457.4 },  O3:  { melt:59.3,  boil:88.2 },
    H2O:  { melt:273.15, boil:373.15 }, H2O2:{ melt:272.6, boil:423.4 },
    HCl:  { melt:159.0,  boil:188.0 },  HF:  { melt:190.0, boil:292.7 },
    HBr:  { melt:186.7,  boil:206.0 },  HI:  { melt:223.5, boil:238.0 },
    NaCl: { melt:1074,   boil:1686 },   KCl: { melt:1043,  boil:1470 },
    MgCl2:{ melt:987,    boil:1685 },   LiF: { melt:1121,  boil:1676 },
    CO:   { melt:68.0,   boil:81.6 },   CO2: { melt:194.7, boil:194.7 },
    MgO:  { melt:3125,   boil:3600 },   FeO: { melt:1377,  boil:3414 },
    FeCl3:{ melt:579,    boil:588 },    Fe2O3:{ melt:1837, boil:3134 },
    CaO:  { melt:2886,   boil:3123 },
    NH3:  { melt:195.4,  boil:239.8 },  CH4: { melt:90.7,  boil:111.7 },
    C2H6: { melt:90.0,   boil:184.6 },  C2H4:{ melt:104.0, boil:169.4 },
    C2H2: { melt:192.0,  boil:256.0 },  HCN: { melt:259.8, boil:299.2 },
    NaOH: { melt:591.0,  boil:1663 },   KOH: { melt:633.0, boil:1600 },
    SO2:  { melt:200.0,  boil:263.0 },  SO3: { melt:290.0, boil:318.0 },
    NO:   { melt:109.5,  boil:121.4 },  NO2: { melt:262.0, boil:294.0 },
    H2S:  { melt:187.6,  boil:213.4 },  CaCO3:{ melt:1610, boil:2800 },
    N2H4: { melt:275.0,  boil:387.0 },  N2H2:{ melt:208.0, boil:265.0 },
    ZnO:  { melt:2248,   boil:2360 },   Al2O3:{ melt:2327, boil:3250 },
    TiO2: { melt:2116,   boil:3200 },   Ta2O5:{ melt:2145, boil:3600 },
    UO2:  { melt:3138,   boil:4400 },   ZrO2: { melt:2983, boil:4700 },
    Nb2O5:{ melt:1783,   boil:3300 },   MoO3: { melt:1068, boil:1425 },
    WO3:  { melt:1746,   boil:2100 },   UZn12:{ melt:1200, boil:2200 },
    U2Zn17:{ melt:1150,  boil:2100 },   Fe3C: { melt:1520, boil:2600 }
  };
  // Fill gaps from the real index. Curated values remain preferred where both
  // sources disagree because several Wikidata records mix allotropes or use
  // decomposition points; the downloaded values are still real measurements.
  Object.keys(REAL_COMPOUNDS).forEach(function (f) {
    const r = REAL_COMPOUNDS[f], old = COMPOUND_PHASES[f];
    if (!r || (!r.melt && !r.boil)) return;
    if (!old) {
      COMPOUND_PHASES[f] = { melt: r.melt, boil: r.boil };
      return;
    }
    if (old.melt == null && r.melt != null) old.melt = r.melt;
    if (old.boil == null && r.boil != null) old.boil = r.boil;
  });

  // Standard-state thermochemistry for the compounds the reaction engine can
  // actually make, plus the gas-phase atoms used by the atomisation-corrected
  // recipes. h = ΔfH° at 298 K in kJ/mol; s = S° at 298 K in J/mol/K;
  // decomp = measured decomposition (or decomposition-before-boiling) limit in K.
  // Values are from CODATA,
  // JANAF/NIST and standard thermodynamic tables. Anything not listed here is
  // returned as estimated so the UI never presents a guessed number as measured.
  const COMPOUND_THERMO = {
    H:      { h:218.0,   s:114.7,  state:'gas' },
    H2:     { h:0,       s:130.7,  state:'gas' },
    Cl:     { h:121.3,   s:165.2,  state:'gas' },
    Cl2:    { h:0,       s:223.1,  state:'gas' },
    O:      { h:249.2,   s:161.1,  state:'gas' },
    O2:     { h:0,       s:205.2,  state:'gas' },
    O3:     { h:142.7,   s:238.9,  state:'gas' },
    N:      { h:472.7,   s:153.3,  state:'gas' },
    N2:     { h:0,       s:191.6,  state:'gas' },
    C:      { h:716.7,   s:158.1,  state:'gas' },
    Na:     { h:107.5,   s:153.7,  state:'solid' },
    Mg:     { h:147.1,   s:148.6,  state:'solid' },
    Fe:     { h:415.5,   s:180.5,  state:'solid' },
    Zn:     { h:130.7,   s:161.2,  state:'solid' },
    Al:     { h:326.4,   s:164.6,  state:'solid' },
    Ta:     { h:782.0,   s:190.0,  state:'solid' },
    U:      { h:536.0,   s:200.0,  state:'solid' },
    Cr:     { h:396.6,   s:174.0,  state:'solid' },
    Mn:     { h:280.7,   s:173.0,  state:'solid' },
    HCl:    { h:-92.3,   s:186.9,  state:'gas' },
    HF:     { h:-273.3,  s:173.8,  state:'gas' },
    HBr:    { h:-36.4,   s:198.7,  state:'gas' },
    HI:     { h:26.5,    s:206.6,  state:'gas' },
    H2O:    { h:-241.8,  s:188.8,  state:'liquid' },
    H2O2:   { h:-187.8,  s:109.6,  state:'liquid', decomp:423 },
    NaCl:   { h:-411.2,  s:72.1,   state:'solid', decomp:1686 },
    NH3:    { h:-45.9,   s:192.8,  state:'gas' },
    NH4Cl:  { h:-314.4,  s:94.6,   state:'solid', decomp:611 },
    CH4:    { h:-74.8,   s:186.3,  state:'gas' },
    CO:     { h:-110.5,  s:197.7,  state:'gas' },
    CO2:    { h:-393.5,  s:213.8,  state:'gas' },
    MgO:    { h:-601.6,  s:26.9,   state:'solid', decomp:3600 },
    FeO:    { h:-272.0,  s:60.8,   state:'solid', decomp:3414 },
    FeCl3:  { h:-405.0,  s:129.0,  state:'solid', decomp:588 },
    Fe2O3:  { h:-824.2,  s:87.4,   state:'solid', decomp:3134 },
    ZnO:    { h:-350.5,  s:43.6,   state:'solid', decomp:2360 },
    Al2O3:  { h:-1675.7, s:50.9,   state:'solid', decomp:3250 },
    Ta2O5:  { h:-2046.0, s:143.0,  state:'solid', decomp:3600 },
    UO2:    { h:-1085.0, s:77.8,   state:'solid', decomp:4400 },
    Cr2O3:  { h:-1139.7, s:81.2,   state:'solid', decomp:4000 },
    MnO2:   { h:-520.0,  s:53.1,   state:'solid', decomp:808 },
    CaO:    { h:-635.1,  s:39.8,   state:'solid', decomp:3123 },
    NaOH:   { h:-425.6,  s:64.5,   state:'solid', decomp:1663 },
    KOH:    { h:-424.7,  s:78.9,   state:'solid', decomp:1600 },
    SO2:    { h:-296.8,  s:248.2,  state:'gas' },
    SO3:    { h:-395.7,  s:256.8,  state:'gas' },
    N2H4:   { h:50.6,    s:121.2,  state:'liquid' },
    TiO2:   { h:-944.0,  s:49.9,   state:'solid', decomp:3200 },
    ZrO2:   { h:-1100.6, s:50.4,   state:'solid', decomp:4700 }
  };

  // One accessor for hover cards, the compound index and reaction gating.
  // Unknown formulas keep null enthalpy/entropy: a guessed energy would make a
  // fake "spontaneous" result look authoritative.
  function compoundThermo(formula) {
    const known = COMPOUND_THERMO[formula] || {};
    const real = REAL_COMPOUNDS[formula];
    const phase = COMPOUND_PHASES[formula];
    let state = known.state || (real && real.phase293) || null;
    if (!state && phase && phase.melt != null && phase.boil != null) {
      state = 293 < phase.melt ? 'solid' : (293 >= phase.boil ? 'gas' : 'liquid');
    }
    // A gas does not "decompose" at its boiling point, so only solids get a
    // fallback stability limit from their phase data.
    const decomp = known.decomp != null ? known.decomp
      : (real && (real.decomp || real.decomposition)) ||
        (state === 'solid' && phase && (phase.boil || phase.melt)) || null;
    return {
      formula: formula,
      enthalpy: known.h != null ? known.h : null,
      entropy: known.s != null ? known.s : null,
      decompositionTemp: decomp,
      state: state || 'unknown',
      measured: known.h != null && known.s != null
    };
  }

  // Phase of a whole molecule/compound. Unknown formulas fall back to an
  // atom-count weighted average of their elements, so bulk metals still melt
  // and boil at their real temperatures.
  function moleculePhase(desc, temp) {
    if (!desc) return 'solid';
    // A lone atom uses its own measured phase. Applying the compound fallback
    // here used to invent a 200 K liquid range for monatomic argon gas.
    if (desc.atoms === 1) return phaseAt(desc.zs[0] || 1, temp);
    const real = COMPOUND_PHASES[desc.formula];
    let melt, boil;
    if (real) {
      melt = real.melt; boil = real.boil;
    } else {
      let weight = 0, m = 0, b = 0;
      desc.zs.forEach(function (z) {
        const n = desc.counts[z] || 1, e = byZ.get(z);
        if (!e) return;
        weight += n;
        m += n * (e.melt == null ? 1500 : e.melt);
        b += n * (e.boil == null ? (e.melt || 1500) + 2000 : e.boil);
      });
      if (!weight) return phaseAt(desc.zs[0] || 1, temp);
      melt = m / weight; boil = b / weight;
      if (boil <= melt + 15) boil = melt + 200;
    }
    if (temp < melt) return 'solid';
    if (temp < boil) return 'liquid';
    return 'gas';
  }

  const PREFIX = ['', 'mono', 'di', 'tri', 'tetra', 'penta', 'hexa', 'hepta', 'octa', 'nona', 'deca'];
  // Correct anion stems. Without these the generator produced nonsense such
  // as "boronide", "siliconide" and "seleniumide" for borides/silicides etc.
  const ROOT = {1:'hydr', 5:'bor', 6:'carb', 7:'nitr', 8:'ox', 9:'fluor', 14:'silic',
                15:'phosph', 16:'sulf', 17:'chlor', 32:'german', 33:'arsen', 34:'selen',
                35:'brom', 51:'antimon', 52:'tellur', 53:'iod', 85:'astat'};
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

  // "tetra" + "oxide" contracts to "tetroxide", "mono" + "oxide" to
  // "monoxide". Vowel-ending prefixes drop their final a before a vowel.
  function joinPrefix(prefix, root) {
    if (!prefix) return root;
    // "mono" + "oxide" is "monoxide", not "monooxide". Other vowel-ending
    // prefixes drop their final a (tetra + oxide -> tetroxide).
    if (prefix === 'mono' && /^[aeiou]/.test(root)) return 'mon' + root;
    if (/a$/.test(prefix) && /^[aeiou]/.test(root)) prefix = prefix.slice(0, -1);
    return prefix + root;
  }

  // Stock naming for a metal + non-metal pair that has no common name:
  // "iron(III) chloride", never "iron trichloride" or "diiron trichloride".
  function stockName(metalZ, nonZ, metalCount, nonCount) {
    const metal = byZ.get(metalZ), non = byZ.get(nonZ);
    const negatives = String(non.ox || '').split(',').map(Number).filter(function (v) {
      return isFinite(v) && v < 0;
    });
    const anion = negatives.length ? Math.min.apply(null, negatives) : -1;
    const oxidation = (-anion * nonCount) / metalCount;
    const positives = String(metal.ox || '').split(',').map(Number).filter(function (v) {
      return isFinite(v) && v > 0;
    });
    // Only show a roman numeral when the metal really has a choice of states.
    let numeral = '';
    if (positives.length > 1 && Number.isInteger(oxidation) && ROMAN[oxidation]) {
      numeral = '(' + ROMAN[oxidation] + ')';
    }
    return metal.name + numeral + ' ' + (ROOT[nonZ] || non.name.toLowerCase()) + 'ide';
  }

  function parseCatalogueFormula(formula) {
    const out = [];
    const re = /([A-Z][a-z]?)(\d*)/g;
    let m, consumed = 0;
    while ((m = re.exec(formula)) !== null) {
      if (m.index !== consumed) return null; // reject stray characters
      consumed = re.lastIndex;
      const e = bySym.get(m[1].toLowerCase());
      if (!e) return null;
      for (let i = 0; i < (m[2] ? +m[2] : 1); i++) out.push({ z: e.z });
    }
    if (consumed !== formula.length || !out.length) return null;
    return out;
  }

  // Two different formula strings can describe the same atom counts (HCN/CNH,
  // CuZn/ZnCu, KClO4/KO4Cl). Always write the spelling used by the real index
  // or the curated name list, so search, discovery and hover agree.
  const CANONICAL_BY_COMPOSITION = new Map();
  function compositionKey(formula) {
    const parts = parseCatalogueFormula(formula);
    if (!parts) return null;
    const counts = {};
    parts.forEach(function (p) { counts[p.z] = (counts[p.z] || 0) + 1; });
    return Object.keys(counts).map(Number).sort(function (a, b) { return a - b; })
      .map(function (z) { return z + ':' + counts[z]; }).join(',');
  }
  [COMPOUND_NAMES, REAL_COMPOUNDS, COMPOUND_PHASES].forEach(function (source) {
    if (!source) return;
    Object.keys(source).forEach(function (f) {
      const key = compositionKey(f);
      if (key && !CANONICAL_BY_COMPOSITION.has(key)) CANONICAL_BY_COMPOSITION.set(key, f);
    });
  });
  function canonicalFormulaFor(formula) {
    const parts = parseCatalogueFormula(formula);
    if (!parts) return formula;
    const desc = describeMolecule(parts);
    return desc ? desc.formula : formula;
  }

  // Commands are typed in lowercase far more often than in textbook case.
  // Normalise element symbols before parsing so "spawn oh-", "^14c" and
  // "so4^2-" work as well as "OH-", "^14C" and "SO4^2-".
  function normalizeFormulaCase(text) {
    let out = '';
    for (let i = 0; i < text.length;) {
      const ch = text[i];
      if (/[0-9^+-]/.test(ch)) { out += ch; i++; continue; }
      if (!/[A-Za-z]/.test(ch)) return text;
      const pair = text.substr(i, 2).toLowerCase();
      const two = bySym.get(pair);
      if (two && pair.length === 2) { out += two.symbol; i += 2; continue; }
      const one = bySym.get(ch.toLowerCase());
      if (!one) return text;
      out += one.symbol; i++;
    }
    return out || text;
  }

  // Spawn/command syntax for ions and isotopes. Unlike parseCatalogueFormula()
  // this accepts H+, OH-, Fe3+, O^2-, SO4^2- and ^14C. It returns the neutral
  // formula plus separate charge/mass metadata; chemical keys stay unchanged.
  function parseSpecies(spec) {
    if (typeof spec !== 'string') return null;
    let text = spec.trim();
    if (!text) return null;
    let massNumber = null, isomer = '';
    const iso = text.match(/^\^(\d+)(m?)(.+)$/);
    if (iso) {
      massNumber = Number(iso[1]);
      isomer = iso[2];
      text = iso[3].trim();
    }
    if (massNumber != null && (!Number.isInteger(massNumber) || massNumber < 1 || massNumber > 294)) return null;
    if (!/[A-Z]/.test(text)) {
      text = LOWERCASE_ION_TEXT[text] || normalizeFormulaCase(text);
    }

    let formulaText = text, charge = 0;
    let m = text.match(/^(.*?)\^(\d+)([+-])$/);
    if (m) {
      formulaText = m[1];
      charge = (m[3] === '-' ? -1 : 1) * Number(m[2]);
    } else {
      // Fe3+ means Fe with +3; H2+ means the H2 molecule with +1. The known
      // compound list resolves that ambiguity without a special-case table.
      m = text.match(/^([A-Z][a-z]?)(\d+)([+-])$/);
      const count = m ? Number(m[2]) : 0;
      const maybeNeutral = m ? m[1] + m[2] : '';
      if (m && count > 1 && !COMPOUND_NAMES[maybeNeutral] && !REAL_COMPOUNDS[maybeNeutral]) {
        formulaText = m[1];
        charge = (m[3] === '-' ? -1 : 1) * count;
      } else {
        m = text.match(/^(.*?)([+-])$/);
        if (m) { formulaText = m[1]; charge = m[2] === '-' ? -1 : 1; }
      }
    }
    const parts = parseCatalogueFormula(formulaText);
    if (!parts || !charge && massNumber == null && formulaText !== text) return null;
    const canonical = canonicalFormulaFor ? canonicalFormulaFor(formulaText) : formulaText;
    const first = parts[0];
    const isotope = massNumber != null ? isotopeLabel(first.z, massNumber, isomer) : null;
    return {
      parts: parts, charge: charge, massNumber: massNumber, isomer: isomer,
      formula: canonical, label: isotope,
      text: spec.trim(), ion: charge !== 0, isotope: massNumber != null
    };
  }

  // Generate a sensible catalogue this model can actually describe. The old
  // "38" was only the hand-written name list. We add common elemental forms
  // and small binary formulas that satisfy both valences, but keep it chemistry-
  // like: no bulk metal "formulas" and no exotic 12-atom combinatoric junk.
  const COMPOUND_CATALOGUE = Object.assign({}, COMPOUND_NAMES);
  // Noble gases and noble/inert metals never form discrete molecules. Keeping
  // them out of the index is what stops nonsense such as "gold oxide" ever
  // being offered to the player in the first place.
  const INDEX_FORBIDDEN_Z = new Set([2, 10, 18, 36, 54, 86, 118, 46, 47, 78, 79, 80]);
  // Simple binary hydrides that genuinely exist as solids/gases. Naive valence
  // ratios would otherwise invent MnH7, ReH7, BhH7 and similar nonsense.
  const REAL_HYDRIDES = new Set(['LiH','NaH','KH','RbH','CsH','BeH2','MgH2',
    'CaH2','SrH2','BaH2','AlH3','CuH','ZnH2','NaOH','KOH']);
  // A connected molecule of N atoms needs at least 2(N-1) bond-ends. Formulas
  // that fall short (e.g. Li2H2: 4 ends for 6 needed) are disconnected junk.
  function isIndexableFormula(formula) {
    const parts = parseCatalogueFormula(formula);
    if (!parts || !parts.length) return false;
    let ends = 0, hasH = false, hasMetal = false, maxOx = 0;
    for (let i = 0; i < parts.length; i++) {
      const z = parts[i].z;
      if (INDEX_FORBIDDEN_Z.has(z)) return false;
      const e = byZ.get(z);
      if (!e || !e.valence) return false;
      if (z === 1) hasH = true;
      if (isMetal(e)) {
        hasMetal = true;
        String(e.ox || '').split(',').forEach(function (v) {
          maxOx = Math.max(maxOx, Math.abs(Number(v) || 0));
        });
      }
      ends += e.valence;
    }
    if (hasMetal && hasH && !REAL_HYDRIDES.has(formula)) return false;
    // Extraordinary oxidation states (+5 and above) belong to a handful of
    // real oxides/fluorides, not to a mechanically generated index of every
    // valence ratio.
    if (hasMetal && maxOx > 4) return false;
    return ends >= 2 * (parts.length - 1);
  }
  // A real indexed formula is allowed even when the conservative generator's
  // oxidation-state cap would reject it (UO2, Ta2O5, UZn12...). It must still be
  // parseable, free of forbidden inert elements and connected enough to build.
  function isVerifiedIndexableFormula(formula) {
    const real = REAL_COMPOUNDS[formula];
    if (!real || !real.verified) return false;
    const parts = parseCatalogueFormula(formula);
    if (!parts || !parts.length) return false;
    let ends = 0;
    for (let i = 0; i < parts.length; i++) {
      const z = parts[i].z, e = byZ.get(z);
      if (!e || INDEX_FORBIDDEN_Z.has(z)) return false;
      ends += e.valence || 1;
    }
    return ends >= 2 * (parts.length - 1);
  }
  function addCatalogueFormula(formula) {
    if (!formula || COMPOUND_CATALOGUE[formula]) return;
    const parts = parseCatalogueFormula(formula);
    if (!parts) return;
    const desc = describeMolecule(parts);
    if (!isIndexableFormula(desc.formula)) return;
    COMPOUND_CATALOGUE[desc.formula] = desc.name;
  }
  function gcd(a, b) { while (b) { const t = a % b; a = b; b = t; } return a; }
  // Real discrete elemental molecules. Metals stay bulk materials instead.
  const ELEMENTAL_FORMS = {1:[2], 7:[2], 8:[2,3], 9:[2], 15:[4], 16:[8], 17:[2], 34:[8], 35:[2], 53:[2]};
  Object.keys(ELEMENTAL_FORMS).forEach(function (z) {
    ELEMENTAL_FORMS[z].forEach(function (n) {
      addCatalogueFormula(byZ.get(+z).symbol + n);
    });
  });
  // Binary formulas: at least one partner must be a nonmetal/metalloid/halogen,
  // and formulas are capped at 8 atoms. That covers oxides, halides, hydrides,
  // sulfides, nitrides, carbides, silicates-like pairs, etc. without producing
  // thousands of impossible transition-metal combinations.
  const NONMETALISH = ['nonmetal', 'halogen', 'metalloid'];
  ELEMENTS.forEach(function (a) {
    if (!a.valence || INDEX_FORBIDDEN_Z.has(a.z)) return;
    ELEMENTS.forEach(function (b) {
      if (!b.valence || a.z >= b.z || INDEX_FORBIDDEN_Z.has(b.z)) return;
      const aNM = NONMETALISH.indexOf(a.cat) >= 0;
      const bNM = NONMETALISH.indexOf(b.cat) >= 0;
      if (!aNM && !bNM) return;
      const g = gcd(a.valence, b.valence);
      const na = b.valence / g, nb = a.valence / g;
      // Only the reduced empirical formula is generated. Multiplying it
      // (LiH -> Li2H2) creates a disconnected, physically impossible cluster
      // that cannot be spawned. Real dimers (H2O2, C2H6, N2H4...) live in the
      // hand-written COMPOUND_NAMES list instead.
      if (na + nb <= 8) {
        addCatalogueFormula(a.symbol + (na > 1 ? na : '') + b.symbol + (nb > 1 ? nb : ''));
      }
    });
  });
  // Final sweep: also validate the hand-written entries so the index can never
  // advertise a formula the engine is unable to build. Verified real formulas
  // are the exception: they may exceed the generator's cautious +4 oxidation
  // cap when the downloaded index says the phase genuinely exists.
  Object.keys(COMPOUND_CATALOGUE).forEach(function (f) {
    if (isVerifiedIndexableFormula(f)) {
      COMPOUND_CATALOGUE[f] = COMPOUND_NAMES[f] || REAL_COMPOUNDS[f].name;
    } else if (!isIndexableFormula(f)) {
      delete COMPOUND_CATALOGUE[f];
    }
  });
  // Add real indexed compounds the valence generator missed. This is what keeps
  // UZn12, Cr2O3, CaF2 and hundreds of other measured compounds discoverable.
  Object.keys(REAL_COMPOUNDS).forEach(function (f) {
    if (!COMPOUND_CATALOGUE[f] && isVerifiedIndexableFormula(f)) {
      COMPOUND_CATALOGUE[f] = COMPOUND_NAMES[f] || REAL_COMPOUNDS[f].name;
    }
  });
  // Generated formulas can also be the first spelling of a composition. Add
  // them last so the hand-curated / measured spelling always wins.
  Object.keys(COMPOUND_CATALOGUE).forEach(function (f) {
    const key = compositionKey(f);
    if (key && !CANONICAL_BY_COMPOSITION.has(key)) CANONICAL_BY_COMPOSITION.set(key, f);
  });

  // Order atoms the way chemists write formulas. Salts/hydrides/carbides put
  // the metal first (NaOH, Fe2O3, MgH2, Al4C3); molecular compounds use the
  // Hill-like C, N, H, then electronegativity order (CH4, NH3, H2O, CO2).
  function formulaOf(parts) {
    const counts = {};
    parts.forEach(function (p) { counts[p.z] = (counts[p.z] || 0) + 1; });
    // Prefer the exact spelling from the real/curated index when this atom
    // composition is known. This fixes HCN->CNH, KNO3->KO3N, CuZn->ZnCu, etc.
    const key = Object.keys(counts).map(Number).sort(function (a, b) { return a - b; })
      .map(function (z) { return z + ':' + counts[z]; }).join(',');
    const canonical = CANONICAL_BY_COMPOSITION.get(key);
    if (canonical) {
      const cp = parseCatalogueFormula(canonical);
      // `zs` is the list of DISTINCT elements used for naming/bond typing. The
      // parsed formula repeats subscripts; returning those made SCl2 look like
      // a three-element mixture (S–Cl–Cl).
      const unique = [];
      cp.forEach(function (p) { if (unique.indexOf(p.z) < 0) unique.push(p.z); });
      return { formula: canonical, counts: counts, zs: unique };
    }
    const zs = Object.keys(counts).map(Number);
    const hasMetal = zs.some(function (z) { return isMetal(byZ.get(z)); });
    function score(z) {
      const e = byZ.get(z), en = e && e.en != null ? e.en : 1.3;
      if (hasMetal) {
        if (isMetal(e)) return -10 + en; // metal first
        if (z === 6) return 1;            // carbon before oxygen in carbides
        if (z === 8) return 5;            // oxygen before hydrogen in hydroxides
        if (z === 1) return 6;            // hydrogen last
        return 2 + en;
      }
      if (z === 6) return -3;
      if (z === 7 && counts[1]) return -2.5;
      // Central atoms of covalent hydrides are written first: BH3, SiH4,
      // PH3, AsH3. Chalcogen/halogen hydrides keep H first: H2O, H2S, HCl.
      if (z === 5 || z === 14 || z === 15 || z === 33) return -2.2;
      if (z === 1) return -2;
      return en;
    }
    zs.sort(function (a, b) { return score(a) - score(b) || a - b; });
    const formula = zs.map(function (z) {
      return byZ.get(z).symbol + (counts[z] > 1 ? counts[z] : '');
    }).join('');
    return { formula: formula, counts: counts, zs: zs };
  }

  function describeMolecule(parts, charge) {
    if (!parts || !parts.length) return null;
    const f = formulaOf(parts);
    const q = Number.isFinite(charge) ? Math.round(charge) : 0;
    const displayBase = ION_ALIASES[f.formula] || f.formula;
    const ionKey = q ? displayBase + ':' + formulaChargeSuffix(q) : null;
    const ionKnown = !!(q && ION_NAMES[ionKey]);
    const known = q ? ionKnown : !!COMPOUND_NAMES[f.formula];
    // Charge-aware names never replace the neutral formula key. H+ is a
    // hydrogen atom with charge +1, not a new catalogue compound.
    let name = q ? (ION_NAMES[ionKey] || genericIonName(f, q)) : COMPOUND_NAMES[f.formula];
    const allMetals = !!f.zs.length && f.zs.every(function (z) {
      return isMetal(byZ.get(z));
    });

    if (!name && allMetals) {
      // Metallurgical naming: bulk lattices and alloys, never fake formulas.
      // Highest atom count first, then atomic number for stable ties.
      const ordered = f.zs.slice().sort(function (a, b) {
        return f.counts[b] - f.counts[a] || a - b;
      });
      if (ordered.length === 1) {
        name = f.counts[ordered[0]] === 1
          ? byZ.get(ordered[0]).name + ' atom'
          : 'Pure ' + byZ.get(ordered[0]).name + ' lattice';
      } else if (ordered.length === 2) {
        // Real intermetallic phases / solid solutions, keyed to the atomic ratio.
        name = intermetallicName(ordered[0], ordered[1],
                                 f.counts[ordered[0]], f.counts[ordered[1]]);
      } else {
        name = ordered.map(function (z, i) {
          const n = byZ.get(z).name;
          return i === 0 ? n : n.toLowerCase();
        }).join('–') + ' solid solution';
      }
    }

    if (!name) {
      if (f.zs.length === 1) {
        const e1 = byZ.get(f.zs[0]);
        const n = f.counts[f.zs[0]];
        if (n === 1) name = e1.name + ' atom';
        else if (e1.cat === 'nonmetal' || e1.cat === 'metalloid') name = e1.name + ' solid';
        else name = e1.name + ' (elemental)';
      } else if (f.zs.length === 2) {
        const a = f.zs[0], b = f.zs[1];
        const ea = byZ.get(a), eb = byZ.get(b);
        if (isMetal(ea) || isMetal(eb)) {
          const mz = isMetal(ea) ? a : b, nz = isMetal(ea) ? b : a;
          name = stockName(mz, nz, f.counts[mz], f.counts[nz]);
        } else {
          // Greek prefixes + "-ide" belong to covalent non-metal pairs only.
          const pa = f.counts[a] > 1 ? (PREFIX[f.counts[a]] || String(f.counts[a])) : '';
          const pb = f.counts[b] > 1 ? (PREFIX[f.counts[b]] || String(f.counts[b])) : 'mono';
          name = pa + ea.name.toLowerCase() + ' ' +
                 joinPrefix(pb, (ROOT[b] || eb.name.toLowerCase()) + 'ide');
        }
      } else {
        // Three or more elements with no measured index entry are a mixture,
        // never a made-up compound and never an "oxygen-iron-uranium alloy".
        name = 'Unindexed ' + f.zs.map(function (z) {
          return byZ.get(z).symbol;
        }).join('–') + ' mixture';
      }
    }

    let type = 'covalent';
    if (f.zs.length === 1 && !known) {
      type = isMetal(byZ.get(f.zs[0])) ? 'metallic' : 'element';
    } else if (allMetals) {
      type = f.zs.length > 1 ? 'alloy' : 'metallic';
    } else if (f.zs.length === 2) type = bondType(f.zs[0], f.zs[1]);
    else if (f.zs.length > 2) type = /^Unindexed /.test(name) ? 'mixture' : 'compound';
    if (q) type = 'ion';
    return {
      formula: f.formula,
      displayFormula: q ? displayBase + displayChargeSuffix(q) : f.formula,
      name: name, type: type, known: known, charge: q,
      atoms: parts.length, counts: f.counts, zs: f.zs
    };
  }

  // Convenience for reaction labels: get the real name of a formula without
  // needing a live particle group.
  function nameForFormula(formula, charge) {
    const parts = parseCatalogueFormula(formula);
    if (!parts) return formula;
    const desc = describeMolecule(parts, charge);
    return desc ? desc.name : formula;
  }

  window.ChemElements = {
    list: ELEMENTS, byZ: byZ, bySymbol: bySym, categories: CAT,
    shells: shells, phaseAt: phaseAt, fmtTemp: fmtTemp, formatTemp: formatTemp, search: search,
    bondType: bondType, bondEnergy: bondEnergy, bondColor: bondColor, isMetal: isMetal,
    describeMolecule: describeMolecule, nameForFormula: nameForFormula,
    parseSpecies: parseSpecies, ION_NAMES: ION_NAMES, ION_ALIASES: ION_ALIASES,
    formulaChargeSuffix: formulaChargeSuffix, displayChargeSuffix: displayChargeSuffix,
    ISOTOPE_DATA: ISOTOPE_DATA, isotopeDecays: isotopeDecays, isotopeInfo: isotopeInfo,
    commonMassNumber: commonMassNumber, isotopeLabel: isotopeLabel,
    isotopeDescription: isotopeDescription, decayIsotopes: decayIsotopes,
    emissionText: emissionText, formatHalfLife: formatHalfLife,
    nuclearDemoHalfLife: nuclearDemoHalfLife,
    COMPOUND_NAMES: COMPOUND_NAMES, COMMON_NAMES: COMMON_NAMES,
    REAL_COMPOUNDS: REAL_COMPOUNDS,
    COMPOUND_PHASES: COMPOUND_PHASES, moleculePhase: moleculePhase,
    COMPOUND_THERMO: COMPOUND_THERMO, compoundThermo: compoundThermo,
    COMPOUND_CATALOGUE: COMPOUND_CATALOGUE, parseCatalogueFormula: parseCatalogueFormula,
    canonicalFormulaFor: canonicalFormulaFor,
    METAL_OXIDES: METAL_OXIDES, INTERMETALLICS: INTERMETALLICS,
    intermetallicName: intermetallicName
  };
})();
