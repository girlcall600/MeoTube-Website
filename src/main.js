import "./style.css";
import { supabase, isSupabaseConfigured } from "./supabase.js";

const $ = (s) => document.querySelector(s);
const grid = $("#video-grid");
const status = $("#connection-status");
const title = $("#section-title");
const channelSection = $("#channel-section");
let view = "home";
let category = "All";
let loadedVideos = [];

function safe(value = "") {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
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
    const href = "/watch/" + encodeURIComponent(v.id);
    return '<article class="video-card"><a class="thumbnail" href="' + href + '">' + image + '</a><div class="video-info"><span class="avatar">' + safe((channel?.channel_name || "M").slice(0, 1).toUpperCase()) + '</span><div><a class="video-title" href="' + href + '">' + safe(v.title || "Untitled video") + '</a><p>' + safe(channel?.channel_name || "MeoTube creator") + '</p><small>' + Number(v.views_count || 0).toLocaleString() + ' views</small></div></div></article>';
  }).join("");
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
  title.textContent = ({ shorts: "Shorts", channels: "Popular channels", subscriptions: "Subscriptions", saved: "Saved videos" })[next] || "Recommended videos";
  if (next === "channels") loadChannels();
  else if (next === "subscriptions" || next === "saved") {
    grid.innerHTML = '<div class="empty"><strong>Sign in to continue</strong><span>Shared account features will be enabled after the existing authentication flow is verified.</span></div>';
  } else loadVideos();
}

document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
document.querySelectorAll("[data-category]").forEach((b) => b.addEventListener("click", () => {
  category = b.dataset.category;
  document.querySelectorAll("[data-category]").forEach((chip) => chip.classList.toggle("selected", chip === b));
  loadVideos();
}));
$("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const term = $("#search-input").value.trim().toLowerCase();
  if (!term) return;
  title.textContent = "Search results";
  renderVideos(loadedVideos.filter((v) =>
    (v.title || "").toLowerCase().includes(term) ||
    (v.description || "").toLowerCase().includes(term)
  ));
});
$("#sign-in-button").addEventListener("click", () => {
  alert("Shared MeoTube sign-in will be connected after the existing authentication flow is verified.");
});

if (location.pathname.startsWith("/watch/")) {
  title.textContent = "Watch";
  grid.innerHTML = '<div class="empty"><strong>Watch page is being prepared</strong><span>Playback will use MeoTube’s existing secure video-access and watch-link flow.</span></div>';
} else {
  loadVideos();
}
