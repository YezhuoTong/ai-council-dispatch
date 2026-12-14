# Reporting a security issue

Use [GitHub private vulnerability reporting](https://github.com/YezhuoTong/ai-council-dispatch/security/advisories/new) for this repository. If the private form is unavailable, open an issue asking the maintainer to arrange a private channel. Leave out all technical details from that public request.

Include the affected revision, provider version, expected permission boundary and minimal synthetic reproduction in the private report. Exclude credentials, live endpoints, profile directories, database files and unredacted logs. If a credential was exposed, revoke it with the provider.

Use a separate project and data directory for tests. Inspect actual changes before accepting an agent's receipt. Keep the workbench and native providers up to date and review permissions after upgrades.
