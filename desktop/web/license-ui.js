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
let mode, challenge = false;
function show(next, verifying = false) {
  mode = next;
  challenge = verifying;
  const registration = mode === "register", login = mode === "login";
  const renewal = mode === "renewal";
  select("renewal").hidden = !renewal;
  select("signin").hidden = renewal;
  select("register").hidden = select("recover").hidden = !login;
  select("back").hidden = login;
  select("switch").textContent = renewal ? "Sign in to OGD" : "Use a renewal key";
  const newPassword = registration && !challenge || mode === "recover" && challenge;
  select("passwordLabel").textContent = login ? "Password" : "New password · 12 characters minimum";
  select("password").autocomplete = login ? "current-password" : "new-password";
  for (const [id, visible] of Object.entries({
    username: !challenge, email: registration && !challenge, fullname: registration && !challenge,
    otp: challenge, password: login || newPassword, repeat: newPassword
  })) {
    const input = select(id);
    input.disabled = input.parentElement.hidden = !visible || renewal;
    if (id !== "username") input.value = "";
  }
  select("submitLogin").textContent = challenge ? "Verify and activate" :
    login ? "Sign in and activate" : "Send verification code";
  select("info").textContent = field.value = "";
  select(renewal ? "code" : challenge ? "otp" : "username").focus();
}
select("switch").onclick = () => show(mode === "renewal" ? "login" : "renewal");
for (const id of ["register","recover"]) select(id).onclick = () => show(id);
select("back").onclick = () => show("login");
select("logout").onclick = () => ogd.action("logout");
select("signin").onsubmit = (event) => {
  event.preventDefault();
  const username = select("username").value.trim(), password = select("password").value;
  if (!select("repeat").disabled && (Array.from(password.trim()).length < 12 || password !== select("repeat").value)) {
    select("info").textContent = "Enter matching passwords of at least 12 characters.";
    return;
  }
  const code = select("otp").value;
  select("password").value = select("repeat").value = select("otp").value = "";
  if (challenge) ogd.action("activate", {code, password});
  else if (mode === "login") ogd.action("login", {username, password});
  else ogd.action("request", { username, password, email: select("email").value.trim(), name: select("fullname").value.trim() });
};
select("renewal").onsubmit = (event) => {
  event.preventDefault();
  if (!field.value.trim()) {
    field.focus();
    return;
  }
  ogd.action("verify", field.value);
  field.value = "";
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
  if (state.usable) {
    if (mode !== "renewal") show("renewal");
    select("signin").reset();
  } else if (!mode || select("logout").hidden === false) show("login");
  if (!state.busy && state.awaitingCode && !challenge && ["register","recover"].includes(mode)) show(mode, true);
  select("logout").hidden = !state.usable;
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
  document.querySelectorAll("form button,#check,#switch,#logout").forEach((b) => (b.disabled = state.busy));
});
