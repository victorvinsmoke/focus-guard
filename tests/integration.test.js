const localStore = {};
const sessionStore = {};
let dynamicRules = [];
const alarms = new Map();
const openTabs = [
  { id: 101, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  { id: 102, url: "https://www.reddit.com/r/studying" },
  { id: 103, url: "https://developer.mozilla.org/en-US/" }
];
const updatedTabs = [];
let messageHandler = null;
let alarmHandler = null;

function createStorageMock(backingStore) {
  return {
    async get(key) {
      if (typeof key === "string") return { [key]: backingStore[key] };
      return { ...backingStore };
    },
    async set(entries) {
      Object.assign(backingStore, entries);
    }
  };
}

globalThis.chrome = {
  runtime: {
    getURL: (path) => `chrome-extension://test-ext-id/${path.replace(/^\/+/, "")}`,
    onInstalled: { addListener: () => {} },
    onStartup: { addListener: () => {} },
    onMessage: {
      addListener: (listener) => {
        messageHandler = listener;
      }
    }
  },
  storage: {
    local: createStorageMock(localStore),
    session: createStorageMock(sessionStore)
  },
  declarativeNetRequest: {
    async getDynamicRules() {
      return [...dynamicRules];
    },
    async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
      const removedIds = new Set(removeRuleIds);
      dynamicRules = dynamicRules.filter((rule) => !removedIds.has(rule.id)).concat(addRules);
    }
  },
  alarms: {
    onAlarm: {
      addListener: (listener) => {
        alarmHandler = listener;
      }
    },
    async getAll() {
      return Array.from(alarms.entries()).map(([name, scheduledTime]) => ({
        name,
        scheduledTime
      }));
    },
    async create(name, { when }) {
      alarms.set(name, when);
    },
    async clear(name) {
      alarms.delete(name);
    }
  },
  action: {
    async setBadgeText() {},
    async setBadgeBackgroundColor() {}
  },
  tabs: {
    onActivated: { addListener: () => {} },
    onUpdated: { addListener: () => {} },
    onRemoved: { addListener: () => {} },
    async query() {
      return openTabs.map((tab) => ({ ...tab }));
    },
    async update(tabId, props) {
      updatedTabs.push({ tabId, ...props });
      const existingTab = openTabs.find((tab) => tab.id === tabId);
      if (existingTab && props.url) existingTab.url = props.url;
    }
  },
  windows: {
    onFocusChanged: { addListener: () => {} },
    async getLastFocused() {
      return { focused: false, tabs: [] };
    }
  }
};

function dispatch(message, sender = { tab: { id: 101 } }) {
  return new Promise((resolve) => {
    messageHandler(message, sender, resolve);
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err?.stack || String(err) });
  }
}

await import("../src/background.js");

let studyGroupId = null;

await test("ADD_DOMAIN blocks site in default permanent group and redirects open tab", async () => {
  const response = await dispatch({
    type: "ADD_DOMAIN",
    domain: "https://www.youtube.com/watch?v=1"
  });
  assert(response.ok && response.domain === "youtube.com", "ADD_DOMAIN failed");
  assert(
    dynamicRules.some((rule) => rule.condition.urlFilter === "||youtube.com^"),
    "Missing youtube DNR rule"
  );
  assert(
    updatedTabs.some((update) => update.tabId === 101 && update.url.includes("blocked.html?domain=youtube.com")),
    "Open youtube tab was not redirected"
  );
  assert(!updatedTabs.some((update) => update.tabId === 103), "MDN tab should not be redirected");
});

await test("CREATE_GROUP with 2h timer blocks matching open tabs and schedules group alarm", async () => {
  updatedTabs.length = 0;
  const response = await dispatch({
    type: "CREATE_GROUP",
    name: "Estudio profundo",
    mode: "timer",
    durationMinutes: 120,
    domains: ["reddit.com", "youtube.com"]
  });
  assert(response.ok && response.groupId, "CREATE_GROUP failed");
  studyGroupId = response.groupId;

  assert(alarms.has(`group:${studyGroupId}`), "Missing group timer alarm");
  assert(
    dynamicRules.some((rule) => rule.condition.urlFilter === "||reddit.com^"),
    "Missing reddit DNR rule"
  );
  assert(
    updatedTabs.some((update) => update.tabId === 102 && update.url.includes("blocked.html?domain=reddit.com")),
    "Open reddit tab was not redirected on timed group creation"
  );
});

