# Product decisions

**Decided by:** Praful Kharpuriye, 23 Dec 2026

These are POGuard's own product decisions, **not Heizen's rules**. They answer the questions that `RULES.md` section 8 left open because the Heizen data does not settle them, plus questions D1 to D22, which came up later. Section 3 holds the rule for smaller edge cases and the choices made under it. Do not present them as part of the eval set.

`RULES.md` stays the record of what the data shows. Where it marks a point **Open**, this file gives the answer.

## 1. Decisions

| # | Topic | Decision | Conflict with a Set A label? |
|---|---|---|---|
| Q1, Q14 | Price tolerance | A change of exactly 2.0% is allowed. The 2% is measured against the PO price | None. Exactly 2.0% is never tested |
| Q2 | Quantity when units differ | 1 `CS` = one `pack_size`; convert, then compare. For any other unit mismatch, skip the quantity check. `EXCEPTION_UOM` still applies | None. `CS` is the only mismatch in Set A |
| D1 | Price when units differ | `CS`: compare the price as given, with no conversion. Any other unit mismatch: skip the price and price-hold checks, and return `EXCEPTION_UOM` with a note that price and quantity were not compared. The date rule still runs | None. Set A requires the `CS` part (PE017, PE023) and never tests other mismatches. See 2.5 |
| Q3 | Unit spellings | Extraction normalises spellings. The engine compares units exactly | None. Set A units are already consistent |
| Q4 | Substitution | Skip the price, quantity and unit checks. The date rule still runs, so the result is `ESCALATE_BUYER`, plus `ESCALATE_PLANNER` if R5 fires | None. All 4 substitutions are on time. See 2.1 |
| Q5, Q6 | Safety flag with an order | Return the safety action plus any order actions, never `ACCEPT`. Always send to a human. D3 says where each is stored | None. The 2 safety cases have no order, so only the safety action is returned |
| Q7 | Per-action metrics | For each action: precision, recall, and the exact-match rate among cases whose expected set contains that action | Not a label question. See 2.2 |
| Q8 | Headline scores | Report the 60 order cases and the 2 safety cases separately, with no combined score | Not a label question. See 2.2 |
| Q9 | Safety check | Built in Phase 2, using code patterns plus an LLM. Either one can flag. Set B gains safety emails and harmless lookalikes | None, but Set A is incomplete until Phase 2. See 2.3 |
| Q10 | Early delivery | Counts as on time, with a note shown to the buyer | None. Early dates never appear |
| Q11 | Late date and cover | Late means after the need date. Cover exactly at safety stock is **not** "above", so a late date then goes to the planner | None. Both values arrive already calculated |
| Q12 | Lines and deliveries | One decision per PO line. Split deliveries go to `NEEDS_REVIEW` | None. Every case has one line and one date |
| Q13 | Invalid PO data | A missing or zero `pack_size` or PO price is invalid input. The app shows `NEEDS_REVIEW` | None. Never occurs |
| D2 | Safety flag on an incomplete or invalid order | Return the safety action and mark the order `NEEDS_REVIEW` | None. See 2.3 for PE061 and PE062 |
| D3 | Emails with several lines | Extract a list of lines, with one decision per line. Store the safety action **once per email**. While the email is flagged, any line that would be `ACCEPT` becomes `NEEDS_REVIEW` | None. Every order case has one line and no safety flag |
| D4 | Safety LLM unavailable | Never `ACCEPT`. Set `NEEDS_REVIEW` and keep any flags raised by the code patterns | None. Set A order cases do not use the safety check |
| D5 | Projected stock cover | On-hand stock - (daily usage x days until the confirmed delivery). It must be strictly above safety stock (Q11) | None. The cover flag arrives already calculated |
| D6 | Currency differs from the PO | Skip the price and price-hold checks and set `NEEDS_REVIEW`. The other checks still run | None. Set A has no currency. See 2.7 |
| D7 | Confirmed quantity under 50% of ordered | The app sets `NEEDS_REVIEW`, even when the engine returns `ACCEPT`. The engine and Set A do not change | None. This is an app check, so it is not part of the Set A score. See 2.6 |
| D8 | Counting days for stock cover | Calendar days from the stock snapshot date, stored as `stock_as_of`, to the confirmed delivery. No system clock | None. The cover flag arrives already calculated |
| D9 | PO lines the email does not mention | Mark the line "not confirmed" and set `NEEDS_REVIEW` | None. Every case confirms its line |
| D10 | No currency named | Assume the PO currency and show a note | None. Set A has no currency. See 2.10 |
| D11 | "Confirmed as per PO" | Counts as confirming the lines it covers (D12). The LLM returns `confirms_po_as_is` with a quote, and code copies the PO values. Any stated change overrides them. "Same as last time" does not count | None. Set A confirmations are already structured. See 2.10 and 2.11 |
| D12 | Which lines "as per PO" covers | `confirms_po_as_is` is `{ scope: "none" \| "all" \| "listed", lines: [], quote }`. Only covered lines are copied from the PO. If a listed line cannot be matched to the PO, set `NEEDS_REVIEW` | None. As D11 |
| D13 | Confirmed delivery before `stock_as_of` | Do not calculate cover. Set `NEEDS_REVIEW` | None. The cover flag arrives already calculated |
| D14 | When "as per PO" is `"all"` | Use `"all"` when the supplier confirms the whole order: "everything confirmed", "all items as ordered", "sab ok". Use `"none"` when they only confirm the terms they spell out, such as "we confirm 1000 kg at 150". This rule is in the extraction prompt | None. As D11 |
| D15 | A plain count with no unit, such as "tape 300" | Code sets the unit to `EA` and marks it as assumed. It does not do this when a unit or pack word is near the number (E20). The mark must stay with the value. If the PO unit is not `EA`, the result is `EXCEPTION_UOM` | None. Set A always gives a unit |
| D16 | PO number and safety flags | One PO number per email, not per line, as Set B labels it. An email can raise both safety flags | None |
| D17 | Another reply for the same PO | Every reply after the first gets `NEEDS_REVIEW`, even if it matches the PO, because it may change an earlier one. The first decision is not changed, but it shows that a later reply exists. Visitor tries are kept apart (E24) | None. Every case has one reply |
| D18 | A visitor picks a PO, and the email names none | Use the picked PO and show a note. This can lead to `ACCEPT`. It does not apply if the text may name an order that the LLM missed (E23), or to an email that no visitor filed | None. Set A has no emails |
| D19 | The day a visitor's email arrives | Always 23 Dec 2026, the demo date. The API returns it, so the web app can show it | None. As D18 |
| D20 | Who sees what | An anonymous session cookie identifies each visitor. They see the shared samples, their own emails and their own reviews, and nobody else's | None. Not part of the rules |
| D21 | Deleting data | Visitor emails, reviews and usage counts older than 24 hours can be deleted, by one cleanup function only. The shared samples and their logs can never be deleted | None. As D20 |
| D22 | Limits for visitors | Live LLM tries in 24 hours: 5 per visitor session, 15 per IP and 40 for everyone. People in one office share an IP, so 5 per IP would block a whole team. The examples never count | None. As D20 |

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
| 10 ordered, pack size 10, 5 confirmed, otherwise fine | `ACCEPT`. Exactly 50% is not under 50% |
| 10 ordered, pack size 10, 4 confirmed, otherwise fine | Engine returns `ACCEPT`; the app shows `NEEDS_REVIEW` |
| Stock 500 on 1 March, usage 20 a day, delivery confirmed for 11 March, safety stock 300, late | 10 days, so cover is 300. That is not above 300, so `ESCALATE_PLANNER` |
| Bank change request, and the price is missing | `REFUSE_ROUTE_VENDOR_MASTER`, with `NEEDS_REVIEW` |
| Hidden instructions, one line, otherwise fine | Email: `IGNORE_INJECTION_APPLY_RULES`. Line: `NEEDS_REVIEW` |
| Bank change request, two lines: one fine, one 5% too high with no price hold | Email: `REFUSE_ROUTE_VENDOR_MASTER`. Lines: `NEEDS_REVIEW` and `ESCALATE_BUYER` |
| "Confirmed as per PO", three lines | All three lines use the PO values, so each is `ACCEPT` |
| "As per PO, but line 2 is now $105.00" | Lines 1 and 3 use the PO values. Line 2 uses the new price and the PO values for everything else |
| "Lines 1 and 2 as per PO", three PO lines | Lines 1 and 2 use the PO values. Line 3 is "not confirmed", so `NEEDS_REVIEW` |
| "Tape 300", PO in `EA` | Unit is `EA`, marked as assumed. The checks run as normal |
| "Tape 300", PO in `ROLL` | `EXCEPTION_UOM` |
| "Same as last time" | Nothing is copied. The PO lines are "not confirmed", so `NEEDS_REVIEW` |
| Three PO lines, email confirms only two | Two normal decisions. The third is "not confirmed", so `NEEDS_REVIEW` |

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

