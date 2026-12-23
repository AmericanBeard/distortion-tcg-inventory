# Setup

Do these in order. The app works after step 1. Step 2 shares it with the team, and step 3 connects Shopify.

Never put a password, secret key or Shopify secret in any file in this folder. They only go where a step below says.

## Step 1. Put the app online

It needs a web address so phones can use the camera and install it. GitHub Pages is free and is what Flip Tracker uses.

1. Create a GitHub repository and push this folder to it. On GitHub's free plan it has to be public for Pages. That exposes the app's code, not your inventory.
2. In the repository, open **Settings > Pages**, choose **Deploy from a branch**, then `main` and `/ (root)`.
3. Open the address it gives you. On a phone, use **Add to Home Screen**.

Until step 2 is done, each device keeps its own separate data. Don't enter real stock on more than one.

## Step 2. Share it with the team (Supabase, free)

1. Create a project at supabase.com. The business owner should own the account.
2. Open **SQL Editor** and paste in all of `supabase/schema.sql`. **In the editor, not in the file**, replace the two example emails with the team's real ones, in lowercase. Click **Run**.
3. In the **Authentication** settings, turn off **Allow new users to sign up**.
4. Under **Authentication > Users**, add each person with their email and a password, and mark the email as confirmed.
5. Find the **Project URL** and the **publishable key** in the project's API settings. Put both in `config.js`:
   ```js
   window.CLOUD = {url: 'https://abcd.supabase.co', key: 'sb_publishable_...'};
   ```
   These two are safe to be public. The **secret** key is not: never put it here.
6. Raise `VERSION` in `sw.js` (`'v1'` to `'v2'`), push, and open the app. It now asks you to sign in.

Anything already entered on a device uploads when someone signs in on it, so sign in first on the device with the real data.

**To add someone later:** add them under Authentication > Users, then run this in the SQL Editor:
```sql
insert into public.members (email) values ('name@example.com');
```

**To remove someone:** delete the user, then run:
```sql
delete from public.members where email = 'name@example.com';
```

**Free plan limits:** a project pauses after a week without use, and there are no automatic backups. Use **Download backup** in the app every week.

## Step 3. Connect Shopify

Download a backup first. For the first run, use a quiet hour and compare a few items afterwards.

### Create the Shopify app
1. Sign in to the Shopify Dev Dashboard with the store owner's organization. The app and the store must belong to the same organization.
2. **Apps > Create app > Start from Dev Dashboard**. Name it "Inventory sync".
3. On **Versions**, add these scopes, then **Release**:
   `read_products, write_products, read_inventory, write_inventory, read_orders, read_all_orders, read_locations`
4. In the app's **Settings > Access requests**, find **Protected customer data access**, choose **Manage** and request access. Orders need it. Don't request names, addresses, phones or emails: the app doesn't use them.
5. On the app's page, choose **Install app** and pick the store.
6. In **Settings**, find the **Client ID** and **Client secret**. You need them next.

### Create the sync
1. In Supabase, open **Edge Functions > Deploy a new function > Via Editor**. Name it exactly `shopify-sync`.
2. Replace the sample code with all of `supabase/functions/shopify-sync/index.ts` and deploy.
3. Add these under the Edge Functions **Secrets**:

   | Name | Value |
   |---|---|
   | `SHOPIFY_SHOP` | The part before `.myshopify.com` |
   | `SHOPIFY_CLIENT_ID` | From the Shopify app |
   | `SHOPIFY_CLIENT_SECRET` | From the Shopify app |

4. In the function's settings, turn off JWT verification (the wording may differ). The function does its own check: it only answers signed-in team members or the timer, which has its own private key.
5. In the app, choose **Sync now** on the Shopify card. The first run brings in the catalog.
6. When that looks right, open `supabase/schedule.sql`, paste it into the SQL Editor and run it. It makes its own private key, and Shopify then syncs every 10 minutes.

If **Sync now** works but nothing happens by itself, step 4 is the likely cause.

### What the sync does
- **First run:** brings in your Shopify products, using Shopify's counts as the starting stock. Orders count from that moment on. Older orders can be brought in as sales history. They're kept as one total per day and sales channel, and never change stock. Shopify only shows the last 60 days unless the app has `read_all_orders`.
- **Website and register sales:** come in with how they were paid. Refunds are followed.
- **Stock changes made here** (check-ins, buys, counter sales, marketplace imports) are added to or taken off Shopify's count. It never overwrites Shopify's count.
- **Shopify's count wins:** if someone changes a count in Shopify, the app follows it within about 20 minutes. Record each delivery in one place only. If it's already added in Shopify, don't check it in here too, because that would add it twice.
- **New in-stock items made here** become Shopify **drafts** tagged `dt-inventory`. Nothing goes live until you publish it. You can turn this off in Settings.
- **Prices** of linked items live in Shopify. A price you approve in Price check, or type on an item, is sent there on the next sync. If someone changed it in Shopify first, theirs stays.
- **Market prices** come from TCGCSV's free daily copy of TCGplayer, fetched once a day by the sync. They cover ungraded singles and sealed product, not slabs or your own pack bundles.
- **Costs** are sent to Shopify for items you've bought through this app.

### Avoid counting a sale twice
- Ring up each in-store sale once: in Shopify POS **or** in this app.
- If a marketplace is already connected to Shopify, its orders arrive through Shopify, so you don't need to import its report too.

## Settings to check
The buy percentages, condition discounts and selling fees are starting guesses. Set your real ones under **Settings** before using the offers.
