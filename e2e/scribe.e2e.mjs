// End-to-end check in a real browser.
//   node e2e/scribe.e2e.mjs nokeys   main screen works and says "key not set"
//   node e2e/scribe.e2e.mjs demo     plays the sample consult through the hosted demo
//   node e2e/scribe.e2e.mjs own      same, with SARVAM_KEY and GEMINI_KEY from the environment
// APP_URL (default http://127.0.0.1:3123). CDP_URL: attach to a running Chrome instead of launching one.
import { chromium } from "playwright-core";

const mode = process.argv[2] || "nokeys";
const appUrl = process.env.APP_URL || "http://127.0.0.1:3123";
const shots = process.env.SHOTS_DIR || ".";

const browser = process.env.CDP_URL
  ? await chromium.connectOverCDP(process.env.CDP_URL)
  : await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const failed = [];
page.on("response", async (r) => {
  if (r.url().includes("/api/") && r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname} ${(await r.text().catch(() => "")).slice(0, 120)}`);
});
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) process.exitCode = 1;
};

try {
  await page.goto(appUrl, { waitUntil: "networkidle" });
  check(await page.getByRole("dialog").isVisible(), "first visit asks how to run it");

  if (mode === "nokeys") {
    await page.getByTestId("mode-own").check();
    await page.getByTestId("save-settings").click();
    await page.getByTestId("key-missing").waitFor();
    const msg = await page.getByTestId("key-missing").innerText();
    check(/Sarvam key not set/.test(msg) && /Gemini key not set/.test(msg), `own mode without keys says: "${msg.split(".")[0]}"`);
    await page.getByTestId("start").click();
    check(await page.getByRole("dialog").isVisible(), "Start without keys opens the keys dialog instead of recording");
    await page.getByTestId("mode-demo").check();
    await page.getByTestId("save-settings").click();
    await page.waitForTimeout(500);
    const demoMsg = (await page.getByTestId("key-missing").innerText().catch(() => "")) || "(none)";
    console.log(`INFO  demo mode on this server says: ${demoMsg}`);
    check(await page.getByTestId("pdf").isVisible(), "prescription panel is on screen");
    check((await page.getByTestId("start").innerText()).includes("Start"), "Start button is on screen");
    await page.screenshot({ path: `${shots}/nokeys.png` });
  } else {
    if (mode === "own") {
      await page.getByTestId("mode-own").check();
      await page.getByTestId("sarvam-key").fill(process.env.SARVAM_KEY || "");
      await page.getByTestId("gemini-key").fill(process.env.GEMINI_KEY || "");
    } else {
      await page.getByTestId("mode-demo").check();
    }
    await page.getByTestId("save-settings").click();
    const t0 = Date.now();
    await page.getByTestId("sample").click();
    await page.getByTestId("stop").waitFor({ timeout: 10000 });
    console.log("INFO  sample consult playing (73 s)");
    let firstMedAt = 0;
    let firstTextAt = 0;
    while (Date.now() - t0 < 180000) {
      const meds = Number((await page.getByTestId("med-count").innerText()).split(" ")[0]);
      const text = await page.getByTestId("transcript").innerText();
      if (!firstTextAt && !/appears here/.test(text)) firstTextAt = Date.now() - t0;
      if (!firstMedAt && meds > 0) firstMedAt = Date.now() - t0;
      if (await page.getByText("Final pass done").isVisible()) break;
      await page.waitForTimeout(1000);
    }
    const doneAt = Date.now() - t0;
    const err = (await page.getByTestId("error").innerText().catch(() => "")) || "";
    check(!err, `no error banner${err ? `: ${err}` : ""}`);
    const chunks = Number(await page.getByTestId("chunks").innerText());
    const drafts = Number(await page.getByTestId("drafts").innerText());
    const meds = Number((await page.getByTestId("med-count").innerText()).split(" ")[0]);
    const transcript = await page.getByTestId("transcript").innerText();
    check(chunks >= 4, `audio cut into ${chunks} chunks at pauses`);
    check(transcript.length > 100, `transcript has ${transcript.length} characters`);
    check(drafts >= 2, `${drafts} drafts (live + final)`);
    check(meds >= 3, `${meds} medicines on the prescription (sample names 3)`);
    console.log(`TIME  first text ${(firstTextAt / 1000).toFixed(1)} s · first medicine ${(firstMedAt / 1000).toFixed(1)} s · final note ${(doneAt / 1000).toFixed(1)} s (audio 73 s)`);
    const badge = await page.getByTestId("mode-badge").innerText();
    console.log(`INFO  ${badge}`);
    await page.screenshot({ path: `${shots}/${mode}.png` });
  }
  if (failed.length) console.log(`INFO  failed API calls (a retry may have recovered them):\n      ${failed.join("\n      ")}`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} finally {
  await context.close();
  await browser.close(); // with CDP this only disconnects; the shared Chrome keeps running
}
