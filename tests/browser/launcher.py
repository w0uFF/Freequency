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
          onReady(fn) { window.sendReady = fn; },
          diagnostics() {}, rendererError() {}, engineGuide() {},
          inspect() { launcherCalls.push('inspect'); },
          start(enabled, mode, remember, backend) { launcherCalls.push(['start', enabled, mode, remember, backend]); },
          chooseDestination() { launcherCalls.push('destination'); },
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
    expect(page.locator("#configuration")).to_be_hidden()
    expect(page.get_by_role("button", name="Advanced…")).to_be_visible()
    plan = {"engine": None, "freeGB": 75, "engineModelGB": 10, "engineFreeGB": 50,
            "songwriterModelGB": 2.5, "songwriterModel": "qwen3:4b", "songwriterEnabled": False}
    page.evaluate("plan => sendPlan(plan)", plan)
    expect(page.locator("#launchEstimate")).to_contain_text("10 GB")
    expect(page.locator("#launchSpace")).to_contain_text("50 GB")
    expect(page.locator("#rememberChoice")).not_to_be_checked()
    expect(desktop).to_be_enabled()
    expect(web).to_be_enabled()
    page.get_by_role("button", name="Advanced…").click()
    expect(page.get_by_role("checkbox", name="ACE-Step music engine Required")).to_be_disabled()
    expect(page.locator("#songwriter")).not_to_be_checked()
    expect(page.locator("#downloads")).to_have_text("About 10 GB of models")
    expect(page.locator("#space")).to_have_text("75.0 GB free")
    page.get_by_role("button", name="Choose where to install music tools").click()
    plan["destination"] = "D:/Freequency Music Tools/ace-step-v0.1.8"
    page.evaluate("plan => sendPlan(plan)", plan)
    expect(page.locator("#engineDestination")).to_contain_text("D:/Freequency Music Tools")
    page.locator("#songwriter").check()
    page.locator("#rememberChoice").check()
    expect(page.locator("#downloads")).to_have_text("About 12.5 GB of models")
    page.get_by_role("button", name="Use an existing ACE-Step folder").click()
    plan.update(engine="D:/Existing ACE", engineModelGB=0, engineFreeGB=0, songwriterModelGB=0)
    page.evaluate("plan => sendPlan(plan)", plan)
    expect(page.locator("#downloads")).to_have_text("No new models planned")
    expect(page.locator("#launchSpace")).to_be_hidden()
    web.click()
    page.evaluate("sendStatus({title:'Downloading music models', detail:'Preparing local generation', failed:false})")
    expect(page.get_by_role("progressbar")).to_be_visible()
    page.evaluate("sendStatus({title:'Downloading music models', detail:'Preparing local generation', metrics:{bytes:500000000,estimatedTotal:10000000000,scope:'disk'}})")
    expect(page.locator("#downloadAmount")).to_have_text("500 MB / about 10 GB · model files on disk")
    expect(page.get_by_role("progressbar")).to_have_attribute("value", "500000000")
    page.evaluate("sendStatus({title:'Downloading music models', detail:'Preparing local generation', metrics:{bytes:10200000000,estimatedTotal:10000000000,scope:'disk'}})")
    expect(page.locator("#downloadAmount")).to_have_text("10.2 GB · model files on disk")
    assert page.get_by_role("progressbar").get_attribute("value") is None
    page.evaluate("sendStatus({title:'Downloading the Songwriter model', metrics:{bytes:500000000,total:2000000000,rate:10000000,scope:'file'}})")
    expect(page.locator("#downloadAmount")).to_have_text("500 MB / 2 GB at 10 MB/s · current file")
    expect(page.get_by_role("progressbar")).to_have_attribute("max", "2000000000")
    page.evaluate("sendStatus({title:'Downloading ACE-Step', metrics:{bytes:5000000,rate:250000}})")
    expect(page.locator("#downloadAmount")).to_have_text("5 MB at 250 KB/s")
    assert page.get_by_role("progressbar").get_attribute("value") is None
    page.get_by_role("button", name="Cancel setup").click()
    page.evaluate("sendStatus({title:'Setup cancelled', detail:'Existing files kept.', failed:true})")
    expect(page.get_by_role("progressbar")).to_be_hidden()
    expect(page.locator("#downloadAmount")).to_be_hidden()
    page.locator("#songwriter").uncheck()
    desktop.click()
    assert page.evaluate("launcherCalls") == ["inspect", "destination", "existing", ["start", True, "web", True, None], "cancel", ["start", False, "desktop", True, None]]
    page.set_viewport_size({"width": 480, "height": 530})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.reload()
    plan.update(engine=None, compatibility="cpu_candidate", backend="cpu", unsupportedGpu="AMD Radeon RX 6800 XT")
    page.evaluate("p => sendPlan(p)", plan)
    expect(page.locator("#compatibility")).to_contain_text("Detected AMD Radeon RX 6800 XT")
    expect(page.locator("#compatibility")).to_contain_text("take longer to generate")
    expect(page.get_by_role("button", name="Use CPU and open in browser")).to_be_enabled()
    page.get_by_role("button", name="Use CPU and open desktop app").click()
    assert page.evaluate("launcherCalls") == ["inspect", ["start", False, "desktop", False, "cpu"]]
    page.reload()
    plan.update(compatibility="cuda_candidate", backend="cuda", recommendedBackend="cuda", availableBackends=["cuda", "cpu"],
                unsupportedGpu=None)
    page.evaluate("p => sendPlan(p)", plan)
    expect(page.locator("#engineRecommendation")).to_have_text("Recommended for this PC: NVIDIA GPU with ACE-Step.")
    expect(page.locator("#setupBackend")).to_be_hidden()
    page.get_by_role("button", name="Advanced…").click()
    expect(page.locator("#setupBackend")).to_have_value("cuda")
    assert page.locator("#setupBackend option").all_text_contents() == ["NVIDIA GPU · Recommended", "Processor (CPU)"]
    page.locator("#setupBackend").select_option("cpu")
    expect(page.locator("#engineRecommendation")).to_have_text("Selected: Processor (CPU) with ACE-Step.")
    page.get_by_role("button", name="Use recommended hardware").click()
    expect(page.locator("#setupBackend")).to_have_value("cuda")
    page.get_by_role("button", name="Hide advanced options").click()
    expect(page.get_by_role("button", name="Advanced…")).to_have_attribute("aria-expanded", "false")
    expect(page.locator("#setupBackend")).to_be_hidden()
    page.get_by_role("button", name="Advanced…").click()
    page.locator("#setupBackend").select_option("cpu")
    page.get_by_role("button", name="Use CPU and open desktop app").click()
    assert page.evaluate("launcherCalls") == ["inspect", ["start", False, "desktop", False, "cpu"]]
    page.reload()
    plan.update(toolMode="songwriter", engine="D:/Existing ACE", compatibility="reuse", backend=None,
                songwriterModelSizes={"qwen3:4b": 2.5, "qwen3:1.7b": 1.4})
    page.evaluate("p => sendPlan(p)", plan)
    expect(page.get_by_role("heading", name="Manage music tools")).to_be_visible()
    expect(page.locator("#songwriter")).to_be_checked()
    expect(page.get_by_role("button", name="Continue in browser instead")).to_be_hidden()
    page.locator("#songwriterModel").select_option("qwen3:1.7b")
    expect(page.locator("#downloads")).to_have_text("About 1.4 GB of models")
    page.get_by_role("button", name="Install selected tools").click()
    assert page.evaluate("launcherCalls") == ["inspect", ["start", True, "tools", False, None]]
    browser.close()
