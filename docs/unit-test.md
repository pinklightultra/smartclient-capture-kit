# What the unit tests check

`scripts/unit-test.js` checks setup, configuration and saved-session behavior without launching Chromium or contacting an application. Run it with:

```bash
npm run test:unit
```

The tests cover:

- `lib/config.js`: deep merge over defaults, `$comment` keys ignored, relative and absolute paths, host labels and IP fallbacks, config file loading with `CAPTURE_CONFIG`, `--env` and `--url` resolution, unknown environment exit, and credential precedence from CLI arguments over environment variables.
- `setup.js`: URL validation, environment upsert, `.env` creation and overwrite prompts, preservation of `$comment` and unrelated config keys when adding an environment, overwrite refusal, empty names and missing config files.
- `lib/session.js`: state file naming per host, `isAuthenticated` on login and app pages, reuse of a saved storage state, re-priming when state is stale, and `primeSession` writing the state file.

The live login check (`node setup.js --test <env>`) still needs a real application and credentials. Browser capture, redaction and the click guard stay covered by [the smoke test](smoke-test.md).
