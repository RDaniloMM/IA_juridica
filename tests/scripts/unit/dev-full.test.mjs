import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CORE_SERVICES,
  SURREAL_VOLUME,
  BACKEND_HEALTH_URL,
  composeUpArgs,
  developmentProfile,
  ensureSatCorpus,
  ensureSurrealVolume,
  profileEnvironment,
  isServiceReady,
  startFrontendAfterBackend,
  startHostProcesses,
  startBunScript,
  waitForBackendHealth,
} from "../../../scripts/dev-full.mjs";

test("SAT is the sole retrieval engine on standard local ports", () => {
  assert.deepEqual(developmentProfile([]), developmentProfile(["--sat"]));
  assert.deepEqual(developmentProfile([]), {
    RAG_ENGINE: "sat", DEV_BACKEND_PORT: "8000", DEV_FRONTEND_PORT: "3000",
  });
  assert.deepEqual(developmentProfile(["--", "--sat"]), developmentProfile(["--sat"]));
  assert.throws(() => developmentProfile(["--lightrag"]));
  assert.throws(() => developmentProfile(["--unknown"]));
});

test("SAT profile retains the existing Google OAuth callback", () => {
  for (const args of [[], ["--sat"]]) {
    const env = profileEnvironment(developmentProfile(args));
    assert.equal(env.GOOGLE_REDIRECT_URI, "http://localhost:8000/auth/google/callback");
    assert.equal(env.GOOGLE_FRONTEND_CALLBACK_URI, "http://localhost:3000/auth/callback");
    assert.equal(env.NEXT_PUBLIC_API_URL, "http://localhost:8000");
  }
});

test("readiness checks the selected backend rather than the default", async () => {
  const url = BACKEND_HEALTH_URL;
  const engines = ["other", "sat"];
  await waitForBackendHealth({
    url, engine: "sat", sleepFn: async () => {}, fetchImpl: async (actual) => {
      assert.equal(actual, url);
      const rag_engine = engines.shift();
      return { ok: true, json: async () => ({ rag_engine }) };
    },
    timeoutMs: 1_000,
  });
  assert.deepEqual(engines, []);
});

test("development startup brings up the database the backend defaults to", () => {
  assert.deepEqual(CORE_SERVICES, ["surreal", "redis"]);
  assert.deepEqual(composeUpArgs(), ["compose", "up", "-d", "surreal", "redis"]);
});

test("development startup ensures the external SurrealDB volume before compose up", async () => {
  const calls = [];
  await ensureSurrealVolume({
    cli: "podman",
    runProcess: async (...args) => {
      calls.push(args);
      return { code: 0, stdout: `${SURREAL_VOLUME}\n`, stderr: "" };
    },
  });
  assert.deepEqual(calls, [["podman", ["volume", "create", "surreal_data"]]]);
  await ensureSurrealVolume({
    cli: "podman",
    runProcess: async () => ({ code: 125, stdout: "", stderr: "Error: volume with name surreal_data already exists: volume already exists" }),
  });
  await assert.rejects(
    ensureSurrealVolume({
      cli: "podman",
      runProcess: async () => ({ code: 1, stdout: "", stderr: "daemon unavailable" }),
    }),
    /surreal_data: daemon unavailable/,
  );
});

