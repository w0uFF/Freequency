"""Verify the setup renderer with a simulated Electron bridge."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or "/usr/bin/chromium",
        args=["--no-sandbox", "--disable-dev-shm-usage"],
    )
    page = browser.new_page(viewport={"width": 650, "height": 455})
    page.add_init_script("""
        window.launcherCalls = [];
        window.freequencySetup = {
          onStatus(fn) { window.sendStatus = fn; },
          start() { launcherCalls.push('start'); },
          chooseExisting() { launcherCalls.push('existing'); },
          skip() { launcherCalls.push('skip'); }
        };
    """)
    page.goto((root / "launcher" / "index.html").as_uri())
    assert page.evaluate("launcherCalls") == ["start"]
    expect(page.get_by_text("Getting ready")).to_be_visible()
    expect(page.get_by_role("button", name="Retry setup")).to_be_hidden()
    page.evaluate("sendStatus({title:'Setup needs attention', detail:'Fixture: no GPU', failed:true})")
    expect(page.get_by_text("Fixture: no GPU")).to_be_visible()
    expect(page.get_by_role("progressbar")).to_be_hidden()
    expect(page.get_by_role("button", name="Retry setup")).to_be_focused()
    page.get_by_role("button", name="Use an existing ACE-Step folder").click()
    page.get_by_role("button", name="Retry setup").click()
    page.get_by_role("button", name="Open studio without setup").click()
    assert page.evaluate("launcherCalls") == ["start", "existing", "start", "skip"]
    page.set_viewport_size({"width": 450, "height": 420})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.evaluate("sendStatus({title:'Downloading music models', detail:'Preparing local generation', failed:false})")
    expect(page.get_by_role("progressbar")).to_be_visible()
    expect(page.get_by_role("button", name="Retry setup")).to_be_hidden()
    browser.close()
