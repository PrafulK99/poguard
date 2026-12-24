/** What the held-out score cannot show. */
export const HELD_OUT_LIMITS: readonly string[] = [
  'It is a small test: 12 short emails, with only one price and no PO numbers.',
  'These emails have now been used. Any later prompt change needs new test emails.',
];

/** Copied from docs/DECISIONS.md section 5. A test fails when the two differ. */
export const KNOWN_LIMITS: readonly string[] = [
  "A change with no number or date: \"tape is out of stock\", \"slightly less\", \"a bit late\", \"next Friday\", \"rate is revised\", \"rates are in USD\", \"packed in cases\" or \"brown tape instead\".",
  "A small count in words with no unit: \"only two labels\". With a unit, as in \"ten rolls\", it is caught.",
  "A quantity that looks like a line number or line count: \"label line 12\" or \"the 5 items\".",
  "A value on the wrong line or in the wrong field: code checks that some line holds each value, not that it is the right one.",
  "A dispatch date read as a delivery date: a line then holds the date, so the check for unread dates finds nothing.",
  "A claim that is not a confirmation: \"we cannot supply as per PO\" or \"we will tell you if everything is confirmed\".",
  "\"All\" used for something else: \"we confirm 1000 at 150 and all documents will follow\" still counts as the whole order, so other PO lines could be copied.",
  "A misspelt or unlisted unit: \"300 rols\" is assumed to be pieces. This one does not need an \"as per PO\" claim.",
];
