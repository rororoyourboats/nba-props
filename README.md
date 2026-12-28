# NBA props

Projects tonight's NBA player props, compares them with Kalshi's prices, and keeps a graded paper record. It never places bets.

In a walk-forward backtest, Kalshi's prices were more accurate than this model. Treat the page as research, not betting advice.

- `node daily.js --open` builds `today.html` (on Windows, double-click `run.bat`)
- `node check.js "Jokic over 24.5 points, Booker 5+ assists"` rates props; `node check.js --top` lists the likeliest
- `node backtest.js` downloads the season's settled props, tests the model and refits `data/calibration.json` (slow the first time)
- `node --test` runs the tests

Needs Node 24 and no packages. GitHub Actions rebuilds the online page every half hour and is the only place that writes `data/picks.json`.
