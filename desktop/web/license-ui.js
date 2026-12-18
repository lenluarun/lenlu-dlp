"use strict";
const select = (id) => document.getElementById(id);
const labels = {
  missing: ["License not found", "Sign in to OGD or enter your renewal key to start."],
  invalid: ["License not verified", "Check your connection and key. Use OGD to relink or request a reissue."],
  offline: ["Connect to verify", "Go online for the first check or to refresh your license."],
  clock: ["Check the system clock", "Correct the date and time and reconnect to verify with OGD."],
  repair: [
    "Reinstall required",
    "Your licensed core could not be loaded. Close the app and reinstall with OGD.",
  ],
  revoked: ["License revoked", "Contact Lenlu Groups for a reissue. The licensed core is disabled."],
  replaced: ["New license required", "This key was replaced. Link your new license through OGD."],
  expired: ["License expired", "The 30-hour grace period has ended. Renew to restore the licensed core."],
  active: ["License active", "Your software is ready. You can apply a renewal key early."],
  grace: ["Grace period", "Renew before the deadline below to keep the software running."],
  renew: ["Renew your license", "Less than two days remain. Renew now to keep your remaining time."],
};
const field = select("code");
let termsDigest;
select("agree").onchange = () => { select("accept").disabled = !select("agree").checked; };
select("accept").onclick = () => {
  if (!select("agree").checked || !termsDigest) return;
  select("accept").disabled = true;
  ogd.action("accept", termsDigest);
};
select("decline").onclick = () => ogd.action("decline");
for (const id of ["check", "reinstall", "close", "contact"]) select(id).onclick = () => ogd.action(id);
select("paste").onclick = () => ogd.action("paste");
ogd.pasted((text) => {
  field.focus();
  if (text) field.value = text;
  select("info").textContent = text ? "" : "Copy the complete renewal key from your email first.";
});
let signingIn = false,
  codeSent = false,
  wasAwaiting = false;
function showLogin(login, challenge = false) {
  signingIn = login;
  codeSent = challenge;
  select("renewal").hidden = login;
  select("signin").hidden = !login;
  select("account").hidden = challenge;
  select("challenge").hidden = !challenge;
  for (const id of ["username", "email"]) select(id).disabled = challenge;
  select("otp").disabled = !challenge;
  select("otp").value = "";
  select("switch").textContent = login ? "Use a renewal key" : "Activate with my OGD account";
  select("info").textContent = "";
  select(login ? (challenge ? "otp" : "username") : "code").focus();
}
select("switch").onclick = () => showLogin(!signingIn);
select("resend").onclick = () => {
  wasAwaiting = false;
  showLogin(true);
};
select("signin").onsubmit = (event) => {
  event.preventDefault();
  if (codeSent) ogd.action("activate", select("otp").value);
  else {
    wasAwaiting = false;
    ogd.action("request", { username: select("username").value.trim(), email: select("email").value.trim() });
  }
};
select("renewal").onsubmit = (event) => {
  event.preventDefault();
  if (!field.value.trim()) {
    field.focus();
    return;
  }
  ogd.action("verify", field.value);
};
ogd.status((state) => {
  const [title, detail] = labels[state.status] || labels.invalid;
  document.body.dataset.app = state.name;
  select("name").textContent = state.name + (state.terms.accepted ? " · License" : " · Terms");
  select("termsGate").hidden = state.terms.accepted;
  select("licensePanel").hidden = !state.terms.accepted;
  if (!state.terms.accepted) {
    if (termsDigest !== state.terms.digest) select("agree").checked = false;
    termsDigest = state.terms.digest;
    select("termsIntro").textContent = state.name === "LENLU DLP"
      ? "Use LENLU DLP only for copyright-free media. You are responsible for any misuse."
      : "You are responsible for lawful use and for securing the rights to your media.";
    select("termsText").textContent = state.terms.text;
    select("termsMessage").textContent = state.message;
    select("accept").disabled = !select("agree").checked;
    return;
  }
  select("acceptedText").textContent = state.terms.text;
  const activated = state.message.startsWith("Account verified");
  const allowLogin = !state.usable && state.status !== "repair";
  if (!allowLogin && signingIn) {
    showLogin(false);
    select("signin").reset();
  }
  if (signingIn && !state.busy && state.awaitingCode && !wasAwaiting) showLogin(true, true);
  if (!state.busy) wasAwaiting = state.awaitingCode;
  select("switch").hidden = !allowLogin;
  select("info").dataset.success =
    activated || state.message.startsWith("Key verified") || state.message.startsWith("License verified");
  select("tag").textContent = state.usable
    ? state.online
      ? "Verified online"
      : "Verified offline"
    : "License required";
  select("tag").dataset.ok = state.usable;
  select("licenseTitle").textContent = title;
  select("detail").textContent = detail;
  if (state.features) {
    const dlp = state.features.includes("dlp")
      ? ["Audio", state.features.includes("dlp-video") && "video", state.features.includes("dlp-batch") && "batch"].filter(Boolean).join(", ")
      : !state.online ? "Connect to verify" : state.status === "grace" ? "Renew to use" : "Not included";
    select("detail").textContent += " Lenlu DLP · " + dlp + ".";
  }
  select("dates").hidden = !state.usable;
  if (state.usable)
    select("dates").textContent =
      "Expires " +
      new Date(state.expiresAt).toLocaleString() +
      "\nGrace ends " +
      new Date(state.graceUntil).toLocaleString();
  select("info").textContent = state.busy
    ? "Checking…"
    : state.cleanupFailed
      ? "Core locked. Reinstall to repair local storage."
      : state.message;
  if (state.message.startsWith("Key verified")) field.value = "";
  select("close").textContent = state.usable ? "Continue" : "Quit";
  document.querySelectorAll("form button,#check,#switch").forEach((b) => (b.disabled = state.busy));
});
