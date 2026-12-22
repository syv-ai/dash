# Review standards

What a reviewer checks by judgement. Lint, the type-check and the guard scripts catch the rest; don't repeat them in review.

- **A fix's test fails without the fix.** A test named for a race, a bug or a fix must fail with the fix reverted. Revert it in a throwaway worktree (`git worktree add`), not on the branch under review, run the test there, and say in the report that you did.
- **Tests exercise the feature's own wiring.** A test that only proves what a shared primitive already guarantees (its own tests cover that) doesn't count; it must drive the feature through the code that connects it to the primitive, so a broken call site fails it.
- **A claim about run-time behaviour comes from the source or a run.** What a review finding, a code comment or an issue closed as intended says the app or a library does at run time comes from reading the code that does it (a library's in `node_modules`) or from a run of the app. The finding or the closing comment says which; for a code comment, the PR does. A test's fake shows only what the test assumed.
- **A smoke check restores only what it changed.** A check may put back what it set itself and what that is meant to change (a panel it dragged, the editor it opened and the sidebar that expanded for it). Any other change is a defect: the check asserts the state and never repairs it, since a repair hides the defect from the next group too.
- **A visible change is seen in a real frame.** A UI change's review isn't done until someone has looked at a screenshot or recording of the built app on that head (`pnpm smoke --shots`, or a demo recording): a label cut mid-word or a case nobody covered shows there, not in the diff.
- **Users see it, the notes say it.** The CLAUDE.md release-notes rule holds: no line in `release-notes/unreleased.md`, not done.
- **A data migration bumps `user_version`.** A one-time step in `migrate.ts` that rewrites rows must raise `user_version` (or ride a schema change): the `--real-data` dry run sees only those, so an unbumped data migration would rewrite the installed app's rows without consent or a backup.
- **Closes means all of it.** A change closes an issue only when every ask and checklist item in it is met; otherwise it says "part of #n" and names what's left, on the issue or in the PR.
- **Two fields that mean one thing change in one write.** A store action that writes related fields (a selection and its project, a mode and its target) does it in a single `set`: a subscriber that runs between two writes sees a state that never existed.
- **A second "not ready" sends an issue fix back to design.** When a fresh review finds a fix not ready twice, the shape is wrong, not the details: stop, state the choice in the PR and decide it before a third round.
