"""Exercise the bulk-selection UI against the actual library routes."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import subprocess
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[2]
ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"]

with TemporaryDirectory() as data, sync_playwright() as playwright:
    folder = Path(data)
    jobs = []
    for index, track_id in enumerate(ids, 1):
        (folder / f"{track_id}.wav").write_bytes(b"RIFF" + b"\0" * 40)
        jobs.append({"id": track_id, "status": "done", "format": "wav",
                     "draft": {"title": f"Track {index}"}})
    (folder / "state.json").write_text(json.dumps({"draft": {}, "settings": {}, "jobs": jobs}))
    host = subprocess.Popen(
        ["node", "-e", "require('./src/server.cjs').createHost({dir:process.argv[1],port:0}).start().then(console.log)", data],
        cwd=root, stdout=subprocess.PIPE, text=True,
    )
    try:
        browser = playwright.chromium.launch(
            executable_path=os.environ.get("CHROMIUM", "/usr/bin/chromium"),
            args=["--no-sandbox", "--disable-dev-shm-usage"])
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.goto(host.stdout.readline().strip())
        page.click("#selectionToggle")
        for index in (1, 2):
            page.get_by_role("button", name=f"Select Track {index}", exact=True).click()
        expect(page.locator("#selectionCount")).to_have_text("2 selected")
        page.click("#batchDelete")
        page.click("#cancelDelete")
        expect(page.locator("#selectionToggle")).to_have_text("Exit selection")
        expect(page.locator("#selectionCount")).to_have_text("2 selected")

        # Protect one item temporarily to simulate a partial response.
        def partial(route):
            request = route.request.post_data_json
            if request.get("preview"):
                route.continue_()
            else:
                route.fulfill(json={"succeeded": 1, "failed": 1, "results": [
                    {"ok": True, "id": ids[0]},
                    {"ok": False, "id": ids[1], "error": "Protected fixture"}
                ]})
        page.route("**/api/library/batch", partial)
        page.click("#batchDelete")
        page.click("#applyDelete")
        expect(page.locator("#selectionToggle")).to_have_text("Exit selection")
        expect(page.locator("#selectionCount")).to_have_text("1 selected")
        expect(page.locator("#batchStatus")).to_contain_text("Protected fixture")
        page.unroute("**/api/library/batch", partial)

        # Retry the remaining selection with the real library route.
        page.click("#batchDelete")
        page.click("#applyDelete")
        expect(page.locator("#selectionToggle")).to_have_text("Select songs")
        expect(page.locator("#batchControls")).to_be_hidden()
        expect(page.get_by_text("1 completed; 0 failed.")).to_be_visible()
        assert (folder / f"{ids[1]}.wav").is_file(), "Removing from the library preserves audio"
        expect(page.locator(".track")).to_have_count(1)
        page.click("#selectionToggle")
        page.get_by_role("button", name="Select Track 1", exact=True).click()
        page.click("#batchDelete")
        page.locator("#deleteDisk").check()
        page.locator("#confirmDelete").check()
        page.click("#applyDelete")
        expect(page.locator("#selectionToggle")).to_have_text("Select songs")
        expect(page.locator(".track")).to_have_count(0)
        assert not (folder / f"{ids[0]}.wav").exists(), "Permanent deletion removes the audio file"
        browser.close()
        print("Bulk selection: cancel, partial result, real library removal and permanent deletion verified")
    finally:
        host.terminate()
        host.wait(timeout=10)
