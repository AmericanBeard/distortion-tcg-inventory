# Distortion TCG Inventory

Inventory, buying, selling and supplier invoices for a trading card shop. Plain HTML, CSS and JavaScript, no build step.

- **Setup:** see [SETUP.md](SETUP.md).
- **Tests:** `node --test`
- **After changing `core.js`, `parse.js` or `supabase/sync.src.js`:** run `node supabase/build.js`, then paste the new `supabase/functions/shopify-sync/index.ts` into Supabase.
- **After changing any app file:** raise `VERSION` in `sw.js`, so installed copies update.

| File | What it does |
|---|---|
| `core.js` | Stock, cost and profit maths |
| `parse.js` | Reads invoices, sales reports and tracking numbers |
| `store.js` | Saving on the device and sharing with the team |
| `app.js` | Dashboard, inventory, labels, scanning, settings |
| `invoice.js` | Invoice review, incoming orders, check-in |
| `counter.js` | Buy, trade and sell, sales list, marketplace imports |
| `boot.js` | Sample data, sign-in, startup |
| `supabase/` | Team database and the Shopify sync |
