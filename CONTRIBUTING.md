# Contributing

Open an issue with the Windows, Node and CLI versions, a small synthetic example, expected behavior and the observed result. Remove personal data and machine paths. For confidential reports, use [Security](SECURITY.md).

Start from the [source installation](README.md#install-from-source). Make a focused branch, explain the behavior change and add a regression test when it addresses a concrete risk. Run `npm.cmd run check`, `npm.cmd test` and `npm.cmd run build`. For desktop changes, also run `npm.cmd run smoke` and mention any untested providers.

Keep credentials, generated builds, profiles and real task records out of pull requests. Include the source and license for any third-party material. Never ask a reviewer to use paid services for the offline test. Contributions should be compatible with the project's MIT license.
