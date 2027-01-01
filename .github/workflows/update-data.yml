name: Auto Update HKPL Data from HKFA

on:
schedule:
# UTC 01:00 = 香港時間 09:00
# UTC 13:00 = 香港時間 21:00
- cron: '0 1,13 * * *'
workflow_dispatch:

permissions:
contents: write

jobs:
update-hkfa-json:
runs-on: ubuntu-latest
steps:
- name: Checkout repository
uses: actions/checkout@v4

  - name: Setup Node.js
    uses: actions/setup-node@v4
    with:
      node-version: '20'

  - name: Install Playwright & Chromium
    run: |
      npm init -y
      npm install playwright
      npx playwright install chromium

  - name: Scrape latest fixtures from HKFA website
    run: node scripts/update-hkpl.mjs

  - name: Commit & Push updated hkpl-latest.json
    run: |
      git config user.name "github-actions[bot]"
      git config user.email "github-actions[bot]@users.noreply.github.com"
      git add hkpl-latest.json
      git diff --staged --quiet || git commit -m "chore: auto-update hkpl-latest.json from HKFA"
      git push