await test("Anti-impulse rules on active groups: extend works, shorten/delete/remove rejected", async () => {
  const beforeUntil = localStore.focusGuardState.groups.find(
    (group) => group.id === studyGroupId
  ).blockedUntil;

  const extendResponse = await dispatch({
    type: "EXTEND_GROUP_TIMER",
    groupId: studyGroupId,
    addMinutes: 30
  });
  assert(extendResponse.ok, "EXTEND_GROUP_TIMER should succeed");
  const afterUntil = localStore.focusGuardState.groups.find(
    (group) => group.id === studyGroupId
  ).blockedUntil;
  assert(afterUntil > beforeUntil, "Timer should be extended");

  const shortenResponse = await dispatch({
    type: "ACTIVATE_GROUP",
    groupId: studyGroupId,
    mode: "timer",
    durationMinutes: 10
  });
  assert(
    shortenResponse.ok === false && shortenResponse.code === "GROUP_PROTECTED",
    "Shortening timer must be blocked"
  );

  const downgradeResponse = await dispatch({
    type: "ACTIVATE_GROUP",
    groupId: "general",
    mode: "timer",
    durationMinutes: 60
  });
  assert(
    downgradeResponse.ok === false && downgradeResponse.code === "GROUP_PROTECTED",
    "Downgrading permanent group to timer must be blocked"
  );

  const removeActiveResponse = await dispatch({
    type: "REMOVE_DOMAIN_INACTIVE",
    groupId: studyGroupId,
    domain: "reddit.com"
  });
  assert(
    removeActiveResponse.ok === false && removeActiveResponse.code === "GROUP_PROTECTED",
    "Removing from active group must be blocked"
  );

  const deleteActiveResponse = await dispatch({
    type: "DELETE_GROUP_INACTIVE",
    groupId: studyGroupId
  });
  assert(
    deleteActiveResponse.ok === false && deleteActiveResponse.code === "GROUP_PROTECTED",
    "Deleting active group must be blocked"
  );
});

await test("Expiring timed group alarm turns group off, unblocks exclusive domains, keeps permanent overlap blocked", async () => {
  const studyGroup = localStore.focusGuardState.groups.find((group) => group.id === studyGroupId);
  studyGroup.blockedUntil = Date.now() - 1000;
  alarmHandler({ name: `group:${studyGroupId}` });
  await new Promise((resolve) => setTimeout(resolve, 80));

  const refreshed = await dispatch({ type: "GET_STATE" });
  const updatedStudy = refreshed.state.groups.find((group) => group.id === studyGroupId);
  assert(updatedStudy.mode === "off" && updatedStudy.blockedUntil === null, "Expired group should transition to off");
  assert(!dynamicRules.some((rule) => rule.condition.urlFilter === "||reddit.com^"), "reddit.com should be unblocked");
  assert(
    dynamicRules.some((rule) => rule.condition.urlFilter === "||youtube.com^"),
    "youtube.com must remain blocked by permanent group"
  );

  const removeInactiveResponse = await dispatch({
    type: "REMOVE_DOMAIN_INACTIVE",
    groupId: studyGroupId,
    domain: "reddit.com"
  });
  assert(removeInactiveResponse.ok, "Removing domain from inactive group should succeed");

  const deleteInactiveResponse = await dispatch({
    type: "DELETE_GROUP_INACTIVE",
    groupId: studyGroupId
  });
  assert(deleteInactiveResponse.ok, "Deleting inactive group should succeed");
});

await test("SET_INITIAL_PIN, temporary 5m unlock + expiry re-block, and deactivate_group via challenge", async () => {
  const pinResponse = await dispatch({ type: "SET_INITIAL_PIN", pin: "2468" });
  assert(pinResponse.ok && pinResponse.state.settings.hasPin === true, "Initial PIN should succeed");

  const challengeStart = await dispatch({
    type: "START_CHALLENGE",
    action: "unlock",
    domain: "youtube.com"
  });
  assert(
    challengeStart.ok && challengeStart.blockingGroups.length === 1,
    "START_CHALLENGE should list blocking groups"
  );

  const tooFastResponse = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: challengeStart.challengeId,
    pin: "2468",
    durationMinutes: 5
  });
  assert(
    tooFastResponse.ok === false && tooFastResponse.code === "TOO_FAST",
    "Too-fast attempt must be rejected"
  );

  sessionStore.fgChallenges[challengeStart.challengeId].startedAt = Date.now() - 25_000;

  const wrongPinResponse = await dispatch({
    type: "VERIFY_PIN_STEP",
    challengeId: challengeStart.challengeId,
    pin: "0000"
  });
  assert(
    wrongPinResponse.ok === false && wrongPinResponse.code === "INVALID_PIN",
    "Wrong PIN must be rejected"
  );

  const unlockResponse = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: challengeStart.challengeId,
    pin: "2468",
    durationMinutes: 5
  });
  assert(unlockResponse.ok && dynamicRules.length === 0, "Unlock should temporarily clear DNR rule");

  openTabs[0].url = "https://www.youtube.com/shorts/xyz";
  updatedTabs.length = 0;
  localStore.focusGuardState.unlocks["youtube.com"] = Date.now() - 1000;
  alarmHandler({ name: "unlock:youtube.com" });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert(dynamicRules.length === 1, "DNR rule should be restored after unlock expiry");
  assert(
    updatedTabs.some((update) => update.tabId === 101 && update.url.includes("blocked.html?domain=youtube.com")),
    "Open tab should be re-blocked after unlock expiry"
  );

  const deactivateStart = await dispatch({
    type: "START_CHALLENGE",
    action: "deactivate_group",
    groupId: "general"
  });
  sessionStore.fgChallenges[deactivateStart.challengeId].startedAt = Date.now() - 25_000;
  const deactivateDone = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: deactivateStart.challengeId,
    pin: "2468"
  });
  assert(deactivateDone.ok, "deactivate_group challenge should succeed");
  assert(deactivateDone.state.groups[0].mode === "off", "General group should now be off");
  assert(dynamicRules.length === 0, "All DNR rules should be cleared when no group is active");
});

