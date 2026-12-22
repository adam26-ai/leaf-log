import { expect, type FileChooser, type Locator, type Page, type TestInfo } from "@playwright/test";

/** Shared logbook entry point, independent of the standard card's contents. */
export async function openAdvancedLogbook(page: Page) {
  await page.getByRole("link", { name: "Edit logbook", exact: true }).click();
  await expect(page.getByRole("main", { name: "Advanced logbook editor" })).toBeVisible();
  return page.getByRole("main", { name: "Advanced logbook editor" });
}

/** Measure real React commits and two animation frames, without network latency. */
export async function measureLogbookSelection(editor: Locator, count = 5) {
  return editor.getByRole("list", { name: "Scrollable flights" }).evaluate(async (list, count) => {
    const values: number[] = [];
    const boxes = list.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    for (let i = 0; i < count; i++) {
      const started = performance.now();
      boxes[i].click();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      values.push(performance.now() - started);
    }
    return values;
  }, count);
}

/** Exercise the accessible keyboard path independently of continuous camera
 * animation; no idle-frame requirement or coordinate-based activation. */
export async function chooseReplayMapOption(page: Page, control: RegExp, choice: string) {
  await page.getByRole("button", { name: control }).focus();
  const option = page.getByRole("button", { name: choice, exact: true });
  await expect(option).toBeVisible();
  await option.press("Enter");
}

/** Read the post-interaction render state in one browser round trip. Separate
 * calls each contend with an animating software GPU and repeat trace snapshots. */
