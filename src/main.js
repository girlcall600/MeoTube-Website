import "./style.css";
import { supabase, isSupabaseConfigured } from "./supabase.js";

const $ = (s) => document.querySelector(s);
const grid = $("#video-grid");
const status = $("#connection-status");
const title = $("#section-title");
const channelSection = $("#channel-section");
const shortsShelf = $("#shorts-shelf");
const shortsGrid = $("#shorts-grid");
const BASE_URL = import.meta.env.BASE_URL || "/";
const WATCH_PARAM = "watch";
let view = "home";
let category = "All";
let loadedVideos = [];
let activeHls = null;
let currentSession = null;

function safe(value = "") {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function watchUrl(videoId) {
  const url = new URL(BASE_URL, window.location.origin);
  url.searchParams.set(WATCH_PARAM, videoId);
  return url.pathname + url.search;
}

function updateAuthButton(session) {
  currentSession = session || null;
  const button = $("#sign-in-button");
  if (!button) return;
  button.textContent = currentSession ? "My account" : "Sign in";
  button.setAttribute("aria-label", currentSession ? "Open account options" : "Sign in");
  const accountEmail = $("#account-email");
  const signOutButton = $("#sign-out-button");
  if (accountEmail) accountEmail.textContent = currentSession?.user?.email || "";
  if (signOutButton) signOutButton.hidden = !currentSession;
  const loginForm = $("#login-form");
  if (loginForm) loginForm.hidden = Boolean(currentSession);
  const resetButton = $("#reset-password-button");
  if (resetButton) resetButton.hidden = Boolean(currentSession);
}

function createAuthDialog() {
  if ($("#auth-dialog")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "auth-dialog";
  dialog.style.cssText = "width:min(420px,calc(100% - 28px));padding:24px;border:1px solid #444;border-radius:16px;background:#1b1b1b;color:#f4f4f4";
  dialog.innerHTML =
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 style="margin:0 0 18px">MeoTube account</h2><button id="close-auth" type="button" aria-label="Close" style="background:none;border:0;color:#fff;font-size:24px">×</button></div>' +
    '<p id="account-email" style="color:#ffd600;overflow-wrap:anywhere"></p>' +
    '<form id="login-form">' +
    '<label for="login-email">Email</label><input id="login-email" type="email" autocomplete="username" required style="display:block;width:100%;margin:7px 0 14px;padding:12px;border:1px solid #555;border-radius:8px;background:#101010;color:#fff">' +
    '<label for="login-password">Password</label><input id="login-password" type="password" autocomplete="current-password" required style="display:block;width:100%;margin:7px 0 14px;padding:12px;border:1px solid #555;border-radius:8px;background:#101010;color:#fff">' +
    '<button type="submit" style="width:100%;padding:12px;border:0;border-radius:8px;background:#ffd600;color:#171717;font-weight:800">Sign in</button></form>' +
    '<button id="reset-password-button" type="button" style="margin-top:14px;padding:8px 0;border:0;background:none;color:#ffd600">Forgot password?</button>' +
    '<button id="sign-out-button" type="button" hidden style="width:100%;margin-top:12px;padding:11px;border:1px solid #777;border-radius:8px;background:transparent;color:#fff">Sign out</button>' +
    '<p id="auth-message" role="status" style="margin:14px 0 0;color:#bbb;line-height:1.5"></p>';
  document.body.appendChild(dialog);
  $("#close-auth").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#auth-message");
    const submit = $("#login-form button[type=submit]");
    submit.disabled = true;
    message.textContent = "Signing in…";
    const email = $("#login-email").value.trim();
    const password = $("#login-password").value;
    const result = await supabase.auth.signInWithPassword({ email, password });
    submit.disabled = false;
    if (result.error) {
      message.textContent = result.error.message;
      return;
    }
    updateAuthButton(result.data.session);
    message.textContent = "Signed in successfully.";
    $("#login-password").value = "";
    window.setTimeout(() => dialog.close(), 500);
  });
  $("#reset-password-button").addEventListener("click", async () => {
    const email = $("#login-email").value.trim();
    const message = $("#auth-message");
    if (!email) {
      message.textContent = "Enter your account email first.";
      $("#login-email").focus();
      return;
    }
    message.textContent = "Sending password reset email…";
    const result = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: new URL(BASE_URL, window.location.origin).toString()
    });
    message.textContent = result.error
      ? result.error.message
      : "If an account exists for this email, a password reset message has been sent.";
  });
  $("#sign-out-button").addEventListener("click", async () => {
    const message = $("#auth-message");
    message.textContent = "Signing out…";
    const result = await supabase.auth.signOut();
    if (result.error) {
      message.textContent = result.error.message;
      return;
    }
    updateAuthButton(null);
    message.textContent = "You are signed out.";
  });
  updateAuthButton(currentSession);
}

