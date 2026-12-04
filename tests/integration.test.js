// Minimal Chrome MV3 API mock to test src/background.js end-to-end in real Chromium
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

function makeStorageArea(backing) {
  return {
    async get(key) {
      if (typeof key === "string") return { [key]: backing[key] };
      return { ...backing };
    },
    async set(obj) {
      Object.assign(backing, obj);
    }
  };
}

globalThis.chrome = {
  runtime: {
    getURL: (p) => `chrome-extension://test-ext-id/${p.replace(/^\/+/, "")}`,
    onInstalled: { addListener: () => {} },
    onStartup: { addListener: () => {} },
    onMessage: {
      addListener: (fn) => {
        messageHandler = fn;
      }
    }
  },
  storage: {
    local: makeStorageArea(localStore),
    session: makeStorageArea(sessionStore)
  },
  declarativeNetRequest: {
    async getDynamicRules() {
      return [...dynamicRules];
    },
    async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
      const removeSet = new Set(removeRuleIds);
      dynamicRules = dynamicRules.filter((r) => !removeSet.has(r.id)).concat(addRules);
    }
  },
  alarms: {
    onAlarm: {
      addListener: (fn) => {
        alarmHandler = fn;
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
    onUpdated: { addListener: () => {} },
    onRemoved: { addListener: () => {} },
    async query() {
      return openTabs.map((t) => ({ ...t }));
    },
    async update(tabId, props) {
      updatedTabs.push({ tabId, ...props });
      const found = openTabs.find((t) => t.id === tabId);
      if (found && props.url) found.url = props.url;
    }
  }
};

function dispatch(msg, sender = { tab: { id: 101 } }) {
  return new Promise((resolve) => {
    messageHandler(msg, sender, resolve);
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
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
  const res = await dispatch({ type: "ADD_DOMAIN", domain: "https://www.youtube.com/watch?v=1" });
  assert(res.ok && res.domain === "youtube.com", "ADD_DOMAIN failed");
  assert(
    dynamicRules.some((r) => r.condition.urlFilter === "||youtube.com^"),
    "Missing youtube DNR rule"
  );
  assert(
    updatedTabs.some((u) => u.tabId === 101 && u.url.includes("blocked.html?domain=youtube.com")),
    "Open youtube tab was not redirected"
  );
  assert(!updatedTabs.some((u) => u.tabId === 103), "MDN tab should not be redirected");
});

await test("CREATE_GROUP with 2h timer blocks matching open tabs and schedules group alarm", async () => {
  updatedTabs.length = 0;
  const res = await dispatch({
    type: "CREATE_GROUP",
    name: "Estudio profundo",
    mode: "timer",
    durationMinutes: 120,
    domains: ["reddit.com", "youtube.com"]
  });
  assert(res.ok && res.groupId, "CREATE_GROUP failed");
  studyGroupId = res.groupId;

  assert(alarms.has(`group:${studyGroupId}`), "Missing group timer alarm");
  assert(
    dynamicRules.some((r) => r.condition.urlFilter === "||reddit.com^"),
    "Missing reddit DNR rule"
  );
  assert(
    updatedTabs.some((u) => u.tabId === 102 && u.url.includes("blocked.html?domain=reddit.com")),
    "Open reddit tab was not redirected on timed group creation"
  );
});

await test("Anti-impulse rules on active groups: extend works, shorten/delete/remove rejected", async () => {
  const before = localStore.focusGuardState.groups.find((g) => g.id === studyGroupId).blockedUntil;

  const ext = await dispatch({
    type: "EXTEND_GROUP_TIMER",
    groupId: studyGroupId,
    addMinutes: 30
  });
  assert(ext.ok, "EXTEND_GROUP_TIMER should succeed");
  const after = localStore.focusGuardState.groups.find((g) => g.id === studyGroupId).blockedUntil;
  assert(after > before, "Timer should be extended");

  const shorten = await dispatch({
    type: "ACTIVATE_GROUP",
    groupId: studyGroupId,
    mode: "timer",
    durationMinutes: 10
  });
  assert(shorten.ok === false && shorten.code === "GROUP_PROTECTED", "Shortening timer must be blocked");

  const downgradePerm = await dispatch({
    type: "ACTIVATE_GROUP",
    groupId: "general",
    mode: "timer",
    durationMinutes: 60
  });
  assert(
    downgradePerm.ok === false && downgradePerm.code === "GROUP_PROTECTED",
    "Downgrading permanent group to timer must be blocked"
  );

  const remActive = await dispatch({
    type: "REMOVE_DOMAIN_INACTIVE",
    groupId: studyGroupId,
    domain: "reddit.com"
  });
  assert(remActive.ok === false && remActive.code === "GROUP_PROTECTED", "Removing from active group must be blocked");

  const delActive = await dispatch({
    type: "DELETE_GROUP_INACTIVE",
    groupId: studyGroupId
  });
  assert(delActive.ok === false && delActive.code === "GROUP_PROTECTED", "Deleting active group must be blocked");
});

await test("Expiring timed group alarm turns group off, unblocks exclusive domains, keeps permanent overlap blocked", async () => {
  const g = localStore.focusGuardState.groups.find((x) => x.id === studyGroupId);
  g.blockedUntil = Date.now() - 1000;
  alarmHandler({ name: `group:${studyGroupId}` });
  await new Promise((r) => setTimeout(r, 80));

  const refreshed = await dispatch({ type: "GET_STATE" });
  const study = refreshed.state.groups.find((x) => x.id === studyGroupId);
  assert(study.mode === "off" && study.blockedUntil === null, "Expired group should transition to off");
  assert(!dynamicRules.some((r) => r.condition.urlFilter === "||reddit.com^"), "reddit.com should be unblocked");
  assert(dynamicRules.some((r) => r.condition.urlFilter === "||youtube.com^"), "youtube.com must remain blocked by permanent group");

  // Inactive group allows instant domain removal & deletion
  const remOff = await dispatch({
    type: "REMOVE_DOMAIN_INACTIVE",
    groupId: studyGroupId,
    domain: "reddit.com"
  });
  assert(remOff.ok, "Removing domain from inactive group should succeed");

  const delOff = await dispatch({
    type: "DELETE_GROUP_INACTIVE",
    groupId: studyGroupId
  });
  assert(delOff.ok, "Deleting inactive group should succeed");
});

await test("SET_INITIAL_PIN, temporary 5m unlock + expiry re-block, and deactivate_group via challenge", async () => {
  const r1 = await dispatch({ type: "SET_INITIAL_PIN", pin: "2468" });
  assert(r1.ok && r1.state.settings.hasPin === true, "Initial PIN should succeed");

  // Challenge to unlock youtube.com for 5 min
  const start = await dispatch({ type: "START_CHALLENGE", action: "unlock", domain: "youtube.com" });
  assert(start.ok && start.blockingGroups.length === 1, "START_CHALLENGE should list blocking groups");

  const fast = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: start.challengeId,
    pin: "2468",
    durationMinutes: 5
  });
  assert(fast.ok === false && fast.code === "TOO_FAST", "Too-fast attempt must be rejected");

  sessionStore.fgChallenges[start.challengeId].startedAt = Date.now() - 25_000;

  const wrongPin = await dispatch({
    type: "VERIFY_PIN_STEP",
    challengeId: start.challengeId,
    pin: "0000"
  });
  assert(wrongPin.ok === false && wrongPin.code === "INVALID_PIN", "Wrong PIN must be rejected");

  const unlocked = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: start.challengeId,
    pin: "2468",
    durationMinutes: 5
  });
  assert(unlocked.ok && dynamicRules.length === 0, "Unlock should temporarily clear DNR rule");

  // Expire temporary unlock alarm -> tab re-blocked
  openTabs[0].url = "https://www.youtube.com/shorts/xyz";
  updatedTabs.length = 0;
  localStore.focusGuardState.unlocks["youtube.com"] = Date.now() - 1000;
  alarmHandler({ name: "unlock:youtube.com" });
  await new Promise((r) => setTimeout(r, 80));
  assert(dynamicRules.length === 1, "DNR rule should be restored after unlock expiry");
  assert(
    updatedTabs.some((u) => u.tabId === 101 && u.url.includes("blocked.html?domain=youtube.com")),
    "Open tab should be re-blocked after unlock expiry"
  );

  // Deactivate permanent General group via challenge
  const dStart = await dispatch({
    type: "START_CHALLENGE",
    action: "deactivate_group",
    groupId: "general"
  });
  sessionStore.fgChallenges[dStart.challengeId].startedAt = Date.now() - 25_000;
  const dDone = await dispatch({
    type: "COMPLETE_CHALLENGE",
    challengeId: dStart.challengeId,
    pin: "2468"
  });
  assert(dDone.ok, "deactivate_group challenge should succeed");
  assert(dDone.state.groups[0].mode === "off", "General group should now be off");
  assert(dynamicRules.length === 0, "All DNR rules should be cleared when no group is active");
});

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
const lines = [
  `FocusGuard Integration Suite: ${passed} passed, ${failed} failed`,
  ...results.map((r) => (r.ok ? `PASS: ${r.name}` : `FAIL: ${r.name}\n  ${r.error}`))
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
