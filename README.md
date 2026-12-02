# Back Exosuit 3D — DGIST SAIL Lab Interactive Visual Hub

Interactive 3D comparison studio, standing suit anatomy inspector, and experiment hub for the DGIST Soft Augmented Intelligence Lab (SAIL) active cable-driven back exosuit project.

- **3D Compare:** Side-by-side (or ghost-overlaid) real MuJoCo 3.4.0 3D lifts comparing Prof. Rho & Seonghwan's current 8 cm suit against our proposed +4.5 cm collapsible standoff (12.5 cm, +0.6 kg), 5 kN/m soft vest zero-shot transfer, passive rubber bands, undamped failures, and 16 cm upper bound.
- **Suit Anatomy (Standing 3D):** Orbit 360° around the standing wearer (opens to back view), smoothly morph between the current 8 cm suit, deployed 12.5 cm collapsible titanium standoff, folded-flat 2 cm walking mode, and 16 cm reference, with interactive hardware pins.
- **What We Tried:** Calm filterable hub covering every design, controller, RL algorithm, seven falsified negative results, and our 2-week hardware & CAD roadmap.
- **Simple Results:** Plain-English interactive comparisons anchored directly to the current 8 cm suit across 288 unseen lifts (8 unseen postures, 3 seeds; final blind test set sealed).

## Run Locally

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`. Built with zero-framework ES modules and vendored [Three.js](https://threejs.org) (`vendor/three/`, MIT license).
