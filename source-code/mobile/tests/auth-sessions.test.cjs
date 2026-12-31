/* global __dirname */
/**
 * What signing in, restarting and signing out do for each mobile role.
 *
 * Storage keys and shapes are written out in full on purpose: phones already hold sessions saved
 * this way, so changing them would sign people out.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { launchApp, makeToken } = require("./helpers/app-harness.cjs");

const LOGIN = "POST /auth/mobile/login";
const REGISTER = "POST /auth/mobile/register";
const AGENT_SESSION = "GET /auth/agent/session";
const AGENT_LOGOUT = "POST /auth/agent/logout";
const AGENT_PASSWORD = "POST /auth/agent/change-password";

const AGENT = { id: 7, name: "R. Senanayake", phone: "0771234567", role: "Tea Collecting Agent" };

const ok = (body) => ({ status: 200, body });
const refused = (status, message, code) => ({ status, body: { message, code } });
const offline = () => {
  throw new TypeError("Network request failed");
};

function estateLogin(role) {
  return {
    accessToken: makeToken(role),
    user: { id: "3", name: "K. Perera", role, phone: "0771234567" },
  };
}

function savedEstateSession(role, token = makeToken(role)) {
  return {
    accessToken: token,
    user: JSON.stringify({ id: "3", name: "K. Perera", role, phone: "0771234567" }),
    mobileActiveRole: role,
  };
}

function savedCollectorSession(token = makeToken("CollectionAgent")) {
  return {
    collectorSession: JSON.stringify({ accessToken: token, role: "CollectionAgent", agent: AGENT }),
    mobileActiveRole: "CollectionAgent",
  };
}

/** A server that never answers: the request ends only when the app gives up on it. */
const silent = ({ signal } = {}) =>
  new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });

async function signIn(app) {
  await app.type("Phone number", "077 123 4567");
  await app.type("Password", "Password123!");
  await app.press("Sign in");
}

async function launch(t, options) {
  const app = await launchApp(options);
  t.after(() => app.close());
  return app;
}

const AREAS = ["(estate-owner)", "estate-manager", "teacollector"];
function assertOnlyOpen(app, area) {
  assert.deepEqual(AREAS.filter(app.canOpen), area ? [area] : []);
  assert.equal(app.canOpen("auth/login"), !area, "sign-in is only open to signed-out users");
}

// ---- estate owner -----------------------------------------------------------------------------

test("owner: signing in saves the session and opens the owner home", async (t) => {
  const result = estateLogin("Estate Owner");
  const app = await launch(t, { path: "auth/login", api: { [LOGIN]: ok(result) } });

  await signIn(app);

  assert.deepEqual(app.requests[0].body, { phone: "0771234567", password: "Password123!" });
  assert.equal(app.destination, "(estate-owner)/home");
  assertOnlyOpen(app, "(estate-owner)");
  assert.deepEqual(app.storage, {
    accessToken: result.accessToken,
    user: JSON.stringify(result.user),
    mobileActiveRole: "Estate Owner",
  });
});

test("owner: registering saves the same session as signing in", async (t) => {
  const result = estateLogin("Estate Owner");
  const app = await launch(t, { path: "auth/register", api: { [REGISTER]: ok(result) } });

  await app.type("Full name", "K. Perera");
  await app.type("Phone number", "0771234567");
  await app.type("NIC number", "199001234567");
  await app.type("Password", "Password123!");
  await app.type("Confirm password", "Password123!");
  await app.press("Create account");

  assert.equal(app.destination, "(estate-owner)/home");
  assertOnlyOpen(app, "(estate-owner)");
  assert.deepEqual(app.storage, {
    accessToken: result.accessToken,
    user: JSON.stringify(result.user),
    mobileActiveRole: "Estate Owner",
  });
});

test("owner: a restart opens the owner home without the network", async (t) => {
  const app = await launch(t, { storage: savedEstateSession("Estate Owner") });

  assert.equal(app.destination, "(estate-owner)/home");
  assertOnlyOpen(app, "(estate-owner)");
  assert.deepEqual(app.requests, []);
});

test("owner: a restart with an expired session goes to onboarding", async (t) => {
  const expired = makeToken("Estate Owner", { expiresInSeconds: -60 });
  const app = await launch(t, { storage: savedEstateSession("Estate Owner", expired) });

  assert.equal(app.destination, "(onboarding)");
  assertOnlyOpen(app, null);
});

