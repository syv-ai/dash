# Design deck

A phone-sized page for reviewing architecture and design decisions one card at a time: swipe up and down to move, swipe left to accept, swipe right to disagree (with one of three pre-filled objections, or your own words). The menu lists every card with its state and exports your verdicts as text. Verdicts stay in the viewer's browser.

`deck.html` is the whole page: the layout, the gestures and the card renderer, with the deck itself as one `DECK` array near the top of its script. The schema and every content limit are in the comment block above `DECK`, and `validate()` in the page enforces them. The limits are what make every card fit one phone screen, so a card that breaks one gets shorter words, not a smaller font.

## Make a deck

1. Write each section as a JSON file, `{ "section": "...", "cards": [...] }`, to the schema in `deck.html`.
2. Check each one: `node docs/design-deck/validate.mjs <section.json>` prints `ok` or one line per broken limit.
3. Replace `DECK` in a copy of `deck.html` with the sections, open it at 375×667 and 390×844, and publish or share the file.

## The Dash deck

`deck.html` holds Dash's own deck in two sections. Architecture explains how the app is put together; Decisions holds the design choices to vote on. The numbers on the cards are counted from the code, and the card refs name the files to read for more.
