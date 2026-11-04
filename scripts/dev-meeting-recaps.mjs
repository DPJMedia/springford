/** Starts the isolated local preview. Never reads the site's live .env files. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { cp, mkdir, symlink, writeFile, stat, readFile, lstat, unlink } from "node:fs/promises";
const source = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const runtime =
  process.env.RECAPS_RUNTIME_DIR || "/private/tmp/news-site-recaps-preview";
const appPort = Number(process.env.RECAPS_PORT || 3310);
const dbPort = Number(process.env.LOCAL_DB_PORT || 54421);
if (!Number.isInteger(appPort) || !Number.isInteger(dbPort))
  throw new Error("Invalid local port");
// Explicit allowlist: loading .env.local would connect this preview to live systems.
const testEnvText = await readFile(join(source,".env.recap-test.local"),"utf8").catch(()=>"");
const testEnv = {};
for (const line of testEnvText.split(/\r?\n/)) {
  const match = line.match(/^\s*(MEETING_RECAPS_STRIPE_SECRET_KEY|MEETING_RECAPS_STRIPE_WEBHOOK_SECRET)\s*=\s*([A-Za-z0-9_]+)\s*$/);
  if (match) testEnv[match[1]] = match[2];
}
if (testEnv.MEETING_RECAPS_STRIPE_SECRET_KEY && !/^(sk|rk)_test_[A-Za-z0-9]+$/.test(testEnv.MEETING_RECAPS_STRIPE_SECRET_KEY))
  throw new Error("The local preview accepts Stripe test credentials only. The live site was not contacted.");
if (testEnv.MEETING_RECAPS_STRIPE_WEBHOOK_SECRET && !/^whsec_[A-Za-z0-9]+$/.test(testEnv.MEETING_RECAPS_STRIPE_WEBHOOK_SECRET))
  throw new Error("Invalid Meeting Recaps test webhook secret");
if (resolve(runtime) !== source) {
  await mkdir(runtime, { recursive: true });
  // Share static assets without copying the large iCloud-hosted animation frames.
  if (!(await stat(join(runtime, "public")).catch(() => null))) {
    await symlink(join(source, "public"), join(runtime, "public"), "dir");
  }
  const hasLocalAssets = await stat(join(runtime,"public")).then(()=>true).catch(()=>false);
  const folders=new Set(["app","components","lib","scripts","tests","supabase","public"]);
  const files=new Set(["package.json","package-lock.json","tsconfig.json","next.config.ts","next-env.d.ts","postcss.config.mjs","eslint.config.mjs","vitest.config.ts","vitest.config.mts","middleware.ts","proxy.ts","instrumentation.ts"]);
  console.log("Preparing isolated source snapshot (existing local assets are reused)…");
  await cp(source,runtime,{recursive:true,dereference:true,filter:async entry=>{
    const relative=entry.slice(source.length+1);
    if(!relative)return true;
    if(relative==="public"&&hasLocalAssets)return false;
    if(relative==="docs"||relative==="docs/MEETING_RECAPS_LOCAL.md")return true;
    const first=relative.split("/")[0];
    if (!folders.has(first) && !files.has(relative)) return false;
    // Avoid restarting Next.js when a repeated launch has no source changes.
    if ((await stat(entry)).isFile()) {
      try { if ((await readFile(entry)).equals(await readFile(join(runtime,relative)))) return false; }
      catch { /* A new source file needs copying. */ }
    }
    return true;
  }});
  const preparedDependencies = "/private/tmp/news-site-recaps-dependencies/node_modules";
  if (!(await stat(join(runtime,"node_modules")).catch(()=>null)) &&
      await stat(preparedDependencies).catch(()=>null)) {
    await symlink(preparedDependencies,join(runtime,"node_modules"),"dir");
  }
}
const local = {
  NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${dbPort}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-meeting-recaps-anon",
  SUPABASE_SERVICE_ROLE_KEY: "local-meeting-recaps-service-only",
  NEXT_PUBLIC_MEETING_RECAPS_ENABLED: "1",
  NEXT_PUBLIC_LOCAL_RECAPS_SANDBOX: "1",
  MEETING_RECAPS_LOCAL_SANDBOX: "1",
  MEETING_RECAP_COOKIE_SECRET: "local-recap-meter-secret-not-for-production",
  RECAPS_LOCAL_DATA_DIR:
    process.env.RECAPS_LOCAL_DATA_DIR ||
    "/private/tmp/press-meeting-recaps-data",
  LOCAL_DB_PORT: String(dbPort),
  NEXT_DEV_COMMAND: "1",
  SENDGRID_API_KEY: "",
  STRIPE_SECRET_KEY: "",
  STRIPE_WEBHOOK_SECRET: "",
  MEETING_RECAPS_STRIPE_MODE: "test",
  MEETING_RECAPS_STRIPE_SECRET_KEY: "",
  MEETING_RECAPS_STRIPE_WEBHOOK_SECRET: "",
  ...testEnv,
};
const localEnvironment = Object.entries(local).map(([key,value])=>`${key}=${value}`).join("\n")+"\n";
if (await readFile(join(runtime,".env.local"),"utf8").catch(()=>null) !== localEnvironment) {
  await writeFile(join(runtime,".env.local"),localEnvironment,{mode:0o600});
}

