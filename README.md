# GitHub Local HTML Preview

Review HTML, HTM and XHTML from GitHub in a separate Chrome tab. Preview files from repositories you can already read without a personal access token, OAuth application or third-party preview service. Every newly opened file starts with scripts and external assets off.

## Install

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/dbabdphgaamgcibbfjaldmhnikccjnih) or open chrome://extensions in Chrome 112+, enable Developer mode and choose **Load unpacked** on the extension folder. Reload GitHub tabs after installing or updating. The Store version may differ from this branch.

## Open a preview

- Click **Preview HTML** beside Raw or in a supported directory listing. In a pull request or commit, look for Preview or Compare in the changed file header. GitHub layouts vary; if the control is missing, right-click the **View file** link instead.
- Right-click a GitHub HTML link, click the extension icon on a file, or assign **Preview HTML** a shortcut in chrome://extensions/shortcuts. An exclamation mark means the current address is unsupported.
- For a GitHub Gist, use the toolbar icon or page context menu, then allow Gist access. Select a file if the Gist has several HTML files. Repository assets are unavailable on Gists.
- The filename opens the pinned source on GitHub. **Copy permalink** copies its exact GitHub URL. **Copy preview link** includes a revision, viewport, comparison layout, and where applicable a second GitHub URL and selected section ID. Recipients need this extension and their own repository access. The second file requires a click. Shared links never enable scripts or repository assets. Use permalinks for Gists.

## Review a revision

- **Reload revision** or browser refresh retrieves the same commit. **Get latest** follows the original branch URL. A commit URL stays pinned. Source retrieval needs GitHub access, including when reloading.
- **Compare** accepts a branch, tag, full SHA or another GitHub HTML file URL. The earlier file appears first. On supported PR pages, the extension reads the diff range supplied by GitHub, not today's base branch. For renamed files or forks use a complete URL if the earlier side cannot be found. Each side uses its own pinned assets. Scroll synchronization is optional and available only with active content; it never turns on scripts itself.
- A failed refresh leaves the last working view in place. **Retry** repeats the failed request. A missing earlier version can be retried after a refresh. **Get latest** reports the revision change and is hidden for pinned commits.
- On a supported PR, **Check for newer revision** compares the original PR head with GitHub's current one without switching your preview. This detects changes to the head, not the base branch. Reopen the PR to review a changed head. Previous and next step through up to 100 supported files found on the opened diff page, not necessarily the entire PR.
- Set a width and height, drag the right edge, rotate the viewport or choose **Fit**. Zoom changes display scale, not device capabilities. **Two widths** shows the same file twice. The second view starts in Local only unless the first is using Repository assets with permission still granted.
- Compare revisions side by side, flip between them or adjust the overlay without reloading either page. Only the foreground document accepts input in stacked views. Oversized viewports scroll together when stacked. Inside static documents, scroll each independently or jump to paired headings.
- Use **Linked pages** to follow relative HTML links at the same revision, and **Back** to return. External HTTPS links are listed separately and require an explicit click to open in a new tab. Anchors within a document stay in the preview. Other links are deactivated in the document and may look different from the original.

## Review tools

- **Outline** searches the first 200 eligible headings. In static modes a jump targets matching author IDs first, then equal titles at the same level in order. One-sided headings move only that side. The # button copies a source link for an existing ID. Hidden sections, CSS targeting and sticky headers can affect the result.
- **Document changes** compares the original markup, not pixels or script output. It groups paragraph, list, link, image alt and table row edits by heading. Use the whitespace checkbox to include spacing changes. Select a heading to jump in static panes. **View on GitHub** opens the pinned file, with a line number for uniquely matched simple paragraphs when available. Query values are hidden. The comparison samples up to 500 blocks, 800 characters per block and 32 cells per row; it is not a full source diff.
- Resource lists compare paths (up to 500 per type and 64 origins). **Load repository assets for both** also compares the original bytes at matching paths, including edited CSS and images with unchanged names. Blocked or failed downloads can make results incomplete. **Resources** shows each pane's known loads, limits and failures. Active documents can supply inaccurate reports.
- **Review summary** copies Markdown with measured viewport sizes, rendering modes, failure counts, pinned links and optional notes. It never posts to GitHub. Notes are not saved.
- Use **Preferences** for English or Korean, toolbar theme, default dimensions, zoom, comparison layout, warnings, outline, tab reuse and up to 12 named sizes. Save the form to apply defaults to newly opened previews.
- **Debug logging** is off in release builds and has no Preferences control. Developer builds can enable it at build time to write structured `[GHPreview]` messages to the browser console with fixed event names, allowlisted metadata and a debug revision. It never includes URLs, file paths, repository or user names, tokens, document contents or raw error messages, and is separate from resource warnings.
- Select **Alt K** or press Alt+K to search commands. Use Up/Down and Enter to choose one. From the toolbar use Alt+O for Outline, Alt+R for Resources, Alt+M for Markdown, Alt+B to switch stacked revisions, and Alt+Left/Right for files. Browser shortcuts may take precedence. Shortcuts do not reach the toolbar from inside a document. Escape closes the current menu or inspector.

