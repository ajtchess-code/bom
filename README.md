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

## Port Battle OCR

Rankings, public submissions, folder imports and Gazette image imports use PaddleOCR locally. Reinstall dependencies and rebuild the API before restarting. No OCR provider keys or Python OCR installation are required. Existing AI routes for Banter and Wiki are independent of screenshot processing.

The first scan downloads checksum-verified PP-OCRv6 Small models and dictionary from Hugging Face. Cyrillic name crops use the PP-OCRv5 Cyrillic recognizer. Keep about 40 MiB writable in `data/paddle-models` or set `BOM_PADDLE_CACHE` to a persistent directory. The API worker uses WebAssembly on one CPU thread. If a model is unavailable, check outbound access and cache permissions and retry the scan. No screenshots leave the host for OCR.

Older model results become eligible for the rankings backfill. Check the review queue and compare a representative sample of AARs before accepting changes. The Gazette importer needs the built API and Node on PATH. See [Misfit deployment](tools/misfit/README.md#speech-recognition) for voice settings.
