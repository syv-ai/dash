# Review standards

What a reviewer checks by judgement. Lint, the type-check and the guard scripts catch the rest; don't repeat them in review.

- **A fix's test fails without the fix.** A test named for a race, a bug or a fix must fail with the fix reverted. Revert it, run the test, put it back, and say in the report that you did.
- **Tests exercise the feature's own wiring.** A test that only proves what a shared primitive already guarantees (its own tests cover that) doesn't count; it must drive the feature through the code that connects it to the primitive, so a broken call site fails it.
- **Users see it, the notes say it.** A behaviour change a user can see adds a line to `release-notes/unreleased.md` in the same change, in that file's format. No line, not done.