export async function expectReplayRendered(map: Locator) {
  const state = await map.evaluate(async element => {
    const visible = (node: Element | null) => {
      if (!node) return false;
      const bounds = node.getBoundingClientRect();
      const visibility = getComputedStyle(node).visibility;
      return bounds.width > 0 && bounds.height > 0 && visibility !== "hidden" && visibility !== "collapse";
    };
    // Like waitForMapReady, this wait is bounded by the unchanged test deadline.
    // Observe one completed frame coherently; a shader error fails immediately.
    for (;;) {
      if (!element.isConnected) throw new Error("Replay map detached while awaiting its frame");
      const shaderError = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')]
        .find(heading => /Compilation error in .*shader/i.test(heading.textContent ?? "") && visible(heading));
      const snapshot = {
        ready: element.getAttribute("data-render-ready"),
        renderer: element.getAttribute("data-track-renderer"),
        canvas: visible(element.querySelector("canvas")),
        shaderError: shaderError?.textContent ?? null,
      };
      if (snapshot.ready === "true" || snapshot.shaderError) return snapshot;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  });
  expect(state, "Replay has a completed frame, a visible canvas and a valid track renderer without shader errors").toEqual({
    ready: "true",
    renderer: expect.stringMatching(/production|line-fallback(?:-depth)?/),
    canvas: true,
    shaderError: null,
  });
}

/** One scroll area, matching legend tracks and visible sorting state at every size. */
export async function expectAdvancedLogbookFits(page: Page) {
  const combined = page.locator('[data-editor-scroll-contents]');
  const singleArea = await combined.evaluate(element => getComputedStyle(element).display !== 'contents');
  const bounds = await (singleArea ? combined : page.getByRole("list", { name: "Scrollable flights" })).boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.height).toBeGreaterThan(40);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expect(page.getByRole("button", { name: "Review changes", exact: true })).toBeInViewport();
  expect(await page.locator('[data-editor-footer]').evaluate(footer=>{
    const button=footer.querySelector(':scope > button')!.getBoundingClientRect(), bounds=footer.getBoundingClientRect(), status=footer.firstElementChild!.getBoundingClientRect();
    return Math.abs(button.right-bounds.right)<1 && Math.abs(button.bottom-bounds.bottom)<1 && status.right<button.left;
  })).toBe(true);
  expect(await page.locator('[data-editor-navigation]').evaluate(nav=>{
    const filtersWrapped=getComputedStyle(document.querySelector('[data-filter-bottom]')!).display==='flex';
    return (getComputedStyle(nav).display==='none')===filtersWrapped;
  })).toBe(true);
  if (singleArea) await page.getByRole("list", { name:"Scrollable flights" }).getByRole('listitem').first().scrollIntoViewIfNeeded();
  await expect(page.getByRole("group", { name: "Edit selected flight fields", exact: true })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Edit selected Date", exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(page.locator('[data-current-sort]')).toBeVisible();
  expect(await page.locator('[data-filter-summary]').evaluate(summary=>{
    const filters=summary.closest('[aria-label="Advanced logbook filters and sorting"]')!, bounds=summary.getBoundingClientRect(), filterBounds=filters.getBoundingClientRect();
    const bottom=summary.parentElement!, tail=bottom.querySelector('[data-trailing-filters]')!.getBoundingClientRect();
    const sharedRow=getComputedStyle(bottom).display==='flex';
    const choices=Array.from(filters.querySelectorAll('[data-filter-key]')).filter(filter=>!sharedRow||!filter.closest('[data-trailing-filters]')).map(filter=>filter.getBoundingClientRect());
    return Math.abs(bounds.left-filterBounds.left)<1 && bounds.bottom<=filterBounds.bottom && choices.every(choice=>choice.bottom<=bounds.top)
      && (!sharedRow || bounds.right<tail.left && Math.min(bounds.bottom,tail.bottom)>Math.max(bounds.top,tail.top));
  })).toBe(true);
  expect(await page.locator('[data-flight-id] [data-editor-column="date"] > div:first-child').evaluateAll(dates => dates.every(date => /\b\d{4}\b/.test(date.textContent || '')))).toBe(true);
  await expect.poll(() => page.locator('[aria-label="Advanced logbook filters and sorting"]').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await page.getByRole('group', {name:'Edit selected flight fields',exact:true}).evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  expect(await page.locator('[data-editor-scroll-contents], [aria-label="Scrollable flights"]').evaluateAll(elements=>elements.filter(element=>['auto','scroll'].includes(getComputedStyle(element).overflowY)&&element.scrollHeight>element.clientHeight+1).length)).toBe(1);
  // Fixed badge slots and shared tracks must align even when labels, landing
  // sites and wing names differ. Compact cards may stack, but never overlap.
  // The two-row badge stage must reserve both top slots even without awards.
  await expect.poll(() => page.locator('main [data-editor-column="date"]').evaluateAll(dates => {
    const cards = dates.map(date => date.parentElement!).filter(card => card.getBoundingClientRect().width > 0);
    const issues: string[] = [];
    const positions = new Map<string, number>();
    for (const card of cards) {
      const columns = Array.from(card.querySelectorAll<HTMLElement>('[data-editor-column]'));
      const bounds = card.getBoundingClientRect();
      if (card.scrollWidth > card.clientWidth + 1) issues.push('Card overflows horizontally');
      const badge = (name: string) => card.querySelector(`[data-editor-column="${name}"]`)!.getBoundingClientRect();
      if (Math.abs(badge('friends').top - badge('trophies').top) > 1) issues.push('Friends and trophies are not on the same row');
      if (['notes', 'upload'].some(name => Math.abs(badge(name).top + badge(name).height / 2 - badge('visibility').top - badge('visibility').height / 2) > 1)) issues.push('Visibility, notes and upload are not on the same row');
      for (const column of columns) {
        const name = column.dataset.editorColumn!, box = column.getBoundingClientRect();
        if (box.left < bounds.left || box.right > bounds.right + 1) issues.push(`${name} is outside the card`);
        if (positions.has(name) && Math.abs(positions.get(name)! - box.left) > 1) issues.push(`${name} is misaligned`);
        positions.set(name, box.left);
        for (const other of columns) {
          if (column === other) continue;
          const adjacent = other.getBoundingClientRect();
          if (Math.min(box.right, adjacent.right) - Math.max(box.left, adjacent.left) > 1
            && Math.min(box.bottom, adjacent.bottom) - Math.max(box.top, adjacent.top) > 1) {
            issues.push(`${name} overlaps ${other.dataset.editorColumn}`);
          }
        }
      }
    }
    const legend = document.querySelector('[data-editor-legend]')!;
    if (cards.some(card=>getComputedStyle(card).gridTemplateAreas!==getComputedStyle(legend).gridTemplateAreas)) issues.push('Legend uses a different layout');
    return [...new Set(issues)];
  })).toEqual([]);
}

/** Standard logbook metrics stay readable through the stacked/site-first layouts. */
export async function expectLogbookCardsFit(page: Page) {
  await expect.poll(() => page.locator('[data-logbook-card]').evaluateAll(cards => cards.flatMap(card => {
    const issues: string[]=[];
    const bounds = card.getBoundingClientRect();
    const columns = Array.from(card.querySelectorAll<HTMLElement>('[data-logbook-column]')).filter(column => getComputedStyle(column).display !== 'none');
    if (card.scrollWidth > card.clientWidth + 1 || bounds.right > innerWidth + 1) issues.push(`Card overflows: ${card.scrollWidth}/${card.clientWidth}`);
    const metrics=card.querySelector('[data-logbook-column="metrics"]')!;
    if (metrics.scrollWidth>metrics.clientWidth+1) issues.push(`Metrics overflow: ${metrics.scrollWidth}/${metrics.clientWidth}`);
    columns.forEach((column, i) => {
      const box = column.getBoundingClientRect();
      if (box.left < bounds.left || box.right > bounds.right + 1) issues.push(`${column.dataset.logbookColumn} outside card`);
      columns.slice(i + 1).forEach(other => {
        const next = other.getBoundingClientRect();
        if (Math.min(box.right, next.right) - Math.max(box.left, next.left) > 1 && Math.min(box.bottom, next.bottom) - Math.max(box.top, next.top) > 1) issues.push(`${column.dataset.logbookColumn} overlaps ${other.dataset.logbookColumn}`);
      });
    });
    return issues;
  }))).toEqual([]);
}

/** Profile actions stay beside the pilot; filter arrows yield before buttons wrap. */
export async function expectLogbookOverviewFits(page: Page) {
  await expect.poll(() => page.locator('[data-logbook-flights]').evaluate(list => {
    const bounds=list.getBoundingClientRect();
    return list.clientHeight>40 && bounds.bottom<=innerHeight+1 && document.documentElement.scrollHeight<=innerHeight+1
      && document.documentElement.scrollWidth<=innerWidth+1 && getComputedStyle(list).overflowY==='auto';
  })).toBe(true);
  await expect.poll(() => page.locator('[data-logbook-profile]').evaluate(profile => {
    const bounds=profile.getBoundingClientRect(), actions=profile.querySelector('[data-logbook-actions]')!, identity=profile.querySelector('[data-logbook-identity]')!.getBoundingClientRect();
    const edit=actions.querySelector('a[href="/logbook/edit"]')!.getBoundingClientRect(), add=actions.querySelector('a[href="/upload"]')!.getBoundingClientRect();
    const actionBounds=actions.getBoundingClientRect(), stacked=profile.getAttribute('data-action-layout')==='stacked';
    return actionBounds.right<=bounds.right+1 && actionBounds.left>=identity.right && Math.min(identity.bottom,actionBounds.bottom)>Math.max(identity.top,actionBounds.top)
      && (stacked ? add.bottom<=edit.top : Math.abs(add.top-edit.top)<1);
  })).toBe(true);
  await expect.poll(() => page.locator('[data-logbook-overview]').evaluate(overview => {
    const filters=overview.querySelector('[aria-label="Logbook filters"]')!, arrows=Array.from(filters.querySelectorAll('[data-filter-chevron]'));
    const buttons=Array.from(filters.children).map(child=>child.matches('button')?child:child.querySelector('button')!);
    const wraps=buttons.some(button=>button.getBoundingClientRect().top>buttons[0].getBoundingClientRect().top+1);
    const stats=overview.querySelector('[data-logbook-stats]')!.getBoundingClientRect(), controls=overview.querySelector('[data-logbook-controls]')!.getBoundingClientRect();
    return (!wraps||arrows.every(arrow=>getComputedStyle(arrow).visibility==='hidden')) && overview.scrollWidth<=overview.clientWidth+1
      && (overview.getAttribute('data-stacked')!=='true'||controls.top-stats.bottom<=8);
  })).toBe(true);
  return page.locator('[data-logbook-profile]').evaluate(profile=>({actionLayout:profile.getAttribute('data-action-layout'),compactFilters:document.querySelector('[aria-label="Logbook filters"]')!.getAttribute('data-compact')==='true',filterRows:new Set(Array.from(document.querySelector('[aria-label="Logbook filters"]')!.children).map(child=>Math.round(child.getBoundingClientRect().top))).size}));
}

/** Exercise the XC cell's full hit area, including space outside its distance value. */
export async function cycleReplayXcMetric(page: Page, target: "icon" | "label" | "padding" | "value") {
  const metric = page.getByRole("button", { name: /^Cycle XC routes:/ });
  if (target === "padding") {
    await metric.click({ position: { x: 2, y: 2 } });
  } else {
    const cell = metric.locator("..");
    const content = target === "icon" ? cell.locator(":scope > span > svg")
      : target === "label" ? cell.locator(":scope > div > span")
      : cell.locator(":scope > div > div > span").first();
    const buttonBox = (await metric.boundingBox())!;
    const contentBox = (await content.boundingBox())!;
    await metric.click({ position: {
      x: contentBox.x + contentBox.width / 2 - buttonBox.x,
      y: contentBox.y + contentBox.height / 2 - buttonBox.y,
    } });
  }
  return metric;
}

/** Exercise actual GPU loss/restoration without replacing the renderer. */
export async function setMapContextLost(map: Locator, lost: boolean) {
  // Both callers already wait for map readiness. Evaluate the unique map in
  // one browser call instead of acquiring an element handle during GPU work.
  await map.evaluateAll(async (elements, lose) => {
    if (elements.length !== 1) throw new Error("Expected exactly one ready map");
    const element = elements[0];
    const canvas = element.querySelector("canvas") as HTMLCanvasElement & { testContextExtension?: WEBGL_lose_context };
    if (!canvas) throw new Error("Map canvas missing");
    const extension = canvas.testContextExtension ?? canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context");
    if (!extension) throw new Error("WEBGL_lose_context is required for the context recovery regression");
    canvas.testContextExtension = extension;
    const event = new Promise<void>(resolve => canvas.addEventListener(lose ? "webglcontextlost" : "webglcontextrestored", () => resolve(), { once: true }));
    if (lose) extension.loseContext();
    else extension.restoreContext();
    await event;
  }, lost);
  if (lost) {
    // Real pointer events must remain safe with no style/projection. Crossing
    // the canvas explicitly covers mouseout regardless of the prior cursor.
    const canvas = await map.locator("canvas").boundingBox();
    if (!canvas) throw new Error("Map canvas must remain visible during context loss");
    await map.page().mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await map.page().mouse.move(canvas.x + canvas.width / 2, canvas.y - 1);
  }
}

/** Assert camera mode and selected pilot in one browser-side locator check. */
export async function expectReplayFollowSelection(page: Page, pilotName: string) {
  const followingReplay = page.locator("body").filter({
    has: page.getByRole("button", { name: /^Camera: Follow/ }),
  });
  await expect(followingReplay.getByRole("button", { name: `Follow ${pilotName}`, exact: true }))
    .toHaveAttribute("aria-pressed", "true");
}

/** Focus the actual map canvas before exercising its keyboard navigation. */
export async function focusReplayCamera(map: Locator) {
  const canvas = map.locator("canvas.maplibregl-canvas");
  await expect(canvas).toBeVisible();
  await canvas.focus();
  await expect(canvas).toBeFocused();
}

/** Compare the actual rendered shading across owner and friend flight cards. */
export async function readFlightCardShading(card: Locator) {
  await expect(card).toBeVisible();
  return card.evaluate(element => getComputedStyle(element).backgroundImage);
}

/** Photo controls stay at the viewport edges, independent of image dimensions. */
export async function expectPhotoViewerControls(page: Page) {
  const viewport = page.viewportSize()!;
  const previous = page.getByRole("button", { name: "Previous", exact: true });
  const next = page.getByRole("button", { name: "Next", exact: true });
  const close = page.getByRole("button", { name: "Close", exact: true });
  for (const button of [previous, next, close]) {
    await expect(button).toBeVisible();
    await expect(button).toHaveCSS("width", "56px");
    await expect(button).toHaveCSS("height", "56px");
    expect(await button.evaluate(element => parseFloat(getComputedStyle(element).borderTopLeftRadius)))
      .toBeGreaterThanOrEqual(28);
  }
  const left = (await previous.boundingBox())!;
  const right = (await next.boundingBox())!;
  const corner = (await close.boundingBox())!;
  expect(left.x).toBeCloseTo(16, 0);
  expect(right.x + right.width).toBeCloseTo(viewport.width - 16, 0);
  expect(left.y + left.height / 2).toBeCloseTo(viewport.height / 2, 0);
  expect(right.y + right.height / 2).toBeCloseTo(viewport.height / 2, 0);
  expect(corner.x + corner.width).toBeCloseTo(viewport.width - 16, 0);
  expect(corner.y).toBeCloseTo(16, 0);
}

/** A held mouse crossing between the map and profile keeps its original owner. */
export async function expectReplayDragOwnership(page: Page, origin: "map" | "profile") {
  const map = page.locator(".flight-replay-map");
  await waitForMapReady(map);
  // The fixture seeds the saved preference before navigation, avoiding camera
  // menu setup and Follow-camera terrain loading during the drag assertions.
  await expect(page.getByRole("button", { name: /^Camera: Fixed/ })).toBeVisible();
  const profile = page.getByTestId("flight-profile");
  const timeline = page.getByRole("slider", { name: "Flight playback time" });
  // Scroll directly: Playwright's stability wait can contend with software WebGL
  // rendering even though the chart's final position is already usable.
  await profile.evaluate(element => element.scrollIntoView({ block: "end", behavior: "instant" }));
  await timeline.focus();
  await timeline.press("Home");
  await expect(timeline).toHaveAttribute("aria-valuenow", "0");
  const chart = (await profile.boundingBox())!;
  const canvas = (await map.locator("canvas").first().boundingBox())!;
  const mapY = Math.max(canvas.y, 80) + 30;
  const left = chart.x + chart.width * 0.35;
  const right = chart.x + chart.width * 0.75;
  const chartY = chart.y + chart.height / 2;

  if (origin === "map") {
    await page.mouse.move(left, mapY);
    await page.mouse.down();
    try {
      // Real pointer events on each side of the boundary are sufficient; eight
      // intermediate rendered frames needlessly exhaust the CI test budget.
      await page.mouse.move(right, chartY);
      await expect(timeline).toHaveAttribute("aria-valuenow", "0");
    } finally {
      await page.mouse.up();
    }
    return;
  }

  await page.mouse.move(left, chartY);
  await page.mouse.down();
  try {
    // Let Playwright assert in the browser: a slow attribute read can outlive
    // expect.poll's deadline even when the pointer has already scrubbed.
    await expect(timeline).toHaveAttribute("aria-valuenow", /^[1-9]\d*$/);
    const start = Number(await timeline.getAttribute("aria-valuenow"));
    await page.mouse.move(right, mapY);
    await expect(timeline).not.toHaveAttribute("aria-valuenow", String(start));
    expect(Number(await timeline.getAttribute("aria-valuenow"))).toBeGreaterThan(start);
  } finally {
    await page.mouse.up();
  }
  const released = await timeline.getAttribute("aria-valuenow");
  await page.mouse.move(left, chartY);
  await expect(timeline).toHaveAttribute("aria-valuenow", released!);
}

/** Counts remain readable without changing the navigation link names. */
export async function expectNavigationCount(page: Page, name: "Feed" | "Friends", count: number) {
  const link = page.getByRole("banner").getByRole("link", { name, exact: true });
  const badge = link.getByRole("status");
  if (count === 0) await expect(badge).toHaveCount(0);
  else {
    await expect(badge).toHaveText(count > 99 ? "99+" : String(count));
    await expect(badge).toHaveCSS("background-color", "rgb(216, 255, 0)");
    await expect(badge).toHaveCSS("border-top-color", "rgb(0, 125, 204)");
    await expect(badge).toHaveCSS("color", "rgb(0, 90, 153)");
  }
  await expect(link).toHaveAccessibleName(name);
}

export async function expectCurrentHeaderLink(page: Page, name: string) {
  const header = page.getByRole("banner");
  const current = header.getByRole("link").and(header.locator('[aria-current="page"]'));
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAccessibleName(name);
  if (name === "Leaf Log — your logbook") {
    await expect(current.locator('img[src="/leaf-log-capsule.png"]')).toBeVisible();
    await expect(current.locator('img[src="/leaf-log-outline.svg"]')).toBeHidden();
    await expect(current).toHaveCSS("box-shadow", "none");
  } else if (name !== "Settings") {
    await expect(current).toHaveCSS("background-color", "rgb(0, 125, 204)");
    await expect(current).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(current.locator("svg")).toHaveCSS("color", "rgb(255, 255, 255)");
  }
  if (name !== "Leaf Log — your logbook") {
    const logo = header.getByRole("link", { name: "Leaf Log — your logbook", exact: true });
    await expect(logo.locator('img[src="/leaf-log-capsule.png"]')).toBeHidden();
    await expect(logo.locator('img[src="/leaf-log-outline.svg"]')).toBeVisible();
    const capsule = logo.locator("span");
    // Compare pixels because Chromium may serialize the same color as Lab or OKLCH.
    await expect.poll(() => capsule.evaluate(element => {
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.fillStyle = getComputedStyle(element).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = "oklch(0.968 0.007 247.896)";
      context.fillRect(1, 0, 1, 1);
      const pixels = context.getImageData(0, 0, 2, 1).data;
      return pixels.slice(0, 4).every((value, index) => value === pixels[index + 4]);
    })).toBe(true);
    await expect(capsule).toHaveCSS("box-shadow", /1px inset/);
  }
}

/** Flight controls scroll behind the sticky navigation, then return below it. */
export async function expectFlightHeaderScrollOrder(page: Page) {
  const banner = page.getByRole("banner");
  const heading = page.getByTestId("flight-header");
  const share = heading.getByRole("button", { name: "Share replay", exact: true });
  await expect(share).toHaveText("");
  await expect(share.locator("svg")).toBeVisible();
  if (await heading.getByRole("link", { name: "Edit flight", exact: true }).count()) {
    expect(await share.evaluate(button => Array.from(button.parentElement!.children, action => action.getAttribute("aria-label")))).toEqual([
      expect.stringMatching(/ units /), expect.stringMatching(/^Public/), expect.stringMatching(/ kudos$/),
      "Download original IGC", "Share replay", "Edit flight",
    ]);
  }
  const controls = [
    heading.getByRole("link", { name: "Previous log", exact: true }),
    heading.getByText(/\w{3}, \w{3} \d{1,2}, \d{4}/),
    heading.getByText(/\d{2}:\d{2} – \d{2}:\d{2}/),
    heading.getByRole("link", { name: "Next log", exact: true }),
    share,
  ];
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 600 });
    await page.evaluate(() => window.scrollTo(0, 0));
    for (const control of controls) await expect(control).toBeVisible();
    const initial = await heading.boundingBox();
    const nav = await banner.boundingBox();
    expect(initial!.y).toBeGreaterThanOrEqual(nav!.y + nav!.height);

    // Check real hit-testing at each control, not just CSS z-index values.
    for (const control of controls) {
      await control.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const header = document.querySelector("header")!.getBoundingClientRect();
        window.scrollBy(0, bounds.top + bounds.height / 2 - header.height / 2);
      });
      await expect.poll(() => control.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2;
        const y = bounds.top + bounds.height / 2;
        return Boolean(document.elementFromPoint(x, y)?.closest("header"));
      }), "Navigation must cover the scrolled flight controls").toBe(true);
    }
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => banner.evaluate(element => element.getBoundingClientRect().top)).toBe(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(async () => (await heading.boundingBox())!.y).toBe(initial!.y);
    for (const control of controls) await control.click({ trial: true });
  }
}