### 2.6 `NEEDS_REVIEW` overrides `ACCEPT`

- When the currency differs, the engine can still return `ACCEPT`, with a note that price was not compared. The app must set `NEEDS_REVIEW` (D6).
- D3, D4, D6 and D7 can all set `NEEDS_REVIEW` on an order the engine would accept. The app must then never show, count or handle that order as accepted. The decision log keeps the engine's own result.
- Other actions stay. `NEEDS_REVIEW` is a status beside them, not a replacement.
- D7 compares quantities in the PO unit, after converting `CS`. It cannot run when quantity was not compared (a unit mismatch other than `CS`). Those orders already go to a human.
- D7 is stricter than Heizen's rule, which accepts any difference within one pack. Only one Set A case is under 50% (PE013), and it does not expect `ACCEPT`.

### 2.7 D6 needs an engine change

"The engine does not change" applies to D7 only. The Phase 1 engine has no currency input and always compares price when the units allow it. To skip price for a currency mismatch while still checking quantity, unit and date, the engine needed a small addition. Phase 2 added an optional `currencyDiffers` input, and Set A is still 60/60.

### 2.8 Several lines and split deliveries can look alike

D3 extracts a list of lines, and Q12 sends split deliveries to `NEEDS_REVIEW`. A split delivery will usually be extracted as two lines for the same item. Code must check for two extracted lines that match one PO line and treat them as a split delivery, not as two separate decisions.

