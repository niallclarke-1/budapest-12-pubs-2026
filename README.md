# The Official Budapest 2026 12 Pubs

A tiny static site for the lads' 12 pubs route around Dublin. Hosted on GitHub Pages.

- Enter a name / nickname (saved in your browser's localStorage, nothing leaves your phone).
- Map of the route; tap a pub name to jump to it.
- Tick pubs in order, with a 20-minute minimum between ticks (`COOLDOWN_MIN` in `app.js`).
- Scoring: 50 pts base. Pubs 1–4 x1, pubs 5–11 x1.25 → x2.75, Flannery's x5. Max 1,152.
- Background music: "B.O.R (Birth.Of.Rat) - Cube [Demo]" by JOK (`audio/bor-cube.m4a`), looped, and it keeps its place between pages.
- Bonus Points Round (`bonus.html`): five photo questions, one shot each. 10 pts per correct answer;
  the moth question pays 1 pt per moth up to 50 (0 or negative = wrong). Bonus points add to the main score.
  Questions and answers live in `bonus.js`.
