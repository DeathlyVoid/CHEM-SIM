# CHEM//SIM

CHEM//SIM is an offline, double-click 2D chemistry sandbox. It is an interactive teaching and experimentation tool built with vanilla JavaScript and classic `<script>` tags: no install, build step, terminal, server, extension, or runtime network access is required. Open `index.html` in a browser and the simulation is ready.

The engine combines particle physics, bond topology, phase behaviour, and a curated chemistry database so users can drop elements, build bonded compounds, apply heat, and watch realistic reaction pathways play out. It is deliberately simplified to a 2D, educational model: the data and reaction rules are grounded in real chemistry, but the physics and rates are approximations rather than a research-grade simulator.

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
- **Performance-conscious design** — a spatial hash, cached element-pair data, cached product buildability, and reduced full-world rescans keep dense scenes interactive up to the configured atom cap.

## Sandbox tools

- Select, move, force, drop, heat, cold, and track tools, with remappable keyboard shortcuts.
- Force tool with a `1`–`9` multiplier, live arrow preview, and honest `Δv` readout.
- Hover inspection isolates one atom, faintly highlights its bonded group, and shows formula, name, net charge, live temperature, and stability state.
- Resizable, expandable, searchable periodic table and persistent, searchable compound index with permanent discoveries and a live `in world` count.
- Spawn controls for element, compound, phase, temperature, count, arrangement, and brush size.
- Configurable atom limit from 100 to 20,000, with immediate trimming and cap-aware loading.

## Saving and persistence

- Automatic local autosave, named save slots, and portable `.chemsim.json` export/import.
- Settings, discovered compounds, and the daily quest survive closing and reopening the browser.
- A custom clear dialog offers one-time clear or clear-and-disable-confirmation; confirmation can be restored in Settings.

## Running

Open `index.html` directly. `START_HERE.txt` is the full plain-language controls guide. `server.js` is an optional local preview server for development only and is not needed to use the app.

Main source files:

- `js/compounddata.js` — bundled real compound records.
- `js/elements.js` — periodic-table data, formulas, phases, naming, and thermodynamics.
- `js/engine.js` — particles, forces, bonds, phases, reactions, conservation, and thermodynamics.
- `js/renderer.js` — canvas rendering.
- `js/tools.js` — pointer and keyboard tools.
- `js/ui.js` — panels, index, saves, settings, and command line.
- `js/main.js` — startup and frame loop.
