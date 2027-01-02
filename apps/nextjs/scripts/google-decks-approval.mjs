#!/usr/bin/env node
/**
 * Gives the gym app Google's approval to make the Monday decks (docs/MONDAY-DECK.md). Tony runs it himself:
 *
 *   node apps/nextjs/scripts/google-decks-approval.mjs
 *
 * It opens Google, he presses Allow, and the three values go straight to Vercel (production). Only their names
 * are shown, and nothing is kept on this computer. Run it again whenever the approval ended; it replaces the old
 * one. The app uses new values from its next deploy on.
 *
 * It asks for one permission: the files this tool makes itself (drive.file). Nothing else in his Drive.
 * It needs the key file of the Google project "Elev8 decks" in Downloads, or its path as the first argument.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT = "1078686858483";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const WAIT_MS = 5 * 60_000;

class Stop extends Error {}

function keyFile() {
  if (process.argv[2]) return process.argv[2];
  const downloads = join(homedir(), "Downloads");
  const name = readdirSync(downloads).find((f) => f.startsWith(`client_secret_${PROJECT}-`) && f.endsWith(".json"));
  if (!name) throw new Stop(`The key file of the Google project "Elev8 decks" isn't in Downloads.`);
  return join(downloads, name);
}

/** Something git knows about this checkout */
const git = (...args) => execFileSync("git", args, { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
/** The decks belong to the Google account this computer commits with */
const ACCOUNT = git("config", "user.email");

/** The app's folder in the main checkout: only that one is linked to Vercel, a worktree isn't */
const appFolder = () => join(dirname(git("rev-parse", "--path-format=absolute", "--git-common-dir")), "apps", "nextjs");

/** Opens Google and waits for the answer, which comes back to this computer only */
function askGoogle(client) {
  const state = randomBytes(16).toString("hex");
  const verifier = randomBytes(32).toString("base64url");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(() => reject(new Stop("Nobody pressed Allow within five minutes."))), WAIT_MS);
    const server = createServer((req, res) => {
      const answer = new URL(req.url, "http://127.0.0.1").searchParams;
      if (answer.get("state") !== state) return void res.writeHead(404).end();
      const code = answer.get("code");
      res.writeHead(200, { "Content-Type": "text/plain" }).end(code ? "Allowed. You can close this tab and look at the terminal." : "Not allowed. Nothing was changed.");
      done(() => (code ? resolve({ code, verifier, redirect }) : reject(new Stop("Google's page was closed or declined."))));
    });
    let redirect = "";
    const done = (then) => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      then();
    };
    server.listen(0, "127.0.0.1", () => {
      redirect = `http://127.0.0.1:${server.address().port}`;
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, response_type: "code", scope: SCOPE, state, code_challenge: challenge, code_challenge_method: "S256", access_type: "offline", prompt: "consent", login_hint: ACCOUNT })}`;
      console.log(`Opening Google. Choose ${ACCOUNT} and press Allow.\nIf no page opens, open this address yourself:\n${url}\n`);
      spawnSync("open", [url], { stdio: "ignore" });
    });
  });
}

async function main() {
  const raw = JSON.parse(readFileSync(keyFile(), "utf8"));
  const client = raw.installed ?? raw.web;
  if (!client?.client_id?.startsWith(`${PROJECT}-`) || !client.client_secret) throw new Stop(`That isn't the key file of the Google project "Elev8 decks".`);
  const app = appFolder();
  const vercel = (args, input) => spawnSync("vercel", [...args, "--cwd", app], { input, encoding: "utf8" }).status === 0;
  if (!vercel(["env", "ls", "production"])) throw new Stop("Vercel doesn't answer, or this computer isn't signed in to it.");

  const { code, verifier, redirect } = await askGoogle(client);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ code, code_verifier: verifier, client_id: client.client_id, client_secret: client.client_secret, redirect_uri: redirect, grant_type: "authorization_code" }),
  });
  const given = await res.json().catch(() => ({}));
  if (!res.ok || !given.refresh_token) throw new Stop(`Google didn't give the approval (${given.error ?? res.status}).`);
  if (!String(given.scope).split(" ").includes(SCOPE)) throw new Stop("The box for Google Drive wasn't ticked on Google's page.");
  // Google says so itself when an approval ends after a week
  if (given.refresh_token_expires_in) throw new Stop(`This approval would end after ${Math.round(given.refresh_token_expires_in / 86_400)} days: the Google project is still on "Testing". Publish it first.`);

  const ask = (url) => fetch(url, { headers: { Authorization: `Bearer ${given.access_token}` } });
  const who = (await (await ask("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)")).json().catch(() => ({}))).user?.emailAddress;
  if (who !== ACCOUNT) throw new Stop(`That was another Google account${who ? ` (${who})` : ""}.`);
  const slides = (await ask("https://slides.googleapis.com/v1/presentations/not-a-real-deck")).status;
  if (slides !== 404 && slides !== 400) throw new Stop(`Google Slides doesn't answer as it should (${slides}).`);
  console.log(`Google: allowed by ${who}, Google Slides is on.`);

  const values = { GOOGLE_DECKS_CLIENT_ID: client.client_id, GOOGLE_DECKS_CLIENT_SECRET: client.client_secret, GOOGLE_DECKS_REFRESH_TOKEN: given.refresh_token };
  for (const [name, value] of Object.entries(values)) {
    if (!vercel(["env", "add", name, "production", "--sensitive", "--force", "--yes"], value)) throw new Error(`${name} didn't get into Vercel. Run this again, or tell Claude.`);
    console.log(`Vercel: ${name} is in.`);
  }
  console.log("Done. Tell Claude: the app uses them from its next deploy on.");
}

main().catch((err) => {
  console.error(err instanceof Stop ? `Stopped: ${err.message} Nothing was changed.` : `Failed: ${err.message}`);
  process.exitCode = 1;
});