test("owner: signing out clears the session, and a restart stays signed out", async (t) => {
  const app = await launch(t, { storage: savedEstateSession("Estate Owner") });
  await app.goTo("(estate-owner)/profile");
  await app.press("Sign out");

  assert.equal(app.destination, "auth/login");
  assertOnlyOpen(app, null);
  assert.deepEqual(app.storage, {});

  const restarted = await launch(t, { storage: app.storage });
  assert.equal(restarted.destination, "(onboarding)");
});

// ---- estate manager ---------------------------------------------------------------------------

test("manager: signing in saves the session and opens the manager home", async (t) => {
  const result = estateLogin("Estate Manager");
  const app = await launch(t, { path: "auth/login", api: { [LOGIN]: ok(result) } });

  await signIn(app);

  assert.equal(app.destination, "estate-manager");
  assertOnlyOpen(app, "estate-manager");
  assert.deepEqual(app.storage, {
    accessToken: result.accessToken,
    user: JSON.stringify(result.user),
    mobileActiveRole: "Estate Manager",
  });
});

test("manager: a restart opens the manager home without the network", async (t) => {
  const app = await launch(t, { storage: savedEstateSession("Estate Manager") });

  assert.equal(app.destination, "estate-manager");
  assertOnlyOpen(app, "estate-manager");
  assert.deepEqual(app.requests, []);
});

test("manager: every manager screen is inside the guarded folder", () => {
  const appDir = path.resolve(__dirname, "../src/app");
  assert.ok(fs.existsSync(path.join(appDir, "estate-manager/_layout.tsx")));
  // Expo Router opens any folder the root layout doesn't list to everyone.
  const layout = fs.readFileSync(path.join(appDir, "_layout.tsx"), "utf8");
  const roles = fs
    .readdirSync(path.resolve(__dirname, "../src/auth/roles"))
    .map((file) => fs.readFileSync(path.resolve(__dirname, "../src/auth/roles", file), "utf8"))
    .join("\n");
  const unguarded = fs
    .readdirSync(appDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !["auth", "services"].includes(entry.name))
    .map((entry) => entry.name)
    .filter((name) => !layout.includes(`"${name}"`) && !roles.includes(`area: "${name}"`));
  assert.deepEqual(unguarded, []);
});

test("manager: signing out clears the session", async (t) => {
  const app = await launch(t, {
    path: "auth/login",
    api: { [LOGIN]: ok(estateLogin("Estate Manager")) },
  });
  await signIn(app);
  await app.goTo("estate-manager/EmployeeProfile");
  await app.press("Log Out");

  assert.equal(app.destination, "auth/login");
  assertOnlyOpen(app, null);
  assert.deepEqual(app.storage, {});
});

for (const [role, area] of [
  ["Estate Owner", "(estate-owner)"],
  ["Estate Manager", "estate-manager"],
]) {
  test(`${role}: a session that ends while the app is open goes to sign-in`, async (t) => {
    const storage = savedEstateSession(role);
    const headers = { Authorization: `Bearer ${storage.accessToken}` };
    const api = { "GET /mobile/data": refused(403, "Not allowed.") };
    const app = await launch(t, { storage, api });
    const ask = (options) =>
      app.call("app/services/api/client.ts", "apiRequest", "/mobile/data", options);

    await ask({ headers });
    assertOnlyOpen(app, area); // 403 is about one request, not the session

    api["GET /mobile/data"] = refused(401, "Your session has ended; please sign in again.");
    await ask({ headers: { Authorization: "Bearer an-older-token" } });
    assertOnlyOpen(app, area);

    await ask({ headers });
    assertOnlyOpen(app, null);
    assert.deepEqual(app.storage, {});
    await app.goTo("index"); // where Expo Router falls back to when a guard closes
    assert.equal(app.destination, "auth/login");
  });
}

// ---- tea collector ----------------------------------------------------------------------------

test("collector: signing in saves the session and opens the collector home", async (t) => {
  const accessToken = makeToken("CollectionAgent");
  const app = await launch(t, {
    path: "auth/login",
    api: { [LOGIN]: ok({ accessToken, agent: AGENT, mustChangePassword: false }) },
  });

  await signIn(app);

  assert.equal(app.destination, "teacollector/teacollectorMobile");
  assertOnlyOpen(app, "teacollector");
  assert.deepEqual(app.storage, savedCollectorSession(accessToken));
});