function renderVideos(rows) {
  if (!rows.length) {
    grid.innerHTML = '<div class="empty"><strong>No videos to show yet</strong><span>Videos allowed by MeoTube public access policies will appear here.</span></div>';
    return;
  }
  grid.innerHTML = rows.map((v) => {
    const channel = Array.isArray(v.channels) ? v.channels[0] : v.channels;
    const image = v.thumbnail_url
      ? '<img src="' + safe(v.thumbnail_url) + '" alt="" loading="lazy">'
      : '<span class="placeholder">M</span>';
    const href = watchUrl(v.id);
    return '<article class="video-card"><a class="thumbnail" href="' + href + '">' + image + '</a><div class="video-info"><span class="avatar">' + safe((channel?.channel_name || "M").slice(0, 1).toUpperCase()) + '</span><div><a class="video-title" href="' + href + '">' + safe(v.title || "Untitled video") + '</a><p>' + safe(channel?.channel_name || "MeoTube creator") + '</p><small>' + Number(v.views_count || 0).toLocaleString() + ' views</small></div></div></article>';
  }).join("");
}


function renderShorts(rows) {
  if (!shortsShelf || !shortsGrid) return;
  if (!rows.length) { shortsShelf.hidden = true; return; }
  shortsShelf.hidden = false;
  shortsGrid.innerHTML = rows.map((v) => {
    const href = watchUrl(v.id);
    const image = v.thumbnail_url ? '<img src="' + safe(v.thumbnail_url) + '" alt="" loading="lazy">' : '<span class="placeholder">M</span>';
    return '<article class="short-card"><a class="short-thumb" href="' + href + '">' + image + '</a><a class="short-title" href="' + href + '">' + safe(v.title || "Untitled Short") + '</a><p class="short-meta">' + Number(v.views_count || 0).toLocaleString() + ' views</p></article>';
  }).join("");
}

async function loadShortsShelf() {
  if (!supabase || view !== "home" || category !== "All") {
    if (shortsShelf) shortsShelf.hidden = true;
    return;
  }
  const result = await supabase.from("videos")
    .select("id,title,thumbnail_url,views_count,is_short")
    .eq("is_short", true)
    .order("created_at", { ascending: false })
    .limit(6);
  if (result.error) {
    console.warn("MeoTube Shorts shelf:", result.error);
    shortsShelf.hidden = true;
    return;
  }
  renderShorts(result.data || []);
}

async function loadVideos() {
  if (!isSupabaseConfigured) {
    status.textContent = "Setup needed";
    grid.innerHTML = '<div class="empty"><strong>Supabase setup needed</strong><span>Add the public publishable key to deployment variables. Never use a service_role key in browser code.</span></div>';
    return;
  }
  status.textContent = "Loading from MeoTube…";
  let query = supabase.from("videos")
    .select("id,title,description,thumbnail_url,created_at,views_count,is_short,channel_id,channels(channel_name,handle,avatar_url)")
    .order("created_at", { ascending: false }).limit(24);
  query = view === "shorts" ? query.eq("is_short", true) : query.eq("is_short", false);
  if (category !== "All" && category !== "Live") query = query.eq("category", category);
  if (category === "Live") query = query.eq("is_live", true);
  const result = await query;
  if (result.error) {
    status.textContent = "Database access unavailable";
    grid.innerHTML = '<div class="empty"><strong>Could not load videos</strong><span>Supabase returned an access or query error. No backend policies were changed.</span></div>';
    console.error("MeoTube feed:", result.error);
    return;
  }
  loadedVideos = result.data || [];
  status.textContent = "Connected";
  renderVideos(loadedVideos);
  if (view === "home") loadShortsShelf();
  else if (shortsShelf) shortsShelf.hidden = true;
}