test("Compose file defines only SurrealDB and Redis services", () => {
  const composePath = fileURLToPath(new URL("../../../docker-compose.yml", import.meta.url));
  const lines = readFileSync(composePath, "utf8").split(/\r?\n/);
  const services = [];
  let inServices = false;
  for (const line of lines) {
    if (/^services:\s*$/.test(line)) {
      inServices = true;
      continue;
    }
    if (inServices && /^\S/.test(line) && !/^\s*#/.test(line)) break;
    if (inServices) {
      const match = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
      if (match) services.push(match[1]);
    }
  }
  assert.deepEqual(services.sort(), ["redis", "surreal"]);
});

test("SAT uses the SurrealDB corpus initializer", async () => {
  const calls = [];
  const recorder = (code, stdout = "", stderr = "") => async (...args) => {
    calls.push(args);
    return { code, stdout, stderr };
  };

  assert.equal(await ensureSatCorpus({
    RAG_ENGINE: "other", runProcess: recorder(0),
  }), "skipped");
  assert.deepEqual(calls, []);

  for (const status of ["present", "restored"]) {
    assert.equal(await ensureSatCorpus({
      RAG_ENGINE: "sat", runProcess: recorder(0, status + "\n"),
    }), status);
  }
  assert.deepEqual(calls, Array.from({ length: 2 }, () => [
    "uv", ["run", "python", "-m", "scripts.bootstrap_sat_corpus"], { cwd: "backend" },
  ]));
  await assert.rejects(ensureSatCorpus({
    RAG_ENGINE: "sat", runProcess: recorder(1, "", "connection failed"),
  }), /SurrealDB: connection failed/);
});

test("host processes require running containers with healthy checks", () => {
  assert.equal(isServiceReady({ status: "running", health: "healthy" }), true);
  assert.equal(isServiceReady({ status: "running", health: "starting" }), false);
  assert.equal(isServiceReady({ status: "exited", health: "unhealthy" }), false);
});

test("launches Bun concurrently with an argument vector", () => {
  let received;
  const child = {};
  const bunPath = "C:\\Users\\developer\\.bun\\bin\\bun.exe";

  const result = startHostProcesses({
    bunPath,
    spawnProcess: (...args) => {
      received = args;
      return child;
    },
  });

  assert.equal(result, child);
  assert.deepEqual(received, [
    bunPath,
    [
      "x",
      "concurrently",
      "-k",
      "-n",
      "BACKEND,FRONTEND",
      "-c",
      "green,blue",
      "bun run backend:dev:safe",
      "bun scripts/dev-full.mjs frontend-after-backend",
    ],
    { stdio: "inherit" },
  ]);
});

test("startBunScript invokes bun run directly", () => {
  const bunPath = "C:\\Users\\developer\\.bun\\bin\\bun.exe";
  let received;
  const child = {};
  const result = startBunScript("frontend:dev", {
    bunPath,
    spawnProcess: (...args) => { received = args; return child; },
  });
  assert.equal(result, child);
  assert.deepEqual(received, [bunPath, ["run", "frontend:dev"], { stdio: "inherit" }]);
});

test("backend health retries transient failures until it succeeds", async () => {
  const attempts = [];
  const responses = [
    new TypeError("fetch failed"),
    { ok: false, status: 503 },
    { ok: true, status: 200 },
  ];

  await waitForBackendHealth({
    fetchImpl: async (url) => {
      attempts.push(url);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    },
    sleepFn: async () => {},
    timeoutMs: 1_000,
  });

  assert.deepEqual(attempts, [BACKEND_HEALTH_URL, BACKEND_HEALTH_URL, BACKEND_HEALTH_URL]);
});

test("readiness names a non-JSON body instead of swallowing the parse error", async () => {
  await assert.rejects(
    waitForBackendHealth({
      engine: "sat",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected end of JSON input");
        },
      }),
      sleepFn: () => new Promise((resolve) => setTimeout(resolve, 10)),
      timeoutMs: 5,
    }),
    /without a JSON body — another service may own/,
  );
});

test("frontend is not started until backend health succeeds", async () => {
  let releaseHealth;
  let frontendStarted = false;
  const health = new Promise((resolve) => {
    releaseHealth = resolve;
  });

  const pending = startFrontendAfterBackend({
    waitForHealth: () => health,
    startFrontend: () => {
      frontendStarted = true;
      return { pid: 1234 };
    },
  });

  await Promise.resolve();
  assert.equal(frontendStarted, false);
  releaseHealth();
  const frontend = await pending;
  assert.equal(frontendStarted, true);
  assert.deepEqual(frontend, { pid: 1234 });
});