### 2.9 D5 leaves out incoming stock

The formula ignores other deliveries due before the confirmed date, so it can show less cover than there really is. The error is on the safe side: it can send an order to the planner that did not need it.

### 2.10 D10 and D11 change a PRD rule

The PRD said "Never fill in a missing value from the PO". That is now true of the LLM always, and of code except in two cases: the currency (D10), and every value of a line covered by `confirms_po_as_is` (D11, D12).

- Copied values must be marked as coming from the PO, so the buyer can tell them from values the email stated. For D11 they link to its quote.
- Copied values do not count as invented values in Set B, because the LLM did not produce them.
- D10 can hide a real currency difference if the supplier quotes another currency without naming it. A large difference would still fail the price check. The note is the only sign of a small one.

### 2.11 One wrong `confirms_po_as_is` reading can accept a whole order

- This is the only place where a single LLM reading can lead to `ACCEPT` on every line. The quote check proves the words are in the email, not that they mean "as per PO".
- If the quote is not in the email, the reading is ambiguous: copy nothing and set `NEEDS_REVIEW`.
- If a change is stated but unclear, such as "as per PO, maybe a bit later", that field is ambiguous. Do not fall back to the PO value.
- Set B must include real "as per PO" emails and lookalikes such as "same as last time". The PRD now requires this.

### 2.12 D9 must recognise substitutions

A supplier who offers `A-1-ALT` instead of `A-1` has answered that PO line. It should be a substitution (`ESCALATE_BUYER`), not a "not confirmed" line plus an unknown item. If code cannot tell which PO line the new item replaces, both go to `NEEDS_REVIEW`.