/** All visible header links fit one row, including Ratings and main-admin tools. */
export async function expectSingleRowHeader(page: Page) {
  const header = page.getByRole("banner");
  const logo = header.getByRole("link", { name: "Leaf Log — your logbook", exact: true });
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("href", "/logbook");
  await expect(logo).toHaveAttribute("title", "Your logbook");
  await expect(header.locator('a[href="/logbook"]')).toHaveCount(1);
  // The account label responds through ResizeObserver. A viewport resize can
  // finish before that React update; wait for every visible link to fit.
  await expect.poll(() => header.evaluate(element => {
    const links = Array.from(element.querySelectorAll("a")).filter(link => link.getBoundingClientRect().width > 0);
    const boxes = links.map(link => link.getBoundingClientRect());
    const center = boxes[0].top + boxes[0].height / 2;
    return boxes.every((box, index) => box.left >= 0 && box.right <= innerWidth &&
      Math.abs(box.top + box.height / 2 - center) < 2 &&
      (index === 0 || box.left >= boxes[index - 1].right));
  })).toBe(true);
  const logoBox = (await logo.boundingBox())!;
  for (const link of await header.getByRole("navigation").getByRole("link").all()) {
    const box = (await link.boundingBox())!;
    expect(logoBox.height).toBeGreaterThanOrEqual(box.height);
    expect(box.x).toBeGreaterThanOrEqual(logoBox.x + logoBox.width);
  }
  const avatar = await header.getByRole("link", { name: "Settings", exact: true }).boundingBox();
  expect(avatar).not.toBeNull();
  const center = avatar!.y + avatar!.height / 2;
  const addFlight = header.getByRole("link", { name: "Add flight", exact: true });
  const addFlightBox = (await addFlight.boundingBox())!;
  expect(addFlightBox.x + addFlightBox.width).toBeLessThanOrEqual(avatar!.x);
  // Full labels stay available down to the laptop breakpoint, with room for the account.
  if (page.viewportSize()!.width >= 1024) {
    await expect(addFlight.getByText("Add flight", { exact: true })).toHaveCSS("position", "static");
    await expect(header.getByRole("link", { name: "Settings", exact: true }).locator('[aria-hidden="false"]')).toBeVisible();
  }
  for (const link of await header.getByRole("link").all()) {
    if (!await link.isVisible()) continue;
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs(box!.y + box!.height / 2 - center)).toBeLessThan(2);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
}