test("collector: a temporary password must be changed before the collector home opens", async (t) => {
  const temporary = makeToken("CollectionAgent");
  const renewed = makeToken("CollectionAgent", { expiresInSeconds: 7200 });
  const app = await launch(t, {
    path: "auth/login",
    api: {
      [LOGIN]: ok({ accessToken: temporary, agent: AGENT, mustChangePassword: true }),
      [AGENT_PASSWORD]: ok({ ok: true, accessToken: renewed }),
    },
  });

  await signIn(app);
  assert.equal(app.destination, "auth/change-temporary-password");
  assertOnlyOpen(app, null);
  assert.equal(app.storage.mobileActiveRole, "CollectionAgentPending");

  await app.type("New Password", "NewPassword1");
  await app.type("Confirm New Password", "NewPassword1");
  await app.press("Update password");

  assert.equal(app.requests.at(-1).authorization, `Bearer ${temporary}`);
  assert.equal(app.destination, "teacollector/teacollectorMobile");
  assertOnlyOpen(app, "teacollector");
  assert.deepEqual(app.storage, savedCollectorSession(renewed));
});

async function openPasswordChange(t, passwordAnswer) {
  const app = await launch(t, {
    path: "auth/login",
    api: {
      [LOGIN]: ok({
        accessToken: makeToken("CollectionAgent"),
        agent: AGENT,
        mustChangePassword: true,
      }),
      [AGENT_PASSWORD]: passwordAnswer,
    },
  });
  await signIn(app);
  return app;
}

async function changePassword(app, password, confirmation = password) {
  await app.type("New Password", password);
  await app.type("Confirm New Password", confirmation);
  await app.press("Update password");
}

test("collector: a password the app or the server refuses keeps the user on the screen", async (t) => {
  const message = "Choose a new password different from the current one.";
  const app = await openPasswordChange(t, refused(409, message));
  const { length } = app.requests;

  await changePassword(app, "short");
  assert.equal(
    app.fieldError("New Password"),
    "The new password must be at least 8 characters.",
  );
  await changePassword(app, "NewPassword1", "NewPassword2");
  assert.equal(app.fieldError("Confirm New Password"), "Passwords do not match.");
  assert.equal(app.requests.length, length, "nothing is sent until the form is valid");

  await changePassword(app, "Password123!");
  assert.equal(app.fieldError("New Password"), message);
  assertOnlyOpen(app, null);
});

test("collector: a session that ended before the password change returns to sign-in", async (t) => {
  const app = await openPasswordChange(t, refused(401, "Your session has ended."));
  await changePassword(app, "NewPassword1");

  assert.equal(app.destination, "auth/login");
  assert.deepEqual(app.storage, {});
});

test("the password change screen without a waiting sign-in sends the user back", async (t) => {
  const app = await launch(t, { path: "auth/change-temporary-password" });

  assert.ok(app.sees("Your sign-in session has expired. Please sign in again."));
  await app.press("Back to sign in");
  assert.equal(app.destination, "auth/login");
});

test("collector: a restart checks the session with the server, then opens the home", async (t) => {
  const storage = savedCollectorSession();
  const token = JSON.parse(storage.collectorSession).accessToken;
  const app = await launch(t, {
    storage,
    api: { [AGENT_SESSION]: ok({ agent: AGENT, mustChangePassword: false }) },
  });

  assert.equal(app.requests[0].authorization, `Bearer ${token}`);
  assert.equal(app.destination, "teacollector/teacollectorMobile");
  assertOnlyOpen(app, "teacollector");
});

test("collector: a restart halfway through a password change returns to that screen", async (t) => {
  const { collectorSession } = savedCollectorSession();
  const app = await launch(t, {
    storage: { collectorPendingSession: collectorSession, mobileActiveRole: "CollectionAgentPending" },
    api: { [AGENT_SESSION]: ok({ agent: AGENT, mustChangePassword: true }) },
  });

  assert.equal(app.destination, "auth/change-temporary-password");
  assertOnlyOpen(app, null);
});

test("collector: a restart with no signal keeps the session and can be retried", async (t) => {
  const storage = savedCollectorSession();
  const api = { [AGENT_SESSION]: offline };
  const app = await launch(t, { storage: { ...storage }, api });

  assert.equal(app.destination, undefined);
  assert.ok(app.sees("Unable to verify your sign-in"));
  assert.ok(app.splashHidden, "the notice must not stay behind the splash screen");
  assert.deepEqual(app.storage, storage);

  api[AGENT_SESSION] = ok({ agent: AGENT, mustChangePassword: false });
  await app.press("Try again");
  assert.equal(app.destination, "teacollector/teacollectorMobile");
});