## Reviewing a site or pull request

- GitHub file discovery uses file headers, pinned links and matching metadata on classic and redesigned diff pages. Rows already seen stay in the list as you scroll. When both revisions are known, **Find files in GitHub diff** asks GitHub for the pinned comparison, up to 8 MiB. This can find added, deleted and renamed pages even when they are not visible. The expanded list lasts until refresh. GitHub may omit files. A missing or ambiguous base does not establish that a file was added. Use **Compare** with an explicit revision when necessary.
- For CSS-only or image-only changes use **Compare a page** on a PR's Files changed page when GitHub provides both revisions. Enter an HTML path such as docs/index.html, even if that file did not change. Both panes start in Local only. To see styling changes, explicitly load repository assets for both sides. This never enables scripts. Cancel keeps both previous views.
- A GitHub URL can use the upstream repository even for code contributed by a fork. The script prompt distinguishes the repository used to view the file from the PR head repository when GitHub supplies a matching identity. Otherwise the origin is unverified. Check the revision yourself. **Disable all scripts** rebuilds executable previews locally. If a script makes the interface unresponsive, refresh the tab. Reopening never restores script approval.
- **Review summary** keeps notes per pinned primary file, but a reviewed mark applies to the exact pair or to the file alone. A new comparison needs review. If the earlier page cannot be retrieved, retry or explicitly **Review this file alone**. Combined Markdown uses live details for the current file and the last edited snapshots for other files. Copying is not saving. Reuse skips tabs with drafts and never replaces a tab for a shared link. While work is unfinished, the extension asks Chrome not to discard the tab automatically. Closing, reloading, manual discard or a crash can still lose drafts.
- Use **Site paths** to serve a parent folder as the site root and optionally strip a deployment prefix. For example, root docs/ and prefix /manual/ map /manual/images/logo.png to docs/images/logo.png. Relative base paths are supported, not external bases. Paths built by running scripts cannot be mapped. Applying settings stops scripts and may reload approved static files. They apply to this repository in the open preview, not to a different repository or a shared link.
- **Linked pages** preserves section fragments and suggests index.html for directory links. **Other files on GitHub** opens non-HTML source files. Use Back, Forward, or the visited-page list to navigate. The menu copies the revision ID or file path. **Clear review data** removes notes, marks, visited-page history, cached assets and site mappings; the current preview stays open.
- **Document health** compares static checks including missing metadata, duplicate IDs, skipped heading levels, unresolved anchors and possibly unlabeled controls. This does not test compliance or crawl links. **CSS breakpoints** finds width queries in available CSS (up to 2 MiB, 80 widths). Relative units are approximate. Select a width or compare the widths immediately below and above it.
- Filter **Resources** by path or unavailable status. Copied diagnostics omit names and URLs. Retry can reuse successful static downloads in memory for the same repository and revision, as can a second viewport and explicit reload. **Reload without cache** fetches them again. Keep the tab open; active scripts never receive this cache.
- **Viewport** reveals height, rotation, zoom and dual widths. Preferences controls whether it starts collapsed. Focus the resize handle and press Left or Right (Shift for larger steps), Home or End. The 1:1 control returns zoom to 100%.
- When styles are off, a base path was ignored, or a page has no apparent static content, follow the relevant hint to inspect settings. Script approval remains explicit. GitHub reads retry once on HTTP 429, 500, 502, 503 or 504 if the requested wait is at most three seconds. Other failures require manual retry.
- For GitHub blob pages, an open matching tab can supply embedded source without network access. Otherwise retrieval tries GitHub's layout and SHA-pinned styled JSON endpoints first, then the normal blob page and `?plain=1` when an internal route is unsupported or the payload is missing. Responses must match the requested repository, path and revision and pass all completeness checks; otherwise the preview keeps the existing error and renders nothing.

## Rendering modes

| Mode | Behavior |
| --- | --- |
| Local only | Default. Inline CSS, SVG fragments and embedded images/fonts; no repository scripts or external asset requests. Retrieving the source itself can contact GitHub. |
| Repository assets | Explicitly loads static files, including accessible private assets, from the same repository and commit. No scripts. Chrome asks for Raw access. |
| Active content | Runs inline and referenced scripts in an isolated frame. Allows HTTPS resources and outbound communication. Only use this for code you trust: scripts can transmit the document. Private static files are not carried into this mode. |

Repository paths starting with / are relative to the configured site root (default: repository root). Relative paths in nested stylesheets resolve from the stylesheet. Linked stylesheets, CSS imports, image sets and fonts have size and recursion limits. In active mode public Raw stylesheet and script responses can receive tab-scoped MIME corrections after separate approval. Declining may leave those resources unavailable. Failed resources are reported where detectable; browsers do not expose every CSS or media failure.

Each pane has its own mode. Active content always requires confirmation; listed origins come from the original markup and do not bound what scripts can contact. A new file or revision starts in Local only. **Reload revision** can reuse Repository assets for that exact file and SHA in this tab; browser refresh clears that choice. Loading uses up to four concurrent downloads per tab, prioritizes stylesheets and prefers WOFF2 when available. Cancel stops pending work and keeps the previous view.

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
