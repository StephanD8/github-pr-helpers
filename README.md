# GitHub PR viewed ticks

An Edge (Chromium) extension that shows each file's **Viewed** state as a tickbox in the file tree of a GitHub pull
request's Files changed page.

- File rows are ticked when the file is marked Viewed, and their names are greyed out.
- Folder rows are ticked when every file inside is viewed, show a dash when only some are, and are empty when none are.
- Clicking a file's tickbox clicks GitHub's own Viewed button for that file, so the state is still saved by GitHub.
  Folder tickboxes only show state.

The extension stores nothing and needs no permissions beyond running on `github.com`.

Only GitHub's new Files changed layout (`/pull/<n>/changes`) is supported.

## Install

1. Open `edge://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select this folder.

After editing the files, press **Reload** on the extension's card and refresh the GitHub tab.

## How it works

- Tree rows (`#pr-file-tree [role="treeitem"]`) carry the file or folder path as their `id`.
- Each diff is wrapped in `#diff-<sha256 of the path>`, holding a `button[aria-pressed]` labelled "Viewed" or
  "Not Viewed".
- On a full page load, `script[data-target="react-app.embeddedData"]` lists every file's `markedAsViewed`, which covers
  diffs whose header has not rendered yet. After a soft navigation that data belongs to the previous page, so it is
  only used when it lists every file in the tree.
- Collapsing a folder removes its rows, so folder state is worked out from every path seen on the page.
