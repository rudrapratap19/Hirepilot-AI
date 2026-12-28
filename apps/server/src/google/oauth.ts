import {
  OAuth2Client,
  CodeChallengeMethod,
  type Credentials,
} from "google-auth-library";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  renameSync,
  unlinkSync,
  lstatSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type Feature } from "@hp/shared";
import { Problem, hash, type Row } from "../db.js";
import { seal, unseal } from "../protection.js";
import { check } from "../outreach/policy.js";
const scopes = {
  gmail: "https://www.googleapis.com/auth/gmail.compose",
  sheets: "https://www.googleapis.com/auth/drive.file",
};
type Grant = {
  account: string;
  label: string;
  features: Feature[];
  tokens: Credentials;
  client: string;
};
export type GoogleAccess = {
  status: () => {
    enabled: Feature[];
    connected: Feature[];
    account: string | null;
    label: string | null;
    reauth: boolean;
  };
  connect: (features: Feature[]) => Promise<Row>;
  attempt: (id: string) => Row;
  disconnect: () => Promise<boolean>;
  request: (
    feature: Feature,
    account: string,
    path: string,
    body?: unknown,
    guard?: () => void,
  ) => Promise<Row>;
};
export function loopback(
  state: string,
  exchange: (code: string, redirect: string) => Promise<void>,
  finish: (state: string) => void,
  ttl = 180000,
) {
  return new Promise<{ redirect: string; close: () => void }>(
    (resolve, reject) => {
      let redirect = "",
        used = false;
      const server = createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        const url = URL.parse(req.url ?? "/", redirect);
        if (!url || url.origin !== new URL(redirect).origin) {
          res.writeHead(400).end();
          return;
        }
        if (
          used ||
          req.method !== "GET" ||
          req.headers.host !== new URL(redirect).host ||
          url.pathname !== "/oauth/callback" ||
          url.searchParams.get("state") !== state ||
          url.searchParams.getAll("state").length !== 1
        ) {
          res.writeHead(403).end("Invalid callback");
          return;
        }
        used = true;
        clearTimeout(timer);
        server.close();
        const code = url.searchParams.get("code");
        if (!code || url.searchParams.has("error")) {
          finish("denied");
          res.end("Consent cancelled. Return to HirePilot.");
          return;
        }
        try {
          await exchange(code, redirect);
          finish("connected");
          res.end("Connected. Return to HirePilot.");
        } catch {
          finish("failed");
          res.end("Connection failed. Return to HirePilot.");
        }
      });
      const close = () => {
        clearTimeout(timer);
        used = true;
        server.close();
      };
      const timer = setTimeout(() => {
        close();
        finish("expired");
      }, ttl);
      timer.unref();
      server.once("error", () => {
        clearTimeout(timer);
        reject(new Problem(503, "Callback listener unavailable"));
      });
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr !== "string") {
          redirect = "http://127.0.0.1:" + addr.port + "/oauth/callback";
          resolve({ redirect, close });
        }
      });
    },
  );
}
export function oauth(dir?: string, env: NodeJS.ProcessEnv = {}): GoogleAccess {
  let grant: Grant | undefined,
    client: OAuth2Client | undefined,
    clientId = "",
    reauth = false,
    generation = 0;
  let pending: { id: string; state: string; close?: () => void } | undefined;
  const file = join(dir ?? "", "google.secret");
  const enabled: Feature[] = [];
  if (dir && env.GOOGLE_DESKTOP_JSON)
    try {
      const installed = JSON.parse(
        readFileSync(env.GOOGLE_DESKTOP_JSON, "utf8"),
      ).installed;
      clientId = z
        .string()
        .endsWith(".apps.googleusercontent.com")
        .parse(installed.client_id);
      client = new OAuth2Client(
        clientId,
        z.string().min(1).parse(installed.client_secret),
      );
      if (env.GMAIL_ENABLED === "true") enabled.push("gmail");
      if (env.SHEETS_ENABLED === "true") enabled.push("sheets");
    } catch {
      client = undefined;
    }
  if (client && existsSync(file))
    try {
      const stat = lstatSync(file);
      check(!stat.isSymbolicLink() && stat.nlink === 1, "Linked credential");
      const saved: Grant = JSON.parse(unseal(readFileSync(file)).toString());
      if (saved.client === clientId) {
        grant = saved;
        client.setCredentials(saved.tokens);
      }
    } catch {
      reauth = true;
    }
  function persist(value: Grant) {
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, seal(Buffer.from(JSON.stringify(value))), {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(tmp, file);
    grant = value;
    client!.setCredentials(value.tokens);
    reauth = false;
  }
  const status = () => ({
    enabled,
    connected: reauth ? [] : enabled.filter((f) => grant?.features.includes(f)),
    account: grant?.account ?? null,
    label: grant?.label ?? null,
    reauth,
  });
  return {
    status,
    async connect(features) {
      check(
        client && features.every((f) => enabled.includes(f)),
        "Configure desktop credentials and enable the feature first",
        422,
      );
      check(!pending || pending.state !== "pending", "Consent already pending");
      const id = randomUUID(),
        state = randomBytes(32).toString("hex"),
        epoch = ++generation;
      pending = { id, state: "pending" };
      const auth = client;
      const pkce = await auth.generateCodeVerifierAsync();
      const listener = await loopback(
        state,
        async (code, redirect) => {
          const { tokens } = await auth.getToken({
            code,
            redirect_uri: redirect,
            codeVerifier: pkce.codeVerifier,
          });
          check(
            tokens.id_token &&
              tokens.refresh_token &&
              features.every((f) =>
                tokens.scope?.split(" ").includes(scopes[f]),
              ),
            "Missing consent",
          );
          const identity = (
            await auth.verifyIdToken({
              idToken: tokens.id_token,
              audience: clientId,
            })
          ).getPayload();
          check(
            identity?.sub &&
              identity.email_verified &&
              identity.email &&
              epoch === generation,
            "Account verification failed",
          );
          const account = hash(identity.sub);
          check(
            !grant || grant.account === account,
            "Disconnect before switching accounts",
          );
          persist({
            client: clientId,
            account,
            label: identity.email[0] + "***@" + identity.email.split("@")[1],
            features,
            tokens,
          });
        },
        (state) => {
          if (pending?.id === id) pending.state = state;
        },
      );
      if (epoch !== generation || pending?.id !== id) {
        listener.close();
        throw new Problem(409, "Connection cancelled");
      }
      pending.close = listener.close;
      const url = auth.generateAuthUrl({
        redirect_uri: listener.redirect,
        state,
        scope: ["openid", "email", ...features.map((f) => scopes[f])],
        access_type: "offline",
        prompt: "consent",
        code_challenge: pkce.codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      });
      return { id, url };
    },
    attempt(id) {
      check(pending?.id === id, "Attempt unavailable", 404);
      return { state: pending.state };
    },
    async disconnect() {
      generation++;
      pending?.close?.();
      pending = undefined;
      const token = grant?.tokens.refresh_token;
      grant = undefined;
      client?.setCredentials({});
      reauth = false;
      if (dir && existsSync(file)) unlinkSync(file);
      if (!token) return false;
      try {
        return (
          await fetch("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            body: new URLSearchParams({ token }),
            signal: AbortSignal.timeout(10000),
            redirect: "error",
          })
        ).ok;
      } catch {
        return false;
      }
    },
    async request(feature, account, path, body, guard) {
      const auth = client,
        active = grant,
        epoch = generation;
      check(
        auth &&
          active &&
          active.account === account &&
          status().connected.includes(feature),
        "Reconnect Google",
      );
      let token;
      try {
        token = (await auth.getAccessToken()).token;
      } catch {
        reauth = true;
        throw new Problem(401, "Reconnect Google");
      }
      check(
        epoch === generation && token && grant === active,
        "Account changed",
      );
      if (auth.credentials.access_token !== active.tokens.access_token)
        persist({
          ...active,
          tokens: {
            ...active.tokens,
            ...auth.credentials,
            refresh_token:
              auth.credentials.refresh_token ?? active.tokens.refresh_token,
          },
        });
      const base =
        feature === "gmail"
          ? "https://gmail.googleapis.com/gmail/v1/users/me/"
          : "https://sheets.googleapis.com/v4/spreadsheets";
      check(
        feature === "gmail"
          ? path === "drafts" && body
          : !path || path.startsWith("/"),
        "Unknown Google operation",
      );
      guard?.();
      const res = await fetch(base + path, {
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      });
      if (!res.ok) {
        if (res.status === 401) reauth = true;
        const retry = res.headers.get("retry-after");
        throw Object.assign(new Problem(res.status, "Google request failed"), {
          retryAfterMs: retry
            ? Number(retry) * 1000 ||
              Math.max(0, Date.parse(retry) - Date.now()) ||
              0
            : 0,
        });
      }
      return (await res.json()) as Row;
    },
  };
}
