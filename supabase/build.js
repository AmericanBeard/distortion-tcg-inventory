// Joins the stock maths, the item categories and the sync into the one file you paste into Supabase. Run: node supabase/build.js
const fs = require('fs'), p = require('path'), root = p.join(__dirname, '..'), rd = f => fs.readFileSync(p.join(root, f), 'utf8');
fs.writeFileSync(p.join(__dirname, 'functions/shopify-sync/index.ts'), '// @ts-nocheck\n// Built by supabase/build.js from core.js, parse.js, market.js and supabase/sync.src.js. Edit those, not this.\n' + ['core.js', 'parse.js', 'market.js', 'supabase/sync.src.js'].map(rd).join('\n'));
