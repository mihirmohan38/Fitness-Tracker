# Daily numbers

A few numbers per day, next to the training: **steps** and **food totals**
(calories, protein, carbs, fat) against your own **daily targets**. They show
as one quiet line on Today and one compact table in the weekly Review.

Design: [DAILY-NUMBERS-TDD.md](DAILY-NUMBERS-TDD.md).

## What it is, and what it is not

It is a place to keep a handful of numbers honest: did I walk 10,000 steps,
and roughly how did today's food compare with my calorie and macro targets?

It is not a food tracker or a health dashboard. There is no food database,
barcode or photo logging, recipes, charts, streaks, badges, reminders, sleep,
water or mood tracking, and no new screen. Food numbers come from an AI
assistant's estimate of what you described, so they are approximate.

## The data

| Table | One row per | Holds |
| --- | --- | --- |
| `daily_targets` | profile | Targets for steps, calories, protein, carbs and fat (grams). Each is optional. |
| `daily_steps` | profile and date | That day's step count (0–200,000) and who recorded it: `manual`, `assistant` or `automation`. A new count replaces the old one. |
| `food_entries` | meal or item | Date, a short label, calories (whole number) and protein, carbs and fat in grams (one decimal). A day's totals are always the sum of its entries; totals are never stored. |
| `ingest_tokens` | profile | The SHA-256 hash of the token the iPhone automation uses, when it was created and last used. Never the token itself. |

