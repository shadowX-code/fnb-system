# FeedX Agent Entry Point

Before any development task, read and follow `FEEDX_CODEX_CONTEXT.md`.
Then use `docs/README.md` to select the relevant architecture and domain documents.

Current code, migrations, contracts, and verified runtime behavior override stale documentation.
Keep this file as an entry point, not a business encyclopedia.
Independently classify Documentation Impact under the Context rules for every development task.

## Cloud-First Development And Release Policy

- Use existing canonical Staging as the shared environment for normal development and QA. Local editing and focused checks remain part of the workflow. Follow the [delivery and Production authorization rules](FEEDX_CODEX_CONTEXT.md#environments-delivery-and-git-safety) and the [risk-based QA requirements](FEEDX_CODEX_CONTEXT.md#risk-based-verification) for each change.
- Prefer an isolated cloud database or an isolated CI database for high-risk migration rehearsals. Run all checks required by the selected QA level, including authenticated canonical Staging QA and representative mutation and evidence verification where safe for L3 changes.
- Do not create local Colima VMs by default. Obtain explicit FeedX owner approval before creating any new local VM. Stop temporary VMs immediately when testing ends, including when testing fails or is abandoned.
- Retire obsolete environments after release acceptance and verification that the required recovery procedure works. Before retirement, preserve reproducible configuration without credentials, along with the release, QA, and recovery evidence needed to reconstruct the environment and verify the release.
- Include temporary environment status in every [release report](docs/releases/README.md). Record each environment's purpose, current status, and any pending retirement. State when no temporary environments were used.
