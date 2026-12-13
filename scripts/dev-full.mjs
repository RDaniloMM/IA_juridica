import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { pathToFileURL } from "node:url";

export const CORE_SERVICES = ["surreal", "redis"];
export const SERVICE_CONTAINERS = { surreal: "ia_juridica_surreal", redis: "ia_juridica_redis" };
export const SURREAL_VOLUME = "surreal_data";
export const CONTAINER_CLI = process.env.CONTAINER_CLI || "podman";
export const BACKEND_HEALTH_URL = "http://localhost:8000/ready";
const READINESS_TIMEOUT_MS = 120_000;
const READINESS_POLL_MS = 1_000;

export function developmentProfile(args) {
  // pnpm may forward the option separator literally; npm consumes it.
  if (args[0] === "--") args = args.slice(1);
  // SAT es el único motor; --sat se acepta por compatibilidad.
  if (args.some((arg) => arg !== "--sat")) {
    throw new Error("Use dev:full [--sat] (SAT es el único motor).");
  }
  return {
    RAG_ENGINE: "sat",
    DEV_BACKEND_PORT: "8000",
    DEV_FRONTEND_PORT: "3000",
  };
}

export function profileEnvironment(profile) {
  const api = `http://localhost:${profile.DEV_BACKEND_PORT}`;
  const frontend = `http://localhost:${profile.DEV_FRONTEND_PORT}`;
  return {
    ...profile,
    PYTHONIOENCODING: "utf-8",
    NEXT_PUBLIC_API_URL: api,
    BACKEND_URL: api,
    GOOGLE_REDIRECT_URI: `${api}/auth/google/callback`,
    GOOGLE_FRONTEND_CALLBACK_URI: `${frontend}/auth/callback`,
  };
}

function ensurePortFree(port, host) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error) => reject(new Error(
      `Cannot start: ${host ?? "localhost"}:${port} (${error.code}). Stop the old instance of this profile first.`,
    )));
    server.listen({ port: Number(port), host }, () => server.close(resolve));
  });
}

export function composeUpArgs() {
  return ["compose", "up", "-d", ...CORE_SERVICES];
}

