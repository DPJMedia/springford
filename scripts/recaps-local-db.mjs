/** Local-only Supabase-compatible development adapter backed by real PostgreSQL (PGlite).
 * Uses synthetic accounts/content. Never loads .env.local or connects to a remote database.
 */
import { PGlite } from "@electric-sql/pglite";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import {
  randomUUID,
  createHmac,
  timingSafeEqual,
  scryptSync,
  randomBytes,
} from "node:crypto";
import { initializeLocalDatabase } from "./recaps-local-schema.mjs";
const port = Number(process.env.LOCAL_DB_PORT || 54421),
  directory =
    process.env.RECAPS_LOCAL_DATA_DIR ||
    "/private/tmp/press-meeting-recaps-data";
await mkdir(directory, { recursive: true });
const db = new PGlite(directory);
const jwtSecret = "local-meeting-recaps-signing-secret-not-for-production";
const serviceKey = "local-meeting-recaps-service-only";
const schema = JSON.parse(
  await readFile(
    new URL("../tests/fixtures/schema.json", import.meta.url),
    "utf8",
  ),
);
const tableNames = new Set(schema.map((x) => x.table_name));
for (const t of [
  "meeting_recap_settings",
  "meeting_recap_subscriptions",
  "meeting_recap_meters",
  "meeting_recap_reads",
  "meeting_recap_events",
  "meeting_recap_customers",
  "meeting_recap_billing_events",
  "meeting_recap_checkouts",
  "meeting_recap_sync_leases",
  "meeting_recap_account_closures",
  "article_previews",
  "auth_sessions",
])
  tableNames.add(t);
