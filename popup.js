// popup.js

const PROGRESS_URL_PATTERN = /beastacademy\.com\/parent\/students\/\d+\/progress\/\d+\/\d+/;

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function loadSettings() {
  return new Promise(resolve => {
    chrome.storage.sync.get(
      { masteryPct: 83, lastN: 3, minAttempts: 3 },
      resolve
    );
  });
}

async function saveSettings(settings) {
  return new Promise(resolve => {
    chrome.storage.sync.set(settings, resolve);
  });
}

async function init() {
  const settings = await loadSettings();
  document.getElementById("masteryPct").value  = settings.masteryPct;
  document.getElementById("lastN").value        = settings.lastN;
  document.getElementById("minAttempts").value  = settings.minAttempts;

  const tab = await getCurrentTab();
  const onBAPage = tab?.url && PROGRESS_URL_PATTERN.test(tab.url);

  const dot  = document.getElementById("statusDot");
  const text = document.getElementById("statusText");

  if (onBAPage) {
    dot.className  = "dot active";
    text.textContent = "Active on this progress page";
  } else {
    dot.className  = "dot inactive";
    text.textContent = "Navigate to a BA progress page";
  }

  document.getElementById("btnRefresh").disabled = !onBAPage;

  // Save button
  document.getElementById("btnSave").addEventListener("click", async () => {
    const newSettings = {
      masteryPct:  parseInt(document.getElementById("masteryPct").value, 10),
      lastN:       parseInt(document.getElementById("lastN").value, 10),
      minAttempts: parseInt(document.getElementById("minAttempts").value, 10),
    };
    await saveSettings(newSettings);

    const flash = document.getElementById("savedFlash");
    flash.classList.add("show");
    setTimeout(() => flash.classList.remove("show"), 1800);

    // If on BA page, trigger a re-injection with new settings
    if (onBAPage && tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: "BA_REINJECT" });
    }
  });

  // Re-inject button
  document.getElementById("btnRefresh").addEventListener("click", async () => {
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: "BA_REINJECT" });
      window.close();
    }
  });
}

init();