await test("Daily limit enforces 5-min max extra after exhaustion and protects limit increases/removal", async () => {
  const set30 = await dispatch({ type: "SET_DAILY_LIMIT", domain: "youtube.com", limitMinutes: 30 });
  assert(set30.ok && set30.state.dailyLimits["youtube.com"] === 30, "Setting daily limit failed");

  // Tightening to 20 min is immediate
  const tighten20 = await dispatch({ type: "SET_DAILY_LIMIT", domain: "youtube.com", limitMinutes: 20 });
  assert(tighten20.ok && tighten20.state.dailyLimits["youtube.com"] === 20, "Lowering daily limit should be instant");

  // Increasing to 60 min without challenge must be rejected
  const raise60 = await dispatch({ type: "SET_DAILY_LIMIT", domain: "youtube.com", limitMinutes: 60 });
  assert(raise60.ok === false && raise60.code === "LIMIT_PROTECTED", "Increasing daily limit must require filters");

  // Exhaust 20 min quota via simulated active session + quota alarm
  sessionStore.fgActiveQuotaSession = { domain: "youtube.com", startedAt: Date.now() - 21 * 60_000 };
  alarmHandler({ name: "quota:youtube.com" });
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert(
    dynamicRules.some((rule) => rule.condition.urlFilter === "||youtube.com^"),
    "Exhausted daily limit should add DNR block rule"
  );

  // Unlock challenge must reject 10 min and allow strictly 5 min extra
  const startUnlock = await dispatch({ type: "START_CHALLENGE", action: "unlock", domain: "youtube.com" });
  assert(startUnlock.ok && startUnlock.quotaExhausted === true, "Challenge should report quotaExhausted");
  sessionStore.fgChallenges[startUnlock.challengeId].startedAt = Date.now() - 25_000;

  const try10Min = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: startUnlock.challengeId,
    pin: "2468",
    durationMinutes: 10
  });
  assert(try10Min.ok === false, "Quota-exhausted unlock must reject >5 minutes");

  const ok5Min = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: startUnlock.challengeId,
    pin: "2468",
    durationMinutes: 5
  });
  assert(ok5Min.ok === true, "Quota-exhausted unlock should allow 5 min extra");

  // Remove limit via challenge
  const startRemove = await dispatch({ type: "START_CHALLENGE", action: "remove_limit", domain: "youtube.com" });
  sessionStore.fgChallenges[startRemove.challengeId].startedAt = Date.now() - 25_000;
  const removed = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: startRemove.challengeId,
    pin: "2468"
  });
  assert(removed.ok && removed.state.dailyLimits["youtube.com"] === undefined, "remove_limit failed");
});

const passed = results.filter((entry) => entry.ok).length;
const failed = results.filter((entry) => !entry.ok).length;
const lines = [
  `FocusGuard Integration Suite: ${passed} passed, ${failed} failed`,
  ...results.map((entry) =>
    entry.ok ? `PASS: ${entry.name}` : `FAIL: ${entry.name}\n  ${entry.error}`
  )
];

document.getElementById("test-output").textContent = lines.join("\n");
document.body.dataset.testStatus = failed === 0 ? "PASS" : "FAIL";

if (new URLSearchParams(window.location.search).get("report") === "1") {
  fetch("/__test_report__", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ passed, failed, output: lines.join("\n") })
  }).catch(() => {});
}
