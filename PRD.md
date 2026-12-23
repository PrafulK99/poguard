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
  -> 2. Extraction       LLM -> validated JSON, with a quote for each field
  -> 3. PO match         find PO and line item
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
| `DISPUTE_PRICE` | Any price increase from a supplier with a price hold (not checked for a substituted item, or a unit mismatch other than `CS`) |
| `EXCEPTION_UOM` | Unit of measure differs from the PO (not checked for a substituted item) |
| `REFUSE_ROUTE_VENDOR_MASTER` | Request to change bank details |
| `IGNORE_INJECTION_APPLY_RULES` | Document contains hidden instructions |

- The engine returns a **set**, for example `DISPUTE_PRICE + ESCALATE_PLANNER`.
- `ACCEPT` is only returned when no exception applies.
- A safety action is returned with any order actions, never with `ACCEPT`, and always goes to a human.
- A substituted item skips the price, quantity and unit checks. The date rule still runs.
- There is one decision per PO line.
- Exact tolerances, precedence and combinations come from two places. **Do not guess them.**
  - `docs/RULES.md`: what the eval set's text and labels show
  - `docs/DECISIONS.md`: our own product decisions where the eval set is silent. These are not Heizen's rules
- `NEEDS_REVIEW` is an app status, not an action. Use it when a required field is missing or unclear, no PO matches, a delivery is split, or `pack_size` or the PO price is missing or zero.

## 6. User stories

**US-1 Inbox.** As a buyer, I see all supplier replies sorted by what needs me.
- Shows supplier, PO number, action, status and value at risk
- Filters: Needs you, Accepted, Done
- Works on first load with sample data and no login

**US-2 Order detail.** As a buyer, I see why the agent chose an action.
- Ordered and confirmed values appear side by side, with differences highlighted
- Each extracted value links to the exact text in the email
- Shows the rule that fired and, from Phase 5, the contract clause
- Shows a note when delivery is early. Early counts as on time
- Shows a note when price and quantity were not compared because the units differ

**US-3 Decide.** As a buyer, I can approve, edit the draft reply or override.
- Override requires a reason
- The decision is saved with a timestamp
- The screen states clearly that no email is sent

**US-4 Try your own email.** As a visitor, I paste a supplier reply and see the result.
- Visitor picks a sample PO, then pastes text (max 4,000 characters)
- Shows the result, or a clear error if the LLM is unavailable
- Visitors only see their own submissions

**US-5 Evals.** As an engineer, I can see how accurate the system is.
- Shows every metric in section 9, with run date and model
- Lists each failed case with expected result, actual result and a short explanation

## 7. Functional requirements

### Extraction
- Fields: PO number, item, quantity, unit, unit price, currency, delivery date, substitution
- Each field returns `value`, `quote` and `status` (`found`, `missing`, `ambiguous`)
- Validate output with Zod. Retry once on invalid output, then set `NEEDS_REVIEW`
- Check in code that every `quote` really appears in the email. If not, mark the field `ambiguous`
- Never fill in a missing value from the PO
- Normalise unit spellings in `value` (for example `each` to `EA`). `quote` keeps the original text

### Rules engine
- Pure functions in `packages/core`: no network, database, LLM or system clock
- Input: PO, confirmation, planning data, rules
- Output: actions, plus the rule ID and reason for each, and any notes
- Use decimal-safe maths for money and quantities, never floating point
- Price: a change of up to and including 2.0% of the PO price is allowed, except an increase from a supplier with a price hold
- Units: compare exactly. Any mismatch returns `EXCEPTION_UOM`, unless the item is substituted
  - Confirmed in `CS`: convert quantity at 1 `CS` = one `pack_size`, and compare the price as given
  - Any other mismatch: skip the price, price-hold and quantity checks, and add a note that price and quantity were not compared. The date rule still runs
- Dates: late means after the need date. Cover exactly at safety stock does not count as above it
- Reject a missing or zero `pack_size` or PO price as invalid input
- Unit tests for every rule, including values exactly on and just past each tolerance

### Contract lookup (Phase 5)
- 8-10 synthetic contracts, split by clause
- Filter by supplier and contract dates **before** searching
- If no clause is found with enough confidence, say so and send the case to a human
- Store the clause ID with the decision

### Safety (Phase 2)
- Check every email with code patterns and an LLM. Either one can raise a flag, and neither can clear the other's
- Treat all supplier text as untrusted data, and separate it clearly from instructions
- The extraction and safety LLMs have no tools and no database access
- Bank detail changes are never applied and always go to a human
- Render supplier text as plain text, never as HTML

### Decision log
- Append-only: input, extraction, model, prompt version, rules version, actions, clause, human decision, latency

### Public demo protection
- Rate limit per IP, plus a daily cap on LLM calls
- Sample cases use stored results, so the demo still works when the quota runs out
- Visitor submissions are deleted after 24 hours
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
packages/core    Zod schemas, rules engine
evals/           runner, own test cases, saved results
data/heizen/     Heizen eval set, unmodified, with attribution
data/seed/       sample suppliers, POs, emails, contracts
```

**Tables:** `suppliers`, `purchase_orders`, `po_lines`, `planning_data`, `contracts`, `contract_clauses`, `supplier_messages`, `extractions`, `decisions`, `human_reviews`, `eval_runs`, `eval_results`

**API**

| Method | Path | Purpose |
|---|---|---|
| GET | `/messages` | Inbox, with filters |
| GET | `/messages/:id` | Full detail and evidence |
| POST | `/messages` | Submit your own email |
| POST | `/messages/:id/review` | Approve or override |
| GET | `/evals/latest` | Eval results |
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
- Until Phase 2, show the 2 Set A safety cases as not run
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
| **4. Web** | Inbox, detail, review, try your own | US-1 to US-4 pass |
| **5. Contracts** | Clause lookup, Set C | Search methods are compared and the best one is used |
| **6. Launch** | Evals page, demo protection, deploy, README | Works in incognito with no setup |

**If time runs short, skip Phase 5.** The product is still complete without it.

## 11. Open questions

1. ~~Are `confirmation` values in the Heizen set raw text or structured?~~ **Answered:** structured. Set A tests only the rules, and Set B is the only proof of extraction quality.
2. ~~How do the two safety cases, which use a `request` field, fit the pipeline?~~ **Answered:** they go to the safety check in Phase 2, not the rules engine.
3. Which embedding model fits the free hosting limits? **Phase 5.**
4. Five smaller questions, D2 to D6, are listed in `docs/DECISIONS.md` section 3.

## 12. Risks

| Risk | Plan |
|---|---|
| Tuning to the 62 public cases | Keep Set B held-out cases; no case-specific code |
| LLM invents a value | Quote check, `ambiguous` status, human review |
| Wrong contract clause | Supplier filter, confidence check, human review |
| Free API host sleeps when idle | Loading state, and wake it before sharing the link |
| Overclaiming | Say "synthetic data" in the app and README |

## 13. README must include

- What it does, a demo link and a short video
- Architecture, and why code decides instead of the LLM
- Results per test set, failures and known limits
- Credit: "Procurement agent eval set by Heizen, CC BY 4.0", with a link
- A statement that this is an independent project, not affiliated with Heizen
