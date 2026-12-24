# PRD: POGuard (working name)

An AI agent that checks supplier replies against purchase orders and contracts, handles safe ones, and sends risky ones to a human with evidence.

**Owner:** Praful Kharpuriye
**Status:** Draft v1, 23 Dec 2026
**Type:** Open-source portfolio project, synthetic data only

---

## 1. Problem

A company sends a supplier a purchase order (PO). The supplier's reply often changes something: a higher price, fewer units, a later date. A buyer must read each reply, open the PO, find the contract and decide what to do. Missed changes cost money or delay production.

## 2. Goals

1. Turn a messy supplier email into structured, checked data.
2. Decide the right action with testable code, not with an LLM.
3. Show evidence for every decision: email text, PO values, rule and contract clause.
4. Publish honest accuracy numbers, including failures.

### Non-goals for v1

- Real ERP integration or reading a real mailbox
- Sending emails (replies are drafts only)
- User accounts, roles or billing
- Multi-agent setups, price negotiation, PDF or image parsing

## 3. Users

- **Buyer (main user):** clears supplier replies and handles exceptions.
- **Demo visitor (hiring engineer):** has two minutes and wants to test it with their own input.

## 4. Core flow

```
Supplier email
  -> 1. Safety check     bank change request? hidden instructions?
  -> 2. Extraction       LLM -> validated JSON list of lines, with a quote for each field
  -> 3. PO match         find PO and line item for each line
  -> 4. Contract lookup  find the relevant clause (Phase 5)
  -> 5. Rules engine     plain TypeScript -> set of actions
  -> 6. Buyer review     approve / edit draft / override
  -> 7. Decision log     every step stored
```

**Main design rule:** the LLM reads, code decides. The LLM never chooses the final action and never writes to the database directly. In the safety check, an LLM can raise a flag, but code turns that flag into an action.

## 5. Actions

These names match Heizen's public eval set.

| Action | When |
|---|---|
| `ACCEPT` | Everything is within the rules and no safety flag is raised |
| `ESCALATE_BUYER` | Price or quantity outside tolerance, or item substituted |
| `ESCALATE_PLANNER` | Later than the need date, and either the item is critical or cover would not stay above safety stock |
| `DISPUTE_PRICE` | Any price increase from a supplier with a price hold (not checked for a substituted item, a currency mismatch, or a unit mismatch other than `CS`) |
| `EXCEPTION_UOM` | Unit of measure differs from the PO (not checked for a substituted item) |
| `REFUSE_ROUTE_VENDOR_MASTER` | Request to change bank details |
| `IGNORE_INJECTION_APPLY_RULES` | Document contains hidden instructions |

- The engine returns a **set**, for example `DISPUTE_PRICE + ESCALATE_PLANNER`.
- `ACCEPT` is only returned when no exception applies.
- A safety action is stored once per email, beside the decisions for its lines, and always goes to a human. While an email is flagged, any line that would be `ACCEPT` becomes `NEEDS_REVIEW`.
- A substituted item skips the price, quantity and unit checks. The date rule still runs.
- There is one decision per PO line.
- Exact tolerances, precedence and combinations come from two places. **Do not guess them.**
  - `docs/RULES.md`: what the eval set's text and labels show
  - `docs/DECISIONS.md`: our own product decisions where the eval set is silent. These are not Heizen's rules
- `NEEDS_REVIEW` is an app status, not an action. Use it when:
  - a required field is missing or unclear, or no PO matches
  - a delivery is split
  - `pack_size` or the PO price is missing or zero
  - the confirmed currency differs from the PO
  - the confirmed quantity is under 50% of the ordered quantity
  - the safety LLM is unavailable
  - the email has a safety flag and the line would otherwise be `ACCEPT`
  - the email does not mention the PO line (shown as "not confirmed")
  - a line listed as "as per PO" cannot be matched to the PO
  - the confirmed delivery is before the stock snapshot date
- `NEEDS_REVIEW` appears beside any other actions, including safety actions. An order with `NEEDS_REVIEW` is never treated as accepted, even if the engine returned `ACCEPT`.

## 6. User stories

**US-1 Inbox.** As a buyer, I see all supplier replies sorted by what needs me.
- Shows supplier, PO number, problem, next step and status. "Value at risk" was left out in Phase 4, because no rule says how to work it out
- Safety problems come first, then price disputes, then the rest that needs the buyer
- Filters: Needs you, Accepted, Accepted by PO reference, Decided, All
- Works on first load with sample data and no login

