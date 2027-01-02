const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

function loadTypeScriptModule(relativePath, mocks = {}) {
  const filePath = path.resolve(__dirname, "..", relativePath);
  const source = fs.readFileSync(filePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const loadedModule = { exports: {} };
  const localRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) {
      return mocks[specifier];
    }

    return require(require.resolve(specifier, { paths: [path.dirname(filePath)] }));
  };

  new Function("require", "module", "exports", outputText)(
    localRequire,
    loadedModule,
    loadedModule.exports,
  );
  return loadedModule.exports;
}

test("all role-selection choices use the shared mobile login and keep their role context", () => {
  const { userRoles } = loadTypeScriptModule("src/data/userRoles.ts");

  assert.deepEqual(
    userRoles.map(({ role, route }) => ({ role, route })),
    [
      {
        role: "Estate Owner",
        route: {
          pathname: "/auth/login",
          params: { userType: "estate-owner" },
        },
      },
      {
        role: "Estate Manager",
        route: {
          pathname: "/auth/login",
          params: { userType: "estate-manager" },
        },
      },
      {
        role: "Collection Agent",
        route: {
          pathname: "/auth/login",
          params: { userType: "collection-agent" },
        },
      },
    ],
  );
});

test("password-recovery return links use shared login and preserve every role", () => {
  const { getPasswordRecoveryLoginHref } = loadTypeScriptModule(
    "src/utils/passwordRecovery.ts",
  );

  for (const userType of [
    "estate-owner",
    "estate-manager",
    "collection-agent",
  ]) {
    assert.deepEqual(getPasswordRecoveryLoginHref(userType), {
      pathname: "/auth/login",
      params: { userType },
    });
  }
});

test("password recovery NIC validation normalizes case and the old/new NIC equivalent", () => {
  const {
    getPasswordRecoveryNicError,
    normalizePasswordRecoveryNic,
  } = loadTypeScriptModule("src/utils/passwordRecoveryValidation.ts");

  assert.equal(normalizePasswordRecoveryNic(" 853202937v "), "853202937V");
  assert.equal(getPasswordRecoveryNicError(" 853202937v "), undefined);
  assert.equal(getPasswordRecoveryNicError("198532002937"), undefined);
  assert.equal(getPasswordRecoveryNicError("not-a-nic"), "Enter a valid old or new NIC number.");
});

test("the mobile login API sends every role through the shared endpoint", async () => {
  const calls = [];
  const api = loadTypeScriptModule("src/app/services/api/auth.api.ts", {
    "./client": {
      apiRequest: async (...args) => {
        calls.push(args);
        return { accessToken: "test-token" };
      },
    },
  });

  await api.login("0771234567", "test-password");

  assert.deepEqual(calls, [
    [
      "/auth/mobile/login",
      {
        method: "POST",
        body: JSON.stringify({
          phone: "0771234567",
          password: "test-password",
        }),
      },
    ],
  ]);
});

test("collector rejection uses the assignment rejection endpoint and reason payload", async () => {
  const calls = [];
  const api = loadTypeScriptModule(
    "src/app/services/api/agent-collection-request.api.ts",
    {
      "./client": {
        agentApiRequest: async (...args) => {
          calls.push(args);
          return {
            requestId: 101,
            assignmentId: 701,
            requestStatus: "open",
            assignmentStatus: "rejected",
            rejectedAt: "2026-12-22T04:00:00.000Z",
            rejectionReason: "Road blocked",
          };
        },
      },
    },
  );

  await api.rejectAgentCollectionRequest(101, "Road blocked");

  assert.deepEqual(calls, [
    [
      "/dispatch/me/collection-requests/101/reject",
      {
        method: "POST",
        body: JSON.stringify({ reason: "Road blocked" }),
      },
    ],
  ]);
  assert.equal("cancelAgentCollectionRequest" in api, false);
});

test("mock collection stops stay local while backend stops use the API path", () => {
  const { isBackendCollectionStop } = loadTypeScriptModule(
    "src/app/teacollector/collection-request-source.ts",
  );

  assert.equal(isBackendCollectionStop({ source: "dummy" }), false);
  assert.equal(isBackendCollectionStop({ source: "backend" }), true);
  assert.equal(isBackendCollectionStop(undefined), false);
});