/** Legend fields stay separate through layout transitions, with stable help height. */
export async function expectResponsiveLegend(page: Page, testInfo: TestInfo) {
  const legend = page.getByRole("region", { name: "Logbook legend" });
  const row = legend.getByLabel("Example logbook entry", { exact: true });
  const names = ["Explain friend flights", "Explain personal bests", "Explain flight visibility", "Explain log source"];
  const interactionWidths = new Set([768, 640, 592, 528, 464, 320]);
  for (let width = 768; width >= 320; width -= 8) {
    await page.setViewportSize({ width, height: 900 });
    const layoutIssues = await row.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const buttons = Array.from(element.querySelectorAll("button"));
      const issues: string[] = [];
      if (element.scrollWidth > element.clientWidth + 1) issues.push("card overflows");
      if (document.documentElement.scrollWidth > window.innerWidth) issues.push("page overflows");
      for (const [index, button] of buttons.entries()) {
        const box = button.getBoundingClientRect();
        const name = button.getAttribute("aria-label");
        if (box.left < bounds.left || box.right > bounds.right + 1 || box.top < bounds.top || box.bottom > bounds.bottom + 1) {
          issues.push(`${name} extends outside card`);
        }
        if (name !== "Explain flying site" && button.scrollWidth > button.clientWidth + 1) {
          issues.push(`${name} text overflows`);
        }
        for (const other of buttons.slice(index + 1)) {
          const next = other.getBoundingClientRect();
          if (Math.min(box.right, next.right) - Math.max(box.left, next.left) > 1 &&
              Math.min(box.bottom, next.bottom) - Math.max(box.top, next.top) > 1) {
            issues.push(`${name} overlaps ${other.getAttribute("aria-label")}`);
          }
        }
      }
      const privacy = document.querySelector('input[name="default_visibility"]')?.closest("label")?.getBoundingClientRect();
      if (!privacy || Math.abs(privacy.left - bounds.left) > 1 || Math.abs(privacy.right - bounds.right) > 1) {
        issues.push("legend and privacy cards have different insets");
      }
      return issues;
    });
    expect(layoutIssues, `Legend layout at ${width}px`).toEqual([]);
    if (!interactionWidths.has(width)) continue;
    for (const name of names) {
      await expect(row.getByRole("button", { name, exact: true })).toBeVisible();
    }
    const friends = legend.getByRole("button", { name: "Explain friend flights", exact: true });
    await expect(friends.locator("svg")).toHaveCount(1);
    await expect(friends.locator("svg > g")).toHaveCount(2);
    const visibility = legend.getByRole("button", { name: "Explain flight visibility", exact: true });
    await expect(visibility.locator("svg")).toHaveCount(1);
    await expect(visibility.locator(".lucide-users")).toHaveCount(1);
    await expect(visibility).toHaveCSS("width", "24px");
    await expect(visibility).toHaveCSS("height", "24px");
    const distance=row.getByRole('button',{name:'Explain xc distance',exact:true});
    await expect(distance).toHaveText(/\d+(?:\.\d+)? (km|mi|nmi|m|ft)/);
    await expect(distance.locator('.lucide-route')).toHaveCount(1);
    const initialHeight = (await legend.boundingBox())!.height;
    await friends.hover();
    await expect(legend.getByRole("status").getByText(/^The two-paraglider badge/)).toBeVisible();
    expect((await legend.boundingBox())!.height).toBe(initialHeight);
    await visibility.hover();
    await expect(legend.getByRole("status").getByText(/^The round visibility badge/)).toBeVisible();
    expect((await legend.boundingBox())!.height).toBe(initialHeight);
    await legend.getByRole("button", { name: "Explain log source", exact: true }).hover();
    await expect(legend.getByRole("status").getByText("Log source", { exact: true })).toBeVisible();
    expect((await legend.boundingBox())!.height).toBe(initialHeight);
    await distance.hover();
    await expect(legend.getByRole('status').getByText(/^The route symbol/)).toBeVisible();
    expect((await legend.boundingBox())!.height).toBe(initialHeight);
    await distance.click();
    await page.mouse.move(0,0);
    await expect(legend.getByRole('status').getByText('XC distance',{exact:true})).toBeVisible();
    if([768,320].includes(width)) await legend.screenshot({path:testInfo.outputPath(`logbook-legend-${width}.png`)});
    await legend.getByRole('button',{name:'Close legend explanation',exact:true}).click();
    await expect(legend.getByRole('status').getByText(/^Hover over or select/)).toBeVisible();
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

