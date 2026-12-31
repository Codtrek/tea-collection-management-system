/* global __dirname, Buffer */
/**
 * Runs the app's real sign-in code (root layout, screens, auth context, session storage) in Node.
 *
 * Only the edges are faked: the phone's secure storage, the network, expo-router and the visual
 * components. Tests type into fields, press buttons and look at where the user ends up, so they
 * don't depend on how the auth code is organised inside.
 */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const SRC = path.resolve(__dirname, "../../src");
const API_URL = "http://localhost:3001";

// React DOM checks for these when it loads.
globalThis.window ??= { event: undefined, HTMLIFrameElement: class {} };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = require("react");
const { createRoot } = require("react-dom/client");

/** Every faked component draws nothing, so React only needs an empty box to mount into. */
function emptyContainer() {
  const ownerDocument = {
    nodeType: 9,
    activeElement: null,
    body: null,
    defaultView: globalThis.window,
    addEventListener() {},
    removeEventListener() {},
  };
  return {
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument,
    addEventListener() {},
    removeEventListener() {},
  };
}

/** An unsigned token: the app only reads its claims. */
function makeToken(role, { expiresInSeconds = 3600, id = "1" } = {}) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  return `${encode({ alg: "none" })}.${encode({ sub: id, role, exp })}.signature`;
}

function resolveSource(base) {
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  return candidates.find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
}

const compiled = new Map();
function compile(file) {
  if (!compiled.has(file)) {
    const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    compiled.set(file, outputText);
  }
  return compiled.get(file);
}

/**
 * Starts the app as a fresh launch.
 *
 * @param storage what the phone has saved; reuse the same object to "restart" the app
 * @param api     answers by "METHOD /path": a value, or a function that returns or throws one
 * @param path    the screen the app opens on
 * @param addRole a role definition to add to the app's list, given the device storage module
 */
