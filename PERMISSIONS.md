# Permissions

- **storage**: Memory-backed session storage associates an open preview with source URLs, revisions, PR repository names, discovered diff files, shared display hints and tab/window identifiers. It records whether the tab has drafts and whether to restore automatic tab discarding, not the draft text. Local storage remembers tab reuse, presentation settings, named sizes and the debug logging setting. Neither stores document contents or script consent.
- **https://github.com/**: Adds preview controls and reads selected GitHub file pages using your existing access. Also retrieves static files in Repository assets mode and, on request, the pull request head or pinned comparison diff.
- **contextMenus**: Adds right-click actions for file links and Gist pages.
- **activeTab**: Lets the toolbar action and assigned shortcut identify the page you invoked them on, including Gists without permanent site access.
- **declarativeNetRequestWithHostAccess**: Corrects the response Content-Type for GitHub Raw stylesheets and scripts only in opted-in active preview tabs. It does not remove nosniff, add credentials or change response bodies. Rules are cleared on mode exit, reload, navigation away, permission removal or tab closure.
- **Optional https://raw.githubusercontent.com/**: Allows retrieval of revision-pinned static assets in Repository assets mode and MIME correction for public Raw stylesheets and scripts in Active content mode.
- **Optional https://gist.github.com/ and https://gist.githubusercontent.com/**: Read a selected Gist and its HTML files after approval.

Chrome may retain optional site permissions until you revoke them. Permission alone does not enable active content. No cookies, identity, unrestricted tabs or all-sites permission is requested.
