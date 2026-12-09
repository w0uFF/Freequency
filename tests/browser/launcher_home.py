"""Exercise the standalone launcher through its visible controls with a simulated IPC bridge."""
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[2]
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or "/usr/bin/chromium",
        args=["--no-sandbox", "--disable-dev-shm-usage"],
    )
    page = browser.new_page(viewport={"width": 400, "height": 395})
    page.add_init_script("""
        window.launcherCalls = [];
        window.freequencyLauncher = {
          read: async () => ({startup: 'desktop', remember: false, autoUpdateCheck: true, canUninstall: true}),
          save: async (...args) => { launcherCalls.push(args); return true; },
          tools: target => launcherCalls.push(target),
          listModels: async () => ({music: ['acestep-v15-turbo', 'custom-ace-model'],
            songwriter: ['studio/writer:v2'], selectedMusic: '', selectedSongwriter: null}),
          saveModel: async (...args) => { launcherCalls.push(args); return true; },
          checkUpdates: () => launcherCalls.push('check'),
          onRefresh() {},
          onDownloads: callback => window.launcherDownloadEvent = callback,
          beginUninstall: async () => 6000,
          cancelUninstall: () => launcherCalls.push('cancel'),
          confirmUninstall: async () => { launcherCalls.push('confirm'); return {error:'Fixture result'}; },
          close: () => { launcherCalls.push('close'); }
        };
    """)
    page.goto((root / "launcher" / "home.html").as_uri())
    expect(page.get_by_role("heading", name="Freequency Launcher")).to_be_visible()
    for width, height in ((400, 340), (540, 340), (660, 398), (820, 492)):
        page.set_viewport_size({"width": width, "height": height})
        before = page.evaluate("document.documentElement.scrollHeight")
        assert before <= height, (width, height, before)
        page.get_by_role("checkbox", name="Remember my choice").check()
        expect(page.locator("#save-feedback")).to_have_text("Preferences saved.")
        assert page.evaluate("document.documentElement.scrollHeight") == before
        page.get_by_role("checkbox", name="Remember my choice").uncheck()
        expect(page.locator("#save-feedback")).to_have_text("Preferences saved.")
        assert page.evaluate("document.documentElement.scrollHeight") == before
    page.set_viewport_size({"width":400,"height":340})
    page.evaluate("""launcherDownloadEvent([
      {label:'Freequency update',phase:'Downloading',bytes:5000000,total:2000000000,rate:10000000},
      {label:'AI Songwriter model',phase:'Downloading',bytes:2000000,total:null,rate:1000000},
      {label:'ACE-Step models',phase:'Downloading',bytes:null,total:null,rate:null}
    ])""")
    expect(page.locator("#downloads")).to_be_visible()
    expect(page.locator("#download-list")).to_contain_text("5.0 MB / 2.0 GB · 10.0 MB/s")
    expect(page.locator("#download-list")).to_contain_text("2.0 MB · 1.0 MB/s")
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    page.get_by_role("button", name="Settings", exact=True).click()
    expect(page.locator("#downloads")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    page.get_by_role("button", name="Back to launcher").click()
    page.evaluate("launcherDownloadEvent([])")
    expect(page.locator("#downloads")).to_be_hidden()
    page.set_viewport_size({"width":820,"height":492})
    page.evaluate("launcherCalls.length=0")
    page.get_by_role("checkbox", name="Remember my choice").check()
    page.get_by_role("button", name="Open in browser").click()
    expect(page.get_by_text("Music tools", exact=True)).to_be_hidden()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.get_by_role("button", name="Settings", exact=True).click()
    expect(page.get_by_role("button", name="Open desktop app")).to_be_hidden()
    expect(page.get_by_role("heading", name="Settings", exact=True)).to_be_focused()
    for id in ("tools", "local-models", "updates", "maintenance"):
        assert page.locator("#" + id).evaluate("(el) => el.open")
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    assert page.locator("#settings-view").evaluate("(el) => el.scrollHeight > el.clientHeight")
    tools = page.get_by_text("Music tools", exact=True)
    tools.click()
    expect(page.get_by_role("button", name="Set up Songwriter")).to_be_hidden()
    tools.click()
    page.get_by_role("button", name="Set up Songwriter").click()
    page.get_by_role("button", name="Find local models").click()
    page.locator("#local-music").select_option("custom-ace-model")
    page.get_by_role("button", name="Use music model").click()
    expect(page.locator("#model-status")).to_have_text("Music model saved for new songs.")
    page.get_by_role("button", name="Use Songwriter model").click()
    expect(page.locator("#model-status")).to_contain_text("Songwriter on/off is unchanged")
    page.get_by_role("button", name="Check for updates", exact=True).click()
    page.get_by_role("button", name="Full uninstall").click()
    dialog = page.get_by_role("dialog")
    confirm = dialog.get_by_role("button", name="Uninstall everything", exact=False)
    expect(confirm).to_be_disabled()
    expect(confirm).to_contain_text("(6s)")
    expect(confirm).to_be_enabled(timeout=8000)
    confirm.click()
    expect(dialog.get_by_role("status")).to_have_text("Fixture result")
    dialog.get_by_role("button", name="Cancel", exact=True).click()
    expect(dialog).to_be_hidden()
    page.get_by_role("button", name="Back to launcher").click()
    expect(page.get_by_role("button", name="Settings", exact=True)).to_be_focused()
    expect(page.get_by_role("button", name="Open desktop app")).to_be_visible()
    page.get_by_role("button", name="Settings", exact=True).click()
    page.get_by_role("button", name="Close launcher", exact=True).click()
    assert page.evaluate("launcherCalls") == [
        ["desktop", True, True, False], ["web", True, True, True], "songwriter", ["music", "custom-ace-model"], ["songwriter", "studio/writer:v2"], "check", "confirm", "cancel", "close",
    ]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    browser.close()
