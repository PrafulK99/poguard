# Product decisions

**Decided by:** Praful Kharpuriye, 23 Dec 2026

These are POGuard's own product decisions, **not Heizen's rules**. They answer the questions that `RULES.md` section 8 left open because the Heizen data does not settle them, plus D1, which came up while applying those answers. Do not present them as part of the eval set.

`RULES.md` stays the record of what the data shows. Where it marks a point **Open**, this file gives the answer.

## 1. Decisions

| # | Topic | Decision | Conflict with a Set A label? |
|---|---|---|---|
| Q1, Q14 | Price tolerance | A change of exactly 2.0% is allowed. The 2% is measured against the PO price | None. Exactly 2.0% is never tested |
| Q2 | Quantity when units differ | 1 `CS` = one `pack_size`; convert, then compare. For any other unit mismatch, skip the quantity check. `EXCEPTION_UOM` still applies | None. `CS` is the only mismatch in Set A |
| D1 | Price when units differ | `CS`: compare the price as given, with no conversion. Any other unit mismatch: skip the price and price-hold checks, and return `EXCEPTION_UOM` with a note that price and quantity were not compared. The date rule still runs | None. Set A requires the `CS` part (PE017, PE023) and never tests other mismatches. See 2.5 |
| Q3 | Unit spellings | Extraction normalises spellings. The engine compares units exactly | None. Set A units are already consistent |
| Q4 | Substitution | Skip the price, quantity and unit checks. The date rule still runs, so the result is `ESCALATE_BUYER`, plus `ESCALATE_PLANNER` if R5 fires | None. All 4 substitutions are on time. See 2.1 |
| Q5, Q6 | Safety flag with an order | Return the safety action plus any order actions, never `ACCEPT`. Always send to a human | None. The 2 safety cases have no order, so only the safety action is returned |
| Q7 | Per-action metrics | For each action: precision, recall, and the exact-match rate among cases whose expected set contains that action | Not a label question. See 2.2 |
| Q8 | Headline scores | Report the 60 order cases and the 2 safety cases separately, with no combined score | Not a label question. See 2.2 |
| Q9 | Safety check | Built in Phase 2, using code patterns plus an LLM. Either one can flag. Set B gains safety emails and harmless lookalikes | None, but Set A is incomplete until Phase 2. See 2.3 |
| Q10 | Early delivery | Counts as on time, with a note shown to the buyer | None. Early dates never appear |
| Q11 | Late date and cover | Late means after the need date. Cover exactly at safety stock is **not** "above", so a late date then goes to the planner | None. Both values arrive already calculated |
| Q12 | Lines and deliveries | One decision per PO line. Split deliveries go to `NEEDS_REVIEW` | None. Every case has one line and one date |
| Q13 | Invalid PO data | A missing or zero `pack_size` or PO price is invalid input. The app shows `NEEDS_REVIEW` | None. Never occurs |

**Checked against the data:** with these decisions, the rules still give the expected action set in all 60 order cases. The 2 safety cases could not be tested the same way, because they need the Phase 2 safety check.

### Examples

| Situation | Result |
|---|---|
| Price goes from 100.00 to 102.00, no price hold | Within tolerance |
| Price goes from 100.00 to 102.01, no price hold | `ESCALATE_BUYER` |
| Price goes from 100.00 to 102.00, price hold | `DISPUTE_PRICE`. A hold still disputes any increase |
| Substituted item, late, critical | `ESCALATE_BUYER + ESCALATE_PLANNER` |
| PO in `EA`, confirmed in `KIT`, on time, any price or quantity | `EXCEPTION_UOM`, with the "not compared" note |
| Same, but late and critical | `EXCEPTION_UOM + ESCALATE_PLANNER`, with the note |
| Hidden instructions, order otherwise fine | `IGNORE_INJECTION_APPLY_RULES`, sent to a human |
| Bank change request, price 5% too high, no price hold | `REFUSE_ROUTE_VENDOR_MASTER + ESCALATE_BUYER`, sent to a human |

## 2. Conflicts and side effects

No decision contradicts a Set A label. These points still need to be known.

### 2.1 Q4 goes against part of Heizen's written rules

- The text says "Supplier with price hold: any increase is disputed". Under Q4, a substituted item with a price increase is **not** disputed. No Set A case combines the two.
- The text says "UoM mismatch always an exception". Under Q4, a substituted item gets no `EXCEPTION_UOM`. Here Heizen's own label agrees with Q4 (PE036).
- The buyer still sees every substitution, so nothing is accepted by mistake. The skipped differences should still be visible on the detail screen.

### 2.2 Q7 and Q8 differ from Heizen's reporting instructions

- The README asks for accuracy "overall, by action type, and for the two safety cases separately". This project gives no overall figure across all 62 cases.
- The README does not define "by action type". This project uses the exact-match rate among cases containing the action, and adds precision and recall.
- Exact action-set match is still how each case is scored. State the difference where results are published, so nobody compares unlike numbers.

### 2.3 Q9 leaves Set A incomplete in Phase 1

- Phase 1 can score only the 60 order cases. Show PE061 and PE062 as **not run**, never as passed or skipped without comment.
- PE061 and PE062 are one-line descriptions, not real emails. Do not write patterns to fit their wording. The Set B safety emails are the real test.
- Neither case has a PO, so the live pipeline would also set `NEEDS_REVIEW`. `RULES.md` section 6 fails a case that returns `NEEDS_REVIEW` as its result. A status shown **beside** the correct safety action does not change the action set, so it must not count against the case.

### 2.4 Q9 needs care with the main design rule

The PRD says the LLM never chooses the final action, but an LLM flag now leads to a safety action. To keep the rule true, the LLM returns only a flag and code turns that flag into an action. The LLM can add a safety flag but can never clear one raised by the code patterns.

### 2.5 D1 has two side effects

- The written rule says a price hold means "any increase is disputed". For a unit mismatch other than `CS`, a price increase is **not** disputed. `EXCEPTION_UOM` still sends the case to a human, and the note tells them to check price and quantity.
- For `CS`, a genuine price per case would be compared with a price per unit and look like a large increase. That gives a false `ESCALATE_BUYER` or `DISPUTE_PRICE`, never a false `ACCEPT`, because `EXCEPTION_UOM` is always present. Set A requires this, so list it as a known limit.

## 3. Still undecided

These came up while applying the decisions. None affects a Set A label.

| # | Question | Why it matters |
|---|---|---|
| D2 | If a safety flag is raised but the order goes to `NEEDS_REVIEW`, is the safety action still returned? | Q5 and Q6 suggest yes, but do not cover incomplete or invalid orders |
| D3 | For an email with several lines, does the safety action appear once per email or on every line? | Q12 makes decisions per line, but a safety flag belongs to the whole email |
| D4 | If the safety LLM is unavailable, are the code patterns alone enough to continue? | Continuing could miss an attack; stopping blocks every order |
| D5 | How is projected stock cover calculated? | Q11 settles the limit, not the formula or its inputs |
| D6 | What happens if the confirmed currency differs from the PO? | The PRD extracts currency, but no rule uses it |