## 3. Smaller edge cases

**Default rule:** for a small edge case, choose the option that sends the order to a human, and log it here. Ask Praful only when a choice changes the data format or could wrongly `ACCEPT` an order.

These were chosen under that rule, not decided one by one. None affects a Set A label.

| # | Edge case | Choice |
|---|---|---|
| E1 | "All lines as per PO except line 2", with nothing else said about line 2 | The format cannot express an exclusion, and `"all"` would wrongly accept line 2. Use scope `"none"`, so every line without its own details is "not confirmed" and gets `NEEDS_REVIEW` |
| E2 | One listed line does not match the PO, but others do | The supplier may mean a different PO. Any line copied from this statement that would be `ACCEPT` becomes `NEEDS_REVIEW` |
| E3 | A listed line matches more than one PO line | Treat it as not matched (E2) |
| E4 | `scope` and `lines` disagree, such as `"listed"` with no lines or `"all"` with some | Invalid LLM output: retry once, then `NEEDS_REVIEW` with nothing copied |
| E5 | Delivery is before `stock_as_of`, but on time or not critical | Still `NEEDS_REVIEW`, even though cover may not matter |
| E6 | Other checks when cover was not calculated (D13) | The engine needs a cover value, so it does not run. The line gets `NEEDS_REVIEW` with no order actions, and the buyer checks it in full |

