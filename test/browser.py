"""Run with python3 test/browser.py and Playwright. No agency requests or user storage."""
import json, os
from threading import Thread
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from shutil import which
from playwright.sync_api import sync_playwright, expect
from pathlib import Path

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

server = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/"
key = "fyf-state-v4"
errors = []

def go(page, view):
    page.evaluate("view => { location.hash = view }", view)
    expect(page.locator("body")).to_have_attribute("data-screen", view)

def saved(page):
    expect(page.locator("#saveStatus")).to_have_text("Saved on this device")

def get(page):
    return page.evaluate("k => JSON.parse(localStorage.getItem(k))", key)

with sync_playwright() as pw:
    executable = os.getenv("BROWSER_BIN")
    if not executable and not Path(pw.chromium.executable_path).exists():
        executable = which("google-chrome") or which("chromium")
    browser = pw.chromium.launch(executable_path=executable)
    context = browser.new_context()
    context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
    context.on("page", lambda p: p.on("pageerror", lambda e: errors.append(str(e))))
    a = context.new_page()
    a.set_default_timeout(4000)
    a.goto(url)
    assert not errors, errors
    assert a.locator("article").count() == 67
    a.fill("#homeQuery", "Illinois")
    a.click("#homeSearch button")
    expect(a.locator("#st-il-icash")).to_be_visible()
    expect(a.locator("#st-mi-unclaimed")).to_be_hidden()
    a.click("#resetFilters")
    expect(a.locator("article:visible")).to_have_count(8)
    a.click("#loadMore")
    expect(a.locator("article:visible")).to_have_count(16)
    for source, status in [("missingmoney","possible"), ("il-icash","received")]:
        a.select_option("#st-"+source, status)
        a.fill("#amt-"+source, "100")
        a.fill("#ref-"+source, "C1")
    saved(a)
    expect(a.locator("#t-received")).to_have_text("$100.00")
    expect(a.locator("#t-potential")).to_have_text("$0.00")
    a.fill("#notes-il-icash","x"*2009)
    a.fill("#ref-il-icash","X"*81)
    saved(a)
    a.reload()
    assert a.input_value("#notes-il-icash") == "x"*2009
    assert a.input_value("#ref-il-icash") == "X"*81
    b = context.new_page()
    b.goto(url+"#directory")
    a.fill("#notes-il-icash","Newer")
    saved(a)
    b.fill("#notes-mi-unclaimed","Michigan")
    saved(b)
    assert get(b)["data"]["records"]["il-icash"]["notes"] == "Newer"
    a.reload()
    a.click('[data-id="il-icash"] .add-claim')
    claim = a.locator('[data-id="il-icash"] .track').nth(1)
    claim.locator("select").select_option("approved")
    claim.locator(".amt").fill("90")
    claim.locator('[id^="payment-"]').fill("25.26")
    claim.get_by_text("Record payment").click()
    saved(a)
    expect(a.locator("#t-received")).to_have_text("$125.26")
    expect(a.locator("#t-approved")).to_have_text("$64.74")
    before = get(a)
    go(a,"settings")
    a.click("#openRestore")
    a.fill("#restoreText",json.dumps(dict(format="findyourfunds-backup", version=1, encrypted=False)))
    a.click("#restoreGo")
    expect(a.locator("#toolMsg")).to_have_class("error")
    assert a.is_hidden("#confirmRestore") and before == get(a)
    a.fill("#restoreText",json.dumps(dict(format="findyourfunds-backup",version=1,encrypted=False,data=dict(records={},profile=dict(music=True)))))
    a.click("#restoreGo")
    with a.expect_navigation():
        a.click("#confirmRestore")
    assert get(a)["data"]["profile"] == {"music": True}
    a.on("dialog",lambda d:d.accept())
    with a.expect_navigation():
        a.click("#undoRestore")
    assert before["data"] == get(a)["data"]
    a.click("#openClear")
    with a.expect_navigation():
        a.click("#clearGo")
    b.fill("#notes-il-icash","stale")
    expect(b.locator("#saveStatus")).to_contain_text("Unsaved")
    assert get(a)["data"] == dict(records={},profile={})
    b.close()
    print("Ledger, payments, storage, two tabs, preview, undo and clearing passed")
    for width in [375, 1280]:
        a.set_viewport_size({"width":width, "height":840})
        for view in ("home","directory","claims","files","settings","wages","banks","local"):
            go(a, view)
            assert a.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    # Delay an old request in the page, while serving the real committed files.
    a.evaluate("""() => {
        const original = window.fetch;
        window.fetch = async (path, opts) => {
            const response = await original(path, opts);
            if (/IL.json|failures.json/.test(path)) await new Promise(r => setTimeout(r, 400));
            return response;
        };
    }""")
    go(a,"wages")
    a.select_option("#wageState","IL")
    a.fill("#wageEmployer","PMD Securities")
    a.click("#wageGo")
    a.select_option("#wageState","MI")
    a.fill("#wageEmployer","City of Detroit Water")
    a.click("#wageGo")
    expect(a.locator("#wageResults")).to_contain_text("Detroit", ignore_case=True)
    a.wait_for_timeout(600)
    assert "PMD" not in a.inner_text("#wageResults")
    go(a,"banks")
    a.fill("#bankName","Washington Mutual")
    a.click("#bankGo")
    a.fill("#bankName","Silicon Valley Bank")
    a.click("#bankGo")
    expect(a.locator("#bankResults")).to_contain_text("Silicon Valley Bank")
    assert "Washington Mutual" not in a.inner_text("#bankResults")
    a.select_option("#bankState","WA")
    a.fill("#bankName","Washington Mutual")
    a.click("#bankGo")
    a.get_by_text("Try all states").click()
    expect(a.locator("#bankResults")).to_contain_text("Washington Mutual")
    expect(a.locator("#bankResults a").first).to_have_attribute("href","https://closedbanks.fdic.gov/funds/")
    go(a,"local")
    a.click("#localPanel summary")
    a.click("#chooseNone")
    a.locator("#placeChoices input").last.check()
    a.fill("#localLast","Test")
    csv = "Name,Amount,Check Date,City,State,Check\n"+"".join(f"Test Owner,33,01/01/2020,City,WI,{i}\n" for i in range(26))
    def respond(body):
        return lambda r: r.fulfill(status=200,body=body,headers={"access-control-allow-origin":"*","content-type":"text/csv"})
    a.route("https://www.arcgis.com/**",respond("<html>maintenance</html>"))
    a.click("#localGo")
    expect(a.locator("#localCoverage")).to_contain_text("couldn't search")
    a.route("https://www.arcgis.com/**",respond(csv))
    a.click("#localGo")
    expect(a.locator("#localStatus")).to_contain_text("26 possible")
    a.get_by_text("Show more (25 of 26)").click()
    assert a.locator("#localResults li h3").count() == 26
    print("Overlapping searches, official lookup, bad CSV and paging passed")

    def upload(target, body):
        a.set_input_files(target, {"name":"example.csv","mimeType":"text/csv","buffer":body.encode()})
    go(a,"files")
    a.select_option("#jurisdiction","il-icash")
    upload("#recordsFile","Owner Name,Property ID\nExample Person,09123")
    a.fill("#fileQuery","Person Example")
    a.click("#scanFile")
    expect(a.locator("#fileStatus")).to_contain_text("1 possible")
    a.click("#fileResults button")
    saved(a)
    assert get(a)["data"]["records"]["il-icash"]["ref"] == "09123"
    a.select_option("#fileMode","work")
    upload("#catalogFile","Title,ISWC\nFirst,T1234567890\nSecond,T1234567891")
    upload("#recordsFile","ISWC\nT1234567891")
    a.click("#scanFile")
    expect(a.locator("#fileStatus")).to_contain_text("1 absent")
    expect(a.locator("#fileResults h3")).to_have_text("First")
    a.select_option("#fileMode","recording")
    upload("#catalogFile","Title,ISRC\nFirst,USABC2600001")
    upload("#recordsFile","ISRC\nUSABC2600001")
    a.click("#scanFile")
    expect(a.locator("#fileStatus")).to_contain_text("0 absent")
    a.select_option("#fileMode","plan")
    a.fill("#fileQuery","Example")
    upload("#recordsFile","SPONSOR_DFE_NAME,PLAN_NAME\nExample Inc,Staff 401k")
    a.click("#scanFile")
    expect(a.locator("#fileResults h3")).to_contain_text("401k")
    a.click("#resetFile")
    assert not a.inner_text("#fileResults")
    print("Worker file scans, saving for review and reset passed")
    go(a,"home")
    a.click("#showSaved")
    expect(a.locator("article:visible")).to_have_count(1)
    assert not errors, errors
    browser.close()