test("estate-owner Request Collection navigation resolves to the shared request screen", () => {
  const estateScreenPath = path.resolve(
    __dirname,
    "../src/app/(estate-owner)/estate/[estateId].tsx",
  );
  const requestScreenPath = path.resolve(
    __dirname,
    "../src/app/(shared)/collectionRequest.tsx",
  );
  const estateScreen = fs.readFileSync(estateScreenPath, "utf8");
  const requestScreen = fs.readFileSync(requestScreenPath, "utf8");

  assert.match(
    estateScreen,
    /pathname:\s*"\/\(shared\)\/collectionRequest",\s*params:\s*\{\s*estateId:\s*estate\.id\s*\}/,
  );
  assert.match(requestScreen, /export default function CollectionRequest\(/);
  assert.match(requestScreen, /useLocalSearchParams<\{ estateId\?: string \}>\(\)/);
  assert.match(requestScreen, /useState\(estateIdParam\)/);
});

test("estate collection requests are newest-first, limited to three, and expandable", () => {
  const { visibleCollectionRequests } = loadTypeScriptModule(
    "src/utils/collectionRequestList.ts",
  );
  const requests = [
    { id: "older", createdAt: "2026-12-29T10:00:00.000Z" },
    { id: "newest", createdAt: "2026-12-31T10:00:00.000Z" },
    { id: "middle", createdAt: "2026-12-30T10:00:00.000Z" },
    { id: "second-oldest", createdAt: "2026-12-28T10:00:00.000Z" },
  ];

  assert.deepEqual(
    visibleCollectionRequests(requests, false).map(({ id }) => id),
    ["newest", "middle", "older"],
  );
  assert.deepEqual(
    visibleCollectionRequests(requests, true).map(({ id }) => id),
    ["newest", "middle", "older", "second-oldest"],
  );
  assert.deepEqual(requests.map(({ id }) => id), [
    "older",
    "newest",
    "middle",
    "second-oldest",
  ]);
});

test("collection request API sends an optional note and omits it when blank", async () => {
  const requestScreen = fs.readFileSync(
    path.resolve(__dirname, "../src/app/(shared)/collectionRequest.tsx"),
    "utf8",
  );
  const detailsScreen = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/components/collection-request/CollectionRequestDetailsModal.tsx",
    ),
    "utf8",
  );
  const calls = [];
  const api = loadTypeScriptModule(
    "src/app/services/api/collection-request.api.ts",
    {
      "./client": {
        apiRequest: async (...args) => {
          calls.push(args);
          return { id: 8, notes: args[1].body && JSON.parse(args[1].body).notes };
        },
      },
      "./estate-owner.api": {
        readSessionValue: async () => "owner-token",
      },
    },
  );

  await api.createCollectionRequest({
    estateId: 7,
    factoryId: 3,
    teaWeightKg: 42.5,
    notes: "Please collect after 10 AM.",
  });
  await api.createCollectionRequest({
    estateId: 7,
    factoryId: 3,
    teaWeightKg: 42.5,
    notes: undefined,
  });

  assert.deepEqual(JSON.parse(calls[0][1].body), {
    estateId: 7,
    factoryId: 3,
    teaWeightKg: 42.5,
    notes: "Please collect after 10 AM.",
  });
  assert.deepEqual(JSON.parse(calls[1][1].body), {
    estateId: 7,
    factoryId: 3,
    teaWeightKg: 42.5,
  });
  assert.match(requestScreen, /label="Note \(optional\)"/);
  assert.match(requestScreen, /notes:\s*note\.trim\(\)\s*\|\|\s*undefined/);
  assert.match(detailsScreen, /request\.notes\?\.trim\(\)/);
});