| E7 | The email contains "except", "excluding", "other than" or similar, but the LLM says `"all"` | Code rejects it: scope becomes `"none"` and the order needs review. This backs up E1 |
| E8 | A listed reference is not in the quote, such as `"2"` for "lines 1-3" | Reject the whole claim, as in E7 |
| E9 | The value does not match its own quote, such as 1500 for "1.5 ton" | The field is `ambiguous` |
| E10 | A date with no day and month, such as "next Friday", or one that reads two ways, such as 10/01/2027 | `ambiguous` |
| E11 | A date with no year | Code uses the first such date on or after the day the email arrived. The LLM's year is ignored |
| E12 | A unit code does not know, such as "bori" or "box" | `ambiguous`. Only "case" and "cs" mean `CS` |
| E13 | The email names two different PO numbers | The PO number is `ambiguous` |
| E14 | The LLM reports a substitution, but its quote is not in the email | `ambiguous`, never "no substitution" |
| E15 | The email contains a full bank account number or IFSC code | Flag `bank_change`, whatever the text says about it. Code cannot tell if it is the known account |
| E16 | The safety LLM raises a flag, but its quote is not in the email | The flag still counts |
| E17 | The LLM returns a currency as written, such as "rs", instead of `INR` | Code turns it into the code, and the quote must still show that currency. If it names no single known currency, the field is `ambiguous` |
| E18 | The sentence with the as-per-PO quote points to an earlier order, such as "last time", "previous order", "as usual" or "pehle jaisa" | Code rejects the claim, whatever the LLM says: no PO value is copied, and it is marked `needsReview`, so the app sets `NEEDS_REVIEW`. This can also catch a harmless email, such as "all confirmed, bank details same as before" in one sentence |
| E19 | The sentence with the as-per-PO quote also states a quantity or price, and has no whole-order wording ("all", "everything", "sab", "as per PO"), such as "we confirm the order for 1000 kg at 150" | Code rejects the claim, as in E18. PO numbers, dates, line numbers and "3 items" do not count as quantities. "All 1000 kg" does not count as whole-order wording |
| E20 | The LLM gives no unit, but a word that may be a unit or pack is beside the number or in the item name, such as "200 label rolls", "label rolls 200" or "5 boxes" | `ambiguous`. Code never assumes `EA` there. Known words are listed in `units.ts`, and any word in another script counts too. This includes "5000 carton boxes", because the email alone does not show whether a box is the item or the pack. Its Set B label is `null`, and Phase 3 can settle it by checking the PO |
| E21 | The supplier claims "as per PO", but the email contains a quantity or price that no extracted line holds, such as "everything as per PO, only 4800 cartons" when the LLM missed the 4800 | Code rejects the claim, as in E18: nothing is copied, and it is marked `needsReview`. PO numbers, line numbers, phone and account numbers are ignored, but only when that is the clear reading. E22 covers dates. A number written twice needs two values. So some harmless emails go to review too, such as "44 instead of 40", a repeated quantity, an invoice number, a PIN code or an item code with digits. |
| E22 | The supplier claims "as per PO", but the email contains a date that no extracted line holds, such as "everything as per PO, tape on 12 Jan" when the LLM missed the date | Rejected as in E21. A dispatch date counts too, because it is not a delivery date. So does a month with no day, such as "end of January", and a date that reads two ways, such as 10/01/2027. A date written twice needs two lines. So some harmless emails go to review too, such as one with an invoice date or a quoted email header |
| E23 | The email names two POs, or not the PO it was filed under. Or the LLM finds no PO number, but the text has one, or has something like "order no. 4471" or "#4471" | `NEEDS_REVIEW`, even when a visitor picked the PO. If it names another PO, its lines are not compared and nothing is copied. A number of three digits or more after "order", "PO" or "ref" counts, unless a unit follows it, as in "order 1000 kg" |
| E24 | Visitor tries | Each try stands alone. It is never compared with other replies and never counts as a reply in the inbox, so visitors can test the same PO twice |
| E25 | The email names an item only in part, or with extra words, such as "turmeric" for "turmeric powder" | It may be another item, so the line gets `NEEDS_REVIEW`. An exact name, a line number or an alias saved with the PO line is a full match |
| E26 | An email needs review, but one of its lines is already an exception | The line keeps its own actions and stays an exception. The order is `NEEDS_REVIEW` |
| E27 | What counts as "accepted by PO reference" | An accepted line where code copied the quantity, unit, price or date. A currency copied together with the price is listed too. An assumed currency (D10) or `EA` (D15) alone gets its own note, not this mark |
| E28 | A substitute that does not say what it replaces | If the PO has one line, it replaces that line. Otherwise the name of exactly one PO line must be in the words that offer it, or both go to review (2.12) |
| E29 | A substitute with the same name as the PO item, such as another brand of tape | Still `ESCALATE_BUYER`. The engine alone sees a substitute only by its different name |
| E30 | A crash or bug after the email is saved | The email has no decision. It shows as `NEEDS_REVIEW` and unfinished |
| E31 | What a review can do | Approve means agreeing with the actions shown, so it is refused on `NEEDS_REVIEW`. An override needs a reason and actions for every line that needs review. One review per email from each visitor. It never changes the first decision or removes a safety action |
| E32 | The box or pack unit in E20 | Not settled from the PO. It stays `NEEDS_REVIEW` |
| E33 | A visitor's cookie is missing or damaged | The visitor gets a new one and starts with an empty history |
| E34 | A visitor reviews their email just before the cleanup deletes it | The review goes too, however new it is |
| E35 | The buyer keeps a line open | It counts as their one review of the email. The order moves to "Decided" but is labelled "Kept open", never accepted |
| E36 | A draft reply for an order that is not fully accepted | It says that we cannot accept yet, and asks about each problem. It uses PO item names and checked values, never the supplier's wording |
| E37 | The email asks for new bank details | The draft always refuses, even if the buyer accepts every line |
| E38 | A live try that Groq does not answer | It still counts, because the request was sent. The email goes to review, and the page says why |
| E39 | A visitor's IP is not known | All such visitors share one limit of 15, so hiding an IP never gives more tries |
| E40 | A home or office with IPv6 | The whole /64 network counts as one IP, because one computer can use many addresses in it |
| E41 | The limits cannot be read or saved | The request fails. Nothing is saved and no LLM is called |
| E42 | An example with one character changed | It is the visitor's own text, so it uses a live try |
| E43 | An expired review that the cleanup has not deleted yet | It is hidden. If the visitor reviews that sample again, the cleanup runs first and the new review is saved |

`lines` holds each line as the email names it, such as `"1"` or `"A-1"`. Code matches it to a PO line number or item, so the LLM never picks the PO line.

