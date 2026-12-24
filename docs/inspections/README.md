# PyCharm inspection reports

Headless runs of PyCharm 2026.3 `inspect.sh` with the shared profile in
`.idea/inspectionProfiles/Project_Default.xml`. Paths are rewritten to `$PROJECT_DIR$`.

- `run1-*`, `run2-*`: Python pipeline findings that led to fixes (see `docs/AI_WORKFLOW.md`).
- `run3-*`: findings on the web app and tests that led to fixes.
- `run4-*`: findings in the win-probability model and the game-plan view.
- `run5-*`: findings in the GRID feed parser (`pipeline/grid.py`).
- `final/`: what is left after the fixes. Python is clean. What remains are known false
  positives: CSS classes used only from JavaScript templates, the `$` helper read as
  jQuery, HTML inside JavaScript template strings, font stacks held in CSS variables, and
  JSON loaded at runtime without a declared shape.
