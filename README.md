# POGuard

POGuard checks supplier replies against purchase orders (POs). The replies can be messy English or Hinglish. POGuard is designed to accept replies that are within the rules and send the rest to a human, with evidence.

**Example.** The PO details here are made up: 1000 kg of turmeric at 150 per kg, due 10 Jan. The supplier writes:

> We can supply 1000 kg turmeric. Current rate is 165/kg instead of 150 due to raw material cost increase. Delivery can be done by 10 Jan.

Result: `ESCALATE_BUYER`, because 165 is outside the allowed 147 to 153 (PO price ±2%). If the supplier had agreed to a price hold, it would be `DISPUTE_PRICE`.

## How it works

1. **Safety check:** code patterns and an LLM look for bank detail changes and hidden instructions. Either can raise a flag.
2. **Extraction:** an LLM turns the email into JSON, with a quote for each value. Code checks the quotes against the email.
3. **Decision:** plain TypeScript matches the lines to the PO, compares the values and returns the actions. Anything unclear goes to review, never to `ACCEPT`.
4. **Log:** the API saves the email, the LLM replies, the decision and the buyer's review in Postgres. The log cannot be changed later. Only visitor data older than 24 hours can be deleted.

The LLM reads because supplier emails are messy. Code decides because rules must give the same answer every time, and be testable and explainable.

## Results

| Test | What it covers | Score |
|---|---|---|
| Set A, rules engine | Decisions on structured data | [60/60](evals/results/set-a.json) |
| Set A, LLM-only baseline | Same cases, no rules engine | [56/60](evals/results/set-a-baseline.json) |
| Set B dev, first run | Emails with every value read correctly | [13/20](evals/results/set-b-dev-extraction-1.json) |
| Set B dev, same replies after code fixes | As above | [17/20](evals/results/set-b-dev-extraction-1-rescored.json) |
| Set B dev, latest prompt (`extraction-3`) | As above | [17/20](evals/results/set-b-dev-extraction-3.json) |
| Set B dev-extra, latest prompt | 6 extra emails, mostly "as per PO" | [6/6](evals/results/set-b-dev-extra-extraction-3.json) |
| **Set B held-out, first and only run** | 12 unseen emails | [10/12](evals/results/set-b-heldout.json) |

- **60/60 is not accuracy on unseen orders.** I worked out the rules from the same labels. The baseline saw only the written rules, which do not settle the 4 cases it missed.
- **17/20 and 6/6 are not unseen scores either.** I made the fixes after seeing emails in both sets fail.
- **The gain came from code checks, not prompt changes.** The first run's replies score the same 17/20 and 6/6 with today's code.
- Both Set A safety cases passed, for POGuard and for the baseline. They are scored separately from the 60.

### Held-out result

POGuard read 10 of 12 unseen emails with every value correct, in the first and only run. It invented 0 values, caught 2/2 risky emails and wrongly flagged 0/10 harmless ones.

Two emails failed:

- **H09:** it read "motor" instead of "motor 7.5hp". It still caught that the supplier offered a different item, so the order goes to a buyer.
- **H10:** "order confirm hai" was not accepted as confirming the whole order. That is safe, but too strict. The code patterns also missed the bank change, which was in Hinglish. The LLM caught it.

This is a small test: 12 short emails, with only one price and no PO numbers. The emails have now been used, so any later prompt change needs new test emails.

## What failed and what I changed

Seven emails failed the first dev run, one of them for two reasons:

- **Three were wrongly read as confirming the whole PO**, such as "same as last time". This could wrongly accept an order, so code now rejects these claims.
- **Two had "rs" rejected as a currency.** Code now reads it as INR.
- **Three had rolls counted as single pieces.** Code now marks the unit as unclear instead of guessing. These three still fail with the first run's replies.

I also changed the prompt twice. A run of the second version stopped at the daily Groq limit after 12 emails. The third version fails on the same three emails, though not always for the same reason. In one, the LLM missed a quantity. In an "as per PO" email, that could hide a change, so code now sends an order to review when no line accounts for a quantity or price in the email.

## Status

- **Built:** rules engine, extraction, safety check, an API that takes one email to a saved decision, and a web app.
- **Ready to launch, not online yet:** limits for visitors, a 24-hour cleanup and the hosting setup are built and tested on my computer. The steps are in the [launch guide](docs/LAUNCH.md).
- **No live LLM by default:** the API uses stored replies for the sample emails and sends any other email to review. `LLM_PROVIDER=groq` in `.env` connects Groq for other emails, but I have not tried it with a real call yet.
- **Planned next:** contract search (Phase 5).

Built with Claude Code. I made the product and rule decisions and wrote the final test emails.

## Run the tests

You need Node 22.18 or later and pnpm. No API key is needed.

```
pnpm install
pnpm test
pnpm eval:a
```

`pnpm eval:a` runs the 60 Set A order cases and rewrites `evals/results/set-a.json`.

## Run the API

You need Postgres with two empty databases. Copy `.env.example` to `.env` and fill in both URLs.

```
pnpm db:migrate
pnpm db:seed
pnpm api
pnpm test:api
```

`pnpm api` serves `http://localhost:3000/messages`. `pnpm test:api` runs the end-to-end tests. It empties the test database first, and refuses to run unless that database's name ends in `_test`.

Each visitor gets an anonymous session cookie and sees only their own emails and reviews. `pnpm db:cleanup` deletes visitor data older than 24 hours. Every visitor email counts as received on 23 Dec 2026, because the sample POs have fixed dates.

## Run the web app

Set up the API first, then run these in two terminals:

```
pnpm api
pnpm web
```

Open `http://localhost:5173`:

- **Inbox:** 20 sample replies. Safety problems and price disputes come first.
- **Order detail:** the email beside the PO, the reason for each decision, and a draft reply. No email is sent.
- **Try your own:** write a reply to a sample PO. Without a live LLM, only the examples can be read, and any other text goes to review.
- **Evals:** the saved results, with every failure explained.

`pnpm test:browser` tests the app in Microsoft Edge at desktop and phone size. It also empties the test database, so do not run it beside `pnpm test:api`.

## Put it online

The [launch guide](docs/LAUNCH.md) goes through every step on free plans: the web app on Vercel, the API on Render and Postgres on Supabase or Neon. `pnpm check:site <address>` then checks the live site.

- **Limits:** each visitor gets 5 live tries in 24 hours, each internet address 15, and everyone together 40. Addresses are saved only as keyed codes and deleted after 24 hours.
- **When the live LLM is unavailable**, the page says why and the email goes to review. The examples always work.

## Data and credit

All data is synthetic. Set A is the [Procurement agent eval set](https://www.heizen.work/lab/procurement-agent-eval-set) by Heizen, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). POGuard is an independent project, not affiliated with Heizen.

The Set B dev emails were AI-assisted. I wrote the 12 held-out emails by hand. A few dev labels were corrected during development, with reasons in [docs/DECISIONS.md](docs/DECISIONS.md). One held-out label was also corrected, before any held-out run.

More detail: [PRD](PRD.md), [rules](docs/RULES.md), [decisions](docs/DECISIONS.md), [launch guide](docs/LAUNCH.md) and [results](evals/results).
