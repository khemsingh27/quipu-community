# Contributing to Quipu Community

Please open an issue for a significant change before starting implementation. Describe the workflow and database engine involved. Use invented data and remove private details from screenshots.

## Where to make changes

- The React interface lives in `ui/`. The local Next.js application lives in `dev/`.
- Request handling is in `server/`, connection profiles in `connections/`, and database-specific behavior in `drivers/`.
- Shared types and SQL utilities live in `core/`. The optional MCP server lives in `mcp/`.

Keep pull requests focused. Include a regression test for a bug fix and explain any effect on other engines. Run `npm run typecheck`, `npm test` and `npm run build`. For changes to MCP or shared query handling, run the MCP checks in the README too. Say which database versions and operating systems you actually tested.

Do not commit connection profiles, keys, real schema exports, local databases, generated builds or log files.