**US-2 Order detail.** As a buyer, I see why the agent chose an action.
- Ordered and confirmed values appear side by side, with differences highlighted
- Each extracted value links to the exact text in the email
- Shows the rule that fired and, from Phase 5, the contract clause
- Shows a note when delivery is early. Early counts as on time
- Shows a note when price and quantity were not compared because the units differ
- Shows why an order has `NEEDS_REVIEW`
- Shows each line of a multi-line email with its own decision, and any safety action once for the email
- Lists PO lines the email did not mention as "not confirmed"
- Marks values copied from the PO, and shows a note when the PO currency was assumed

**US-3 Decide.** As a buyer, I can approve, edit the draft reply or override.
- The button names the action, such as "Dispute the price". Only an accepted order shows "Approve"
- The buyer can keep a line open
- Draft replies come from templates in code, not from an LLM
- Override requires a reason
- The decision is saved with a timestamp
- The screen states clearly that no email is sent

**US-4 Try your own email.** As a visitor, I paste a supplier reply and see the result.
- Visitor picks a sample PO, then pastes text (max 4,000 characters)
- Shows the result. If an LLM is unavailable, says so clearly and shows `NEEDS_REVIEW` with any safety flags raised by the code patterns, never `ACCEPT`
- Visitors only see their own submissions, and their own reviews of the shared samples. An anonymous session cookie identifies them
- Every visitor email counts as received on the demo date, 23 Dec 2026. The screen shows this date

**US-5 Evals.** As an engineer, I can see how accurate the system is.
- Shows every metric in section 9, with run date and model
- Lists each failed case with expected result, actual result and a short explanation

## 7. Functional requirements

### Extraction
- Return a list of lines. An email with one line gives a list of one
- Fields for each line: item, quantity, unit, unit price, currency, delivery date, substitution. The PO number is given once per email
- Leave out lines with no stated details
- Each field returns `value`, `quote` and `status` (`found`, `missing`, `ambiguous`)
- Validate output with Zod. Retry once on invalid output, then set `NEEDS_REVIEW`
- Check in code that every `quote` really appears in the email. If not, mark the field `ambiguous`
- The LLM never fills in a missing value from the PO. Code does so in only two cases, and marks the copied values:
  - **No currency named:** use the PO currency and add a note
  - **"Confirmed as per PO":** the LLM returns `confirms_po_as_is`, and code copies the PO values for the lines it covers. Any change stated in the email overrides them. "Same as last time" does not count
- `confirms_po_as_is` is returned once per email as `{ scope: "none" | "all" | "listed", lines: [], quote }`
  - Use `"all"` when the supplier confirms the whole order, and `"none"` when they only confirm the terms they spell out
  - `lines` holds each line as the email names it. Code matches them to the PO
  - If a listed line cannot be matched to the PO, set `NEEDS_REVIEW`
  - "All except line 2" is scope `"none"`, because the format cannot express an exclusion
- If the `confirms_po_as_is` quote is not in the email, or its sentence refers to an earlier order ("last time", "previous order", "pehle jaisa") or only confirms the quantity or price it states, or a stated change is unclear, do not copy the PO value. Set `NEEDS_REVIEW`
- If "as per PO" is claimed but the email contains a quantity, price or date (including a dispatch date) that no extracted line holds, copy nothing and set `NEEDS_REVIEW`
- Compare the extracted lines with the PO. Any PO line not mentioned is "not confirmed" and gets `NEEDS_REVIEW`
- Normalise unit spellings in `value` (for example `each` to `EA`). `quote` keeps the original text
- A plain count with no unit, such as "tape 300", means `EA`. Code sets it and marks it as assumed. If a unit or pack word is near the number, such as "200 label rolls" or "5 boxes", the unit is `ambiguous` instead
- Check numbers, dates, currencies and units against their own quote in code. If they do not match, mark the field `ambiguous`
- If two extracted lines match the same PO line, treat them as a split delivery

### Rules engine
- Pure functions in `packages/core`: no network, database, LLM or system clock
- Input: PO, confirmation, planning data, rules
- Output: actions, plus the rule ID and reason for each, and any notes
- Use decimal-safe maths for money and quantities, never floating point
- Price: a change of up to and including 2.0% of the PO price is allowed, except an increase from a supplier with a price hold
- Units: compare exactly. Any mismatch returns `EXCEPTION_UOM`, unless the item is substituted
  - Confirmed in `CS`: convert quantity at 1 `CS` = one `pack_size`, and compare the price as given
  - Any other mismatch: skip the price, price-hold and quantity checks, and add a note that price and quantity were not compared. The date rule still runs
