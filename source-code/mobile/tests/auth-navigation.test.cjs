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
