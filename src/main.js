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
async function openSignIn() {
  if (!supabase || !isSupabaseConfigured) {
    showEmpty("Sign-in is unavailable", "The website connection is not configured.");
    return;
  }
  await startGoogleSignIn();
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


const HIDDEN_VIDEOS_KEY = "meotube_web_hidden_videos";
const HIDDEN_CHANNELS_KEY = "meotube_web_hidden_channels";
function readHidden(key) {
  try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); }
  catch (_) { return new Set(); }
}
function filterHiddenVideos(rows) {
  const hiddenVideos = readHidden(HIDDEN_VIDEOS_KEY);
  const hiddenChannels = readHidden(HIDDEN_CHANNELS_KEY);
  return rows.filter((v) => !hiddenVideos.has(v.id) && (!v.channel_id || !hiddenChannels.has(v.channel_id)));
}
function closeVideoMenus() {
  document.querySelectorAll(".video-menu:not([hidden])").forEach((menu) => { menu.hidden = true; });
  document.querySelectorAll("[data-video-menu][aria-expanded=true]").forEach((button) => button.setAttribute("aria-expanded", "false"));
}
async function saveToWatchLater(videoId, button) {
  if (!currentSession) { await openSignIn(); return; }
  button.disabled = true;
  const existing = await supabase.from("saved_videos").select("id").eq("user_id", currentSession.user.id).eq("video_id", videoId).limit(1);
  const result = existing.error ? existing : (existing.data?.length
    ? { error: null }
    : await supabase.from("saved_videos").insert({ user_id: currentSession.user.id, video_id: videoId }));
  button.disabled = false;
  closeVideoMenus();
  alert(result.error ? "Could not save this video: " + result.error.message : "Saved to Watch Later.");
}
async function saveToPlaylist(videoId) {
  if (!currentSession) { await openSignIn(); return; }
  const playlistsResult = await supabase.from("channel_playlists").select("id,title").eq("user_id", currentSession.user.id).order("created_at", { ascending: false });
  if (playlistsResult.error) { alert("Could not load your playlists: " + playlistsResult.error.message); return; }
  if (!(playlistsResult.data || []).length) { alert("Create a playlist first from the Playlists section."); return; }
  const options = playlistsResult.data.map((p) => '<option value="' + safe(p.id) + '">' + safe(p.title) + '</option>').join("");
  let dialog = $("#playlist-picker");
  if (!dialog) { dialog = document.createElement("dialog"); dialog.id = "playlist-picker"; dialog.className = "action-dialog"; document.body.appendChild(dialog); }
  dialog.innerHTML = '<form method="dialog" class="action-dialog-form"><h3>Save to playlist</h3><label>Choose playlist<select id="playlist-choice">' + options + '</select></label><div class="action-dialog-buttons"><button value="cancel" class="library-action">Cancel</button><button id="confirm-playlist-save" type="button" class="library-action primary">Save</button></div><p id="playlist-picker-message" role="status"></p></form>';
  dialog.querySelector("#confirm-playlist-save").addEventListener("click", async () => {
    const added = await supabase.from("channel_playlist_videos").insert({ playlist_id: dialog.querySelector("#playlist-choice").value, video_id: videoId, position: 0 });
    if (added.error && added.error.code !== "23505") { dialog.querySelector("#playlist-picker-message").textContent = added.error.message; return; }
    dialog.close(); alert("Video saved to playlist.");
  });
  dialog.showModal();
}
async function downloadVideo(videoId) {
  closeVideoMenus();
  try {
    const session = await supabase.auth.getSession();
    const headers = { apikey: supabase.supabaseKey, Accept: "application/json" };
    if (session.data?.session?.access_token) headers.Authorization = "Bearer " + session.data.session.access_token;
    const endpoint = supabase.supabaseUrl.replace(/\/$/, "") + "/functions/v1/video-access?id=" + encodeURIComponent(videoId) + "&format=json";
    const response = await fetch(endpoint, { headers, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.signed_url) throw new Error(data.error || "Secure video access failed.");
    if (data.playback_format === "hls" || /\.m3u8($|\?)/i.test(data.signed_url)) { alert("Download is not available for this HLS stream yet."); return; }
    const link = document.createElement("a"); link.href = data.signed_url; link.download = (data.video?.title || "MeoTube-video") + ".mp4";
    link.target = "_blank"; link.rel = "noopener"; document.body.appendChild(link); link.click(); link.remove();
  } catch (error) { alert("Download could not start: " + error.message); }
}
async function shareVideo(videoId) {
  closeVideoMenus();
  const url = new URL(watchUrl(videoId), window.location.origin).toString();
  try {
    if (navigator.share) await navigator.share({ title: "MeoTube video", url });
    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); alert("Video link copied."); }
    else alert("Share this link: " + url);
  } catch (error) { if (error.name !== "AbortError") alert("Could not share this video."); }
}
function hideRecommendation(videoId, channelId, hideChannel) {
  const key = hideChannel ? HIDDEN_CHANNELS_KEY : HIDDEN_VIDEOS_KEY;
  const hidden = readHidden(key); hidden.add(hideChannel ? channelId : videoId);
  try { localStorage.setItem(key, JSON.stringify([...hidden])); } catch (_) {}
  const ids = new Set(loadedVideos.filter((v) => hideChannel ? v.channel_id === channelId : v.id === videoId).map((v) => v.id));
  loadedVideos = loadedVideos.filter((v) => !ids.has(v.id));
  renderVideos(loadedVideos);
  closeVideoMenus();
}
function openReportDialog(videoId) {
  let dialog = $("#report-video-dialog");
  if (!dialog) { dialog = document.createElement("dialog"); dialog.id = "report-video-dialog"; dialog.className = "action-dialog"; document.body.appendChild(dialog); }
  dialog.innerHTML = '<form method="dialog" class="action-dialog-form"><h3>Report video</h3><label>Reason<select id="report-reason"><option value="spam">Spam</option><option value="copyright">Copyright</option><option value="nudity">Inappropriate content</option><option value="violence">Violence</option><option value="hate">Hate or harassment</option><option value="other">Other</option></select></label><label>Details (optional)<textarea id="report-details" maxlength="2000" rows="3" placeholder="Add details to help the review team"></textarea></label><div class="action-dialog-buttons"><button value="cancel" class="library-action">Cancel</button><button id="submit-video-report" type="button" class="library-action primary">Submit report</button></div><p id="report-message" role="status"></p></form>';
  dialog.querySelector("#submit-video-report").addEventListener("click", async () => {
    if (!currentSession) { dialog.close(); await openSignIn(); return; }
    const submit = dialog.querySelector("#submit-video-report"); submit.disabled = true;
    const result = await supabase.from("reports").insert({
      reporter_id: currentSession.user.id, video_id: videoId,
      report_type: dialog.querySelector("#report-reason").value,
      details: dialog.querySelector("#report-details").value.trim() || "Reported from MeoTube website."
    });
    submit.disabled = false;
    if (result.error) { dialog.querySelector("#report-message").textContent = result.error.message; return; }
    dialog.close(); alert("Thank you. Your report has been submitted for review.");
  });
  closeVideoMenus(); dialog.showModal();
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
  const profileButton = $("#header-profile");
  if (profileButton) {
    profileButton.setAttribute("aria-label", currentSession ? "Open account profile" : "Sign in");
    profileButton.innerHTML = '<span class="profile-fallback">' +
      safe((currentSession?.user?.email || "M").slice(0, 1).toUpperCase()) + '</span>';
  }
  refreshHeaderProfile(currentSession);
  const accountEmail = $("#account-email");
  const signOutButton = $("#sign-out-button");
  if (accountEmail) accountEmail.textContent = currentSession?.user?.email || "";
  if (signOutButton) signOutButton.hidden = !currentSession;
  const loginForm = $("#login-form");
  if (loginForm) loginForm.hidden = Boolean(currentSession);
  const resetButton = $("#reset-password-button");
  if (resetButton) resetButton.hidden = Boolean(currentSession);
}

function validImageUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch (_) { return ""; }
}

async function refreshHeaderProfile(session) {
  const button = $("#header-profile");
  if (!button) return;
  if (!session?.user?.id || !supabase) {
    button.innerHTML = '<span class="profile-fallback">?</span>';
    return;
  }
  const userId = session.user.id;
  const metadata = session.user.user_metadata || {};
  const identity = session.user.identities?.[0]?.identity_data || {};
  const googleAvatar = validImageUrl(metadata.picture || metadata.avatar_url || identity.picture || identity.avatar_url);
  const fallbackLabel = session.user.email || "MeoTube user";
  button.innerHTML = googleAvatar
    ? '<img src="' + safe(googleAvatar) + '" alt="">'
    : '<span class="profile-fallback">' + safe(fallbackLabel.slice(0, 1).toUpperCase()) + '</span>';
  const result = await supabase.from("profiles")
    .select("avatar_url,display_name,username")
    .eq("id", userId).maybeSingle();
  if (currentSession?.user?.id !== userId) return;
  const profile = result.data || {};
  const label = profile.display_name || profile.username || fallbackLabel;
  const avatar = validImageUrl(profile.avatar_url) || googleAvatar;
  button.setAttribute("aria-label", "Open account profile: " + label);
  button.innerHTML = avatar
    ? '<img src="' + safe(avatar) + '" alt="' + safe(label) + '">'
    : '<span class="profile-fallback">' + safe(label.slice(0, 1).toUpperCase()) + '</span>';
}

