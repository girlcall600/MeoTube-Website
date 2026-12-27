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
const HISTORY_KEY = "meotube_web_watch_history";
const HISTORY_LIMIT = 100;

function readHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); }
  catch (_) { return []; }
}
function recordHistory(videoId) {
  if (!videoId) return;
  const entries = readHistory().filter((item) => item.id !== videoId);
  entries.unshift({ id: videoId, watched_at: new Date().toISOString() });
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT))); }
  catch (error) { console.warn("MeoTube history could not be saved:", error); }
}
function showEmpty(message, detail = "") {
  grid.innerHTML = '<div class="empty"><strong>' + safe(message) + '</strong><span>' + safe(detail) + '</span></div>';
}
function openSignIn() {
  if (!supabase || !isSupabaseConfigured) {
    showEmpty("Sign-in is unavailable", "The website connection is not configured.");
    return;
  }
  createAuthDialog();
  $("#auth-message").textContent = "";
  updateAuthButton(currentSession);
  $("#auth-dialog").showModal();
}
function closeDrawer() {
  $("#sidebar")?.classList.remove("open");
  $("#drawer-backdrop")?.classList.remove("open");
  $("#menu-toggle")?.setAttribute("aria-expanded", "false");
}
function toggleDrawer() {
  const opening = !$("#sidebar")?.classList.contains("open");
  $("#sidebar")?.classList.toggle("open", opening);
  $("#drawer-backdrop")?.classList.toggle("open", opening);
  $("#menu-toggle")?.setAttribute("aria-expanded", String(opening));
}
async function loadHistory() {
  const ids = readHistory().map((item) => item.id).filter(Boolean);
  if (!ids.length) { showEmpty("Your watch history is empty", "Videos you open on this browser will appear here."); return; }
  const result = await supabase.from("videos")
    .select("id,title,description,thumbnail_url,created_at,views_count,is_short,channel_id,channels(channel_name,handle,avatar_url)")
    .in("id", ids);
  if (result.error) { showEmpty("History is unavailable", result.error.message); return; }
  const byId = new Map((result.data || []).map((video) => [video.id, video]));
  const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
  loadedVideos = ordered;
  renderVideos(ordered);
  grid.insertAdjacentHTML("afterbegin", '<div class="library-actions"><button id="clear-history" class="library-action" type="button">Clear history</button></div>');
}
async function loadWatchLater() {
  if (!currentSession) { showEmpty("Sign in to view Watch later", "Your saved videos are connected to your MeoTube account."); openSignIn(); return; }
  const result = await supabase.from("saved_videos")
    .select("video_id,created_at,videos(id,title,description,thumbnail_url,created_at,views_count,is_short,channel_id,channels(channel_name,handle,avatar_url))")
    .eq("user_id", currentSession.user.id).order("created_at", { ascending: false });
  if (result.error) { showEmpty("Watch later is unavailable", result.error.message); return; }
  const rows = (result.data || []).map((item) => item.videos).filter(Boolean);
  loadedVideos = rows;
  if (!rows.length) showEmpty("No saved videos yet", "Use the Save button on a video to add it here.");
  else renderVideos(rows);
}
async function loadSubscriptions() {
  if (!currentSession) { showEmpty("Sign in to view Subscriptions", "Your subscribed channels and their latest videos will appear here."); openSignIn(); return; }
  const subs = await supabase.from("subscriptions")
    .select("channel_id,channels(id,channel_name,handle,avatar_url)")
    .eq("subscriber_id", currentSession.user.id).order("created_at", { ascending: false });
  if (subs.error) { showEmpty("Subscriptions are unavailable", subs.error.message); return; }
  const channelIds = (subs.data || []).map((item) => item.channel_id).filter(Boolean);
  if (!channelIds.length) { showEmpty("No subscriptions yet", "Subscribe to a MeoTube channel to see its latest videos here."); return; }
  const result = await supabase.from("videos")
    .select("id,title,description,thumbnail_url,created_at,views_count,is_short,channel_id,channels(channel_name,handle,avatar_url)")
    .in("channel_id", channelIds).eq("is_short", false).order("created_at", { ascending: false }).limit(48);
  if (result.error) { showEmpty("Could not load subscribed videos", result.error.message); return; }
  loadedVideos = result.data || [];
  if (!loadedVideos.length) showEmpty("No new videos yet", "Your subscribed channels have not published visible videos.");
  else renderVideos(loadedVideos);
}
async function loadYou() {
  if (!currentSession) { showEmpty("Sign in to open You", "Your account, channel and personal library will appear here."); openSignIn(); return; }
  const profile = await supabase.from("profiles")
    .select("username,display_name,avatar_url,bio").eq("id", currentSession.user.id).maybeSingle();
  const p = profile.data || {};
  const label = p.display_name || p.username || currentSession.user.email || "MeoTube user";
  grid.innerHTML = '<section class="library-panel"><h2>' + safe(label) + '</h2><p>' +
    safe(currentSession.user.email || "") + '</p><p>' + safe(p.bio || "Your MeoTube account and personal library.") +
    '</p><div class="library-actions">' +
    '<button class="library-action" data-view="history" type="button">History</button>' +
    '<button class="library-action" data-view="playlists" type="button">Playlists</button>' +
    '<button class="library-action" data-view="watch-later" type="button">Watch later</button>' +
    '<button class="library-action" data-view="subscriptions" type="button">Subscriptions</button>' +
    '<button class="library-action" id="you-signout" type="button">Sign out</button></div></section>';
}
async function loadPlaylists() {
  if (!currentSession) { showEmpty("Sign in to view Playlists", "Your channel playlists are connected to your MeoTube account."); openSignIn(); return; }
  const channelResult = await supabase.from("channels").select("id,channel_name").eq("user_id", currentSession.user.id).limit(1).maybeSingle();
  if (channelResult.error) { showEmpty("Could not load your channel", channelResult.error.message); return; }
  const channel = channelResult.data;
  if (!channel) { showEmpty("Create your MeoTube channel first", "Playlists are stored under your own channel. Once your channel exists, you can create playlists here."); return; }
  const [playlistResult, ownVideos] = await Promise.all([
    supabase.from("channel_playlists").select("id,title,description,is_public,created_at")
      .eq("user_id", currentSession.user.id).order("created_at", { ascending: false }),
    supabase.from("videos").select("id,title").eq("user_id", currentSession.user.id).order("created_at", { ascending: false }).limit(100)
  ]);
  if (playlistResult.error) { showEmpty("Playlists are unavailable", playlistResult.error.message); return; }
  const options = (ownVideos.data || []).map((v) => '<option value="' + safe(v.id) + '">' + safe(v.title || "Untitled video") + '</option>').join("");
  let html = '<section class="library-panel"><h2>Your Playlists</h2><p>Create a playlist and optionally add one of your own videos.</p>' +
    '<form id="create-playlist-form" class="library-form"><label>Playlist name<input name="title" maxlength="100" required placeholder="My playlist"></label>' +
    '<label>Description<textarea name="description" rows="2" maxlength="500" placeholder="Optional description"></textarea></label>' +
    '<label>Add one of your videos (optional)<select name="video_id"><option value="">Do not add a video yet</option>' + options + '</select></label>' +
    '<button class="playlist-submit" type="submit">Create playlist</button><p id="playlist-message" role="status"></p></form><div class="library-list">';
  const playlists = playlistResult.data || [];
  for (const playlist of playlists) {
    const items = await supabase.from("channel_playlist_videos")
      .select("position,videos(id,title,thumbnail_url,views_count,is_short,channel_id,channels(channel_name,handle,avatar_url))")
      .eq("playlist_id", playlist.id).order("position", { ascending: true });
    const videos = (items.data || []).map((item) => item.videos).filter(Boolean);
    html += '<article class="library-row"><strong>' + safe(playlist.title) + '</strong><small>' +
      (playlist.is_public ? "Public" : "Private") + ' · ' + videos.length + ' videos</small>' +
      (playlist.description ? '<p>' + safe(playlist.description) + '</p>' : '') +
      (videos.length ? '<div class="library-actions">' + videos.map((v) => '<a class="library-action" href="' + watchUrl(v.id) + '">' + safe(v.title || "Video") + '</a>').join("") + '</div>' : '') +
      '</article>';
  }
  if (!playlists.length) html += '<p>No playlists yet. Create your first playlist above.</p>';
  grid.innerHTML = html + '</div></section>';
}
async function saveVideo(videoId, button) {
  if (!currentSession) { openSignIn(); return; }
  button.disabled = true;
  button.textContent = "Saving…";
  const result = await supabase.from("saved_videos").insert({ user_id: currentSession.user.id, video_id: videoId });
  if (result.error && result.error.code !== "23505") {
    button.textContent = "Try again";
    button.disabled = false;
    console.error("MeoTube save video:", result.error);
    return;
  }
  button.textContent = "Saved";
  button.classList.add("saved");
}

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
    '<button id="google-sign-in-button" type="button" style="width:100%;display:flex;align-items:center;justify-content:center;gap:10px;margin:8px 0 16px;padding:12px;border:1px solid #666;border-radius:8px;background:#fff;color:#202124;font-weight:750;cursor:pointer"><span aria-hidden="true" style="font-size:18px;font-weight:900">G</span> Continue with Google</button>' +
    '<div style="display:flex;align-items:center;gap:10px;margin:8px 0 14px;color:#999;font-size:12px"><span style="height:1px;flex:1;background:#444"></span>OR EMAIL SIGN IN<span style="height:1px;flex:1;background:#444"></span></div>' +
    '<form id="login-form">' +
    '<label for="login-email">Email</label><input id="login-email" type="email" autocomplete="username" required style="display:block;width:100%;margin:7px 0 14px;padding:12px;border:1px solid #555;border-radius:8px;background:#101010;color:#fff">' +
    '<label for="login-password">Password</label><input id="login-password" type="password" autocomplete="current-password" required style="display:block;width:100%;margin:7px 0 14px;padding:12px;border:1px solid #555;border-radius:8px;background:#101010;color:#fff">' +
    '<button type="submit" style="width:100%;padding:12px;border:0;border-radius:8px;background:#ffd600;color:#171717;font-weight:800">Sign in</button></form>' +
    '<button id="reset-password-button" type="button" style="margin-top:14px;padding:8px 0;border:0;background:none;color:#ffd600">Forgot password?</button>' +
    '<button id="sign-out-button" type="button" hidden style="width:100%;margin-top:12px;padding:11px;border:1px solid #777;border-radius:8px;background:transparent;color:#fff">Sign out</button>' +
    '<p id="auth-message" role="status" style="margin:14px 0 0;color:#bbb;line-height:1.5"></p>';
  document.body.appendChild(dialog);
  $("#google-sign-in-button").addEventListener("click", async () => {
    const button = $("#google-sign-in-button");
    const message = $("#auth-message");
    button.disabled = true;
    message.textContent = "Opening Google account selection…";
    const result = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: new URL(BASE_URL, window.location.origin).toString(),
        queryParams: { prompt: "select_account" }
      }
    });
    if (result.error) {
      message.textContent = result.error.message;
      button.disabled = false;
    }
  });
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
    showEmpty("No videos to show yet", "Videos allowed by MeoTube public access policies will appear here.");
    return;
  }
  grid.innerHTML = rows.map((v) => {
    const channel = Array.isArray(v.channels) ? v.channels[0] : v.channels;
    const image = v.thumbnail_url
      ? '<img src="' + safe(v.thumbnail_url) + '" alt="" loading="lazy">'
      : '<span class="placeholder">M</span>';
    const href = watchUrl(v.id);
    return '<article class="video-card"><a class="thumbnail" href="' + href + '">' + image + '</a><div class="video-info"><span class="avatar">' + safe((channel?.channel_name || "M").slice(0, 1).toUpperCase()) + '</span><div><a class="video-title" href="' + href + '">' + safe(v.title || "Untitled video") + '</a><p>' + safe(channel?.channel_name || "MeoTube creator") + '</p><small>' + Number(v.views_count || 0).toLocaleString() + ' views</small><br><button class="save-video" type="button" data-save-video="' + safe(v.id) + '">Save</button></div></div></article>';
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
  if (next === "shorts") category = "All";
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === next));
  channelSection.hidden = true;
  if (shortsShelf) shortsShelf.hidden = next !== "home" || category !== "All";
  $(".welcome")?.toggleAttribute("hidden", next !== "home");
  $(".category-row")?.toggleAttribute("hidden", next !== "home");
  title.textContent = ({ home: "Recommended videos", shorts: "Shorts", you: "You", history: "History", playlists: "Playlists", "watch-later": "Watch later", subscriptions: "Subscriptions" })[next] || "Recommended videos";
  if (next === "you") loadYou();
  else if (next === "history") loadHistory();
  else if (next === "playlists") loadPlaylists();
  else if (next === "watch-later") loadWatchLater();
  else if (next === "subscriptions") loadSubscriptions();
  else loadVideos();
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
  recordHistory(videoId);
  closeDrawer();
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

