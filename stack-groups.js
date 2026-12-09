'use strict';

// Groups a repository's stacked pull requests into collapsible groups in its pull request list.
// Stack membership comes from GitHub's own stack pages. Rows are only reordered with CSS `order`, never moved, so React
// keeps ownership of the list.
(() => {
  const JSON_HEADERS = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'GitHub-Verified-Fetch': 'true' };
  const CACHE_MS = 120000;
  const MAX_STACK_PAGES = 5;
  const FETCH_CONCURRENCY = 4;
  const DEFAULT_QUERY_TOKEN = /^(is:pr|is:open|state:open|sort:\S+)$/i;
  const STORAGE_KEY = 'collapsedStacks';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const cache = new Map();
  const collapsed = new Set();
  let frame = 0;

  function schedule() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        apply();
      });
    }
  }

  // Matches a repository's pull request list, including sidebar views such as "Authored by me" at /pulls/<login>.
  const LIST_PATH = /^\/([^/]+)\/([^/]+)\/pulls(\/[^?#]+)?\/?$/;

  function currentRepo() {
    const match = location.pathname.match(LIST_PATH);
    return match ? `${match[1]}/${match[2]}` : null;
  }

  // Anything beyond the default open-PR query is a filter, and a filtered list shows only the members that match.
  function isFiltered() {
    if (location.pathname.match(LIST_PATH)?.[3]) {
      return true;
    }
    const query = new URLSearchParams(location.search).get('q');
    if (query === null) {
      return false;
    }
    return query.trim().split(/\s+/).filter(Boolean).some(token => !DEFAULT_QUERY_TOKEN.test(token));
  }

  async function getJson(url) {
    const response = await fetch(url, { headers: JSON_HEADERS, credentials: 'same-origin' });
    if (!response.ok) {
      throw new Error(`${response.status} for ${url}`);
    }
    return response.json();
  }

  async function inBatches(items, size, work) {
    for (let start = 0; start < items.length; start += size) {
      await Promise.all(items.slice(start, start + size).map(work));
    }
  }

  async function loadStacks(repo) {
    const stacks = [];
    for (let page = 1; page <= MAX_STACK_PAGES; page++) {
      const url = page === 1 ? `/${repo}/stacks` : `/${repo}/stacks?page=${page}`;
      const route = (await getJson(url)).payload?.repoStacksListRoute;
      if (!route || !Array.isArray(route.stacks)) {
        break;
      }
      stacks.push(...route.stacks.filter(stack => stack.open));
      if (!route.totalPages || page >= route.totalPages) {
        break;
      }
    }

    const byPullRequest = new Map();
    await inBatches(stacks, FETCH_CONCURRENCY, async stack => {
      try {
        const payload = (await getJson(stack.url)).payload || {};
        const detail = payload.repoStackDetailRoute || Object.values(payload)[0];
        const members = (detail?.pullRequests || [])
          .map(pr => ({
            number: Number(pr.number),
            title: pr.title || `#${pr.number}`,
            position: pr.stackPosition,
            open: /OPEN$/.test(pr.state || ''),
            url: pr.permalink || `/${repo}/pull/${pr.number}`,
          }))
          .sort((a, b) => b.position - a.position);
        if (!members.length) {
          return;
        }
        const bottom = members[members.length - 1];
        const group = {
          key: `${repo}#${stack.number}`,
          number: stack.number,
          url: stack.url,
          base: stack.baseRefName,
          size: stack.size || members.length,
          merged: (stack.size || members.length) - (stack.unmergedCount ?? members.length),
          title: bottom.position === 1 ? bottom.title : `Stack #${stack.number}`,
          members,
        };
        for (const member of members) {
          byPullRequest.set(member.number, group);
        }
      } catch (error) {
        console.debug('[GitHub PR viewed ticks] Skipped a stack that failed to load', stack.url, error);
      }
    });
    return byPullRequest;
  }

  // Returns the stack map for the repository, or null while it is still loading.
  // A stale map is only refreshed after a navigation, so a list left open does not keep refetching.
  function stacksFor(repo) {
    const entry = cache.get(repo);
    if (entry && (entry.loading || Date.now() - entry.at < CACHE_MS || entry.href === location.href)) {
      return entry.data;
    }
    const next = { at: Date.now(), href: location.href, loading: true, data: entry ? entry.data : null };
    cache.set(repo, next);
    loadStacks(repo)
      .then(data => {
        next.data = data;
      })
      .catch(error => {
        console.debug('[GitHub PR viewed ticks] Could not load stacks', error);
        next.data = next.data || new Map();
      })
      .finally(() => {
        next.loading = false;
        next.at = Date.now();
        schedule();
      });
    return next.data;
  }

  function pullRequestNumber(row, repo) {
    const href = row.querySelector('a[data-testid="listitem-title-link"]')?.getAttribute('href') || '';
    const match = href.match(/\/([^/]+\/[^/]+)\/pull\/(\d+)/);
    return match && match[1].toLowerCase() === repo.toLowerCase() ? Number(match[2]) : null;
  }

  function setRow(row, order, member, hidden) {
    const value = String(order);
    if (row.style.order !== value) {
      row.style.order = value;
    }
    toggleFlag(row, 'ghphMember', member);
    toggleFlag(row, 'ghphHidden', hidden);
  }

  function clearRow(row) {
    if (row.style.order) {
      row.style.order = '';
    }
    toggleFlag(row, 'ghphMember', false);
    toggleFlag(row, 'ghphHidden', false);
  }

  function toggleFlag(element, name, on) {
    if (on && !(name in element.dataset)) {
      element.dataset[name] = '';
    } else if (!on && name in element.dataset) {
      delete element.dataset[name];
    }
  }

  function apply() {
    const repo = currentRepo();
    if (!repo) {
      return;
    }
    const firstLink = document.querySelector('ul[role="list"] > li a[data-testid="listitem-title-link"]');
    if (!firstLink) {
      return;
    }
    const list = firstLink.closest('ul');
    const rows = [...list.children].filter(child => child.tagName === 'LI' && !child.dataset.ghphOwn);
    // Repositories without stacks, and pages with no stacked rows, never fetch anything.
    const hasStackedRow = !!list.querySelector(':scope > li button[aria-label^="Pull request stack"]');
    const stacks = hasStackedRow ? stacksFor(repo) : new Map();
    if (!stacks) {
      return;
    }

    const groups = new Map();
    rows.forEach((row, index) => {
      const number = pullRequestNumber(row, repo);
      const group = number && stacks.get(number);
      if (!group) {
        return;
      }
      if (!groups.has(group.key)) {
        groups.set(group.key, { group, anchor: index, rows: new Map() });
      }
      groups.get(group.key).rows.set(number, row);
    });

    const own = new Map([...list.querySelectorAll(':scope > [data-ghph-own]')].map(el => [el.dataset.ghphOwn, el]));
    if (!groups.size) {
      own.forEach(el => el.remove());
      rows.forEach(clearRow);
      delete list.dataset.ghphStacks;
      return;
    }
    if (!('ghphStacks' in list.dataset)) {
      list.dataset.ghphStacks = '';
    }

    const grouped = new Set();
    const used = new Set();
    const filtered = isFiltered();
    const stackIcon = list.querySelector('button[aria-label^="Pull request stack"] svg');

    for (const { group, anchor, rows: groupRows } of groups.values()) {
      const base = anchor * 100;
      const isCollapsed = collapsed.has(group.key);

      const headerKey = `header:${group.key}`;
      const header = own.get(headerKey) || createHeader(group);
      renderHeader(header, group, isCollapsed, stackIcon);
      placeOwn(list, header, headerKey, base, false, used);

      group.members.forEach((member, index) => {
        const order = base + 1 + index;
        const row = groupRows.get(member.number);
        if (row) {
          setRow(row, order, true, isCollapsed);
          grouped.add(row);
        } else if (!filtered && member.open) {
          const placeholderKey = `placeholder:${group.key}:${member.number}`;
          const placeholder = own.get(placeholderKey) || createPlaceholder(member, group);
          placeOwn(list, placeholder, placeholderKey, order, isCollapsed, used);
        }
      });
    }

    rows.forEach((row, index) => {
      if (!grouped.has(row)) {
        setRow(row, index * 100, false, false);
      }
    });
    own.forEach((el, key) => {
      if (!used.has(key)) {
        el.remove();
      }
    });
  }

  function placeOwn(list, element, key, order, hidden, used) {
    used.add(key);
    if (element.dataset.ghphOwn !== key) {
      element.dataset.ghphOwn = key;
    }
    if (element.parentElement !== list) {
      list.append(element);
    }
    const value = String(order);
    if (element.style.order !== value) {
      element.style.order = value;
    }
    toggleFlag(element, 'ghphHidden', hidden);
  }

  function createHeader(group) {
    const header = document.createElement('li');
    header.className = 'ghph-stack-header';
    header.addEventListener('click', event => {
      if (!event.target.closest('a')) {
        toggleCollapsed(group.key);
      }
    });
    return header;
  }

  function renderHeader(header, group, isCollapsed, stackIcon) {
    const signature = JSON.stringify([group.title, group.size, group.merged, group.base, isCollapsed, !!stackIcon]);
    if (header.dataset.ghphSignature === signature) {
      return;
    }
    header.dataset.ghphSignature = signature;
    toggleFlag(header, 'ghphCollapsed', isCollapsed);
    header.replaceChildren();

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'ghph-toggle';
    toggle.setAttribute('aria-expanded', String(!isCollapsed));
    toggle.setAttribute('aria-label', isCollapsed ? 'Expand stack' : 'Collapse stack');
    toggle.append(chevron());
    header.append(toggle);

    if (stackIcon) {
      const icon = document.createElement('span');
      icon.className = 'ghph-stack-icon';
      icon.append(stackIcon.cloneNode(true));
      header.append(icon);
    }

    const title = document.createElement('span');
    title.className = 'ghph-title';
    const link = document.createElement('a');
    link.href = group.url;
    link.textContent = group.title;
    const meta = document.createElement('span');
    meta.className = 'ghph-meta';
    meta.textContent = ` · Stack #${group.number} · ${group.size} pull requests into ${group.base}`;
    title.append(link, meta);
    header.append(title);

    const progress = document.createElement('span');
    progress.className = 'ghph-progress';
    const bar = document.createElement('span');
    bar.className = 'ghph-bar';
    for (let i = 0; i < Math.min(group.size, 10); i++) {
      const segment = document.createElement('span');
      if (i < group.merged) {
        segment.className = 'ghph-done';
      }
      bar.append(segment);
    }
    progress.append(bar, `${group.merged} / ${group.size} merged`);
    header.append(progress);
  }

  function createPlaceholder(member, group) {
    const placeholder = document.createElement('li');
    placeholder.className = 'ghph-placeholder';
    placeholder.dataset.ghphMember = '';
    const link = document.createElement('a');
    link.href = member.url;
    link.textContent = member.title;
    const meta = document.createElement('span');
    meta.className = 'ghph-meta';
    meta.textContent = `#${member.number} · ${member.position}/${group.size} · not on this page`;
    placeholder.append(link, meta);
    return placeholder;
  }

  function chevron() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M4 6l4 4 4-4');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  }

  function toggleCollapsed(key) {
    if (collapsed.has(key)) {
      collapsed.delete(key);
    } else {
      collapsed.add(key);
    }
    saveCollapsed();
    schedule();
  }

  // Stacks start expanded; only the ones collapsed by hand are remembered.
  function loadCollapsed() {
    if (!globalThis.chrome?.storage?.local) {
      return;
    }
    chrome.storage.local.get(STORAGE_KEY, items => {
      for (const key of items?.[STORAGE_KEY] || []) {
        collapsed.add(key);
      }
      schedule();
    });
  }

  function saveCollapsed() {
    if (globalThis.chrome?.storage?.local) {
      chrome.storage.local.set({ [STORAGE_KEY]: [...collapsed] });
    }
  }

  loadCollapsed();
  new MutationObserver(() => {
    if (currentRepo()) {
      schedule();
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  schedule();
})();
