# GitHub PR helpers

An Edge (Chromium) extension with two small helpers for GitHub pull requests:

- **Viewed ticks:** shows each file's **Viewed** state as a tickbox in the file tree of a pull request's Files changed
  page.
- **Stack groups:** groups stacked pull requests into collapsible groups in a repository's pull request list.

Both rely on GitHub's own stacks and Viewed state. The extension sends nothing anywhere except GitHub itself, and it
stores only which stack groups you collapsed.

This is an unofficial project, not affiliated with or endorsed by GitHub. It reads undocumented parts of GitHub's pages,
so a GitHub update can break it until the selectors are fixed.

## Viewed ticks

- File rows are ticked when the file is marked Viewed, and their names are greyed out.
- Folder rows are ticked when every file inside is viewed, show a dash when only some are, and are empty when none are.
- Clicking a file's tickbox clicks GitHub's own Viewed button for that file, so the state is still saved by GitHub.
  Folder tickboxes only show state.

Only GitHub's new Files changed layout (`/pull/<n>/changes`) is supported.

## Stack groups

- Each open stack with a pull request in the list gets a header row, titled after the stack's bottom pull request, with
  the stack number, its size, its target branch, and how many of its pull requests are merged.
- Members sit under the header, newest at the top and the bottom of the stack at the bottom.
- A group appears where its newest member would have been in the list.
- On an unfiltered list, open members that are on another page show as faded rows. A filtered list, including views
  such as "Authored by me", shows only the members that match.
- Groups start expanded. Clicking a header collapses it, and collapsed groups are remembered.

Stacks come from the repository's Stacks page, fetched with your existing GitHub sign-in: one request for the list of
open stacks and one per stack, cached for two minutes.

## Install

1. Open `edge://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select this folder.

After editing the files, press **Reload** on the extension's card and refresh the GitHub tab.

## How it works

Viewed ticks (`viewed-ticks.js`):

- Tree rows (`#pr-file-tree [role="treeitem"]`) carry the file or folder path as their `id`.
- Each diff is wrapped in `#diff-<sha256 of the path>`, holding a `button[aria-pressed]` labelled "Viewed" or
  "Not Viewed".
- On a full page load, `script[data-target="react-app.embeddedData"]` lists every file's `markedAsViewed`, which covers
  diffs whose header has not rendered yet. After a soft navigation that data belongs to the previous page, so it is
  only used when it lists every file in the tree.
- Collapsing a folder removes its rows, so folder state is worked out from every path seen on the page.

Stack groups (`stack-groups.js`):

- `/<owner>/<repo>/stacks` and `/<owner>/<repo>/stack/<n>` return JSON when fetched with
  `Accept: application/json`, `X-Requested-With: XMLHttpRequest` and `GitHub-Verified-Fetch: true`. The first lists open
  stacks (`payload.repoStacksListRoute.stacks`); the second lists a stack's pull requests with their `stackPosition`.
- The list is a React-owned `ul[role="list"]`, and each row's `a[data-testid="listitem-title-link"]` holds the pull
  request's number. Rows are never moved: the list becomes a flex column and rows are reordered with CSS `order`, with
  the extension's own header and placeholder rows added alongside.