test("editing a collection request saves its weight and note together", async () => {
  const modal = fs.readFileSync(
    path.resolve(
      __dirname,
      "../src/components/collection-request/CollectionRequestDetailsModal.tsx",
    ),
    "utf8",
  );
  const calls = [];
  const api = loadTypeScriptModule(
    "src/app/services/api/collection-request.api.ts",
    {
      "./client": {
        apiRequest: async (...args) => {
          calls.push(args);
          return { id: 8 };
        },
      },
      "./estate-owner.api": {
        readSessionValue: async () => "owner-token",
      },
    },
  );

  await api.patchCollectionRequest(8, {
    teaWeightKg: 46.25,
    notes: "Collect after 10 AM.",
  });

  assert.equal(calls[0][0], "/collection-request/8");
  assert.equal(calls[0][1].method, "PATCH");
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    teaWeightKg: 46.25,
    notes: "Collect after 10 AM.",
  });
  assert.match(modal, /title=\{editing \? "Save request" : "Edit request"\}/);
  assert.match(modal, /notes:\s*updatedNotes/);
  assert.match(modal, /accessibilityLabel="Request note"/);
});

test("password recovery uses the mobile API client for request, verify, and confirm", async (t) => {
  const requests = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    requests.push({ url, options });
    const body = url.endsWith("/password-reset/request")
      ? {
          accepted: true,
          message:
            "If an eligible account exists, instructions will be available shortly.",
        }
      : url.endsWith("/password-reset/verify")
        ? { resetToken: "opaque-reset-token", expiresInSeconds: 600 }
        : { ok: true };
    const status = url.endsWith("/password-reset/request") ? 202 : 200;
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const client = loadTypeScriptModule("src/app/services/api/client.ts", {
    "expo-constants": {
      default: { expoConfig: { hostUri: "127.0.0.1:8081" } },
    },
    "@/utils/collectorSession": {
      getCollectorSession: async () => null,
    },
  });
  const api = loadTypeScriptModule("src/app/services/api/auth.api.ts", {
    "./client": client,
  });

  assert.deepEqual(
    await api.requestPasswordReset("0771234567", "199001234567"),
    {
      accepted: true,
      message:
        "If an eligible account exists, instructions will be available shortly.",
    },
  );
  assert.deepEqual(await api.verifyPasswordReset("0771234567", "123456"), {
    resetToken: "opaque-reset-token",
    expiresInSeconds: 600,
  });
  assert.deepEqual(await api.confirmPasswordReset(
    "0771234567",
    "opaque-reset-token",
    "new-password",
    "new-password",
  ), { ok: true });

  assert.deepEqual(
    requests.map(({ url, options }) => ({
      url,
      method: options.method,
      body: JSON.parse(options.body),
    })),
    [
      {
        url: "http://localhost:3001/auth/mobile/password-reset/request",
        method: "POST",
        body: { phone: "0771234567", nic: "199001234567" },
      },
      {
        url: "http://localhost:3001/auth/mobile/password-reset/verify",
        method: "POST",
        body: { phone: "0771234567", otp: "123456" },
      },
      {
        url: "http://localhost:3001/auth/mobile/password-reset/confirm",
        method: "POST",
        body: {
          phone: "0771234567",
          resetToken: "opaque-reset-token",
          newPassword: "new-password",
          confirmPassword: "new-password",
        },
      },
    ],
  );

  global.fetch = async () =>
    new Response(
      JSON.stringify({
        statusCode: 400,
        message: "The NIC number or mobile number is incorrect.",
      }),
      {
        status: 400,
        headers: { "Content-Type": "application/json" },
      },
    );
  await assert.rejects(
    api.requestPasswordReset("0771234567", "199001234568"),
    /The NIC number or mobile number is incorrect\./,
  );

  global.fetch = async () =>
    new Response(
      JSON.stringify({
        statusCode: 401,
        message: "This account has been suspended. Contact an administrator.",
      }),
      {
        status: 401,
        headers: { "Content-Type": "application/json" },
      },
    );
  await assert.rejects(
    api.requestPasswordReset("0771234567", "199001234567"),
    (error) => {
      assert.deepEqual(
        client.getErrorMessages(error, "Unable to start password recovery."),
        ["This account has been suspended. Contact an administrator."],
      );
      return true;
    },
  );
});