const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  TERM: process.env.TERM,
  ...local,
};
// Restore the locked packages when the temporary environment was cleared.
// Never reuse or modify the project's potentially stale iCloud node_modules.
const lock = JSON.parse(await readFile(join(runtime,"package-lock.json"),"utf8"));
const neededPackages = ["next","react","@electric-sql/pglite","vitest"];
const matching = await Promise.all(neededPackages.map(async name=>{
  try {
    const installed=JSON.parse(await readFile(join(runtime,"node_modules",name,"package.json"),"utf8"));
    return installed.version===lock.packages["node_modules/"+name]?.version;
  } catch { return false; }
}));
if (!matching.every(Boolean)) {
  const modules=join(runtime,"node_modules");
  if ((await lstat(modules).catch(()=>null))?.isSymbolicLink()) await unlink(modules);
  console.log("Restoring locked packages for the isolated local preview…");
  await new Promise((resolveInstall,rejectInstall)=>{
    const install=spawn("npm",["ci","--ignore-scripts","--no-audit","--no-fund","--cache","/private/tmp/news-site-recaps-npm-cache"],{cwd:runtime,env,stdio:"inherit"});
    install.on("error",rejectInstall);
    install.on("exit",code=>code===0?resolveInstall():rejectInstall(new Error("Local dependency installation failed (exit "+code+")")));
  });
}
const require = createRequire(join(runtime, "package.json"));
const next = require.resolve("next/dist/bin/next");
const children = [];
const existing = await fetch(
  `http://127.0.0.1:${dbPort}/rest/v1/meeting_recap_settings?select=id`,
)
  .then((r) => r.ok)
  .catch(() => false);
if (!existing) {
  children.push(
    spawn(process.execPath, ["scripts/recaps-local-db.mjs"], {
      cwd: runtime,
      env,
      stdio: "inherit",
    }),
  );
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      ready = (
        await fetch(
          `http://127.0.0.1:${dbPort}/rest/v1/meeting_recap_settings?select=id`,
        )
      ).ok;
    } catch {}
    if (ready) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!ready) throw new Error("Local database did not start");
}
if (existing) {
  const alreadyRunning = await fetch(`http://localhost:${appPort}/local-testing`, {signal:AbortSignal.timeout(20000)})
    .then(async response=>response.ok && (await response.text()).includes("LOCAL PREVIEW"))
    .catch(()=>false);
  if (alreadyRunning) {
    console.log(`Meeting Recaps is already running at http://localhost:${appPort}/local-testing`);
    process.exit(0);
  }
}
console.log(
  `Meeting Recaps local preview: http://localhost:${appPort}/local-testing`,
);
console.log(testEnv.MEETING_RECAPS_STRIPE_SECRET_KEY ? "Stripe TEST billing configured; no live payments." : "Stripe test key not configured; article/account preview is available.");
children.push(
  spawn(
    process.execPath,
    [
      next,
      "dev",
      "--webpack",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(appPort),
    ],
    { cwd: runtime, env, stdio: "inherit" },
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    for (const child of children) child.kill(signal);
    process.exit(0);
  });
for (const child of children)
  child.on("exit", (code) => {
    if (code) {
      for (const other of children) if (other !== child) other.kill();
      process.exit(code);
    }
  });
