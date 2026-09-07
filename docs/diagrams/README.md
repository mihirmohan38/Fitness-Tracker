# Training Log design diagrams

Each diagram is shipped in four forms:

- `.mmd` — Mermaid source of truth for generated revisions
- `.excalidraw` — editable visual scene
- `.svg` — vector render
- `.png` — review preview

## Diagram set

| Diagram | Purpose |
|---|---|
| `mobile-ui-wireframes` | Low-fidelity map of Today, Block Overview, Active Workout, Flexibility, Program, and Weekly Review |
| `today-screen-wireframe` | Mobile Today hierarchy: next action, later work, optional work, and navigation |
| `active-workout-wireframe` | Focused exercise list, set entry, rest bar, and finish action |
| `flexibility-wireframe` | Two full rounds of eight holds; 30-second holds and automatic 15-second preparation between holds; 705 seconds total |
| `training-user-flow` | End-to-end daily execution and weekly evidence-review flow |
| `system-data-flow` | The complete v1 system: one application, one database, one report |

Open any `.excalidraw` file at [excalidraw.com](https://excalidraw.com) with **File → Open**. If a diagram changes structurally, update the matching `.mmd` source and regenerate all rendered artifacts.
