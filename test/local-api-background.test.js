const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

function createRequest({ method = "GET", headers = {}, body } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = headers;

  process.nextTick(() => {
    if (body != null) req.emit("data", Buffer.from(body));
    req.emit("end");
  });

  return req;
}

function createResponse() {
  return {
    statusCode: null,
    headers: null,
    body: Buffer.alloc(0),
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(chunk) {
      this.body = chunk ? Buffer.from(chunk) : Buffer.alloc(0);
    },
  };
}

async function getLocalAuthToken(handler) {
  const req = createRequest({ method: "GET" });
  const res = createResponse();
  const handled = await handler(req, res, new URL("http://127.0.0.1/api/local-auth"));
  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  return JSON.parse(res.body.toString("utf8")).token;
}

function loadLocalApiWithSpawn(fakeSpawn) {
  const childProcess = require("node:child_process");
  const originalSpawn = childProcess.spawn;
  childProcess.spawn = fakeSpawn;
  delete require.cache[require.resolve("../src/lib/local-api")];
  const mod = require("../src/lib/local-api");
  return {
    mod,
    restore() {
      childProcess.spawn = originalSpawn;
      delete require.cache[require.resolve("../src/lib/local-api")];
    },
  };
}

function createSuccessfulSpawn(calls) {
  return (cmd, args, options) => {
    calls.push({ cmd, args, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    process.nextTick(() => {
      child.stdout.emit("data", "sync ok");
      child.emit("close", 0);
    });
    return child;
  };
}

async function runLocalSync(body, options = {}) {
  const calls = [];
  const tmpHome = options.tmpHome || fs.mkdtempSync(path.join(os.tmpdir(), "tokentracker-local-api-background-"));
  const ownsTmpHome = !options.tmpHome;
  const savedHome = process.env.HOME;
  const savedUserProfile = process.env.USERPROFILE;
  process.env.HOME = tmpHome;
  process.env.USERPROFILE = tmpHome;
  const { mod, restore } = loadLocalApiWithSpawn(options.spawnFactory ? options.spawnFactory(calls) : createSuccessfulSpawn(calls));

  try {
    const handler = mod.createLocalApiHandler({
      queuePath: options.queuePath || path.join(process.cwd(), "tmp-queue.jsonl"),
    });
    const localAuthToken = await getLocalAuthToken(handler);
    const req = createRequest({
      method: "POST",
      headers: { "x-tokentracker-local-auth": localAuthToken },
      body: JSON.stringify(body),
    });
    const res = createResponse();

    const handled = await handler(
      req,
      res,
      new URL("http://127.0.0.1/functions/tokentracker-local-sync"),
    );

    assert.equal(handled, true);
    assert.equal(res.statusCode, 200);
    assert.equal(calls.length, 1);
    return calls[0];
  } finally {
    restore();
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = savedUserProfile;
    if (ownsTmpHome) fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

test("local-api forwards strict boolean auto background sync", async () => {
  const call = await runLocalSync({ auto: true, background: true, nativeOnlyWsl: true });
  const args = call.args;
  assert.deepEqual(args.slice(-4), [
    path.join(process.cwd(), "bin/tracker.js"),
    "sync",
    "--auto",
    "--background",
  ]);
  assert.equal(call.options.env.TOKENTRACKER_WSL_MODE, "native-only");
});

test("local-api treats lightweight true as background alias", async () => {
  const call = await runLocalSync({ auto: true, lightweight: true });
  const args = call.args;
  assert.deepEqual(args.slice(-4), [
    path.join(process.cwd(), "bin/tracker.js"),
    "sync",
    "--auto",
    "--background",
  ]);
});

test("local-api combines background scan with drain priority", async () => {
  const call = await runLocalSync({
    drain: true,
    auto: true,
    background: true,
    allLocalSources: true,
    publishAccount: true,
  });
  const args = call.args;
  assert.deepEqual(args.slice(-6), [
    path.join(process.cwd(), "bin/tracker.js"),
    "sync",
    "--auto",
    "--background",
    "--all-local-sources",
    "--drain",
  ]);
});

test("local-api background and lightweight require boolean true", async () => {
  const cases = [
    { background: false },
    { background: "true" },
    { background: 1 },
    { lightweight: false },
    { lightweight: "true" },
    { lightweight: 1 },
  ];

  for (const body of cases) {
    const call = await runLocalSync({ auto: true, ...body });
    const args = call.args;
    assert.deepEqual(args.slice(-4), [
      path.join(process.cwd(), "bin/tracker.js"),
      "sync",
      "--auto",
      "--wait-for-lock",
    ]);
  }
});

test("local-api only propagates native-only WSL for strict boolean background requests", async () => {
  const previousWslMode = process.env.TOKENTRACKER_WSL_MODE;
  delete process.env.TOKENTRACKER_WSL_MODE;

  try {
    const cases = [
      {
        body: { auto: true, background: true, nativeOnlyWsl: true },
        expected: "native-only",
      },
      { body: { auto: true, background: true, nativeOnlyWsl: false }, expected: undefined },
      { body: { auto: true, background: true, nativeOnlyWsl: "true" }, expected: undefined },
      { body: { auto: true, background: false, nativeOnlyWsl: true }, expected: undefined },
      { body: { auto: true, nativeOnlyWsl: true }, expected: undefined },
      { body: { nativeOnlyWsl: true }, expected: undefined },
    ];

    for (const { body, expected } of cases) {
      const call = await runLocalSync(body);
      assert.equal(call.options.env.TOKENTRACKER_WSL_MODE, expected, JSON.stringify(body));
    }
  } finally {
    if (previousWslMode === undefined) delete process.env.TOKENTRACKER_WSL_MODE;
    else process.env.TOKENTRACKER_WSL_MODE = previousWslMode;
  }
});

// Exercise the native payload with retired cloud credentials still on disk.
// Local parsing must complete without contacting the capture server.
test("native background payload parses locally without contacting the retired backend", async () => {
  const http = require("node:http");
  const realSpawn = require("node:child_process").spawn;
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "tokentracker-native-publish-"));
  const trackerDir = path.join(tmpHome, ".tokentracker", "tracker");
  const requests = [];
  const backend = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body || "{}") });
      res.writeHead(req.url === "/functions/tokentracker-ingest" ? 200 : 404,
        { "Content-Type": "application/json" });
      res.end(JSON.stringify({ inserted: 1, skipped: 0 }));
    });
  });
  await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
  try {
    fs.mkdirSync(trackerDir, { recursive: true });
    fs.writeFileSync(path.join(trackerDir, "cloud-sync-pref.json"), JSON.stringify({ enabled: true }));
    fs.writeFileSync(path.join(trackerDir, "config.json"), JSON.stringify({
      baseUrl: `http://127.0.0.1:${backend.address().port}`,
      deviceToken: "fixture-device-token",
    }));
    const sessions = path.join(tmpHome, ".codex", "sessions", "2026", "09", "07");
    fs.mkdirSync(sessions, { recursive: true });
    const usage = { input_tokens: 64, cached_input_tokens: 0, output_tokens: 0,
      reasoning_output_tokens: 0, total_tokens: 64 };
    fs.writeFileSync(path.join(sessions, "rollout-2026-09-07T00-00-00-019f16bd-1007-7000-8000-aaaaaaaaaaaa.jsonl"),
      JSON.stringify({ type: "event_msg", timestamp: "2026-09-07T00:00:00.000Z",
        payload: { type: "token_count", info: { last_token_usage: usage, total_token_usage: usage } } }) + "\n");
    const call = await runLocalSync({
      auto: true, background: true, allLocalSources: true, publishAccount: true, nativeOnlyWsl: true,
    }, {
      tmpHome,
      queuePath: path.join(trackerDir, "queue.jsonl"),
      includeDeviceToken: false,
      spawnFactory: (calls) => (cmd, args, options) => {
        calls.push({ cmd, args, options });
        return realSpawn(cmd, args, {
          ...options,
          env: {
            // Keep Windows process startup variables, but no inherited provider
            // paths, credentials, or cloud endpoint overrides.
            SystemRoot: process.env.SystemRoot || "",
            PATH: path.dirname(process.execPath),
            HOME: tmpHome, USERPROFILE: tmpHome,
            APPDATA: path.join(tmpHome, "AppData", "Roaming"),
            LOCALAPPDATA: path.join(tmpHome, "AppData", "Local"),
            XDG_DATA_HOME: path.join(tmpHome, ".local", "share"),
            TOKENTRACKER_WSL_MODE: options.env.TOKENTRACKER_WSL_MODE,
            TOKENTRACKER_AUTO_RETRY_NO_SPAWN: "1",
          },
        });
      },
    });
    assert.equal(call.options.env.TOKENTRACKER_WSL_MODE, "native-only");
    assert.deepEqual(requests, [], "retired cloud preferences and credentials must remain inert");
    const rows = fs.readFileSync(path.join(trackerDir, "queue.jsonl"), "utf8")
      .trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(rows.some((row) => row.source === "codex" && row.total_tokens === 64));
    assert.equal(fs.existsSync(path.join(trackerDir, "queue.state.json")), false);
  } finally {
    await new Promise((resolve) => backend.close(resolve));
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
