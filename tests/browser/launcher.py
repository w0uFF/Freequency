"""Verify component choices, estimates, cancel and retry via a simulated Electron bridge."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or "/usr/bin/chromium",
        args=["--no-sandbox", "--disable-dev-shm-usage"],
    )
    page = browser.new_page(viewport={"width": 710, "height": 655})
    page.add_init_script("""
        window.launcherCalls = [];
        window.freequencySetup = {
          onStatus(fn) { window.sendStatus = fn; },
          onPlan(fn) { window.sendPlan = fn; },
          inspect() { launcherCalls.push('inspect'); },
          start(enabled, mode) { launcherCalls.push(['start', enabled, mode]); },
          chooseExisting() { launcherCalls.push('existing'); },
          cancel() { launcherCalls.push('cancel'); },
          skip() { launcherCalls.push('skip'); }
        };
    """)
    page.goto((root / "launcher" / "index.html").as_uri())
    assert page.evaluate("launcherCalls") == ["inspect"]
    desktop = page.get_by_role("button", name="Continue in desktop app")
    web = page.get_by_role("button", name="Continue in browser instead")
    expect(desktop).to_be_disabled()
    expect(web).to_be_disabled()
    assert not page.locator("#configuration").evaluate("el => el.open")
    plan = {"engine": None, "freeGB": 75, "engineModelGB": 10, "engineFreeGB": 50,
            "songwriterModelGB": 2.5, "songwriterModel": "qwen3:4b", "songwriterEnabled": False}
    page.evaluate("plan => sendPlan(plan)", plan)
    expect(page.locator("#launchEstimate")).to_contain_text("10 GB")
    expect(page.locator("#launchSpace")).to_contain_text("50 GB")
    expect(desktop).to_be_enabled()
    expect(web).to_be_enabled()
    page.locator("#configuration summary").click()
    expect(page.get_by_role("checkbox", name="ACE-Step music engine Required")).to_be_disabled()
    expect(page.locator("#songwriter")).not_to_be_checked()
    expect(page.locator("#downloads")).to_have_text("About 10 GB of models")
    expect(page.locator("#space")).to_have_text("75.0 GB free")
    page.locator("#songwriter").check()
    expect(page.locator("#downloads")).to_have_text("About 12.5 GB of models")
    page.get_by_role("button", name="Use an existing ACE-Step folder").click()
    plan.update(engine="D:/Existing ACE", engineModelGB=0, engineFreeGB=0, songwriterModelGB=0)
    page.evaluate("plan => sendPlan(plan)", plan)
    expect(page.locator("#downloads")).to_have_text("No new models planned")
    expect(page.locator("#launchSpace")).to_be_hidden()
    web.click()
    page.evaluate("sendStatus({title:'Downloading music models', detail:'Preparing local generation', failed:false})")
    expect(page.get_by_role("progressbar")).to_be_visible()
    page.get_by_role("button", name="Cancel setup").click()
    page.evaluate("sendStatus({title:'Setup cancelled', detail:'Existing files kept.', failed:true})")
    expect(page.get_by_role("progressbar")).to_be_hidden()
    page.locator("#songwriter").uncheck()
    desktop.click()
    assert page.evaluate("launcherCalls") == ["inspect", "existing", ["start", True, "web"], "cancel", ["start", False, "desktop"]]
    page.set_viewport_size({"width": 480, "height": 530})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    browser.close()