test("collector: a restart stops waiting for a server that never answers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const storage = savedCollectorSession();
  const app = await launch(t, { storage: { ...storage }, api: { [AGENT_SESSION]: silent } });
  assert.ok(!app.sees("Unable to verify your sign-in"));

  await app.wait(t.mock.timers, 10_000);
  assert.ok(app.sees("Unable to verify your sign-in"));
  assert.ok(app.splashHidden);
  assert.deepEqual(app.storage, storage);
});

test("collector: signing out stops waiting for a server that never answers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = await launch(t, {
    storage: savedCollectorSession(),
    api: {
      [AGENT_SESSION]: ok({ agent: AGENT, mustChangePassword: false }),
      [AGENT_LOGOUT]: silent,
    },
  });
  await app.goTo("(estate-owner)/profile"); // any screen with a sign-out button
  await app.pressThenWait("Sign out", t.mock.timers, 5_000);

  assert.equal(app.destination, "auth/login");
  assert.deepEqual(app.storage, {});
});

test("collector: a restart with a revoked session signs out", async (t) => {
  const app = await launch(t, {
    storage: savedCollectorSession(),
    api: { [AGENT_SESSION]: refused(401, "Your session has ended.") },
  });

  assert.equal(app.destination, "(onboarding)");
  assertOnlyOpen(app, null);
  assert.deepEqual(app.storage, {});
});

test("collector: a session revoked while the app is open signs out", async (t) => {
  const app = await launch(t, {
    storage: savedCollectorSession(),
    api: {
      [AGENT_SESSION]: ok({ agent: AGENT, mustChangePassword: false }),
      "GET /dispatch/me/stops": refused(401, "Your session has ended."),
    },
  });
  assertOnlyOpen(app, "teacollector");

  await app.call("app/services/api/client.ts", "agentApiRequest", "/dispatch/me/stops");

  assert.equal(app.destination, "auth/login");
  assertOnlyOpen(app, null);
  assert.deepEqual(app.storage, {});
});

test("collector: a renewed token is saved and used from then on", async (t) => {
  const storage = savedCollectorSession();
  const old = JSON.parse(storage.collectorSession).accessToken;
  const second = makeToken("CollectionAgent", { expiresInSeconds: 7200 });
  const third = makeToken("CollectionAgent", { expiresInSeconds: 9000 });
  const api = {
    [AGENT_SESSION]: {
      ...ok({ agent: AGENT, mustChangePassword: false }),
      headers: { "X-Session-Token": second },
    },
    "GET /dispatch/me/stops": { ...ok([]), headers: { "X-Session-Token": third } },
  };
  const app = await launch(t, { storage, api });
  assert.equal(app.requests[0].authorization, `Bearer ${old}`);
  assert.deepEqual(app.storage, savedCollectorSession(second));

  await app.call("app/services/api/client.ts", "agentApiRequest", "/dispatch/me/stops");
  assert.equal(app.requests.at(-1).authorization, `Bearer ${second}`);
  assert.deepEqual(app.storage, savedCollectorSession(third));
});

test("collector: a late renewal of another session's token is ignored", async (t) => {
  const late = makeToken("CollectionAgent", { expiresInSeconds: 7200 });
  const app = await launch(t, {
    storage: savedCollectorSession(),
    api: {
      [AGENT_SESSION]: ok({ agent: AGENT, mustChangePassword: false }),
      "GET /late": { ...ok([]), headers: { "X-Session-Token": late } },
    },
  });
  const saved = { ...app.storage };

  await app.call("app/services/api/client.ts", "apiRequest", "/late", {
    headers: { Authorization: "Bearer an-older-token" },
  });
  assert.deepEqual(app.storage, saved);
});

for (const [name, answer] of [
  ["ends the session on the server too", ok({ ok: true })],
  ["works with no signal", offline],
]) {
  test(`collector: signing out ${name}`, async (t) => {
    const storage = savedCollectorSession();
    const token = JSON.parse(storage.collectorSession).accessToken;
    const app = await launch(t, {
      storage,
      api: {
        [AGENT_SESSION]: ok({ agent: AGENT, mustChangePassword: false }),
        [AGENT_LOGOUT]: answer,
      },
    });
    await app.goTo("(estate-owner)/profile"); // any screen with a sign-out button
    await app.press("Sign out");

    const { method, endpoint, authorization } = app.requests.at(-1);
    assert.equal(`${method} ${endpoint}`, AGENT_LOGOUT);
    assert.equal(authorization, `Bearer ${token}`);
    assert.equal(app.destination, "auth/login");
    assertOnlyOpen(app, null);
    assert.deepEqual(app.storage, {});
  });
}

