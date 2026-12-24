# Band of Misfits

The Discord bot, dashboard and desktop apps of the Band of Misfits guild in World of Sea Battle.

## Desktop apps

| App | What it does | Download |
| --- | --- | --- |
| **Misfit Companion** (Windows) | Shows live translated captions of the crew's Discord voice over the game. | [Releases](https://github.com/ajtchess-code/bom/releases?q=companion) |
| **Misfit Replay** (Windows, Linux, macOS) | Always keeps the last 20 minutes of the game window. One key saves them as a clip with a link. | [Releases](https://github.com/ajtchess-code/bom/releases?q=replay) |

Both apps look for a new version on this page and install it when you agree. Their source code is in
[`tools/misfit/windows`](tools/misfit/windows) and [`tools/replay`](tools/replay), under the MIT License.
The rest of this repository has no open source licence. To remove an app, use Installed apps in Windows settings.

## Code signing policy

GitHub builds every installer from the source code in this repository, and each release says which commit it came from.
You can check a download with `gh attestation verify <file> --repo ajtchess-code/bom`.

Band of Misfits is applying to have the Windows installers signed by SignPath Foundation. They are not signed yet.

- Authors, reviewers and approvers: [ajtchess-code](https://github.com/ajtchess-code)
- [Privacy policy](docs/APPS-PRIVACY.md)
