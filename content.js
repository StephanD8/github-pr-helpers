'use strict';

// Mirrors each file's GitHub "Viewed" state into the file tree of a pull request's Files changed page (new layout).
// GitHub's own Viewed button stays the source of truth; nothing is stored by the extension.
(() => {
  const VIEWED_LABEL = /^(not )?viewed$/i;
  const OVERRIDE_MS = 4000;
  const BUTTON_WAIT_MS = 4000;

  let prKey = null;
  let seedAttemptSize = -1;
  let frame = 0;

  const knownPaths = new Set();
  const liveStates = new Map();
  const seededStates = new Map();
  const overrides = new Map();
  const buttonCache = new Map();
  const diffIds = new Map();
  const hashing = new Set();

  function schedule() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        refresh();
      });
    }
  }

  // The whole path, so that picking another commit range forgets the previous range's files.
  const loadedPath = location.pathname;

  function currentPrKey() {
    return location.pathname;
  }

  function resetFor(key) {
    prKey = key;
    seedAttemptSize = -1;
    knownPaths.clear();
    liveStates.clear();
    seededStates.clear();
    overrides.clear();
    buttonCache.clear();
  }

  async function sha256(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  }

  // Each diff is wrapped in an element whose id is "diff-" plus the SHA-256 of the file path.
  function diffIdFor(path) {
    const id = diffIds.get(path);
    if (id) {
      return id;
    }
    if (!hashing.has(path)) {
      hashing.add(path);
      sha256(path).then(digest => {
        diffIds.set(path, `diff-${digest}`);
        hashing.delete(path);
        schedule();
      });
    }
    return null;
  }

  function viewedButton(path) {
    const id = diffIdFor(path);
    const wrapper = id && document.getElementById(id);
    if (!wrapper) {
      return null;
    }
    const cached = buttonCache.get(path);
    if (cached && cached.isConnected && wrapper.contains(cached)) {
      return cached;
    }
    for (const button of wrapper.querySelectorAll('button[aria-pressed]')) {
      if (VIEWED_LABEL.test(button.getAttribute('aria-label') || '')) {
        buttonCache.set(path, button);
        return button;
      }
    }
    buttonCache.delete(path);
    return null;
  }

  // A full page load embeds every file's viewed state, which covers diffs whose header has not rendered yet.
  // A soft navigation can leave another page's data behind, so it is only used when it lists every file in the tree.
  function seedFromEmbeddedData() {
    if (prKey !== loadedPath || seededStates.size || knownPaths.size === seedAttemptSize) {
      return;
    }
    seedAttemptSize = knownPaths.size;
    for (const script of document.querySelectorAll('script[data-target="react-app.embeddedData"]')) {
      let summaries;
      try {
        summaries = JSON.parse(script.textContent)?.payload?.pullRequestsChangesRoute?.diffSummaries;
      } catch {
        continue;
      }
      if (!Array.isArray(summaries)) {
        continue;
      }
      const summaryPaths = new Set(summaries.map(summary => summary.path));
      if ([...knownPaths].some(path => !summaryPaths.has(path))) {
        return;
      }
      for (const summary of summaries) {
        knownPaths.add(summary.path);
        seededStates.set(summary.path, summary.markedAsViewed === true);
        if (summary.pathDigest) {
          diffIds.set(summary.path, `diff-${summary.pathDigest}`);
        }
      }
      return;
    }
  }

  function stateOf(path) {
    const override = overrides.get(path);
    const overrideLive = override && Date.now() <= override.until;
    const button = viewedButton(path);
    if (button) {
      const pressed = button.getAttribute('aria-pressed') === 'true';
      liveStates.set(path, pressed);
      if (override && (override.value === pressed || !overrideLive)) {
        overrides.delete(path);
      } else if (overrideLive) {
        return override.value;
      }
      return pressed;
    }
    if (overrideLive) {
      return override.value;
    }
    if (liveStates.has(path)) {
      return liveStates.get(path);
    }
    return seededStates.get(path);
  }

  function refresh() {
    const tree = document.querySelector('#pr-file-tree [role="tree"]');
    if (!tree) {
      return;
    }
    const key = currentPrKey();
    if (key !== prKey) {
      resetFor(key);
    }

    const fileRows = tree.querySelectorAll('[role="treeitem"]:not([aria-expanded])');
    for (const row of fileRows) {
      if (row.id) {
        knownPaths.add(row.id);
      }
    }
    seedFromEmbeddedData();

    const states = new Map();
    for (const path of knownPaths) {
      states.set(path, stateOf(path));
    }

    for (const row of fileRows) {
      renderRow(row, 'file', states.get(row.id) === true, false);
    }

    // Collapsed folders drop their rows, so folder state comes from every path seen, not the rows on screen.
    for (const row of tree.querySelectorAll('[role="treeitem"][aria-expanded]')) {
      const prefix = `${row.id}/`;
      let total = 0;
      let viewed = 0;
      for (const [path, state] of states) {
        if (path.startsWith(prefix)) {
          total++;
          if (state === true) {
            viewed++;
          }
        }
      }
      renderRow(row, 'dir', total > 0 && viewed === total, viewed > 0 && viewed < total);
    }
  }

  function renderRow(row, kind, checked, mixed) {
    const content = row.querySelector(':scope > .PRIVATE_TreeView-item-container .PRIVATE_TreeView-item-content');
    if (!content) {
      return;
    }
    let box = content.querySelector(':scope > input.ghvt-box');
    if (!box) {
      box = createBox(kind);
      content.prepend(box);
    }
    if (box.checked !== checked) {
      box.checked = checked;
    }
    if (box.indeterminate !== mixed) {
      box.indeterminate = mixed;
    }
    const flag = checked ? 'true' : 'false';
    if (row.dataset.ghvtViewed !== flag) {
      row.dataset.ghvtViewed = flag;
    }
  }

  function createBox(kind) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'ghvt-box';
    box.tabIndex = -1;
    box.dataset.ghvtKind = kind;
    box.title = kind === 'file' ? 'Mark as viewed' : 'Files in this folder viewed';
    box.setAttribute('aria-label', box.title);

    // Keep the tree from selecting, expanding or collapsing the row underneath.
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick']) {
      box.addEventListener(type, event => event.stopPropagation());
    }
    // Leave focus where it was, so the tree's arrow keys and GitHub's shortcuts keep working after a click.
    box.addEventListener('mousedown', event => event.preventDefault());
    box.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (kind === 'file') {
        toggleFile(box.closest('[role="treeitem"]'));
      }
      schedule();
    });
    return box;
  }

  async function toggleFile(row) {
    const path = row && row.id;
    if (!path) {
      return;
    }
    const target = stateOf(path) !== true;
    let button = viewedButton(path);
    if (!button) {
      // Jumping to the diff makes GitHub render its header, and with it the Viewed button.
      const link = row.querySelector('a');
      (link || row).click();
      button = await waitForButton(path);
      if (!button) {
        return;
      }
    }
    if ((button.getAttribute('aria-pressed') === 'true') !== target) {
      overrides.set(path, { value: target, until: Date.now() + OVERRIDE_MS });
      setTimeout(schedule, OVERRIDE_MS + 50);
      button.click();
    }
    schedule();
  }

  async function waitForButton(path) {
    const deadline = Date.now() + BUTTON_WAIT_MS;
    while (Date.now() < deadline) {
      const button = viewedButton(path);
      if (button) {
        return button;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return null;
  }

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-pressed', 'aria-expanded'],
  });
  schedule();
})();
