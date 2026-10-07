# Verification and limits

Run from the jdtrrain2.1 project root. Node 22.16 was used for the recorded tests, and package.json declares pnpm10.18. Use the included pnpm lockfile for installation. The test harness itself uses only Node built-ins, but the application build needs the installed Next and generated Prisma client packages.

```powershell
pnpm install --frozen-lockfile
$env:DATABASE_URL = 'file:./astra-validation-placeholder.db'
pnpm db:generate
pnpm test
pnpm lint
pnpm build
```

The tests alone need none of that: `node --experimental-vm-modules --test tests/*.test.mjs` runs on a fresh clone with no `node_modules` (re-run 2026-10-06 on Node 22.16: 13 tests, 13 pass, 0 fail). Only `lint` and `build` need the install and the generated client.

The placeholder database URL is used for client generation and compilation. These commands do not initialize, push, reset or seed a database. Do not run db:reset while reproducing this review: it is a separate destructive database command and is unnecessary for these checks. A learner running the full app later must configure an explicitly chosen local database and follow its setup instructions separately.

The archived record [`evidence/root-handler-tests-02.json`](evidence/root-handler-tests-02.json) is run metadata (command, start/finish time, `exitCode: 0`), not a log; the `.log` files it names were never committed, and its `cwd` points at the original review machine. [`results.json`](evidence/results.json) summarizes that 2026-09-12 run as eleven tests, eleven passes and zero failures. The suite has since grown to thirteen: three cases test the actual input helpers and ten load the actual route/API modules using vm.SourceTextModule and Node's experimental VM module flag. The package test script includes the required flag. Prisma, identity middleware, NextResponse and external event/Slack seams are replaced with controlled fixtures. The actual shared API body parsing and error handling still execute.

The suite covers malformed JSON, field types, nullable clears, unchanged values, integer bounds, equivalent date offsets, missing and foreign relations, positive PATCH side effects, positive destination ordering, changed-only bulk updates, foreign bulk populations, and sanitized unexpected errors. It cannot prove database rollback, isolation, row constraints, session authentication, browser rendering or a live Next adapter. Move activity remains outside its transaction; POST creation retains earlier relation and side-effect gaps. PATCH has no expected-version check, so concurrent editors can overwrite one another and audit old values from a stale read.

The [production build](evidence/root-build-01.json) and [lint](evidence/root-lint-02.json) records both show exit code 0 on 2026-09-12. Build and lint were not re-run for this revision (no installs were performed); two tests were added afterwards and the move route's position handling may have changed with them, so treat the build record as evidence about the source at that date only. A build proves module compilation and bundling, not an operational database. No Slack call, live account or deployed service was used. Review the [input helper](../src/lib/server/issue-input.js), [PATCH](../src/app/api/issues/route.js), and [test fixture](../tests/issue-routes.test.mjs) together when extending the contract. Numeric strings remain accepted intentionally; dueDate accepts JavaScript-parsable date strings rather than a strict calendar-date grammar.

**Exercise 8.** Write a verification note using the current thirteen/thirteen/zero counts (and the archived eleven-test record), the VM module test mechanism, and the recorded build/lint outcomes. Name one conclusion supported by the actual handler calls and one that still requires a real database or browser check.
