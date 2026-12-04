"""Browser journey through a build (local `next start` or the live site):
map draws -> top counties -> pick a state and county -> reasons -> switch target -> replay weeks -> shared link ->
scorecard. Run at desktop and phone widths. Fails on console errors, failed requests or horizontal overflow.

  cd web && npm run build && npx next start -p 3109 &
  .venv/bin/python tests/e2e/journey.py --web http://localhost:3109
"""

from __future__ import annotations

import argparse
import re
import sys
import time

from playwright.sync_api import expect, sync_playwright

errors: list[str] = []


def step(name: str, t0: float) -> None:
    print(f"  ok  {name} ({time.time() - t0:.1f}s)", flush=True)


def no_overflow(page, width: int) -> None:
    sw = page.evaluate("document.documentElement.scrollWidth")
    assert sw <= width + 1, f"horizontal overflow at {width}px: scrollWidth {sw}"


def canvas_has_ink(page) -> bool:
    # the base map canvas is drawn (not blank): sample pixels for non-background colour
    return page.evaluate("""() => { const c = document.querySelector('canvas[role=img]'); if (!c || !c.width) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0;
      for (let i = 0; i < d.length; i += 4 * 97) if (d[i] > 60 || d[i + 1] > 60) ink++; return ink > 50; }""")


def journey(p, web: str, width: int, height: int) -> None:
    browser = p.chromium.launch(headless=True, channel="chrome")
    page = browser.new_page(viewport={"width": width, "height": height})
    page.on("console", lambda m: m.type == "error" and errors.append(f"[{width}] {m.text[:200]}"))
    page.on("pageerror", lambda e: errors.append(f"[{width}] {str(e)[:200]}"))
    page.on("requestfailed", lambda r: r.failure != "net::ERR_ABORTED" and errors.append(f"[{width}] request failed: {r.url} {r.failure}"))
    print(f"viewport {width}x{height}")

    t = time.time()
    page.goto(web, wait_until="load")
    expect(page.get_by_role("heading", name="Where H5N1 bird flu is likely to turn up next")).to_be_visible()
    expect(page.get_by_role("heading", name="Highest chances this week")).to_be_visible(timeout=20_000)
    page.wait_for_function("() => document.querySelector('canvas[role=img]')?.width > 0", timeout=20_000)
    page.wait_for_timeout(900)
    assert canvas_has_ink(page), "map canvas is blank"
    expect(page.get_by_text(re.compile(r"not official guidance", re.IGNORECASE)).first).to_be_visible()
    step("landing: map drawn, top counties listed, disclaimer shown", t)

    t = time.time()
    first = page.get_by_role("list").filter(has=page.get_by_role("button")).first.get_by_role("button").first
    name = first.inner_text().split("\n")[1] if "\n" in first.inner_text() else first.inner_text()
    first.click()
    expect(page.get_by_role("heading", name="Why")).to_be_visible()
    step(f"top county opens its forecast ({name.strip()[:40]})", t)

    t = time.time()
    page.get_by_label("State").select_option(label="Minnesota")
    page.locator("label", has_text=re.compile("^County")).locator("select").select_option(label="Kandiyohi")
    expect(page.get_by_role("heading", name="Kandiyohi County, Minnesota")).to_be_visible()
    expect(page.get_by_text(re.compile(r"chance that a poultry flock in this county"))).to_be_visible()
    reasons = page.locator("section[aria-labelledby=county-h] ul li")
    assert reasons.count() >= 3, "expected at least three reasons"
    assert "county=27067" in page.url, page.url
    step("Kandiyohi, MN: chance, reasons, shareable URL", t)

    t = time.time()
    page.get_by_role("tab", name="Any detection").click()
    expect(page.get_by_text(re.compile(r"chance that a wild bird or poultry flock in this county"))).to_be_visible()
    step("switched to any detection", t)

    t = time.time()
    replay = page.get_by_role("button", name=re.compile(r"^Replay the last \d+ weeks$"))
    replay.click()
    expect(page.get_by_text(re.compile(r"^Week of "))).to_be_visible(timeout=5_000)
    page.get_by_role("button", name="Pause").click()
    slider = page.get_by_role("slider", name="Week shown on the map")
    slider.fill(slider.get_attribute("max"))
    expect(page.get_by_text(re.compile(r"^This week, "))).to_be_visible()
    step("replay plays, pauses and returns to this week", t)

    t = time.time()
    page.goto(f"{web}/?county=06037", wait_until="load")
    expect(page.get_by_role("heading", name="Los Angeles County, California")).to_be_visible(timeout=20_000)
    step("shared link opens the county", t)

    no_overflow(page, width)

    t = time.time()
    page.goto(f"{web}/scorecard", wait_until="load")
    expect(page.get_by_role("heading", name="How often the forecasts were right")).to_be_visible()
    expect(page.get_by_role("rowheader", name=re.compile("Same as last month"))).to_be_visible(timeout=15_000)
    expect(page.locator("figure, .panel svg, .panel canvas").first).to_be_visible(timeout=15_000)
    expect(page.get_by_role("heading", name="Live weeks")).to_be_visible()
    no_overflow(page, width)
    step("scorecard: table, calibration chart, live weeks", t)
    browser.close()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--web", default="http://localhost:3109")
    a = ap.parse_args()
    with sync_playwright() as p:
        for w, h in ((1440, 900), (390, 844)):
            journey(p, a.web.rstrip("/"), w, h)
    if errors:
        print("\n".join(errors))
        sys.exit(1)
    print("journey passed")


if __name__ == "__main__":
    main()
