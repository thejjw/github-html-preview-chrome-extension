# GitHub Local HTML Preview

Review HTML, HTM and XHTML from GitHub in a separate Chrome tab. Preview files from repositories you can already read without a personal access token, OAuth application or third-party preview service. Every newly opened file starts with scripts and external assets off.

## Install

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/dbabdphgaamgcibbfjaldmhnikccjnih) or open chrome://extensions in Chrome 112+, enable Developer mode and choose **Load unpacked** on the extension folder. Reload GitHub tabs after installing or updating. The Store version may differ from this branch.

## Open a preview

- Click **Preview HTML** beside Raw or in a supported directory listing. In a pull request or commit, look for Preview or Compare in the changed file header. GitHub layouts vary; if the control is missing, right-click the **View file** link instead.
- Right-click a GitHub HTML link, click the extension icon on a file, or assign **Preview HTML** a shortcut in chrome://extensions/shortcuts. An exclamation mark means the current address is unsupported.
- For a GitHub Gist, use the toolbar icon or page context menu, then allow Gist access. Select a file if the Gist has several HTML files. Repository assets are unavailable on Gists.
- The filename opens the pinned source on GitHub. **Copy permalink** copies its exact GitHub URL. **Copy preview link** adds #htmlpreview to that URL for teammates who have this extension and repository access. It does not share the source or enable scripts.

## Review a revision

- **Reload revision** or browser refresh retrieves the same commit. **Get latest** follows the original branch URL. A commit URL stays pinned. Source retrieval needs GitHub access, including when reloading.
- **Compare** accepts a branch, tag, full SHA or another GitHub HTML file URL. The earlier file appears first. On supported PR pages, the extension reads the diff range supplied by GitHub, not today's base branch. For renamed files or forks use a complete URL if the earlier side cannot be found. Each side uses its own pinned assets. Scroll synchronization is optional and available only with active content; it never turns on scripts itself.
- Choose a width, enter a custom width or drag the right edge. This changes layout width, not device or touch emulation. Use the overflow menu for fullscreen and optional tab reuse within one window.
- Use **Linked pages** to follow relative HTML links at the same revision, and **Back** to return. External HTTPS links are listed separately and require an explicit click to open in a new tab. Anchors within a document stay in the preview. Other links are deactivated in the document and may look different from the original.

## Rendering modes

| Mode | Behavior |
| --- | --- |
| Local only | Default. Inline CSS, SVG fragments and embedded images/fonts; no repository scripts or external asset requests. Retrieving the source itself can contact GitHub. |
| Repository assets | Explicitly loads static files, including accessible private assets, from the same repository and commit. No scripts. Chrome asks for Raw access. |
| Active content | Runs inline and referenced scripts in an isolated frame. Allows HTTPS resources and outbound communication. Only use this for code you trust: scripts can transmit the document. Private static files are not carried into this mode. |

Repository paths starting with / are relative to the repository root. Relative paths in nested stylesheets resolve from the stylesheet. Linked stylesheets, CSS imports, image sets and fonts have size and recursion limits. In active mode public Raw stylesheet and script responses can receive tab-scoped MIME corrections after separate approval. Declining may leave those resources unavailable. Failed resources are reported where detectable; browsers do not expose every CSS or media failure. Retry is manual.

See [Permissions](PERMISSIONS.md) and [Privacy](PRIVACY).

## Limits

GitHub's embedded JSON and layout are not public APIs. The extension checks repository, path and revision together and rejects missing, truncated, binary, LFS pointer and oversized source rather than rendering visible line fragments. HTML is limited to 5 MiB. Static loading is limited per pane to 48 files, 4 MiB per asset, 512 KiB per stylesheet, 12 MiB total downloads and six import levels. External SVG sprite references, EOT fonts, LFS redirects, build pipelines, server-side rendering, arbitrary authenticated script requests and GitHub Enterprise hosts are not supported. Sign-in, SSO, organization restrictions or cookie policies can prevent fetching private files. Reloading the signed-in GitHub page may restore source access but cannot override browser policies for private assets.

## Development

Plain Manifest V3, no runtime dependencies or build step. On Windows with Node 24+:

~~~powershell
npm ci
npm run browser:install
npm test
~~~

The pretest step packages github-local-html-preview.zip. The Chromium suite extracts that ZIP into a disposable profile and uses controlled GitHub responses. A separate copy grants the optional hosts up front for the asset and Gist tests; it does not test Chrome's native permission prompt. The manual **Verify preview** workflow uploads the original ZIP. For a release also check a real public PR, a private repository with the relevant SSO and cookie policy, a Gist, and approval, denial and revocation of optional host access.

## License

See [LICENSE](LICENSE).

## Author

- Jaewoo Jeon [@thejjw](https://github.com/thejjw)

If you find this extension helpful, consider supporting its development through [GitHub Sponsors](https://github.com/sponsors/thejjw) or [Buy Me a Coffee](https://buymeacoffee.com/thejjw).

[![Buy Me A Coffee](https://cdn.buymeacoffee.com/buttons/default-yellow.png)](https://buymeacoffee.com/thejjw)