async function launchApp({
  storage = {},
  api = {},
  path: startPath = "index",
  platform = "ios",
  addRole,
} = {}) {
  const navigations = [];
  const requests = [];
  const onScreen = new Set();
  const modules = new Map();
  let openScreens = [];
  let splashHidden = false;

  // ---- the current route, readable from any component as expo-router allows ------------------

  let currentRoute = startPath;
  const routeListeners = new Set();
  const navigate = (route) => {
    currentRoute = route;
    routeListeners.forEach((listener) => listener());
  };
  const useRoute = () =>
    React.useSyncExternalStore(
      (listener) => {
        routeListeners.add(listener);
        return () => routeListeners.delete(listener);
      },
      () => currentRoute,
    );

  // ---- what is on screen -------------------------------------------------------------------

  function useOnScreen(entry) {
    const ref = React.useRef(entry);
    React.useLayoutEffect(() => {
      ref.current = entry;
    });
    React.useLayoutEffect(() => {
      const shown = ref;
      onScreen.add(shown);
      return () => {
        onScreen.delete(shown);
      };
    }, []);
  }
  const textOf = (children) =>
    React.Children.toArray(children)
      .map((child) =>
        typeof child === "string" || typeof child === "number"
          ? String(child)
          : textOf(child.props?.children),
      )
      .join("");
  const elementsOf = (children) =>
    React.Children.toArray(typeof children === "function" ? null : children).filter(
      React.isValidElement,
    );

  const Box = ({ children, header }) => [...elementsOf(header), ...elementsOf(children)].map(
    (child, index) => React.createElement(React.Fragment, { key: index }, child),
  );
  const TextStub = ({ children }) => {
    useOnScreen({ kind: "text", label: textOf(children) });
    return null;
  };
  const PressableStub = (props) => {
    useOnScreen({ kind: "button", label: textOf(props.children), press: props.onPress });
    return null;
  };
  const FieldStub = (props) => {
    useOnScreen({
      kind: "field",
      label: props.label,
      type: props.onChangeText,
      error: props.error,
    });
    return null;
  };
  const SubmitStub = (props) => {
    useOnScreen({ kind: "button", label: props.title, press: props.onPress });
    return null;
  };
  const MessageStub = ({ message }) => {
    useOnScreen({ kind: "text", label: message ?? "" });
    return null;
  };
  const FeatureCardStub = (props) => {
    useOnScreen({ kind: "button", label: props.feature, press: props.featurePressed });
    return null;
  };

  const components = {
    AppText: TextStub,
    MobileAuthField: FieldStub,
    MobileAuthPasswordField: FieldStub,
    MobileAuthSubmit: SubmitStub,
    MobileAuthAction: SubmitStub,
    MobileAuthError: MessageStub,
    MobileAuthFeedback: MessageStub,
    ProfileFeatureCard: FeatureCardStub,
  };
  const componentModule = (name) =>
    new Proxy(
      { __esModule: true },
      {
        get: (target, key) =>
          key in target ? target[key] : components[key === "default" ? name : key] ?? Box,
      },
    );

  // ---- expo-router --------------------------------------------------------------------------

  const screens = {
    index: "app/index.tsx",
    "auth/login": "app/auth/login.tsx",
    "auth/register": "app/auth/register.tsx",
    "auth/change-temporary-password": "app/auth/change-temporary-password.tsx",
    "teacollector/teacollectorMobile": "app/teacollector/_layout.tsx",
    "(estate-owner)/profile": "app/(estate-owner)/profile.tsx",
    "estate-manager/EmployeeProfile": "app/estate-manager/EmployeeProfile.tsx",
  };
  const router = {
    replace(href) {
      const target = typeof href === "string" ? href : href.pathname;
      const route = target.replace(/^\.?\//, "");
      navigations.push(route);
      navigate(route);
    },
    push: (href) => router.replace(href),
  };

  // The root <Stack> lists its screens inside guards; keep the ones whose guard is open.
  function screensIn(children) {
    return elementsOf(children).flatMap((child) => {
      if (child.type === Stack.Protected) {
        return child.props.guard ? screensIn(child.props.children) : [];
      }
      return child.type === Stack.Screen ? [child.props.name] : screensIn(child.props.children);
    });
  }
  function Stack({ children }) {
    const route = useRoute();
    const isRoot = React.Children.count(children) > 0;
    if (!isRoot) return null; // a nested stack: its layout let the user in
    openScreens = screensIn(children);
    const file = screens[route];
    return file ? React.createElement(load(path.join(SRC, file)).default, { key: route }) : null;
  }
  Stack.Protected = function Protected() {
    return null;
  };
  Stack.Screen = function Screen() {
    return null;
  };

  // ---- the phone and the network ------------------------------------------------------------

  const secureStore = {
    getItemAsync: async (key) => storage[key] ?? null,
    setItemAsync: async (key, value) => {
      if (typeof value !== "string") throw new Error("SecureStore only stores strings");
      storage[key] = value;
    },
    deleteItemAsync: async (key) => {
      delete storage[key];
    },
  };
  globalThis.localStorage = {
    getItem: (key) => storage[key] ?? null,
    setItem: (key, value) => {
      storage[key] = String(value);
    },
    removeItem: (key) => {
      delete storage[key];
    },
  };
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method ?? "GET";
    const endpoint = url.replace(API_URL, "");
    requests.push({
      method,
      endpoint,
      authorization: new Headers(options.headers).get("Authorization"),
      body: options.body ? JSON.parse(options.body) : undefined,
    });
    const answer = api[`${method} ${endpoint}`];
    if (answer === undefined) throw new Error(`No answer set up for ${method} ${endpoint}`);
    const { status = 200, body, headers } = await (typeof answer === "function" ? answer(options) : answer);
    return new Response(JSON.stringify(body), { status, headers });
  };

  const fakes = {
    "react-native": {
      Platform: { OS: platform, select: (options) => options[platform] ?? options.default },
      StyleSheet: { create: (styles) => styles },
      useColorScheme: () => "light",
      View: Box,
      ScrollView: Box,
      Text: TextStub,
      Pressable: PressableStub,
      Image: () => null,
      ActivityIndicator: () => null,
      Alert: {
        // press the button that goes ahead
        alert: (_title, _message, buttons = []) =>
          buttons.find((button) => button.style !== "cancel")?.onPress?.(),
      },
    },
    "expo-router": {
      Stack,
      router,
      useRouter: () => router,
      useLocalSearchParams: () => ({}),
      useSegments: () => {
        const route = useRoute();
        return route === "index" ? [] : route.split("/");
      },
    },
    "expo-splash-screen": {
      preventAutoHideAsync: async () => true,
      hide: () => {
        splashHidden = true;
      },
    },
    "expo-secure-store": secureStore,
    "expo-constants": { __esModule: true, default: { expoConfig: { hostUri: "localhost:8081" } } },
    "@expo/vector-icons": { Ionicons: () => null },
    "react-native-safe-area-context": {
      SafeAreaView: Box,
      useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    },
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: {
        getAllKeys: async () => [],
        multiRemove: async () => {},
        getItem: async () => null,
        setItem: async () => {},
      },
    },
  };

  // ---- loading the app's own files ----------------------------------------------------------

  function load(sourceFile) {
    // one spelling per file: on Windows a path can mix "\" and "/"
    const file = path.normalize(sourceFile);
    if (modules.has(file)) return modules.get(file).exports;
    const loaded = { exports: {} };
    modules.set(file, loaded);
    const localRequire = (specifier) => {
      if (specifier in fakes) return fakes[specifier];
      if (/\.(png|jpe?g|svg)$/.test(specifier)) return { __esModule: true, default: specifier };
      if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return require(specifier);

      const base = specifier.startsWith("@/")
        ? path.join(SRC, specifier.slice(2))
        : path.resolve(path.dirname(file), specifier);
      const isVisual =
        base.startsWith(path.join(SRC, "components")) &&
        !["MobileLoginForm", "AuthUnavailableNotice"].includes(path.basename(base));
      if (isVisual) return componentModule(path.basename(base));

      const source = resolveSource(base);
      if (!source) throw new Error(`Cannot find ${specifier} from ${file}`);
      return load(source);
    };
    new Function("require", "module", "exports", compile(file))(
      localRequire,
      loaded,
      loaded.exports,
    );
    return loaded.exports;
  }

  // ---- driving it ---------------------------------------------------------------------------

  const settle = async () => {
    for (let turn = 0; turn < 10; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const act = (work) =>
    React.act(async () => {
      await work();
      await settle();
    });
  const find = (kind, label) => {
    const entries = [...onScreen].map((ref) => ref.current);
    const match = entries.find((entry) => entry.kind === kind && entry.label === label);
    if (!match) {
      const seen = entries.map((entry) => `${entry.kind} "${entry.label}"`).join(", ");
      throw new Error(`No ${kind} "${label}" on screen. On screen: ${seen || "nothing"}`);
    }
    return match;
  };

  if (addRole) {
    const roles = load(path.join(SRC, "auth/roles/index.ts"));
    const added = addRole(load(path.join(SRC, "utils/deviceStorage.ts")));
    modules.get(path.join(SRC, "auth/roles/index.ts")).exports = {
      ...roles,
      mobileRoles: [...roles.mobileRoles, added],
    };
  }

  const RootLayout = load(path.join(SRC, "app/_layout.tsx")).default;
  const root = createRoot(emptyContainer());
  await act(() => root.render(React.createElement(RootLayout)));

  return {
    storage,
    requests,
    navigations,
    /** The last place the app sent the user, or undefined if it stayed put. */
    get destination() {
      return navigations.at(-1);
    },
    get splashHidden() {
      return splashHidden;
    },
    canOpen: (screen) => openScreens.includes(screen),
    sees: (text) => [...onScreen].some((ref) => ref.current.label === text),
    fieldError: (label) => find("field", label).error,
    type: (label, value) => act(() => find("field", label).type(value)),
    press: (label) => act(() => find("button", label).press()),
    /** Lets `ms` of the test's mocked time pass. */
    wait: (timers, ms) => act(() => timers.tick(ms)),
    /** Presses a button whose work waits, then lets that time pass. */
    pressThenWait: (label, timers, ms) =>
      act(async () => {
        void find("button", label).press();
        await settle();
        timers.tick(ms);
      }),
    goTo: (route) => act(() => navigate(route)),
    /** Runs a call the app's screens would make, against this running app's own modules. */
    call: (file, name, ...args) => act(() => load(path.join(SRC, file))[name](...args).catch(() => {})),
    close: () => act(() => root.unmount()),
  };
}

module.exports = { launchApp, makeToken };