// ---- every role -------------------------------------------------------------------------------

test("a wrong password shows the message and saves nothing", async (t) => {
  const message = "Incorrect phone number or password.";
  const app = await launch(t, { path: "auth/login", api: { [LOGIN]: refused(401, message) } });

  await signIn(app);

  assert.ok(app.sees(message));
  assert.equal(app.destination, undefined);
  assertOnlyOpen(app, null);
  assert.deepEqual(app.storage, {});
});

test("a first launch with nothing saved goes to onboarding", async (t) => {
  const app = await launch(t);

  assert.equal(app.destination, "(onboarding)");
  assertOnlyOpen(app, null);
});

test("an account with no mobile role is refused and saves nothing", async (t) => {
  const app = await launch(t, {
    path: "auth/login",
    api: { [LOGIN]: ok(estateLogin("Factory Manager")) },
  });

  await signIn(app);

  assert.ok(app.sees("This account does not have a mobile dashboard yet."));
  assert.equal(app.destination, undefined);
  assert.deepEqual(app.storage, {});
});

// The open/closed check: this role exists only in this test, and no app file knows about it.
test("a new role signs in, restarts and signs out from its definition alone", async (t) => {
  const addRole = ({ getStoredValue, setStoredValue, removeStoredValue }) => ({
    role: "Test Role",
    area: "test-role",
    home: "/test-role/home",
    accepts: (result) => result.user?.role === "Test Role",
    signIn: async (result) => {
      await setStoredValue("testRoleSession", result.accessToken);
      return { status: "signed-in" };
    },
    restore: async () =>
      (await getStoredValue("testRoleSession")) ? { status: "signed-in" } : undefined,
    signOut: () => removeStoredValue("testRoleSession"),
  });
  const result = estateLogin("Test Role");

  const app = await launch(t, { addRole, path: "auth/login", api: { [LOGIN]: ok(result) } });
  assert.ok(!app.canOpen("test-role"));
  await signIn(app);
  assert.equal(app.destination, "test-role/home");
  assert.ok(app.canOpen("test-role"));
  assert.deepEqual(AREAS.filter(app.canOpen), [], "the other roles' screens stay closed");
  assert.deepEqual(app.storage, { testRoleSession: result.accessToken });

  const restarted = await launch(t, { addRole, storage: app.storage });
  assert.equal(restarted.destination, "test-role/home");

  await restarted.goTo("(estate-owner)/profile"); // any screen with a sign-out button
  await restarted.press("Sign out");
  assert.ok(!restarted.canOpen("test-role"));
  assert.deepEqual(restarted.storage, {});
});

test("a new role can use the shared temporary password screen", async (t) => {
  let password = "temporary";
  const addRole = () => ({
    role: "Test Role",
    area: "test-role",
    home: "/test-role/home",
    accepts: (result) => result.user?.role === "Test Role",
    signIn: async () => ({
      status: password === "temporary" ? "password-change" : "signed-in",
    }),
    restore: async () => undefined,
    changeTemporaryPassword: async (newPassword) => {
      password = newPassword;
      return estateLogin("Test Role");
    },
    signOut: async () => {},
  });
  const app = await launch(t, {
    addRole,
    path: "auth/login",
    api: { [LOGIN]: ok(estateLogin("Test Role")) },
  });

  await signIn(app);
  assert.equal(app.destination, "auth/change-temporary-password");
  assert.ok(!app.canOpen("test-role"));

  await changePassword(app, "NewPassword1");
  assert.equal(password, "NewPassword1");
  assert.equal(app.destination, "test-role/home");
  assert.ok(app.canOpen("test-role"));
});

test("web: a sign-in is saved in the browser under the same keys", async (t) => {
  const result = estateLogin("Estate Owner");
  const app = await launch(t, {
    platform: "web",
    path: "auth/login",
    api: { [LOGIN]: ok(result) },
  });

  await signIn(app);

  assert.deepEqual(Object.keys(app.storage).sort(), ["accessToken", "mobileActiveRole", "user"]);
  assert.equal(app.destination, "(estate-owner)/home");
});