function createAuthDialog() {
  if ($("#auth-dialog")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "auth-dialog";
  dialog.style.cssText = "width:min(420px,calc(100% - 28px));padding:24px;border:1px solid #444;border-radius:16px;background:#1b1b1b;color:#f4f4f4";
  dialog.innerHTML =
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 style="margin:0">MeoTube account</h2><button id="close-auth" type="button" aria-label="Close" style="background:none;border:0;color:#fff;font-size:24px">×</button></div>' +
    '<p id="account-email" style="color:#ffd600;overflow-wrap:anywhere"></p>' +
    '<button id="sign-out-button" type="button" style="width:100%;margin-top:12px;padding:11px;border:1px solid #777;border-radius:8px;background:transparent;color:#fff">Sign out</button>';
  document.body.appendChild(dialog);
  $("#close-auth").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  $("#sign-out-button").addEventListener("click", async () => {
    const result = await supabase.auth.signOut();
    if (result.error) {
      alert(result.error.message);
      return;
    }
    updateAuthButton(null);
    dialog.close();
  });
  updateAuthButton(currentSession);
}

async function startGoogleSignIn() {
  if (!supabase || !isSupabaseConfigured) {
    alert("MeoTube sign-in is unavailable because the website connection is not configured.");
    return;
  }
  const result = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: new URL(BASE_URL, window.location.origin).toString(),
      queryParams: { prompt: "select_account" }
    }
  });
  if (result.error) alert("Google sign-in could not start: " + result.error.message);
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
    return '<article class="video-card" data-video-card="' + safe(v.id) + '"><a class="thumbnail" href="' + href + '">' + image + '</a><div class="video-info"><span class="avatar">' + safe((channel?.channel_name || "M").slice(0, 1).toUpperCase()) + '</span><div class="video-details"><div class="video-title-row"><a class="video-title" href="' + href + '">' + safe(v.title || "Untitled video") + '</a><button class="video-more" type="button" data-video-menu="' + safe(v.id) + '" aria-label="Video options" aria-haspopup="menu" aria-expanded="false">⋮</button></div><p>' + safe(channel?.channel_name || "MeoTube creator") + '</p><small>' + Number(v.views_count || 0).toLocaleString() + ' views</small><div class="video-menu" data-menu-for="' + safe(v.id) + '" role="menu" hidden><button type="button" role="menuitem" data-action="watch-later" data-video-id="' + safe(v.id) + '">Save to Watch Later</button><button type="button" role="menuitem" data-action="playlist" data-video-id="' + safe(v.id) + '">Save to playlist</button><button type="button" role="menuitem" data-action="download" data-video-id="' + safe(v.id) + '">Download</button><button type="button" role="menuitem" data-action="share" data-video-id="' + safe(v.id) + '">Share</button><button type="button" role="menuitem" data-action="not-interested" data-video-id="' + safe(v.id) + '">Not interested</button><button type="button" role="menuitem" data-action="no-channel" data-video-id="' + safe(v.id) + '" data-channel-id="' + safe(v.channel_id || "") + '">Don&#39;t recommend channel</button><button type="button" role="menuitem" data-action="report" data-video-id="' + safe(v.id) + '">Report</button></div></div></div></article>';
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
  loadedVideos = filterHiddenVideos(result.data || []);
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
  const menuButton = event.target.closest("[data-video-menu]");
  if (menuButton) {
    const menu = document.querySelector('[data-menu-for="' + CSS.escape(menuButton.dataset.videoMenu) + '"]');
    const opening = menu && menu.hidden;
    closeVideoMenus();
    if (menu && opening) { menu.hidden = false; menuButton.setAttribute("aria-expanded", "true"); }
    return;
  }
  const actionButton = event.target.closest("[data-action]");
  if (actionButton) {
    const id = actionButton.dataset.videoId;
    const action = actionButton.dataset.action;
    if (action === "watch-later") await saveToWatchLater(id, actionButton);
    else if (action === "playlist") { closeVideoMenus(); await saveToPlaylist(id); }
    else if (action === "download") await downloadVideo(id);
    else if (action === "share") await shareVideo(id);
    else if (action === "not-interested") hideRecommendation(id, "", false);
    else if (action === "no-channel") {
      if (!actionButton.dataset.channelId) { alert("This video has no linked channel to hide."); closeVideoMenus(); }
      else hideRecommendation(id, actionButton.dataset.channelId, true);
    }
    else if (action === "report") openReportDialog(id);
    return;
  }
  if (!event.target.closest(".video-menu")) closeVideoMenus();
  if (event.target.id === "you-signout") {
    const result = await supabase.auth.signOut();
    if (!result.error) { updateAuthButton(null); setView("home"); }
  }
  if (event.target.id === "clear-history") {
    localStorage.removeItem(HISTORY_KEY);
    showEmpty("Watch history cleared", "New videos you open on this browser will appear here.");
  }
});
async function submitWebsiteVideoUpload(form) {
  const message = $("#video-upload-message");
  const submit = $("#submit-video-upload");
  const videoFile = form.elements.video.files?.[0];
  const thumbnailFile = form.elements.thumbnail.files?.[0];
  const titleValue = form.elements.title.value.trim();
  if (!currentSession || !videoFile || !titleValue) return;
  const allowedVideoTypes = ["video/mp4", "video/webm", "video/quicktime"];
  if (!allowedVideoTypes.includes(videoFile.type)) {
    message.textContent = "Choose an MP4, WebM or MOV video file.";
    return;
  }
  if (videoFile.size > 100 * 1024 * 1024) {
    message.textContent = "This video is larger than the 100 MB website upload limit.";
    return;
  }
  if (thumbnailFile && (!["image/jpeg", "image/png", "image/webp"].includes(thumbnailFile.type) || thumbnailFile.size > 5 * 1024 * 1024)) {
    message.textContent = "Thumbnail must be JPG, PNG or WebP and no larger than 5 MB.";
    return;
  }
  submit.disabled = true;
  try {
    const userId = currentSession.user.id;
    const videoId = crypto.randomUUID();
    const videoExt = ({ "video/mp4":"mp4", "video/webm":"webm", "video/quicktime":"mov" })[videoFile.type];
    const videoPath = userId + "/" + videoId + "/source." + videoExt;
    message.textContent = "Uploading video to your private storage…";
    const videoUpload = await supabase.storage.from("MeoTube-videos").upload(videoPath, videoFile, {
      cacheControl: "3600", contentType: videoFile.type, upsert: false
    });
    if (videoUpload.error) throw new Error(videoUpload.error.message);
    let thumbnailUrl = null;
    let thumbnailPath = null;
    if (thumbnailFile) {
      const thumbExt = ({ "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp" })[thumbnailFile.type];
      thumbnailPath = userId + "/" + videoId + "/thumbnail." + thumbExt;
      message.textContent = "Uploading thumbnail…";
      const thumbUpload = await supabase.storage.from("meotube-thumbnails").upload(thumbnailPath, thumbnailFile, {
        cacheControl: "3600", contentType: thumbnailFile.type, upsert: false
      });
      if (thumbUpload.error) {
        await supabase.storage.from("MeoTube-videos").remove([videoPath]);
        throw new Error("Thumbnail upload failed: " + thumbUpload.error.message);
      }
      thumbnailUrl = supabase.storage.from("meotube-thumbnails").getPublicUrl(thumbnailPath).data.publicUrl;
    }
    message.textContent = "Submitting video for MeoTube review…";
    const channel = await supabase.from("channels").select("id").eq("user_id", userId).limit(1).maybeSingle();
    if (channel.error) throw new Error("Could not check your channel: " + channel.error.message);
    const videoRow = {
      id: videoId, user_id: userId, title: titleValue,
      description: form.elements.description.value.trim(),
      category: form.elements.category.value,
      video_url: videoPath, thumbnail_url: thumbnailUrl,
      channel_id: channel.data?.id || null,
      status: "pending_review", moderation_status: "pending",
      copyright_status: "pending", visibility: "public",
      is_short: Boolean(form.elements.is_short.checked),
      views_count: 0
    };
    const inserted = await supabase.from("videos").insert(videoRow);
    if (inserted.error) {
      await supabase.storage.from("MeoTube-videos").remove([videoPath]);
      if (thumbnailPath) await supabase.storage.from("meotube-thumbnails").remove([thumbnailPath]);
      throw new Error(inserted.error.message);
    }
    message.textContent = "Upload complete. Your video is waiting for review before it appears publicly.";
    form.reset();
    setTimeout(() => {
      if ($("#video-upload-dialog")?.open) $("#video-upload-dialog").close();
    }, 1800);
  } catch (error) {
    message.textContent = "Upload failed: " + (error.message || "Please try again.");
    console.error("MeoTube website upload:", error);
  } finally {
    submit.disabled = false;
  }
}