export function isServiceReady(state) {
  return state.status === "running" && state.health === "healthy";
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let stdout = "";
    let stderr = "";

    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function serviceState(service, { cli = CONTAINER_CLI } = {}) {
  const containerName = SERVICE_CONTAINERS[service] ?? service;
  const inspection = await run(cli, [
    "inspect",
    "--format",
    "{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}",
    containerName,
  ]);

  if (inspection.code !== 0) {
    return { service, status: "not-created", health: "unknown" };
  }

  const [status, health] = inspection.stdout.trim().split("/");
  return { service, status, health: health || "none" };
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function waitForBackendHealth({
  url = BACKEND_HEALTH_URL,
  engine,
  fetchImpl = globalThis.fetch,
  sleepFn = sleep,
  timeoutMs = READINESS_TIMEOUT_MS,
  pollMs = READINESS_POLL_MS,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastFailure = "no response";

  while (Date.now() < deadline) {
    try {
      const response = await fetchImpl(url);
      if (response.ok) {
        if (!engine) return;
        // Un cuerpo vacío o no-JSON suele significar que otro servicio ocupa el
        // puerto: Docker publicando SurrealDB en 8000 deja /ready sin cuerpo.
        let payload = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        if (payload?.rag_engine === engine) return;
        lastFailure = payload
          ? `expected retrieval engine ${engine}, got ${payload.rag_engine ?? "none"}`
          : `HTTP ${response.status} without a JSON body — another service may own ${url}`;
      } else {
        lastFailure = `HTTP ${response.status}`;
      }
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
    }

    await sleepFn(pollMs);
  }

  throw new Error(`Timed out waiting for ${url}: ${lastFailure}.`);
}

async function waitForInfrastructure() {
  const deadline = Date.now() + READINESS_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const states = await Promise.all(CORE_SERVICES.map(serviceState));
    if (states.every(isServiceReady)) {
      return;
    }

    const failed = states.find((state) => ["exited", "dead"].includes(state.status));
    if (failed) {
      throw new Error(`${failed.service} stopped before becoming healthy.`);
    }

    await sleep(READINESS_POLL_MS);
  }

  const states = await Promise.all(CORE_SERVICES.map((service) => serviceState(service)));
  const details = states.map(({ service, status, health }) => `${service}=${status}/${health}`).join(", ");
  throw new Error(`Timed out waiting for container infrastructure (${CONTAINER_CLI}): ${details}.`);
}

export async function ensureSurrealVolume({ runProcess = run, cli = CONTAINER_CLI } = {}) {
  const result = await runProcess(cli, ["volume", "create", SURREAL_VOLUME]);
  if (result.code !== 0 && !/already exists/i.test(result.stderr)) {
    throw new Error(`Could not ensure ${cli} volume ${SURREAL_VOLUME}: ${result.stderr.trim()}`);
  }
}

async function ensureContainerRuntime({ cli = CONTAINER_CLI, runProcess = run } = {}) {
  if (cli !== "podman") return;
  const probe = await runProcess("podman", ["info", "--format", "{{.Version.Version}}"]);
  if (probe.code === 0) return;
  console.log("Starting Podman machine...");
  const started = await runProcess("podman", ["machine", "start"], { stdio: "inherit" });
  if (started.code !== 0) {
    throw new Error("Could not start Podman machine. Run `podman machine start` manually.");
  }
}

async function startInfrastructure(profile) {
  await ensureContainerRuntime();
  console.log(`Starting SurrealDB and Redis via ${CONTAINER_CLI}...`);
  await ensureSurrealVolume();
  const result = await run(CONTAINER_CLI, composeUpArgs(), { stdio: "inherit" });
  if (result.code !== 0) {
    throw new Error(`${CONTAINER_CLI} compose could not start SurrealDB and Redis.`);
  }

  await waitForInfrastructure();
  const corpus = await ensureSatCorpus(profile);
  if (corpus !== "skipped") console.log(`Corpus SAT: ${corpus}.`);
}

export async function ensureSatCorpus({
  RAG_ENGINE,
  runProcess = run,
} = {}) {
  if (RAG_ENGINE !== "sat") return "skipped";
  const result = await runProcess("uv", [
    "run", "python", "-m", "scripts.bootstrap_sat_corpus",
  ], { cwd: "backend" });
  if (result.code !== 0) {
    throw new Error(`No se pudo inicializar el corpus SAT en SurrealDB: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

function startBun(args, {
  bunPath = process.env.BUN_EXEC_PATH || (process.versions?.bun ? process.execPath : "bun"),
  spawnProcess = spawn,
} = {}) {
  return spawnProcess(bunPath, args, { stdio: "inherit" });
}

export function startBunScript(script, options = {}) {
  return startBun(["run", script], options);
}

export async function startFrontendAfterBackend({
  waitForHealth = waitForBackendHealth,
  startFrontend = () => startBunScript("frontend:dev"),
} = {}) {
  await waitForHealth();
  return startFrontend();
}

export function startHostProcesses(options = {}) {
  const concurrentlyArgs = [
    "x",
    "concurrently",
    "-k",
    "-n",
    "BACKEND,FRONTEND",
    "-c",
    "green,blue",
    "bun run backend:dev:safe",
    "bun scripts/dev-full.mjs frontend-after-backend",
  ];

  return startBun(concurrentlyArgs, options);
}

async function runFrontendGate() {
  const port = process.env.DEV_FRONTEND_PORT ?? "3000";
  const backend = `http://localhost:${process.env.DEV_BACKEND_PORT ?? "8000"}`;
  const url = `${backend}/ready`;
  console.log(`Waiting for ${process.env.RAG_ENGINE} backend at ${url}...`);
  const frontend = await startFrontendAfterBackend({
    waitForHealth: () => waitForBackendHealth({ url, engine: process.env.RAG_ENGINE }),
    startFrontend: () => startBun(["run", "--cwd", "frontend", "dev", "--", "--port", port, "--hostname", "localhost"]),
  });
  console.log(`Frontend http://localhost:${port} → ${backend} (${process.env.RAG_ENGINE})`);

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => frontend.kill(signal));
  }

  return new Promise((resolve, reject) => {
    frontend.once("error", reject);
    frontend.once("close", (code) => resolve(code ?? 1));
  });
}

async function main() {
  const profile = developmentProfile(process.argv.slice(2));
  Object.assign(process.env, profileEnvironment(profile));
  console.log("SAT-Graph — corpus normativo versionado");
  await Promise.all([
    ensurePortFree(profile.DEV_BACKEND_PORT, "127.0.0.1"),
    ensurePortFree(profile.DEV_FRONTEND_PORT),
  ]);
  await startInfrastructure(profile);

  const hosts = startHostProcesses();
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      hosts.kill(signal);
    });
  }

  const exitCode = await new Promise((resolve, reject) => {
    hosts.once("error", reject);
    hosts.once("close", (code) => resolve(code ?? 1));
  });
  process.exitCode = exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const entrypoint = process.argv[2] === "frontend-after-backend" ? runFrontendGate : main;
  entrypoint().then((exitCode) => {
    if (typeof exitCode === "number") {
      process.exitCode = exitCode;
    }
  }).catch((error) => {
    console.error(`Development startup failed: ${error.message}`);
    process.exitCode = 1;
  });
}
