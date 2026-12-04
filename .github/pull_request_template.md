## Change

<!-- What changed and why, in one or two sentences. Link the issue if there is one. -->

## Checks

- [ ] `pnpm typecheck && pnpm lint:strict && pnpm format:check && pnpm lint:markdown && pnpm exec knip && pnpm exec knip --production && pnpm lint:duplicates && pnpm lint:typed-files && pnpm lint:comment-language && pnpm test:coverage`
- [ ] `pnpm test:e2e --project=chromium`, if the interface changed
- [ ] Texts added to both `messages/en.json` and `messages/pl.json`, if the interface changed
- [ ] Screenshots in the light and the dark theme, if the change is visual

## Skipped checks

<!-- List what you did not run and why. None skipped: "none". -->

## Deployment

<!-- Does this need a manual step, such as a database migration or a new environment variable? None: "none". -->