document.addEventListener("submit", async (event) => {
  if (event.target.id === "video-upload-form") {
    event.preventDefault();
    await submitWebsiteVideoUpload(event.target);
    return;
  }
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

$("#header-profile")?.addEventListener("click", async () => {
  if (!currentSession) { await startGoogleSignIn(); return; }
  createAuthDialog();
  updateAuthButton(currentSession);
  $("#auth-dialog").showModal();
});

const NOTIFICATION_READ_KEY = "meotube_web_notifications_read_at";

async function loadHeaderNotifications() {
  const message = $("#notification-message");
  const list = $("#notification-list");
  if (!currentSession) {
    message.textContent = "Sign in to view new videos from your subscribed channels.";
    if (list) list.innerHTML = "";
    updateNotificationBadge(0);
    return;
  }
  message.textContent = "Checking your subscribed channels…";
  if (list) list.innerHTML = "";
  const subs = await supabase.from("subscriptions")
    .select("channel_id").eq("subscriber_id", currentSession.user.id);
  if (subs.error) {
    message.textContent = "Notifications could not be loaded: " + subs.error.message;
    updateNotificationBadge(0);
    return;
  }
  const channelIds = [...new Set((subs.data || []).map((x) => x.channel_id).filter(Boolean))];
  if (!channelIds.length) {
    message.textContent = "No subscriptions yet. Subscribe to channels to see their new videos here.";
    updateNotificationBadge(0);
    return;
  }
  const result = await supabase.from("videos")
    .select("id,title,created_at,channel_id,channels(channel_name)")
    .in("channel_id", channelIds).eq("status", "approved")
    .order("created_at", { ascending: false }).limit(20);
  if (result.error) {
    message.textContent = "New videos could not be loaded: " + result.error.message;
    updateNotificationBadge(0);
    return;
  }
  const rows = result.data || [];
  const lastRead = Number(localStorage.getItem(NOTIFICATION_READ_KEY) || 0);
  const unread = rows.filter((v) => new Date(v.created_at).getTime() > lastRead).length;
  updateNotificationBadge(unread);
  message.textContent = rows.length ? "Latest uploads from channels you follow" : "No new videos from your subscribed channels yet.";
  if (list) list.innerHTML = rows.map((v) => {
    const channel = Array.isArray(v.channels) ? v.channels[0] : v.channels;
    return '<a class="notification-item" data-notification-video="' + safe(v.id) + '" href="' + safe(watchUrl(v.id)) + '"><strong>' +
      safe(v.title || "New video") + '</strong><span>' + safe(channel?.channel_name || "Subscribed channel") +
      ' · ' + safe(new Date(v.created_at).toLocaleDateString()) + '</span></a>';
  }).join("");
}

function updateNotificationBadge(count) {
  const badge = $("#notification-badge");
  if (!badge) return;
  badge.textContent = count > 9 ? "9+" : String(count);
  badge.hidden = !count;
}

$("#header-notifications")?.addEventListener("click", async () => {
  const panel = $("#notification-panel");
  if (!panel) return;
  const opening = panel.hidden;
  panel.hidden = !opening;
  $("#header-notifications").setAttribute("aria-expanded", String(opening));
  if (opening) {
    await loadHeaderNotifications();
    try { localStorage.setItem(NOTIFICATION_READ_KEY, String(Date.now())); } catch (_) {}
    updateNotificationBadge(0);
  }
});

$("#notification-close")?.addEventListener("click", () => {
  $("#notification-panel").hidden = true;
  $("#header-notifications")?.setAttribute("aria-expanded", "false");
});
$("#notification-list")?.addEventListener("click", (event) => {
  const link = event.target.closest("[data-notification-video]");
  if (!link) return;
  event.preventDefault();
  const videoId = link.dataset.notificationVideo;
  $("#notification-panel").hidden = true;
  $("#header-notifications")?.setAttribute("aria-expanded", "false");
  const url = new URL(watchUrl(videoId), window.location.origin);
  history.pushState({}, "", url.pathname + url.search);
  loadWatch(videoId);
});

function openUploadDialog() {
  let dialog = $("#video-upload-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "video-upload-dialog";
    dialog.className = "action-dialog upload-dialog";
    dialog.innerHTML = '<form id="video-upload-form" class="action-dialog-form"><div class="upload-dialog-heading"><h3>Upload to MeoTube</h3><button id="close-video-upload" type="button" aria-label="Close">×</button></div>' +
      '<label>Video file<input name="video" type="file" accept="video/mp4,video/webm,video/quicktime" required></label>' +
      '<label>Video title<input name="title" type="text" maxlength="150" required placeholder="Add a title"></label>' +
      '<label>Description<textarea name="description" rows="3" maxlength="5000" placeholder="Tell viewers about your video"></textarea></label>' +
      '<label>Category<select name="category"><option>General</option><option>Music</option><option>Islamic</option><option>Gaming</option><option>Movies</option><option>Dramas</option></select></label>' +
      '<label>Thumbnail (optional)<input name="thumbnail" type="file" accept="image/jpeg,image/png,image/webp"></label>' +
      '<label class="upload-checkbox"><input name="is_short" type="checkbox"> Upload as a Short</label>' +
      '<p class="upload-note">Maximum video size: 100 MB. Your video stays private while it is reviewed.</p>' +
      '<p id="video-upload-message" role="status"></p><div class="action-dialog-buttons"><button id="cancel-video-upload" type="button" class="library-action">Cancel</button><button id="submit-video-upload" type="submit" class="library-action primary">Upload video</button></div></form>';
    document.body.appendChild(dialog);
    $("#close-video-upload").addEventListener("click", () => dialog.close());
    $("#cancel-video-upload").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  }
  $("#video-upload-message").textContent = "";
  $("#video-upload-form").reset();
  dialog.showModal();
}

async function openCreatePostDialog() {
  if (!supabase || !isSupabaseConfigured) {
    alert("MeoTube is not connected. Please try again later.");
    return;
  }
  if (!currentSession?.user?.id) {
    await startGoogleSignIn();
    return;
  }

  const channelResult = await supabase.from("channels")
    .select("id,channel_name")
    .eq("user_id", currentSession.user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (channelResult.error) {
    alert("Could not load your channel: " + channelResult.error.message);
    return;
  }
  if (!channelResult.data) {
    alert("Create your MeoTube channel first, then you can publish a post.");
    return;
  }

  let dialog = $("#creator-post-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "creator-post-dialog";
    dialog.className = "action-dialog post-dialog";
    dialog.innerHTML =
      '<form id="creator-post-form" class="action-dialog-form">' +
      '<div class="upload-dialog-heading"><h3>Create post</h3><button id="close-creator-post" type="button" aria-label="Close">×</button></div>' +
      '<p class="post-channel-label"></p>' +
      '<label>Write your post<textarea name="content" rows="6" maxlength="5000" required placeholder="Share an update with your viewers…"></textarea></label>' +
      '<p class="upload-note">Text posts only for now. Maximum 5,000 characters.</p>' +
      '<p id="creator-post-message" role="status"></p>' +
      '<div class="action-dialog-buttons"><button id="cancel-creator-post" type="button" class="library-action">Cancel</button><button id="submit-creator-post" type="submit" class="library-action primary">Publish post</button></div>' +
      '</form>';
    document.body.appendChild(dialog);
    $("#close-creator-post").addEventListener("click", () => dialog.close());
    $("#cancel-creator-post").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    $("#creator-post-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!currentSession?.user?.id) {
        dialog.close();
        await startGoogleSignIn();
        return;
      }
      const form = event.currentTarget;
      const submit = $("#submit-creator-post");
      const message = $("#creator-post-message");
      const content = form.elements.content.value.trim();
      if (!content) {
        message.textContent = "Please write something before publishing.";
        return;
      }
      submit.disabled = true;
      submit.textContent = "Publishing…";
      message.textContent = "";
      const result = await supabase.from("community_posts").insert({
        channel_id: dialog.dataset.channelId,
        author_user_id: currentSession.user.id,
        content,
        post_type: "text"
      });
      submit.disabled = false;
      submit.textContent = "Publish post";
      if (result.error) {
        message.textContent = "Post could not be published: " + result.error.message;
        return;
      }
      message.textContent = "Your post has been published to your channel.";
      form.elements.content.value = "";
    });
  }

  dialog.dataset.channelId = channelResult.data.id;
  dialog.querySelector(".post-channel-label").textContent =
    "Posting to: " + (channelResult.data.channel_name || "Your channel");
  $("#creator-post-message").textContent = "";
  $("#creator-post-form").reset();
  dialog.showModal();
}

function closeUploadMenu() {
  const menu = $("#upload-action-menu");
  if (menu) menu.hidden = true;
  $("#header-upload")?.setAttribute("aria-expanded", "false");
}

function openUploadMenu() {
  let menu = $("#upload-action-menu");
  if (!menu) {
    menu = document.createElement("div");
    menu.id = "upload-action-menu";
    menu.className = "upload-action-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    menu.innerHTML =
      '<button type="button" role="menuitem" data-upload-action="videos"><span>Upload videos</span></button>' +
      '<button type="button" role="menuitem" class="coming-soon" disabled><span>Go live</span><small>Coming soon</small></button>' +
      '<button type="button" role="menuitem" data-upload-action="post"><span>Create post</span></button>' +
      '<button type="button" role="menuitem" data-upload-action="playlists"><span>New playlists</span></button>' +
      '<button type="button" role="menuitem" class="coming-soon" disabled><span>New podcast</span><small>Coming soon</small></button>';
    $(".header-actions")?.appendChild(menu);
  }
  const opening = menu.hidden;
  menu.hidden = !opening;
  $("#header-upload")?.setAttribute("aria-expanded", String(opening));
}

$("#header-upload")?.addEventListener("click", (event) => {
  event.stopPropagation();
  openUploadMenu();
});

document.addEventListener("click", async (event) => {
  const action = event.target.closest("[data-upload-action]")?.dataset.uploadAction;
  if (!action) return;
  closeUploadMenu();
  if (action === "videos") {
    if (!currentSession) { await startGoogleSignIn(); return; }
    openUploadDialog();
  } else if (action === "playlists") {
    setView("playlists");
    closeDrawer();
  } else if (action === "post") {
    await openCreatePostDialog();
  }
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".header-actions")) closeUploadMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeUploadMenu();
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".header-actions")) {
    const panel = $("#notification-panel");
    if (panel) panel.hidden = true;
    $("#header-notifications")?.setAttribute("aria-expanded", "false");
  }
});

if (supabase) {
  supabase.auth.getSession().then(({ data }) => updateAuthButton(data?.session || null));
  supabase.auth.onAuthStateChange((_event, session) => { updateAuthButton(session); updateNotificationBadge(0); if (["you","watch-later","subscriptions","playlists"].includes(view)) setView(view); });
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