/** Settings cards load collapsed so the page stays compact. */
export async function openSettingsCard(page: Page, title: string) {
  await expectCurrentHeaderLink(page, "Settings");
  await expect(page.getByRole("banner").getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("href", "/settings");
  const expand = page.getByRole("button", { name: `Expand ${title} settings`, exact: true });
  await expect(expand).toBeVisible();
  await expand.click();
  const collapse = page.getByRole("button", { name: `Collapse ${title} settings`, exact: true });
  await expect(collapse).toBeVisible();
  const contentId = await collapse.getAttribute("aria-controls");
  if (!contentId) throw new Error(`${title} settings card does not identify its content`);
  return page.locator(`[id="${contentId}"]`);
}

/** Public pages expose account entry in the top-right header. */
export async function expectSignedOutHeader(page: Page) {
  const header = page.getByRole("banner");
  await expect(header.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
  await expect(header.getByRole("img", { name: "Leaf Log" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/sign-in");
}

/** Map labels and controls hydrate before shaders, terrain and the first frame
 * finish. Wait for the real renderer's idle signal within the existing test
 * deadline before measuring a subsequent interaction's response. */
export async function waitForMapReady(map: Locator) {
  const page = map.page();
  const readyMap = map.and(page.locator('[data-render-ready="true"]'));
  const shaderError = page.getByRole("heading", {
    name: /Compilation error in .*shader/i,
  });

  // luma.gl reports shader compilation failures in a rendered error panel.
  // Race that panel against readiness so a bad shader fails with its real
  // message instead of consuming the test's entire deadline.
  await readyMap.or(shaderError).first().waitFor();
  if (await shaderError.isVisible()) {
    throw new Error(await shaderError.textContent() ?? "WebGL shader compilation failed");
  }
}

/** Site management always displays one shared overview map. */
export async function openSitesPage(page: Page) {
  await page.goto("/sites");
  await expectCurrentHeaderLink(page, "Sites");
  await expect(page.getByTestId("site-area-map")).toHaveCount(0);
  await expect(page.getByTestId("site-browser-map")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Site map", exact: true })).toHaveCount(0);
  await waitForMapReady(page.getByTestId("site-browser-map"));
}

/** Exercise one isolated path mechanism without changing the flight/view. */
export async function selectTrackDiagnosticRenderer(
  page: Page,
  label: "2-point path" | "256-point path" | "Colored segments",
  mode: "path2" | "path256" | "lines",
) {
  const controls = page.getByRole("group", { name: "Track renderer diagnostic" });
  await controls.getByRole("button", { name: label, exact: true }).click();
  await expect(controls.getByRole("button", { name: label, exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".flight-replay-map")).toHaveAttribute("data-track-renderer", mode);
  await expect(page).toHaveURL(new RegExp(`[?&]trackMode=${mode}(?:&|$)`));
}

/** Typing only searches; explicitly add the name to the unsaved flight. */
export async function addEntrySite(page: Page, name: string, label = "Flying site") {
  const field = page.getByRole("group", { name: label, exact: true });
  await field.getByRole("combobox", { name: `Search ${label.toLowerCase()}`, exact: true }).fill(name);
  await expect(field.getByRole("button", { name: "Clear", exact: true })).toHaveCount(0);
  await field.getByRole("option", { name: `Add “${name}” as a new site`, exact: true }).click();
  await expect(field.getByText(name, { exact: true })).toBeVisible();
  await expect(field.getByText("Will be created when you save this flight.", { exact: true })).toBeVisible();
  return field;
}

/** The single type control applies to both IGC uploads and manual entries. */
export async function setNewFlightTypes(page: Page, names: string[]) {
  const fields = page.getByRole("group", { name: "Flight type (select all that apply)", exact: true });
  await expect(fields).toHaveCount(1);
  for (const name of ["Tandem", "SIV", "Competition", "Tow"]) {
    await fields.getByRole("checkbox", { name, exact: true }).setChecked(names.includes(name));
  }
}

/** Footer actions stay side by side, with blocking errors to their left. */
export async function expectSiteEditorFooter(editor: Locator) {
  const section = editor.getByRole("region", { name: "Site editor", exact: true });
  const cancel = section.getByRole("button", { name: "Cancel", exact: true });
  const save = section.getByRole("button", { name: "Save site", exact: true });
  await save.scrollIntoViewIfNeeded();
  await expect(cancel).toBeVisible();
  await expect(save).toBeVisible();
  const cancelBox = (await cancel.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  expect(cancelBox.y).toBeCloseTo(saveBox.y, 0);
  expect(cancelBox.x + cancelBox.width).toBeLessThanOrEqual(saveBox.x);
  const error = section.getByRole("alert");
  if (await error.count()) {
    await expect(save).toBeDisabled();
    const errorBox = (await error.boundingBox())!;
    expect(errorBox.x + errorBox.width).toBeLessThanOrEqual(cancelBox.x);
  } else {
    await expect(save).toBeEnabled();
  }
}

/** Wait for site details to replace the loading state, then assert the
 * selected visibility and both available choices. */
export async function expectSiteVisibility(editor: Locator, visibility: "private" | "public") {
  await expect(editor.getByLabel("Name", { exact: true })).toBeVisible({ timeout: 15_000 });
  const group = editor.getByRole("group", { name: "Visibility", exact: true });
  await expect(group.getByRole("button", { name: "Private", exact: true })).toHaveAttribute("aria-pressed", String(visibility === "private"));
  await expect(group.getByRole("button", { name: "Public", exact: true })).toHaveAttribute("aria-pressed", String(visibility === "public"));
}

export async function setSiteVisibility(editor: Locator, visibility: "private" | "public") {
  await editor.getByRole("group", { name: "Visibility", exact: true })
    .getByRole("button", { name: visibility === "public" ? "Public" : "Private", exact: true }).click();
  await expectSiteVisibility(editor, visibility);
}

export async function setSiteKind(editor: Locator, kind: "takeoff" | "landing" | "both") {
  const group = editor.getByRole("group", { name: "Used for", exact: true });
  // Select wanted uses before deselecting others: at least one must remain on.
  for (const selected of [true, false]) for (const use of ["takeoff", "landing"] as const) {
    const wanted = kind === "both" || kind === use;
    const button = group.getByRole("button", { name: use === "takeoff" ? "Takeoff" : "Landing", exact: true });
    if (wanted === selected && await button.getAttribute("aria-pressed") !== String(wanted)) await button.click();
  }
  expect(await readSiteKind(editor)).toBe(kind);
}

export async function readSiteKind(editor: Locator) {
  const group = editor.getByRole("group", { name: "Used for", exact: true });
  const takeoff = await group.getByRole("button", { name: "Takeoff", exact: true }).getAttribute("aria-pressed") === "true";
  const landing = await group.getByRole("button", { name: "Landing", exact: true }).getAttribute("aria-pressed") === "true";
  expect(takeoff || landing).toBe(true);
  return takeoff && landing ? "both" : takeoff ? "takeoff" : "landing";
}

/** An omitted landing also omits the arrow next to the primary site. */
export async function expectReplayLandingHidden(page: Page) {
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toBeVisible();
  await expect(heading.locator("..").getByText("→", { exact: true })).toHaveCount(0);
}

/** When a replay map exists, wait for its first rendered frame before
 * interacting with the site header. Manual flights have no replay map. */
export async function openSiteChooser(page: Page, endpoint: "primary" | "landing" = "primary") {
  const replayMap = page.locator(".flight-replay-map");
  if (await replayMap.count()) await waitForMapReady(replayMap);
  const control = endpoint === "landing"
    ? page.getByRole("button", { name: "Choose site", exact: true }).and(page.locator("span > button"))
    : page.getByRole("heading", { level: 1 }).getByRole("button");
  await control.click();
  const dialog = page.getByRole("dialog", { name: "Site details" });
  const name = dialog.getByPlaceholder("e.g. Sonoma Ridge");
  await expect(name).toBeVisible({ timeout: 15_000 });
  return { dialog, name };
}

/** Creating uses the chooser's loaded draft immediately; new sites start private. */
export async function createSiteFromFlight(page: Page, siteName: string, visibility: "private" | "public" = "private", expectedMatches?: number) {
  const { dialog, name } = await openSiteChooser(page);
  await name.fill(siteName);
  await dialog.getByRole("button", { name: "Create site", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Create site", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue(siteName);
  await expectSiteVisibility(dialog, "private");
  if (visibility === "public") await setSiteVisibility(dialog, "public");
  await dialog.getByRole("button", { name: "Save site", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(siteName);
  if (expectedMatches === undefined) {
    await expect(dialog).toHaveCount(0);
    return;
  }
  await expect(dialog.getByRole("heading", { name: `${siteName} saved` })).toBeVisible();
  await expect(dialog.getByText(new RegExp(`^${expectedMatches} older flights? may match`))).toBeVisible();
  await dialog.getByRole("link", { name: "Review matches", exact: true }).click();
  await expect(page.getByRole("region", { name: "Review matching flights", exact: true })).toBeVisible();
}

/** Opening the real picker waits for the client event handler; setting the
 * hidden input directly can fire before React hydrates and lose the upload. */
export async function uploadFlight(page: Page, files: Parameters<FileChooser["setFiles"]>[0]) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose file", exact: true }).click();
  await (await chooser).setFiles(files);
}

/** Space must control replay even when a map control retains focus.
 * Use accessible control names so metric icon size and layout stay independent. */
export async function expectReplaySpaceShortcut(page: Page) {
  // Test the shortcut at normal speed so a slow renderer cannot finish the
  // flight between the Play assertion and the key intended to pause it.
  await page.getByRole("button", { name: /^Playback speed:/ }).click();
  await page.getByRole("option", { name: "1×", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh friends" });
  await refresh.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  const canvas = page.locator(".flight-replay-map canvas").first();
  await canvas.focus();
  await expect(canvas).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
}

/** Scope per-entry calculation actions outside the flight navigation link. */
export function logbookEntry(page: Page, flightId: string) {
  return page.getByRole("listitem").filter({ has: page.locator(`a[href="/flights/${flightId}"]`) });
}

/** Feed icons must remain inside the flight link and clear of kudos at every breakpoint. */
export async function expectFeedRowsContained(page: Page) {
  const flights = page.locator('main li a[href^="/flights/"]');
  await expect(flights.first()).toBeVisible();
  await expect(page.getByLabel(/^Visibility:/)).toHaveCount(0);
  await expect.poll(() => flights.evaluateAll(links => links.every(link => {
    const button = link.closest("li")!.querySelector("button")!;
    const icon = button.querySelector("svg")!.getBoundingClientRect();
    const count = button.querySelector("span")!.getBoundingClientRect();
    return icon.bottom <= count.top + 1
      && Math.abs((icon.left + icon.right) - (count.left + count.right)) < 2;
  }))).toBe(true);
  await expect.poll(() => flights.evaluateAll(links => links.every(link => {
    const bounds = link.getBoundingClientRect();
    const row = link.closest("li")!;
    const pilot = row.querySelector('a[href^="/@"]')!;
    const pilotText = pilot.lastElementChild!;
    const handle = pilotText.lastElementChild!;
    const provider = row.closest('[data-feed-pilot-compact]')!;
    const compactPilot = provider.getBoundingClientRect().width * .16 - 52 < 90;
    if (provider.getAttribute('data-feed-pilot-compact') !== String(compactPilot)) return false;
    if ((handle.getClientRects().length === 0) !== compactPilot) return false;
    if (compactPilot && Math.abs(pilotText.getBoundingClientRect().width - 60) > 1) return false;
    const kudos = row.querySelector("button")!.getBoundingClientRect();
    const altitude = link.querySelector('[title="Maximum altitude"]');
    if (Boolean(altitude) !== (bounds.width >= 300)) return false;
    const combinedBadges = bounds.width < 300;
    const badgeColumn = link.querySelector('[data-feed-column="badges"]');
    if (combinedBadges) {
      const hasBadges = Boolean(link.querySelector('[aria-label="You flew together"], [aria-label="Flight trophies"]'));
      if (Boolean(badgeColumn) !== hasBadges) return false;
      const style = getComputedStyle(link);
      let textRight = bounds.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      if (badgeColumn) {
        const badges = Array.from(badgeColumn.children).map(child => child.getBoundingClientRect());
        const expectedWidth = (link.querySelector('[aria-label="You flew together"]') ? 32 : 0)
          + (link.querySelector('[aria-label="Flight trophies"]') ? 24 : 0) + (badges.length === 2 ? 4 : 0);
        const badgeBounds = badgeColumn.getBoundingClientRect();
        if (Math.abs(badgeBounds.width - expectedWidth) > 1) return false;
        if (Math.abs(badgeBounds.right - textRight) > 1) return false;
        if (badges.some((badge, index) => index > 0 && (badge.left < badges[index - 1].right
          || Math.abs(badge.top - badges[index - 1].top) > 1))) return false;
        textRight = badgeBounds.left - parseFloat(style.columnGap);
      }
      for (const selector of ['[data-feed-column="site"]', '[data-feed-column="date"]']) {
        if (Math.abs(link.querySelector(selector)!.getBoundingClientRect().right - textRight) > 1) return false;
      }
    } else if (badgeColumn) return false;
    const columnSelectors = combinedBadges
      ? ['[data-feed-column="site"]', '[data-feed-column="badges"]']
      : ['[data-feed-column="site"]', '[title="Maximum altitude"]', '[data-feed-column="friends"]', '[data-feed-column="trophies"]'];
    const columns = columnSelectors
      .flatMap(selector => {
        const element = link.querySelector(selector);
        return element ? [element.getBoundingClientRect()] : [];
      });
    if (columns.some((column, index) => index > 0 && column.left < columns[index - 1].right - 1)) return false;
    return link.scrollWidth <= link.clientWidth + 1 && bounds.right <= kudos.left
      && bounds.right <= document.documentElement.clientWidth;
  }))).toBe(true);
  // Wider cards keep shared badge tracks, including empty slots. Compact cards
  // size their right-aligned badge area per flight, as checked above.
  await expect.poll(() => flights.evaluateAll(links => {
    return ['[title="Maximum altitude"]', '[data-feed-column="friends"]', '[data-feed-column="trophies"]', '[data-feed-column="badges"]'].every(selector => {
      const visible = links.flatMap(link => {
        if (link.getBoundingClientRect().width < 300) return [];
        const element = link.querySelector(selector);
        return element?.getClientRects().length ? [element] : [];
      });
      const positions = visible.map(element => element.getBoundingClientRect().left);
      return positions.every(left => Math.abs(left - positions[0]) < 1);
    });
  })).toBe(true);
}