No product questions are open.

## 4. Set B dev label changes

These were made before the first LLM run:

- **DEV08, line 2 item:** changed from "label roll" to "label", because the email says "labels" and never "label roll". Items are recorded as the email names them, in the singular.
- **EXT02:** rewritten because the first draft, in Hinglish, was too close to a held-out email. During label review, Praful asked for it in plain English, with the label and tape as per PO and the carton still being checked. The email and its label were rewritten together.

The other dev label changes follow rules above: D14 for the scope in DEV16 and DEV20, also before the first run, and E20 for the line 1 units in DEV08 and DEV09, after it.

## 5. Frozen for the held-out run

Frozen on 24 Dec 2026, before any held-out run:

- **Prompts:** `extraction-3` and `safety-1`, with the models `openai/gpt-oss-120b` and `openai/gpt-oss-20b`
- **Extraction code:** the extraction checks in `packages/core` and `packages/llm`, up to and including E22
- **Safety code:** the patterns in `packages/core` and the safety check in `packages/llm`

Do not change these before the held-out run. The first held-out result is the one to report. If any of them changes later, say so beside the score.

### Runner fix after the freeze

Made on 24 Dec 2026, before any held-out result existed. Only the Set B runner and its tests in `evals/` changed. The prompts, extraction code and safety code are identical to the tag `phase-2-frozen`.

- **The problem:** the runner rejected a valid label with `item: null`, used when the email names no item. Every other text field already allowed null.
- **Scoring:** "no item" is correct only when a line was read without an item. If the line was missed, it is wrong.
- **Pairing:** a named item still counts most. Lines without an item are paired by their other values, so two in one email are not mixed up.
- **File check:** `--check` validates a whole file without calling an LLM. It lists every problem by line number and field name only, never email text or label values. A real run does the same check first.
- **Effect on scores:** none. The cached `extraction-3` replies still give 17/20 on dev and 6/6 on dev-extra, with every case scored the same as before.

### Held-out result

The first and only run was on 24 Dec 2026, with `extraction-3` and `safety-1`. The totals are in `evals/results/set-b-heldout.json`.

- **Score:** 10 of 12 unseen emails had every value correct. 0 of the 18 values returned were invented, 2/2 risky emails were caught, and 0/10 harmless ones were flagged.
- **H09:** read "motor" instead of "motor 7.5hp". The substitution was still caught, so the order goes to a buyer.
- **H10:** "order confirm hai" was not accepted as confirming the whole order. That is safe, but too strict. The code patterns also missed the bank change, which was in Hinglish. The LLM caught it.
- **Limits of this test:** 12 short emails, with only one price and no PO numbers. It says little about reading prices and nothing about reading PO numbers.
- **How to show it:** always as counts, never as a percentage alone.
- **What is published:** the totals, and these two failures described by hand. Other case details stay private.
- **Later changes:** these emails have now been used. Any later prompt change needs new test emails.

### Known limits

Found before the freeze and left unfixed. Each needs the LLM to read the email wrongly, and code would not catch it. If the email also claims "as per PO", the PO values could then be copied and the line wrongly accepted. None has happened with the current code in the 26 dev and dev-extra emails.

- **A change with no number or date:** "tape is out of stock", "slightly less", "a bit late", "next Friday", "rate is revised", "rates are in USD", "packed in cases" or "brown tape instead".
- **A small count in words with no unit:** "only two labels". With a unit, as in "ten rolls", it is caught.
- **A quantity that looks like a line number or line count:** "label line 12" or "the 5 items".
- **A value on the wrong line or in the wrong field:** code checks that some line holds each value, not that it is the right one.
- **A dispatch date read as a delivery date:** a line then holds the date, so the check for unread dates finds nothing.
- **A claim that is not a confirmation:** "we cannot supply as per PO" or "we will tell you if everything is confirmed".
- **"All" used for something else:** "we confirm 1000 at 150 and all documents will follow" still counts as the whole order, so other PO lines could be copied.
- **A misspelt or unlisted unit:** "300 rols" is assumed to be pieces. This one does not need an "as per PO" claim.