async function loadChannels() {
  const container = $("#channel-grid");
  if (!supabase) return;
  const result = await supabase.from("channels")
    .select("id,channel_name,handle,avatar_url,subscriber_count")
    .order("subscriber_count", { ascending: false }).limit(24);
  if (result.error) {
    container.innerHTML = '<div class="empty">Channels are unavailable under current access policies.</div>';
    console.error("MeoTube channels:", result.error);
    return;
  }
  container.innerHTML = (result.data || []).map((c) =>
    '<article class="channel-card"><div class="channel-avatar">' +
    (c.avatar_url ? '<img src="' + safe(c.avatar_url) + '" alt="">' : safe((c.channel_name || "M").slice(0, 1))) +
    '</div><strong>' + safe(c.channel_name || "MeoTube channel") +
    '</strong><span>@' + safe(c.handle || "channel") + '</span><small>' +
    Number(c.subscriber_count || 0).toLocaleString() + ' subscribers</small></article>'
  ).join("") || '<div class="empty">No public channels to show.</div>';
}

function setView(next) {
  view = next;
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === next));
  channelSection.hidden = next !== "channels";
  if (shortsShelf) shortsShelf.hidden = next !== "home" || category !== "All";
  title.textContent = ({ shorts: "Shorts", channels: "Popular channels", subscriptions: "Subscriptions", saved: "Saved videos" })[next] || "Recommended videos";
  if (next === "channels") loadChannels();
  else if (next === "subscriptions" || next === "saved") {
    if (!currentSession) {
      grid.innerHTML = '<div class="empty"><strong>Sign in to continue</strong><span>Use your existing MeoTube account to view this section.</span></div>';
      createAuthDialog();
      $("#auth-dialog").showModal();
    } else {
      grid.innerHTML = '<div class="empty"><strong>Account connected</strong><span>This section will be connected to your account in the next step.</span></div>';
    }
  } else loadVideos();
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.Hls) return resolve(window.Hls);
    const existing = document.querySelector('script[data-meotube-hls]');
    if (existing) {
      existing.addEventListener("load", () => resolve(window.Hls), { once: true });
      existing.addEventListener("error", reject, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.meotubeHls = "true";
    script.onload = () => window.Hls ? resolve(window.Hls) : reject(new Error("HLS player library did not load"));
    script.onerror = () => reject(new Error("Could not load HLS playback support"));
    document.head.appendChild(script);
  });
}

function showWatchError(message) {
  const messageBox = $("#watch-message");
  if (messageBox) {
    messageBox.textContent = message;
    messageBox.hidden = false;
  }
}