await initializeLocalDatabase(db, passwordHash);
function passwordHash(value) {
  return scryptSync(value, "local-recap-development-salt", 32).toString("hex");
}
function jwt(user) {
  const encode = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const data =
    encode({ alg: "HS256", typ: "JWT" }) +
    "." +
    encode({
      sub: user.id,
      role: "authenticated",
      aud: "authenticated",
      email: user.email,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 86400,
      user_metadata: user.user_metadata,
    });
  return (
    data +
    "." +
    createHmac("sha256", jwtSecret).update(data).digest("base64url")
  );
}
function decode(token) {
  try {
    const [a, b, s] = token.split(".");
    const expected = createHmac("sha256", jwtSecret)
      .update(a + "." + b)
      .digest("base64url");
    if (
      !s ||
      s.length !== expected.length ||
      !timingSafeEqual(Buffer.from(s), Buffer.from(expected))
    )
      return null;
    const claims = JSON.parse(Buffer.from(b, "base64url"));
    return claims.exp > Date.now() / 1000 ? claims : null;
  } catch {
    return null;
  }
}
function userPayload(user) {
  return {
    id: user.id,
    email: user.email,
    aud: "authenticated",
    role: "authenticated",
    email_confirmed_at: "2026-10-01T00:00:00Z",
    created_at: "2026-10-01T00:00:00Z",
    updated_at: new Date().toISOString(),
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: user.user_metadata || {},
    identities: [],
  };
}
async function session(user) {
  const refresh = randomBytes(32).toString("hex");
  await db.query("INSERT INTO auth_sessions VALUES($1,$2)", [
    passwordHash(refresh),
    user.id,
  ]);
  return {
    access_token: jwt(user),
    refresh_token: refresh,
    expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    token_type: "bearer",
    user: userPayload(user),
  };
}
const quote = (s) => {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s)) throw new Error("Invalid column");
  return '"' + s + '"';
};
function split(s) {
  const out = [];
  let level = 0,
    start = 0,
    quoted = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') quoted = !quoted;
    if (quoted) continue;
    if ("({".includes(s[i])) level++;
    if (")}".includes(s[i])) level--;
    if (s[i] === "," && level === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out.filter(Boolean);
}
const relations = {
  ads: { table: "ads", parent: "ad_id", child: "id", single: true },
  author_tenants: { table: "author_tenants", parent: "id", child: "author_id" },
  tenants: { table: "tenants", parent: "tenant_id", child: "id", single: true },
};
async function rest(req, url, body, claims) {
  const table = decodeURIComponent(
    url.pathname.split("/").filter(Boolean).at(-1),
  );
  const isRpc = url.pathname.includes("/rpc/");
  const role = claims?.role || "anon";
  const params = [];
  const bind = (v) => {
    params.push(v);
    return "$" + params.length;
  };
  function condition(field, value, prefix = "") {
    if (field.includes(".")) {
      const [rel, col] = field.split(".");
      const r = relations[rel];
      if (!r) throw new Error("Unknown relation");
      return `EXISTS(SELECT 1 FROM ${quote(r.table)} r WHERE r.${quote(r.child)}=${quote(table)}.${quote(r.parent)} AND ${condition(col, value, "r.")})`;
    }
    const col = prefix + quote(field);
    let negative = false;
    if (value.startsWith("not.")) {
      negative = true;
      value = value.slice(4);
    }
    const dot = value.indexOf("."),
      op = value.slice(0, dot),
      raw = value.slice(dot + 1);
    let sql;
    if (op === "is")
      sql =
        col +
        " IS " +
        (raw === "null" ? "NULL" : raw === "true" ? "TRUE" : "FALSE");
    else if (op === "in") {
      const list = split(raw.replace(/^\(|\)$/g, "")).map((x) =>
        x.replace(/^"|"$/g, ""),
      );
      sql = list.length
        ? col + " IN (" + list.map(bind).join(",") + ")"
        : "false";
    } else if (op === "cs") sql = col + " @> " + bind(raw) + "::text[]";
    else if (
      ["eq", "neq", "gt", "gte", "lt", "lte", "ilike", "like"].includes(op)
    ) {
      const operator = {
        eq: "=",
        neq: "<>",
        gt: ">",
        gte: ">=",
        lt: "<",
        lte: "<=",
        ilike: "ILIKE",
        like: "LIKE",
      }[op];
      sql =
        col +
        " " +
        operator +
        " " +
        bind(op === "ilike" || op === "like" ? raw.replaceAll("*", "%") : raw);
    } else throw new Error("Unsupported local filter " + op);
    return negative ? "NOT (" + sql + ")" : sql;
  }
  function logical(text, operator = "OR") {
    return (
      "(" +
      split(text.replace(/^\(|\)$/g, ""))
        .map((x) => {
          if (x.startsWith("and(")) return logical(x.slice(3), "AND");
          if (x.startsWith("or(")) return logical(x.slice(2), "OR");
          const dot = x.indexOf(".");
          return condition(x.slice(0, dot), x.slice(dot + 1));
        })
        .join(" " + operator + " ") +
      ")"
    );
  }
  if (!isRpc && !tableNames.has(table)) throw new Error("Unknown local table");
  const where = [];
  for (const [k, v] of url.searchParams) {
    if (
      ["select", "order", "limit", "offset", "on_conflict", "columns"].includes(
        k,
      )
    )
      continue;
    where.push(
      k === "or"
        ? logical(v)
        : k === "and"
          ? logical(v, "AND")
          : condition(k, v),
    );
  }
  const clause = where.length ? " WHERE " + where.join(" AND ") : "";
  let result,
    count = 0;
  await db.exec("BEGIN");
  try {
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true)",
      [claims?.sub || "", role],
    );
    await db.exec("SET LOCAL ROLE " + role);
    if (isRpc) {
      const names = Object.keys(body || {});
      result = await db.query(
        `SELECT public.${quote(table)}(${names.map((n) => quote(n) + "=>" + bind(body[n])).join(",")}) AS result`,
        params,
      );
      await db.exec("COMMIT");
      return { data: result.rows[0]?.result ?? null, status: 200 };
    }
    const selected = url.searchParams.get("select") || "*";
    const embedded = split(selected).filter((x) => x.includes("("));
    const cols = split(selected).filter((x) => !x.includes("("));
    const select = cols.includes("*") ? "*" : cols.map(quote).join(",") || "*";
    if (req.method === "GET" || req.method === "HEAD") {
      count = Number(
        (
          await db.query(
            "SELECT count(*) AS n FROM public." + quote(table) + clause,
            params,
          )
        ).rows[0].n,
      );
      let suffix = "";
      const order = url.searchParams.get("order");
      if (order)
        suffix +=
          " ORDER BY " +
          split(order)
            .map((x) => {
              const [c, dir, nulls] = x.split(".");
              return (
                quote(c) +
                (dir === "desc" ? " DESC" : " ASC") +
                (nulls === "nullslast"
                  ? " NULLS LAST"
                  : nulls === "nullsfirst"
                    ? " NULLS FIRST"
                    : "")
              );
            })
            .join(",");
      const limit = Math.min(
          Number(url.searchParams.get("limit") || 1000),
          5000,
        ),
        offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      suffix += " LIMIT " + limit + " OFFSET " + offset;
      result = await db.query(
        "SELECT " + select + " FROM public." + quote(table) + clause + suffix,
        params,
      );
      for (const row of result.rows)
        for (const expression of embedded) {
          const rel = expression.split("(")[0].replace("!inner", "");
          const r = relations[rel];
          if (!r) continue;
          const nested = await db.query(
            "SELECT * FROM public." +
              quote(r.table) +
              " WHERE " +
              quote(r.child) +
              "=$1",
            [row[r.parent]],
          );
          row[rel] = r.single ? (nested.rows[0] ?? null) : nested.rows;
        }
    } else {
      if (role !== "service_role") {
        const actor = claims?.sub;
        await db.exec("RESET ROLE");
        const profile = actor
          ? (
              await db.query(
                "SELECT is_admin,is_super_admin FROM user_profiles WHERE id=$1",
                [actor],
              )
            ).rows[0]
          : null;
        await db.exec("SET LOCAL ROLE " + role);
        if (
          !profile?.is_admin &&
          !profile?.is_super_admin &&
          !["user_profiles", "tenant_newsletter_subscriptions"].includes(table)
        )
          throw new Error("Local write denied");
      }
      if (req.method === "POST") {
        const rows = Array.isArray(body) ? body : [body];
        const keys = [...new Set(rows.flatMap(Object.keys))];
        params.length = 0;
        let sql =
          "INSERT INTO public." +
          quote(table) +
          "(" +
          keys.map(quote).join(",") +
          ") VALUES " +
          rows
            .map(
              (r) => "(" + keys.map((k) => bind(r[k] ?? null)).join(",") + ")",
            )
            .join(",");
        if (
          (req.headers.prefer || "").includes("resolution=merge-duplicates")
        ) {
          const conflict = (url.searchParams.get("on_conflict") || "id").split(
            ",",
          );
          sql +=
            " ON CONFLICT(" +
            conflict.map(quote).join(",") +
            ") DO UPDATE SET " +
            keys
              .filter((k) => !conflict.includes(k))
              .map((k) => quote(k) + "=EXCLUDED." + quote(k))
              .join(",");
        }
        result = await db.query(sql + " RETURNING " + select, params);
      } else if (req.method === "PATCH") {
        const assignments = Object.entries(body).map(
          ([k, v]) => quote(k) + "=" + bind(v),
        );
        result = await db.query(
          "UPDATE public." +
            quote(table) +
            " SET " +
            assignments.join(",") +
            clause +
            " RETURNING " +
            select,
          params,
        );
      } else if (req.method === "DELETE")
        result = await db.query(
          "DELETE FROM public." +
            quote(table) +
            clause +
            " RETURNING " +
            select,
          params,
        );
      else throw new Error("Unsupported local request");
    }
    await db.exec("COMMIT");
    const singular = (req.headers.accept || "").includes("vnd.pgrst.object");
    if (singular && result.rows.length !== 1)
      return {
        status: 406,
        data: {
          code: "PGRST116",
          message: "Expected one row",
          details: "The result contains " + result.rows.length + " rows",
        },
      };
    return {
      data: singular ? result.rows[0] : result.rows,
      status: req.method === "POST" ? 201 : 200,
      count,
    };
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}
let queue = Promise.resolve();
const server = createServer((req, res) => {
  queue = queue
    .then(async () => {
      const origin = req.headers.origin || "*";
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "authorization,apikey,content-type,x-client-info,prefer,range,accept,accept-profile,content-profile,x-supabase-api-version",
      );
      res.setHeader("Access-Control-Expose-Headers", "content-range");
      res.setHeader(
        "Access-Control-Allow-Methods",
        "GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS",
      );
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
      try {
        const url = new URL(req.url, "http://127.0.0.1:" + port);
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 5e6) throw new Error("Request too large");
        }
        let body = raw ? JSON.parse(raw) : {};
        const token = (req.headers.authorization || "").replace(/^Bearer /, "");
        const claims =
          token === serviceKey ? { role: "service_role" } : decode(token);
        let data,
          status = 200;
        if (url.pathname.startsWith("/auth/v1")) {
          if (url.pathname.endsWith("/token")) {
            let user;
            if (url.searchParams.get("grant_type") === "refresh_token")
              user = (
                await db.query(
                  "SELECT u.* FROM auth.users u JOIN auth_sessions s ON s.user_id=u.id WHERE s.refresh_hash=$1",
                  [passwordHash(body.refresh_token || "")],
                )
              ).rows[0];
            else
              user = (
                await db.query(
                  "SELECT * FROM auth.users WHERE lower(email)=lower($1)AND password_hash=$2",
                  [body.email || "", passwordHash(body.password || "")],
                )
              ).rows[0];
            if (!user) {
              status = 400;
              data = {
                error_code: "invalid_credentials",
                msg: "Invalid local email or password",
                message: "Invalid local email or password",
              };
            } else data = await session(user);
          } else if (url.pathname.endsWith("/user")) {
            const user = claims?.sub
              ? (
                  await db.query("SELECT * FROM auth.users WHERE id=$1", [
                    claims.sub,
                  ])
                ).rows[0]
              : null;
            if (!user) {
              status = 401;
              data = { message: "Auth session missing", error_code: "bad_jwt" };
            } else data = userPayload(user);
          } else if (url.pathname.endsWith("/logout")) {
            status = 204;
            data = null;
          } else if (url.pathname.endsWith("/signup")) {
            if (!body.email || String(body.password || "").length < 8)
              throw new Error(
                "Use an email and password of at least 8 characters",
              );
            const user = {
              id: randomUUID(),
              email: String(body.email).toLowerCase(),
              password_hash: passwordHash(body.password),
              user_metadata: body.data || {},
            };
            await db.query(
              "INSERT INTO auth.users VALUES($1,$2,$3,$4)",
              Object.values(user),
            );
            await db.query(
              "INSERT INTO user_profiles(id,email,full_name,username,is_admin,is_super_admin,newsletter_subscribed)VALUES($1,$2,$3,$4,false,false,false)",
              [
                user.id,
                user.email,
                user.user_metadata.full_name || "Local reader",
                user.user_metadata.username || "reader" + user.id.slice(0, 8),
              ],
            );
            data = await session(user);
          } else {
            status = 400;
            data = {
              message:
                "Only local email/password accounts are supported in this isolated sandbox.",
            };
          }
        } else {
          const result = await rest(req, url, body, claims);
          ({ data, status } = result);
          if (result.count !== undefined)
            res.setHeader(
              "Content-Range",
              "0-" +
                Math.max((Array.isArray(data) ? data.length : 1) - 1, 0) +
                "/" +
                result.count,
            );
        }
        res.setHeader("Content-Type", "application/json");
        res.writeHead(status);
        res.end(
          status === 204 || req.method === "HEAD" ? "" : JSON.stringify(data),
        );
      } catch (error) {
        res.setHeader("Content-Type", "application/json");
        res.writeHead(error.code === "42501" ? 403 : 400);
        res.end(
          JSON.stringify({
            message: error.message,
            code: error.code || "LOCAL_SANDBOX_ERROR",
          }),
        );
      }
    })
    .catch((error) =>
      console.error("Local sandbox request failed", error.message),
    );
});
server.listen(port, "127.0.0.1", () =>
  console.log(
    "Isolated Meeting Recaps database ready at http://127.0.0.1:" + port,
  ),
);