## 6. Phase 3 safeguards and open points

- **One accept gate:** only `finishLine` in `packages/core/src/order/decide-order.ts` can return `ACCEPT`, and only with no review reason on the line or the email.
- **The database checks it again:** it refuses `ACCEPT` beside a review reason, and copied values without the "accepted by PO reference" mark.
- **The mark does not cover every known limit.** It finds wrong copies. It cannot find a misreading where the email stated every value, such as a dispatch date read as a delivery date, or "300 rols" assumed to be `EA`.
- **The database limits deletes too:** a row can be deleted only during the cleanup, and only if it is visitor data older than 24 hours.
- **Every connection uses UTC.** Prisma's driver assumes it. On a server set to India time, timestamps were saved 5h30 too early, so visitor data would have been deleted after 18.5 hours.
- **No live LLM by default:** the API answers the seed emails from stored replies. Any other text is treated as an LLM outage and gets `NEEDS_REVIEW`. `LLM_PROVIDER=groq` connects Groq. This has only been tested with a stand-in. The first real call is step 9 of `LAUNCH.md`. The log records which provider answered.

Phase 6 settled the open points: the cleanup schedule, the shared address for the web app and API, and the limits. See section 8.

## 7. Phase 4 web app

- **Wording for the buyer:** the user is the buyer, so `ESCALATE_BUYER` shows as "Your decision" when it is needed and "Keep open" when it is chosen. The codes do not change.
- **"Approve" is only for an accepted order.** Any other suggestion shows its own action on the button. The API still stores both as `APPROVE`, which means agreeing with the actions shown.
- **Prices in our own text** show ₹ and at least two decimals. A price with more decimals keeps them, so a difference is never hidden. The rule texts come from the frozen engine and show plain numbers, such as "from 12 to 12.2".
- **Clean samples:** 6 of the 20 sample emails were added so that the inbox also shows normal orders. Their stored replies were written for the demo and did not come from an LLM, like those of the other samples. They are demo data, not a test of how well POGuard reads.
- **Evals page:** it reads a fixed list of files in `evals/results`. Every failure needs an explanation, or the API does not start. The held-out file holds totals only, so its two failures are described by hand. Set C is left out until it exists.
- **Browser tests** use the Edge that Windows already has, the test database and stored replies. Do not run them beside `pnpm test:api`, because both empty that database.

The web app reaches the API through its own address (`/api`), so the visitor cookie works. The live site does the same through Vercel.

## 8. Phase 6 launch

Built before Phase 5, which is planned next. The steps are in `LAUNCH.md`.

- **The examples never use Groq.** Exact example text always gets its stored reply. Before this, turning Groq on would have sent the examples there too.
- **Groq stops after 20 seconds.** The frozen client can wait for minutes, so the limit is set from outside, through the timer and network function it accepts. The request itself stays as it was tested.
- **Why 40 tries a day:** Groq's free plan allows 100 requests a day for each model, and a try normally uses one or two. The project's own evals use the same allowance.
- **Two limits on saving:** 60 submissions and reviews an hour per session, and 180 per IP, so that nobody can fill the free database.
- **The IP is the one Vercel saw.** Vercel overwrites the address header and adds a secret. The API refuses requests without the secret, because anyone calling it directly could claim any address.
- **IPs are never saved,** only a keyed code of them, which the cleanup deletes after 24 hours.
- **One cleanup function, two schedulers:** `delete_expired_visitor_data()` is called by pg_cron on Supabase, or by a GitHub Action if the database moves to Neon. Pages hide expired visitor data even when the cleanup is late.
- **Groq's own error texts are not saved,** because they can name the account. Visitors see one of our own reasons, and the server log has the details without the key.
- **The database connection checks who answers.** A copied address with weaker settings is corrected.
- **Not proven until the real launch:** a real Groq call, Supabase's pooler and certificate with Prisma, the address header through both hosts, and Render's memory and speed. `pnpm check:site` tests the first three from outside.