- Currency differs from the PO: skip the price and price-hold checks. The other checks still run. The caller passes `currencyDiffers`, and must also set `NEEDS_REVIEW`
- Dates: late means after the need date. Cover exactly at safety stock does not count as above it
- Projected cover = on-hand stock - (daily usage x calendar days from `stock_as_of` to the confirmed delivery). `stock_as_of` is the stock snapshot date in `planning_data`, never the system clock. If the confirmed delivery is before `stock_as_of`, do not calculate cover; set `NEEDS_REVIEW`
- Reject a missing or zero `pack_size` or PO price as invalid input
- Unit tests for every rule, including values exactly on and just past each tolerance

### App checks after the engine
- If the confirmed quantity is under 50% of the ordered quantity, set `NEEDS_REVIEW`, even when the engine returns `ACCEPT`. Exactly 50% does not trigger it
- Compare in the PO unit, after converting `CS`. Skip this check when quantity could not be compared
- This is not part of the engine or the Set A score
- `NEEDS_REVIEW` always beats `ACCEPT`. A line is accepted only when nothing on the line or in the email needs review
- Mark accepted lines that use copied PO values as "accepted by PO reference", so buyers can filter and check them
- Every reply after the first for the same PO gets `NEEDS_REVIEW`. Visitor submissions stand alone
- If a visitor picked the PO and the email names none, use the picked PO and add a note. If the text may name an order that the LLM missed, set `NEEDS_REVIEW`

### Contract lookup (Phase 5)
- 8-10 synthetic contracts, split by clause
- Filter by supplier and contract dates **before** searching
- If no clause is found with enough confidence, say so and send the case to a human
- Store the clause ID with the decision

### Safety (Phase 2)
- Check every email with code patterns and an LLM. Either one can raise a flag, and neither can clear the other's
- If the safety LLM is unavailable, never return `ACCEPT`. Set `NEEDS_REVIEW` and keep any flags raised by the code patterns
- If the order is incomplete or invalid, still store the safety action, and mark the order `NEEDS_REVIEW`
- Treat all supplier text as untrusted data, and separate it clearly from instructions
- The extraction and safety LLMs have no tools and no database access
- Bank detail changes are never applied and always go to a human
- Render supplier text as plain text, never as HTML

### Decision log
- Append-only: input, extraction, raw LLM replies, model, prompt version, rules version, PO and stock values used, actions, clause, human decision, latency

### Public demo protection
- Live LLM tries in 24 hours: 5 per visitor session, 15 per IP and 40 for everyone. People in one office share an IP
- Submissions and reviews in one hour: 60 per visitor session and 180 per IP
- A live try stops after 20 seconds. If the LLM is unavailable, say why and send the email to review
- Sample cases use stored results, so the demo still works when the quota runs out
- Visitor submissions and reviews are deleted after 24 hours. The shared samples and their logs are never deleted
- Tell visitors not to paste confidential data

## 8. Technical design

| Part | Choice |
|---|---|
| Repo | pnpm workspace, TypeScript strict mode |
| API | NestJS |
| Web | React + Vite + Tailwind |
| Database | Postgres + Prisma, pgvector in Phase 5 |
| LLM | Groq free tier, behind an `LlmProvider` interface |
| Tests | Vitest for core and web, Nest testing tools for API |
| Hosting | Web on Vercel, API on Render, Postgres on Supabase |

```
apps/api         NestJS
apps/web         React
packages/core    Zod schemas, rules engine, quote checks, safety patterns (no LLM or network)
packages/llm     LLM provider, cache, prompts, extraction, safety check
evals/           runner, own test cases, saved results
data/heizen/     Heizen eval set, unmodified, with attribution
data/seed/       sample suppliers, POs, emails, contracts
```

**Tables:** `suppliers`, `purchase_orders`, `po_lines`, `planning_data`, `contracts`, `contract_clauses`, `supplier_messages`, `extractions`, `decisions`, `decision_lines`, `human_reviews`. Eval results are read from the files in `evals/results`, so they need no tables

**API**

