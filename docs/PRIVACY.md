# Privacy

_Last updated: 2026-11-29. Applies to the TokenTracker fork's CLI and desktop apps._

TokenTracker processes AI coding usage on your device. The dashboard uses a loopback server, and usage records, projects, preferences, and cached data stay under `~/.tokentracker/` (or `%USERPROFILE%\.tokentracker\` on Windows).

## Outbound requests

| Feature | Destination | Data sent |
|---|---|---|
| Model pricing | The public LiteLLM catalog on `raw.githubusercontent.com` | A request for the catalog, with no usage records or provider credentials. Bundled and cached rates are available offline. |
| Provider quotas | Each configured provider's quota API, or a gateway you configure for credits | The credentials and account identifiers required by that provider. Credentials can come from an existing local installation or from a key you explicitly enter. |
| Proxy test | The public LiteLLM catalog through your configured proxy | A request to verify that pricing traffic can reach the catalog. |

Quota responses can be cached locally. Cursor's provider connection opens the official authorization page in your browser when you choose to connect. It is used for Cursor quotas.

## Local data

- Session files are read to extract usage metrics and timestamps. Prompts, responses, and source code are excluded from the tracker and its exports.
- Local project attribution can record paths, project names, and Git remote URLs. Set `TOKENTRACKER_DISABLE_GIT_ATTRIBUTION=1` to disable attribution.
- Settings → Local data exports and imports usage snapshots as files you move yourself. Each snapshot contains device metadata and aggregate usage and cost data.
- The fork has no TokenTracker accounts, cloud sync, public leaderboard, telemetry, or automatic app update checks.

Report privacy issues at [mohui666/TokenTracker](https://github.com/mohui666/TokenTracker/issues).