async function loadWatch(videoId) {
  view = "watch";
  if (shortsShelf) shortsShelf.hidden = true;
  document.querySelector(".welcome")?.setAttribute("hidden", "");
  document.querySelector(".category-row")?.setAttribute("hidden", "");
  channelSection.hidden = true;
  title.textContent = "Watch";
  status.textContent = "Preparing secure playback…";
  grid.style.display = "block";
  grid.innerHTML = '<section style="max-width:960px;margin:0 auto"><a href="' + BASE_URL + '" style="display:inline-block;color:#ffd600;margin:4px 0 16px;text-decoration:none">← Back to videos</a><div style="width:100%;aspect-ratio:16/9;background:#000;border-radius:12px;overflow:hidden"><video id="meotube-player" controls playsinline preload="metadata" style="width:100%;height:100%;display:block;background:#000"></video></div><h2 id="watch-title" style="margin:18px 0 8px;font-size:21px">Loading video…</h2><p id="watch-description" style="color:#aaa;white-space:pre-wrap;line-height:1.6"></p><div id="watch-message" class="empty" hidden></div></section>';
  if (!supabase || !isSupabaseConfigured) {
    status.textContent = "Setup needed";
    showWatchError("MeoTube connection is not configured.");
    return;
  }
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const headers = { apikey: supabase.supabaseKey, Accept: "application/json" };
    if (sessionData?.session?.access_token) headers.Authorization = "Bearer " + sessionData.session.access_token;
    const endpoint = supabase.supabaseUrl.replace(/\/$/, "") +
      "/functions/v1/video-access?id=" + encodeURIComponent(videoId) + "&format=json";
    const response = await fetch(endpoint, { method: "GET", headers, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.signed_url) throw new Error(data.error || ("Secure video access failed (" + response.status + ")"));
    $("#watch-title").textContent = data.video?.title || "MeoTube video";
    $("#watch-description").textContent = data.video?.description || "";
    const player = $("#meotube-player");
    const mediaUrl = data.signed_url;
    const isHls = data.playback_format === "hls" || /\.m3u8($|\?)/i.test(mediaUrl);
    if (isHls && player.canPlayType("application/vnd.apple.mpegurl")) {
      player.src = mediaUrl;
    } else if (isHls) {
      const Hls = await loadScript("https://cdn.jsdelivr.net/npm/hls.js@1.6.15/dist/hls.min.js");
      if (!Hls.isSupported()) throw new Error("This browser does not support HLS playback.");
      if (activeHls) activeHls.destroy();
      activeHls = new Hls({ enableWorker: true, lowLatencyMode: true });
      activeHls.loadSource(mediaUrl);
      activeHls.attachMedia(player);
      activeHls.on(Hls.Events.ERROR, (_event, info) => {
        if (info.fatal) showWatchError("Video playback failed. Please reload and try again.");
      });
    } else player.src = mediaUrl;
    player.addEventListener("error", () => showWatchError("The video could not be played in this browser. Please try again later."), { once: true });
    status.textContent = "Secure video ready";
    player.play().catch(() => {});
  } catch (error) {
    console.error("MeoTube secure playback:", error);
    status.textContent = "Playback unavailable";
    showWatchError(error.message || "Unable to load this video.");
  }
}

document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
  const url = new URL(BASE_URL, window.location.origin);
  history.pushState({}, "", url.pathname);
  if (activeHls) { activeHls.destroy(); activeHls = null; }
  document.querySelector(".welcome")?.removeAttribute("hidden");
  document.querySelector(".category-row")?.removeAttribute("hidden");
  grid.style.display = "";
  setView(b.dataset.view);
}));

$("#menu-toggle")?.addEventListener("click", () => $("#sidebar")?.classList.toggle("open"));

document.querySelectorAll("[data-category]").forEach((b) => b.addEventListener("click", () => {
  category = b.dataset.category;
  if (shortsShelf) shortsShelf.hidden = category !== "All" || view !== "home";
  document.querySelectorAll("[data-category]").forEach((chip) => chip.classList.toggle("selected", chip === b));
  loadVideos();
}));

$("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const term = $("#search-input").value.trim().toLowerCase();
  if (!term) return;
  title.textContent = "Search results";
  if (shortsShelf) shortsShelf.hidden = true;
  renderVideos(loadedVideos.filter((v) =>
    (v.title || "").toLowerCase().includes(term) ||
    (v.description || "").toLowerCase().includes(term)
  ));
});

$("#sign-in-button").addEventListener("click", () => {
  if (!supabase || !isSupabaseConfigured) {
    alert("MeoTube sign-in is unavailable because the website connection is not configured.");
    return;
  }
  createAuthDialog();
  $("#auth-message").textContent = "";
  updateAuthButton(currentSession);
  $("#auth-dialog").showModal();
});

if (supabase) {
  supabase.auth.getSession().then(({ data }) => updateAuthButton(data?.session || null));
  supabase.auth.onAuthStateChange((_event, session) => updateAuthButton(session));
}

window.addEventListener("popstate", () => {
  if (activeHls) { activeHls.destroy(); activeHls = null; }
  const videoId = new URLSearchParams(location.search).get(WATCH_PARAM);
  if (videoId) loadWatch(videoId);
  else {
    document.querySelector(".welcome")?.removeAttribute("hidden");
    document.querySelector(".category-row")?.removeAttribute("hidden");
    grid.style.display = "";
    setView("home");
  }
});

const initialVideoId = new URLSearchParams(location.search).get(WATCH_PARAM);
if (initialVideoId) loadWatch(initialVideoId);
else loadVideos();
