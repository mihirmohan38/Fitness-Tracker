# Training Log design diagrams

Each diagram is shipped in four forms:

- `.mmd` — Mermaid source of truth for generated revisions
- `.excalidraw` — editable visual scene
- `.svg` — vector render
- `.png` — review preview

## Diagram set

| Diagram | Purpose |
|---|---|
| `mobile-ui-wireframes` | Low-fidelity map of Today, preview, mutually exclusive Active set/Rest modes, details drawer, Flexibility, Program, and Review |
| `today-screen-wireframe` | Mobile Today hierarchy: next action, later work, optional work, and navigation |
| `active-workout-wireframe` | One current set or dominant 2:00 rest; honest editable suggestions, repeatable extensions, overtime, and explicit next-exercise handoff |
| `flexibility-wireframe` | Two full rounds of eight holds; 30-second holds and automatic 15-second preparation between holds; 705 seconds total |
| `training-user-flow` | Daily execution, set/rest loop, last-set transitions, deliberate finish, and weekly evidence review |
| `system-data-flow` | The complete v1 system: one application, one database, one report |

Open any `.excalidraw` file at [excalidraw.com](https://excalidraw.com) with **File → Open**. If a diagram changes structurally, update the matching `.mmd` source and regenerate all rendered artifacts.

The focused-workout diagrams reflect the verified 2026-09-07 release. They show state and information hierarchy, not pixel-perfect screenshots. Active set and Rest are mutually exclusive; the former accordion and mini rest tray are obsolete. The separate flexibility timer still uses 30-second holds and 15-second preparation, not the workout's two-minute rest.
