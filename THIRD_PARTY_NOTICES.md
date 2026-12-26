# Third-party notices

This repository contains the Microcosm `next` runtime code only. **Art assets are not included.**

## Runtime dependencies

The following packages are installed via `pnpm install` and remain under their own licenses:

| Package | Version | License |
|---|---|---|
| [pixi.js](https://github.com/pixijs/pixijs) | 8.24.0 | MIT |
| [miniplex](https://github.com/pmndrs/miniplex) | 2.0.0 | MIT |
| [mistreevous](https://github.com/nikkorn/mistreevous) | 4.3.1 | MIT |
| [vite](https://github.com/vitejs/vite) | 8.4.4 | MIT |
| [vitest](https://github.com/vitest-dev/vitest) | 5.1.2 | MIT |
| [typescript](https://github.com/microsoft/TypeScript) | 7.1.2 | Apache-2.0 |
| [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) | ^26.6.12 | MIT |

See each package's own LICENSE for the complete terms.

## Data and references

The simulation's species names, taxonomy references, and ecological parameters were compiled from public sources during the original project's development. Key references include:

- **Mammal Diversity Database (MDD) v2.5** — American Society of Mammalogists (2026). DOI: [10.5281/zenodo.21654811](https://doi.org/10.5281/zenodo.21654811). CC BY 4.0. Used as a taxonomic backbone reference; no MDD records are bundled in this repository.
- **PanTHERIA 1.0** — Jones et al. (2009), *Ecology* 90(9):2648. DOI: [10.1890/08-1494.1](https://doi.org/10.1890/08-1494.1). Body-size reference data.
- The live site's species descriptions and reference list are documented in the original project; they are not included in this code-only repository.

## Art

All art assets — sprite sheets, atlas PNGs, icons, and baked map textures — were removed from this repository. The MIT license in `LICENSE` applies to the code in this repository only and does not grant rights to any art assets or third-party works.
