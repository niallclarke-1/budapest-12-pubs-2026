# The Official Budapest 2026 12 Pubs

A small site for the lads' 12 pubs route around Dublin, hosted on Cloudflare Workers.

- `public/` is the site (served as static files)
- `worker.js` is the leaderboard API (`/api/score`, `/api/leaderboard`), backed by a D1 database
- `public/scoring.js` holds the scoring rules, used by both the site and the server
- `public/market.js` holds the prediction market rules (prices, betting gate), also shared

- Enter a name / nickname. Progress is saved in your browser and synced to the leaderboard.
- Map of the route; tap a pub name to jump to it.
- Tick pubs in order, with a 20-minute minimum between ticks (`COOLDOWN_MIN` in `app.js`).
- Scoring: 50 pts base. Pubs 1–4 x1, pubs 5–11 x1.25 → x2.75, Flannery's x5. Max 1,152.
- Background music: "B.O.R (Birth.Of.Rat) - Cube [Demo]" by JOK (`audio/bor-cube.m4a`), looped, and it keeps its place between pages.
- Bonus Points Round (`bonus.html`): five photo questions, one shot each. 10 pts per correct answer;
  the moth question pays 1 pt per moth up to 50 (0 or negative = wrong). Bonus points add to the main score.
  Questions and answers live in `bonus.js`.
- Leaderboard (`leaderboard.html`): two boards. **Pints** ranks pubs visited (first there wins a tie).
  **Points** ranks crawl points plus trading profit. Everyone's crawl score is, worked out on the server from their ticks and
  bonus answers (any points a phone claims are ignored). Ticks closer than 20 min apart or in the future
  don't count.
- Market (`market.html`, `trade.js`): a prediction market on who finishes with the most crawl points
  (pubs + bonus, ticks before midnight only). Players spend their real points on shares; a share pays
  1 point if that player wins (split on a tie). Prices come from an LMSR market maker (`B` in
  `market.js` sets how far a trade moves the price). Everyone in at the start starts level; late
  joiners start at longer odds the later they join. Betting gate, Dublin time on `MARKET_DAY`: open
  until 17:00, shut 17:00–18:00, then open :00–:40 each hour until midnight, when it settles itself.
  Trades run through one Durable Object (`Market` in `worker.js`) so they're handled one at a time.