Numbers can be recorded for any date from 400 days before today to 1 day
after it ("today" is in your training plan's time zone). Gaps are kept as
gaps: a day with nothing recorded shows `—`, never 0.

## How numbers get in

1. **Food, through your AI assistant.** With the Training Log connected to
   Claude or ChatGPT ([MCP.md](MCP.md)), say what you ate. The assistant logs
   one entry per meal or item with its estimate of calories and macros, tells
   you they are estimates, and asks about portions when unsure. It can list,
   correct and delete entries, record steps you tell it, and set your targets
   after confirming them with you.
2. **Steps, from your iPhone.** A Shortcuts automation sends Apple Health's
   step count each evening (below).
3. **Steps, by hand.** On Today, tap the daily numbers line and enter a
   number. The line appears once you have a target or something recorded for
   that day.

Targets can also be set with `POST /api/daily/targets` while signed in, for
example `{"steps": 10000, "calories": 2200, "proteinG": 150}`. A target sent
as `null` is removed; targets not sent are left alone.

## The iPhone steps automation

You need: an iPhone with the Health and Shortcuts apps, your site's address
(for example `https://fitness.macvdev.com`), and an **ingest token** from the
person who runs the site (see [Creating or replacing the token](#creating-or-replacing-the-token)).
The token looks like `tl_ingest_` followed by 43 letters, digits, `-` and `_`.

> **Not tested on a device.** These steps were written from Apple's Shortcuts
> actions but have not been run on an iPhone. Action and menu names can differ
> slightly between iOS versions. Two things to check on the first evenings are
> called out below.

### 1. Build the shortcut

1. Open **Shortcuts**, go to the **Shortcuts** tab and tap **+**.
   Name it **Send steps to Training Log**.
2. Tap **Add Action**, search for **Find Health Samples** and add it.
   - Set **Type** to **Steps**.
   - Make sure there is a filter **Start Date is Today**. (Tap **Add Filter**
     if needed, choose **Start Date**, then **is today**.)
   - If the action shows **Group By**, choose **Day**.
3. Add **Calculate Statistics**. Set it to **Sum** of **Health Samples**.
4. Add **Round Number**. Set it to round **Statistics** to **Ones Place**.
5. Add **Format Date**. Set the date to **Current Date**, **Date Format** to
   **Custom**, and the format string to `yyyy-MM-dd` (lower-case `yyyy` and
   `dd`, capital `MM`).
6. Add **If**. Set it to **If Rounded Number is greater than 0**. This stops
   the shortcut from overwriting the day with 0 if Health could not be read
   (for example while the phone is locked).
7. Inside the **If** (above **Otherwise**), add **Get Contents of URL**:
   - URL: `https://<your site>/api/ingest/steps`
   - Tap **Show More**. **Method**: **POST**.
   - **Headers**: add one header. Key `Authorization`, value `Bearer ` (with
     one space) followed by your token, for example
     `Bearer tl_ingest_AbC…`.
   - **Request Body**: **JSON**. Add two fields:
     - **Number** field, key `steps`, value **Rounded Number**.
     - **Text** field, key `date`, value **Formatted Date**.
8. Optional, for the first test: after **Get Contents of URL**, add
   **Show Result** (or **Quick Look**) with **Contents of URL**.
9. Tap **Done**.

Test it: tap the shortcut. The first time, allow it to read **Steps** from
Health when asked. A working run returns
`{"saved":true,"date":"2026-12-13","steps":8421}`, and the number appears on
Today in the Training Log. `Unauthorized.` means the token or the
`Authorization` header is wrong (check the space after `Bearer`).

**Check 1:** compare the number with the Health app's step count for today.
If it is clearly higher (for example roughly double when you wear an Apple
Watch), Health is counting the iPhone and the Watch separately: in **Find
Health Samples**, choose **Group By: Day** if you have not, or add a filter on
**Source** for one device, and test again.

### 2. Run it every evening

1. In Shortcuts, go to the **Automation** tab and tap **+** (or **New
   Automation**).
2. Choose **Time of Day**. Pick a time late in the evening, for example
   **21:30**, and **Daily**.
3. Choose **Run Immediately** (on older iOS versions, turn off **Ask Before
   Running**). Turn **Notify When Run** off if you prefer.
4. Tap **Next** and choose **Send steps to Training Log**. Tap **Done**.

Steps walked after the automation runs are not counted unless it runs again.
Running it more than once a day is fine: each run replaces that day's number.

**Check 2:** the next morning, make sure yesterday's steps arrived. iOS keeps
Health data locked while the phone is locked with a passcode, so an automation
that runs on a locked phone may not be able to read steps. If numbers are
missing, pick a time when the phone is usually unlocked, or run the shortcut
by hand. The app cannot see whether the automation ran.

### Sending steps without the shortcut

Any HTTPS client can do the same thing:

```bash
curl -X POST https://<your site>/api/ingest/steps \
  -H "Authorization: Bearer tl_ingest_…" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-13","steps":10432}'
```

`date` is optional and defaults to today in the plan's time zone. `steps` must
be a whole number from 0 to 200,000. Nothing else may be in the body, and the
body must be under 4 KB.

| Response | Meaning |
| --- | --- |
| `200` `{"saved":true,"date":…,"steps":…}` | Recorded; it replaced any earlier number for that date. |
| `400` `INVALID_INPUT` / `INVALID_JSON` | The body is wrong. |
| `400` `DATE_OUT_OF_RANGE` | More than 1 day ahead of or 400 days before today. |
| `401` `Unauthorized.` | Missing, malformed, unknown or replaced token. |
| `404` | Local development: the endpoint exists only on a hosted deployment. |
| `413` | The body is too large. |
| `503` | The deployment or its database is unavailable. |

## Creating or replacing the token

An operator creates it from a trusted terminal with `DIRECT_URL` set:

```bash
pnpm profile:ingest-token person@example.com
```

It prints the token once. Copy it straight into the Shortcut: only its hash is
stored, so it cannot be shown again. Running the command again creates a new
token and the old one stops working at once; that is how to rotate it (for
example after losing the phone) or recover a lost token. To turn the
automation off completely, delete the person's row from `ingest_tokens`.

## Privacy

- An ingest token can do exactly one thing: record one person's step count
  for a day. It cannot read anything, cannot record food or targets, cannot
  sign in, and is refused by the MCP server and every other API route.
- Anyone who has the token can overwrite that person's step counts. Treat it
  like a password; it travels only over HTTPS in the `Authorization` header.
- Only a SHA-256 hash of the token is stored. A presented token is hashed,
  the row is found by that hash, and the stored hash is compared in constant
  time. `last_used_at` records the most recent use.
- Food labels and numbers are personal data, stored with the training data
  under the same profile and the same protections (see
  [MULTI-USER-TDD.md](MULTI-USER-TDD.md)). The AI assistant you connect sees
  them through the MCP tools.
- There is no rate limit on `/api/ingest/steps` beyond Vercel's and
  Supabase's own.
