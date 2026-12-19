# Review standards

What a reviewer checks by judgement. Lint, the type-check and the guard scripts catch the rest; don't repeat them in review.

- **A fix's test fails without the fix.** A test named for a race, a bug or a fix must fail with the fix reverted. Revert it in a throwaway worktree (`git worktree add`), not on the branch under review, run the test there, and say in the report that you did.
- **Tests exercise the feature's own wiring.** A test that only proves what a shared primitive already guarantees (its own tests cover that) doesn't count; it must drive the feature through the code that connects it to the primitive, so a broken call site fails it.
- **Users see it, the notes say it.** The CLAUDE.md release-notes rule holds: no line in `release-notes/unreleased.md`, not done.
- **A data migration bumps `user_version`.** A one-time step in `migrate.ts` that rewrites rows must raise `user_version` (or ride a schema change): the `--real-data` dry run sees only those, so an unbumped data migration would rewrite the installed app's rows without consent or a backup.
- **Closes means all of it.** A change closes an issue only when every ask and checklist item in it is met; otherwise it says "part of #n" and names what's left, on the issue or in the PR.