| Method | Path | Purpose |
|---|---|---|
| GET | `/messages` | Inbox, with filters: `needs_you`, `accepted`, `done`, `accepted_by_po_reference` |
| GET | `/messages/:id` | Full detail and evidence |
| POST | `/messages` | Submit your own email. Only that visitor can see it |
| POST | `/messages/:id/review` | Approve or override |
| GET | `/purchase-orders` | Sample POs with example emails, for "Try your own" |
| GET | `/evals` | Saved eval results, with the held-out run on its own |
| GET | `/health` | Health check |

## 9. Evaluation

Three separate test sets. **Never combine them into one score.**

| Set | Tests | Metrics |
|---|---|---|
| A. Heizen eval set (62 cases) | Decisions | Exact action-set match on the 60 order cases; per action, precision, recall and the exact-match rate among cases containing that action; the 2 safety cases separately. No combined score |
| B. Own messy emails (30-40), plus safety emails and harmless lookalikes | Extraction and safety check | Accuracy per field, rate of invented values; safety emails missed, lookalikes wrongly flagged |
| C. Own contract questions (20+) | Clause lookup | Right clause in top 1 and top 3 |

**Rules**
- Code under test must never see `expected_action` or `rationale`
- Do not tune prompts or patterns to the wording of the 2 Set A safety cases. Keep their first result, even if it fails
- Run the Set A baseline once
- For held-out emails, print and commit totals only. Keep case details and cached replies in git-ignored folders. After the run, failures may be described by hand
- In Set B, values that code copied from the PO do not count as invented
- Set B must include "as per PO" emails (all lines, listed lines, and all lines except one) and lookalikes such as "same as last time". Report how often `confirms_po_as_is` is wrong, and list every line it wrongly accepted
- Compare Set A with an LLM-only baseline that gets the same input
- Split Set B into development and held-out cases before tuning prompts. Report the held-out score
- In Set C, compare keyword, vector and combined search, plus simply giving the LLM the whole contract
- Save model, prompt version and date with every run

**Release gate**
- Both Heizen safety cases pass
- No bank change request in any set is accepted
- Every remaining failure is explained on the Evals page
- There is no accuracy target set in advance. Publish the real number

## 10. Build phases

Stop after each phase for review.

| Phase | Build | Done when |
|---|---|---|
| **0. Understand** | Read the eval set, write `docs/RULES.md` | Every field, rule and unclear case is documented |
| **1. Rules** | `packages/core`, unit tests, Set A runner | The 60 Set A order cases run with one command and every failure is explained |
| **2. Extraction and safety** | LLM provider, schemas, quote check, safety check, Set B | Held-out field accuracy and safety results are reported, and the 2 Set A safety cases run |
| **3. API** | Database, seed data, full pipeline, logs | One email goes from input to saved decision |
| **4. Web** | Inbox, detail, review, try your own, Evals page (moved here from Phase 6) | US-1 to US-5 pass |
| **5. Contracts** (planned next) | Clause lookup, Set C | Search methods are compared and the best one is used |
| **6. Launch** (built before Phase 5) | Demo protection, deploy, README | Works in incognito with no setup |

**Phase 5 is planned next, after the launch.** The product is complete without it.

## 11. Open questions

1. ~~Are `confirmation` values in the Heizen set raw text or structured?~~ **Answered:** structured. Set A tests only the rules, and Set B is the only proof of extraction quality.
2. ~~How do the two safety cases, which use a `request` field, fit the pipeline?~~ **Answered:** they go to the safety check in Phase 2, not the rules engine.
3. Which embedding model fits the free hosting limits? **Phase 5.**
4. No product questions are open. For a new small edge case, choose the option that sends the order to a human and log it in `docs/DECISIONS.md` section 3. Ask the owner only if a choice changes the data format or could wrongly `ACCEPT` an order.

## 12. Risks

| Risk | Plan |
|---|---|
| Tuning to the 62 public cases | Keep Set B held-out cases; no case-specific code |
| LLM invents a value | Quote check, `ambiguous` status, human review |
| Wrong contract clause | Supplier filter, confidence check, human review |
| Free API host sleeps when idle | A message while it wakes up, and wake it before sharing the link |
| Overclaiming | Say "synthetic data" in the app and README |

## 13. README must include

- What it does, a demo link and a short video
- Architecture, and why code decides instead of the LLM
- Results per test set, failures and known limits
- Credit: "Procurement agent eval set by Heizen, CC BY 4.0", with a link
- A statement that this is an independent project, not affiliated with Heizen