document.addEventListener("click", (event) => {
  const b = event.target.closest("[data-view]");
  if (!b) return;
  const next = b.dataset.view;
  if (!next) return;
  event.preventDefault();
  const url = new URL(BASE_URL, window.location.origin);
  history.pushState({}, "", url.pathname);
  if (activeHls) { activeHls.destroy(); activeHls = null; }
  grid.style.display = "";
  closeDrawer();
  setView(next);
});
$("#menu-toggle")?.addEventListener("click", toggleDrawer);
$("#drawer-backdrop")?.addEventListener("click", closeDrawer);
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeDrawer(); });
document.addEventListener("click", async (event) => {
  const saveButton = event.target.closest("[data-save-video]");
  if (saveButton) await saveVideo(saveButton.dataset.saveVideo, saveButton);
  if (event.target.id === "you-signout") {
    const result = await supabase.auth.signOut();
    if (!result.error) { updateAuthButton(null); setView("home"); }
  }
  if (event.target.id === "clear-history") {
    localStorage.removeItem(HISTORY_KEY);
    showEmpty("Watch history cleared", "New videos you open on this browser will appear here.");
  }
});
document.addEventListener("submit", async (event) => {
  if (event.target.id !== "create-playlist-form") return;
  event.preventDefault();
  if (!currentSession) { openSignIn(); return; }
  const form = event.target;
  const message = $("#playlist-message");
  const submit = form.querySelector("button[type=submit]");
  const channel = await supabase.from("channels").select("id").eq("user_id", currentSession.user.id).limit(1).maybeSingle();
  if (channel.error || !channel.data) { message.textContent = "Your channel could not be found."; return; }
  submit.disabled = true;
  message.textContent = "Creating playlist…";
  const created = await supabase.from("channel_playlists").insert({
    user_id: currentSession.user.id,
    channel_id: channel.data.id,
    title: form.elements.title.value.trim(),
    description: form.elements.description.value.trim(),
    is_public: false
  }).select("id").single();
  if (created.error) {
    message.textContent = created.error.message;
    submit.disabled = false;
    return;
  }
  const videoId = form.elements.video_id.value;
  if (videoId) {
    const added = await supabase.from("channel_playlist_videos").insert({
      playlist_id: created.data.id, video_id: videoId, position: 0
    });
    if (added.error) message.textContent = "Playlist created, but the video could not be added: " + added.error.message;
  }
  await loadPlaylists();
});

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
  supabase.auth.onAuthStateChange((_event, session) => { updateAuthButton(session); if (["you","watch-later","subscriptions","playlists"].includes(view)) setView(view); });
}

window.addEventListener("popstate", () => {
  if (activeHls) { activeHls.destroy(); activeHls = null; }
  const videoId = new URLSearchParams(location.search).get(WATCH_PARAM);
  if (videoId) loadWatch(videoId);
  else {
    grid.style.display = "";
    setView("home");
  }
});

const initialVideoId = new URLSearchParams(location.search).get(WATCH_PARAM);
if (initialVideoId) loadWatch(initialVideoId);
else loadVideos();
