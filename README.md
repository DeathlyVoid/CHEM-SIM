# CHEM//SIM

CHEM//SIM is an offline, double-click 2D chemistry sandbox. It is an interactive teaching and experimentation tool built with vanilla JavaScript and classic `<script>` tags: no install, build step, terminal, server, extension, or runtime network access is required. Open `index.html` in a browser and the simulation is ready.

The engine combines particle physics, bond topology, phase behaviour, and a curated chemistry database so users can drop elements, build bonded compounds, apply heat, and watch realistic reaction pathways play out. It is deliberately simplified to a 2D, educational model: the data and reaction rules are grounded in real chemistry, but the physics and rates are approximations rather than a research-grade simulator. An optional nuclear layer handles explicitly spawned radioisotopes without letting ordinary chemistry spontaneously change elements.

## Engine capabilities

- **Full periodic table** — all 118 elements are available, with real symbols, names, atomic masses, electronegativities, common oxidation states, melting/boiling data, and element categories.
- **Bundled real compound data** — 539 verified real-compound records and a searchable catalogue of 1,360 spawnable formulas are included locally. Spawned compounds arrive already bonded with chemically sensible geometry.
- **Curated reaction chemistry** — 42 named reactions and 5,689 total element-pair pathways cover radical recombination, synthesis, oxidation, redox, whole-molecule reactions, acid-base association, thermal decomposition, and alloy formation.
- **Thermodynamic gates** — reactions respect activation temperature, Arrhenius rates, enthalpy, entropy, and Gibbs free energy (`ΔG = ΔH − TΔS`). Exothermic reactions heat products and neighbours; endothermic reactions cool the region.
- **Real molecules and salts** — `H2O`, `NH4Cl`, `Fe2O3`, `CH4`, `NaCl`, and other compounds use valence-aware bond topology. Ammonium salts are modelled as `[NH4]+ X−`, with four N–H covalent bonds and one ionic contact rather than an impossible five-coordinate nitrogen.
- **Ionic and metallic networks** — ionic and metallic lattice links do not consume covalent valence. Metals spawn as bulk lattices, not fake molecules, and solid metals do not spontaneously inter-alloy at room temperature.
- **Surfaces and passivation** — surface atoms differ from interior atoms. At low temperature, reactive metals form thin protective oxide films such as `ZnO` or `Ta2O5`; deeper oxidation requires heat, diffusion breakdown, or a molten/vaporised metal.
- **Ignition and inertness** — noble gases remain inert unless ionised (`HeH+` is supported). Thermite-style redox stays quiet until heated to ignition temperature, and precious metals such as Au, Pt, Ag, Pd, and Hg do not form invented oxides or alloys.
- **Strict atom conservation** — every reaction must be element-balanced, every reactant must be a distinct live atom, and every product must be buildable within the current atom cap before reactants are consumed. Heating a scene cannot create, delete, or duplicate atoms.
- **Thermal particle physics** — velocities, collisions, heat capacity, equipartition, Coulomb and van der Waals forces, bond springs, angular forces, phase changes, third-body stabilisation, and heat diffusion all run locally in the browser.
- **Global medium presets** — vacuum plus air, water, and oil environments. Vacuum is the cleanest baseline for controlled experiments; the other media add drag, cooling, and background particles.
- **Honest naming** — common names take priority, followed by Stock names, Greek-prefix covalent names, and metallurgical alloy conventions. Unknown multi-element clusters are labelled as mixtures instead of invented compounds.
- **Display-safe ions and partial charges** — `H+`, `OH-`, `NH4+`, `Fe3+`, `O^2-` and `SO4^2-` get proper display names and Unicode charge badges while canonical formulae stay neutral. Fractional charges show only where relevant (hover, selection or atomic zoom), keeping the canvas readable.
- **Optional nuclear decay** — explicitly spawned isotopes (quick buttons for `^3H`, `^14C`, `^99mTc`, `^238U`) follow compact local daughter chains with α/β−/β+/EC/γ emissions. Real half-lives are shown; demo waits are compressed to a few seconds and follow the time selector. `decay now` forces a visible decay, and `isotopes on/off` aliases `decay on/off`. Nucleon number and charge are conserved by a dedicated harness; neutrinos appear in decay text but not as tracers. Each emission draws a bright, deliberately oversized glyph with a trail and expanding ring that is capped, visual-only and never saved as matter. Periodic-table elements spawn ordinary matter, so uranium from the table does not decay — pick an isotope preset instead.
- **Performance-conscious design** — a spatial hash, cached element-pair data, cached product buildability, and reduced full-world rescans keep dense scenes interactive up to the configured atom cap.

## Sandbox tools

- Select, move, force, drop, heat, cold, and track tools, with remappable keyboard shortcuts.
- Force tool with a `1`–`9` multiplier, live arrow preview, and honest `Δv` readout.
- Hover inspection isolates one atom, faintly highlights its bonded group, and shows formula, name, net charge, live temperature, and stability state.
- Resizable, expandable, searchable periodic table and persistent, searchable compound index with permanent discoveries and a live `in world` count.
- Spawn controls for element, compound, ion/isotope preset, phase, temperature, count, arrangement, and brush size. The command box accepts species such as `spawn ^14c 20` and `spawn so4^2- 4`, and shows inline suggestions as you type (`isoto` → `isotopes on/off/now`); TAB completes and ENTER runs.
- Isotope labels stay quiet until an atom is hovered, selected or viewed at high zoom; radiation tracers fade quickly and can be hidden in Settings.
- Configurable atom limit from 100 to 20,000, with immediate trimming and cap-aware loading.

## Saving and persistence

- Automatic local autosave, named save slots, and portable `.chemsim.json` export/import.
- Settings, discovered compounds, and the daily quest survive closing and reopening the browser.
- A custom clear dialog offers one-time clear or clear-and-disable-confirmation; confirmation can be restored in Settings.

## Running

Open `index.html` directly. `START_HERE.txt` is the full plain-language controls guide. `server.js` is an optional local preview server for development only and is not needed to use the app.

For nuclear experiments, choose an isotope from the spawn panel or type `spawn ^14c 20`; use `isotopes on`/`isotopes off` (or `decay on`/`decay off`) and the Settings checkbox to control decay. Clicking an element in the periodic table spawns ordinary matter for chemistry experiments, so radioactive behaviour is always an explicit choice. Ordinary elements never decay on their own, so chemical conservation remains strict.

Main source files:

- `js/compounddata.js` — bundled real compound records.
- `js/elements.js` — periodic-table data, formulas, phases, naming, ions, isotopes, and thermodynamics.
- `js/engine.js` — particles, forces, bonds, phases, reactions, conservation, thermodynamics, and nuclear decay.
- `js/renderer.js` — canvas rendering, charge badges, isotope labels, and radiation tracers.
- `js/tools.js` — pointer and keyboard tools.
- `js/ui.js` — panels, index, saves, settings, and command line.
- `js/main.js` — startup and frame loop.
