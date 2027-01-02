import "./style.css";
import { supabase, isSupabaseConfigured } from "./supabase.js";
import { renderStudioAnalytics } from "./studio-analytics.js";
import { renderCreatorPromotions } from "./creator-promotions.js";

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
let musicAutoplayQueue = [];
const musicTrackCache = new Map();
let activeWatchSessionId = null;
let watchHeartbeatTimer = null;
let watchTrackingGeneration = 0;
let activeWatchVisibilityHandler = null;
let activeWatchPageHideHandler = null;
let currentSession = null;
let isRestoringStudioRoute = false;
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
  saveRoute({ page: "history" });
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
  saveRoute({ page: "watch-later" });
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
function youVideoCard(video) {
  return '<a class="you-history-card" href="' + safe(watchUrl(video.id)) + '">' +
    '<div class="you-history-thumb">' + (video.thumbnail_url ? '<img src="' + safe(video.thumbnail_url) + '" alt="">' : '<span>▶</span>') + '</div>' +
    '<strong>' + safe(video.title || "Untitled video") + '</strong>' +
    '<small>' + Number(video.views_count || 0).toLocaleString() + ' views · ' + safe(video.created_at ? new Date(video.created_at).toLocaleDateString() : "") + '</small></a>';
}

async function loadOwnVideos() {
  saveRoute({ page: "my-videos" });
  if (!currentSession) { showEmpty("Sign in to view your videos"); return; }
  const result = await supabase.from("videos")
    .select("id,title,description,thumbnail_url,created_at,views_count,is_short,channel_id,channels(channel_name,handle,avatar_url)")
    .eq("user_id",currentSession.user.id).order("created_at",{ascending:false}).limit(100);
  if (result.error) { showEmpty("Your videos are unavailable",result.error.message); return; }
  loadedVideos=result.data||[];
  title.textContent="Your videos";
  if (!loadedVideos.length) showEmpty("You haven't uploaded videos yet","Your uploaded videos will appear here.");
  else renderVideos(loadedVideos);
}

async function loadLikedVideos() {
  saveRoute({ page: "liked-videos" });
  if (!currentSession) { showEmpty("Sign in to view liked videos"); return; }
  const reactions=await supabase.from("video_reactions")
    .select("video_id,created_at").eq("user_id",currentSession.user.id)
    .eq("reaction_type","like").order("created_at",{ascending:false}).limit(100);
  if (reactions.error) { showEmpty("Liked videos are unavailable",reactions.error.message); return; }
  const ids=(reactions.data||[]).map(x=>x.video_id).filter(Boolean);
  if (!ids.length) { showEmpty("No liked videos yet","Videos you like will appear here."); return; }
  const result=await supabase.from("videos")
    .select("id,title,description,thumbnail_url,created_at,views_count,is_short,channel_id,channels(channel_name,handle,avatar_url)")
    .in("id",ids);
  if (result.error) { showEmpty("Liked videos are unavailable",result.error.message); return; }
  const byId=new Map((result.data||[]).map(v=>[v.id,v]));
  loadedVideos=ids.map(id=>byId.get(id)).filter(Boolean);
  title.textContent="Liked videos";
  if(loadedVideos.length) renderVideos(loadedVideos);
}

async function loadYou() {
  if (!currentSession) { showEmpty("Sign in to open You", "Your account, channel and personal library will appear here."); openSignIn(); return; }
  const userId=currentSession.user.id;
  const [profile,channel,own,saved,likes]=await Promise.all([
    supabase.from("profiles").select("username,display_name,avatar_url,bio").eq("id",userId).maybeSingle(),
    supabase.from("channels").select("id,channel_name,handle,avatar_url,subscriber_count,created_at").eq("user_id",userId).order("created_at",{ascending:true}).limit(3),
    supabase.from("videos").select("id,title,thumbnail_url,created_at,views_count").eq("user_id",userId).order("created_at",{ascending:false}).limit(100),
    supabase.from("saved_videos").select("video_id").eq("user_id",userId).limit(100),
    supabase.from("video_reactions").select("video_id").eq("user_id",userId).eq("reaction_type","like").limit(100)
  ]);
  const p=profile.data||{};
  const channels=channel.data||[];
  const ch=channels[0]||{};
  const label=ch.channel_name||p.display_name||p.username||"MeoTube user";
  const historyIds=readHistory().map(x=>x.id).filter(Boolean).slice(0,12);
  let historyVideos=[];
  if(historyIds.length){
    const hr=await supabase.from("videos").select("id,title,thumbnail_url,created_at,views_count")
      .in("id",historyIds);
    if(!hr.error){const byId=new Map((hr.data||[]).map(v=>[v.id,v]));historyVideos=historyIds.map(id=>byId.get(id)).filter(Boolean);}
  }
  const ownVideos=own.data||[];
  const savedIds=(saved.data||[]).map(x=>x.video_id).filter(Boolean);
  const likedIds=(likes.data||[]).map(x=>x.video_id).filter(Boolean);
  const ownCount=ownVideos.length;
  const savedCount=savedIds.length;
  const likedCount=likedIds.length;
  const [savedPreview,likedPreview]=await Promise.all([
    savedIds.length?supabase.from("videos").select("id,title,thumbnail_url").in("id",savedIds).limit(1):Promise.resolve({data:[]}),
    likedIds.length?supabase.from("videos").select("id,title,thumbnail_url").in("id",likedIds).limit(1):Promise.resolve({data:[]})
  ]);
  const savedVideo=savedPreview.data?.[0]||null;
  const ownVideo=ownVideos[0]||null;
  const likedVideo=likedPreview.data?.[0]||null;
  const downloadsPreview=historyVideos[0]||ownVideo||null;
  const thumb=(v)=>v&&v.thumbnail_url?'<img class="you-library-thumb" src="'+safe(v.thumbnail_url)+'" alt="" loading="lazy">':'<span class="you-library-thumb you-library-thumb-fallback">▶</span>';
  const avatar=p.avatar_url||ch.avatar_url;
  const avatarHtml=avatar?'<img src="'+safe(avatar)+'" alt="">':'<span>'+safe(label.slice(0,1).toUpperCase())+'</span>';
  const historyHtml=historyVideos.length?historyVideos.map(youVideoCard).join(""):'<p class="you-empty-shelf">Videos you watch will appear here.</p>';
  grid.innerHTML=
    '<section class="you-page">' +
      '<div class="you-profile-header"><div class="you-profile-main"><div class="you-profile-left"><div class="you-avatar">'+avatarHtml+'</div><div class="you-profile-actions">'+
      (ch.id?'<button class="library-action primary" id="you-view-channel" type="button">View channel</button>':'')+
      '<button class="library-action" id="you-create-channel" type="button">＋ Create channel (' + channels.length + '/3)</button>'+
      '<button class="library-action" id="you-premium" type="button">Get Premium</button></div></div><div class="you-profile-copy"><h2>'+safe(label)+'</h2><p class="you-profile-handle">'+(ch.handle?'@'+safe(ch.handle):'')+'</p></div></div></div>' +
      '<section class="you-channels-section"><div class="you-section-heading"><h3>Your channels</h3><span>'+channels.length+' of 3</span></div><div class="you-channels-list">'+(channels.length?channels.map(c=>'<button type="button" class="you-channel-item" data-own-channel-id="'+safe(c.id)+'"><span class="you-channel-item-avatar">'+(c.avatar_url?'<img src="'+safe(c.avatar_url)+'" alt="">':safe((c.channel_name||"M").slice(0,1).toUpperCase()))+'</span><span><strong>'+safe(c.channel_name)+'</strong><small>@'+safe(c.handle)+'</small></span><b>›</b></button>').join(""):'<p class="you-library-hint">You have not created a channel yet.</p>')+'</div></section>'+
      '<section class="you-history-section"><div class="you-section-heading"><h3>History</h3><button class="you-view-all" data-view="history" type="button">View all</button></div><div class="you-history-row">'+historyHtml+'</div></section>' +
      '<section class="you-library-section"><h3>Library</h3><div class="you-library-grid">'+
        '<button class="you-library-card" data-view="watch-later" type="button">'+thumb(savedVideo)+'<span class="you-library-copy"><strong>Watch later</strong><small>'+savedCount+' saved videos · Private</small></span><b>›</b></button>'+
        '<button class="you-library-card" id="you-own-videos" type="button">'+thumb(ownVideo)+'<span class="you-library-copy"><strong>Your videos</strong><small>'+ownCount+' uploaded videos</small></span><b>›</b></button>'+
        '<button class="you-library-card" id="you-liked-videos" type="button">'+thumb(likedVideo)+'<span class="you-library-copy"><strong>Liked videos</strong><small>'+likedCount+' liked videos</small></span><b>›</b></button>'+
        '<button class="you-library-card" id="you-downloads" type="button">'+thumb(downloadsPreview)+'<span class="you-library-copy"><strong>Downloads</strong><small>Downloads are not available on the website yet</small></span><b>›</b></button>'+
      '</div></section>'+
      '<section class="you-library-section"><div class="you-section-heading"><h3>Playlists</h3><button class="you-view-all" data-view="playlists" type="button">View all</button></div><p class="you-library-hint">Your saved playlists and collections.</p></section>'+
    '</section>';
  $("#you-premium")?.addEventListener("click",()=>alert("MeoTube Premium is coming soon."));
  $("#you-view-channel")?.addEventListener("click", openOwnChannel);
  $("#you-create-channel")?.addEventListener("click", openCreateChannelDialog);
  grid.querySelectorAll("[data-own-channel-id]").forEach(button=>button.addEventListener("click",()=>openOwnChannel(button.dataset.ownChannelId)));
  $("#you-own-videos")?.addEventListener("click",loadOwnVideos);
  $("#you-liked-videos")?.addEventListener("click",loadLikedVideos);
  $("#you-downloads")?.addEventListener("click",()=>alert("Downloads are not available on the MeoTube website yet."));
}
async function loadPlaylists() {
  if (!currentSession) {
    showEmpty("Sign in to view Playlists", "Your playlists are connected to your MeoTube account.");
    openSignIn();
    return;
  }

  const userId = currentSession.user.id;
  const [channelResult, playlistResult, savedResult, likedResult] = await Promise.all([
    supabase.from("channels").select("id").eq("user_id", userId).limit(1).maybeSingle(),
    supabase.from("channel_playlists").select("id,title,description,is_public,created_at")
      .eq("user_id", userId).order("created_at", { ascending: false }),
    supabase.from("saved_videos").select("video_id,created_at")
      .eq("user_id", userId).order("created_at", { ascending: false }).limit(100),
    supabase.from("video_reactions").select("video_id,created_at")
      .eq("user_id", userId).eq("reaction_type", "like")
      .order("created_at", { ascending: false }).limit(100)
  ]);

  if (channelResult.error) { showEmpty("Could not load your channel", channelResult.error.message); return; }
  if (playlistResult.error) { showEmpty("Playlists are unavailable", playlistResult.error.message); return; }

  const ownPlaylists = playlistResult.data || [];
  const savedIds = (savedResult.data || []).map((row) => row.video_id).filter(Boolean);
  const likedIds = (likedResult.data || []).map((row) => row.video_id).filter(Boolean);
  const allPreviewIds = [...new Set([...savedIds.slice(0, 1), ...likedIds.slice(0, 1)])];
  let previewVideos = [];
  if (allPreviewIds.length) {
    const previews = await supabase.from("videos").select("id,title,thumbnail_url")
      .in("id", allPreviewIds);
    if (!previews.error) previewVideos = previews.data || [];
  }
  const previewById = new Map(previewVideos.map((video) => [video.id, video]));
  const savedPreview = previewById.get(savedIds[0]) || null;
  const likedPreview = previewById.get(likedIds[0]) || null;

  const cards = [
    {
      id: "watch-later", title: "Watch Later", system: true, count: savedIds.length,
      privacy: "Private Playlist", updated: savedResult.data?.[0]?.created_at,
      preview: savedPreview
    },
    {
      id: "liked-videos", title: "Liked videos", system: true, count: likedIds.length,
      privacy: "Private Playlist", updated: likedResult.data?.[0]?.created_at,
      preview: likedPreview
    }
  ];

  for (const playlist of ownPlaylists) {
    const items = await supabase.from("channel_playlist_videos")
      .select("position,videos(id,title,thumbnail_url)")
      .eq("playlist_id", playlist.id).order("position", { ascending: true });
    const videos = (items.data || []).map((item) => item.videos).filter(Boolean);
    cards.push({
      id: playlist.id,
      title: playlist.title || "Untitled playlist",
      description: playlist.description || "",
      system: false,
      count: videos.length,
      privacy: playlist.is_public ? "Public Playlist" : "Private Playlist",
      updated: playlist.created_at,
      preview: videos[0] || null,
      videos
    });
  }

  const dateLabel = (value) => {
    if (!value) return "Updated recently";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Updated recently";
    return date.toDateString() === new Date().toDateString()
      ? "Updated today"
      : "Updated " + date.toLocaleDateString();
  };
  const cardHtml = (card) => {
    const image = card.preview?.thumbnail_url
      ? '<img src="' + safe(card.preview.thumbnail_url) + '" alt="" loading="lazy">'
      : '<span class="playlist-thumb-fallback">▶</span>';
    const countText = card.count ? card.count.toLocaleString() + " videos" : "No videos";
    return '<article class="playlist-card" data-playlist-card="' + safe(card.id) + '" data-system="' + (card.system ? "true" : "false") + '">' +
      '<button class="playlist-card-open" type="button" data-playlist-open="' + safe(card.id) + '" aria-label="Open ' + safe(card.title) + '">' +
        '<div class="playlist-thumb-stack"><div class="playlist-stack-back"></div><div class="playlist-stack-middle"></div><div class="playlist-thumb">' + image +
          '<span class="playlist-count">' + countText + '</span></div></div>' +
      '</button><div class="playlist-card-info"><div class="playlist-card-title-row"><strong>' + safe(card.title) + '</strong>' +
        '<button class="playlist-more" type="button" data-playlist-open="' + safe(card.id) + '" aria-label="More options">⋮</button></div>' +
        '<small>' + safe(card.privacy) + '</small><small>' + safe(dateLabel(card.updated)) + '</small>' +
        '<button class="playlist-view-link" type="button" data-playlist-open="' + safe(card.id) + '">View full playlist</button>' +
      '</div></article>';
  };

  const renderCardGrid = (filter = "playlists", sort = "recent") => {
    let visible = cards.filter((card) => filter !== "owned" || !card.system);
    visible = [...visible].sort((a, b) => {
      const aTime = new Date(a.updated || 0).getTime() || 0;
      const bTime = new Date(b.updated || 0).getTime() || 0;
      return sort === "oldest" ? aTime - bTime : bTime - aTime;
    });
    const gridHtml = visible.length
      ? visible.map(cardHtml).join("")
      : '<p class="playlist-empty">You have not created any playlists yet.</p>';
    const host = $("#playlist-cards-grid");
    if (host) host.innerHTML = gridHtml;
    document.querySelectorAll("[data-playlist-filter]").forEach((button) => {
      button.classList.toggle("selected", button.dataset.playlistFilter === filter);
    });
  };

  grid.innerHTML =
    '<section class="playlists-page">' +
      '<div class="playlists-heading"><h2>Playlists</h2><button class="playlist-create-toggle" id="playlist-create-toggle" type="button">＋ Create playlist</button></div>' +
      '<form id="create-playlist-form" class="library-form playlist-create-form" hidden>' +
        '<label>Playlist name<input name="title" maxlength="100" required placeholder="My playlist"></label>' +
        '<label>Description<textarea name="description" rows="2" maxlength="500" placeholder="Optional description"></textarea></label>' +
        '<label>Add one of your videos (optional)<select name="video_id"><option value="">Do not add a video yet</option></select></label>' +
        '<div class="playlist-create-actions"><button class="playlist-submit" type="submit">Create playlist</button><button class="library-action" id="playlist-create-cancel" type="button">Cancel</button></div>' +
        '<p id="playlist-message" role="status"></p></form>' +
      '<div class="playlist-filters"><select id="playlist-sort" aria-label="Sort playlists"><option value="recent">Recently added</option><option value="oldest">Oldest first</option></select>' +
        '<button type="button" class="playlist-filter-chip selected" data-playlist-filter="playlists">Playlists</button>' +
        '<button type="button" class="playlist-filter-chip" data-playlist-filter="owned">Owned</button></div>' +
      '<div class="playlist-cards-grid" id="playlist-cards-grid"></div>' +
    '</section>';

  const ownVideos = await supabase.from("videos").select("id,title")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(100);
  const videoSelect = $("#create-playlist-form select[name=video_id]");
  if (videoSelect && !ownVideos.error) {
    videoSelect.insertAdjacentHTML("beforeend", (ownVideos.data || []).map((video) =>
      '<option value="' + safe(video.id) + '">' + safe(video.title || "Untitled video") + '</option>'
    ).join(""));
  }

  let activeFilter = "playlists";
  let activeSort = "recent";
  renderCardGrid(activeFilter, activeSort);
  document.querySelectorAll("[data-playlist-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      activeFilter = button.dataset.playlistFilter;
      renderCardGrid(activeFilter, activeSort);
    });
  });
  $("#playlist-sort")?.addEventListener("change", (event) => {
    activeSort = event.target.value;
    renderCardGrid(activeFilter, activeSort);
  });
  $("#playlist-create-toggle")?.addEventListener("click", () => {
    const form = $("#create-playlist-form");
    if (form) form.hidden = !form.hidden;
  });
  $("#playlist-create-cancel")?.addEventListener("click", () => {
    const form = $("#create-playlist-form");
    if (form) form.hidden = true;
  });

  const openPlaylist = async (id) => {
    if (id === "watch-later") { title.textContent = "Watch Later"; await loadWatchLater(); return; }
    if (id === "liked-videos") { title.textContent = "Liked videos"; await loadLikedVideos(); return; }
    const selected = cards.find((card) => card.id === id);
    if (!selected) return;
    saveRoute({ page: "playlist", playlist: id }, "push");
    title.textContent = selected.title;
    const videos = selected.videos || [];
    if (!videos.length) { showEmpty("This playlist is empty", "Add videos to this playlist to see them here."); return; }
    loadedVideos = videos;
    renderVideos(videos);
  };
  $("#playlist-cards-grid")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-playlist-open]");
    if (button) openPlaylist(button.dataset.playlistOpen);
  });
  const requestedPlaylist = currentRouteParams().get("playlist");
  if (requestedPlaylist) await openPlaylist(requestedPlaylist);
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
  const restrictedTerms = ["explicit", "adult content", "mature content", "casino", "gambling", "alcohol", "vaping", "drug use"];
  const prefs = getAccountPreferences();
  return rows.filter((v) => {
    if (hiddenVideos.has(v.id) || (v.channel_id && hiddenChannels.has(v.channel_id))) return false;
    if (!prefs.restricted) return true;
    const text = [v.title, v.description, v.category, v.tags, v.hashtags].join(" ").toLowerCase();
    return !restrictedTerms.some(term => text.includes(term));
  });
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
  try {
    const lookup = await supabase.from("videos")
      .select("id,user_id,visibility,status,moderation_status,copyright_status,scheduled_at")
      .eq("id", videoId).maybeSingle();
    if (lookup.error || !lookup.data) throw new Error(lookup.error?.message || "Video not found.");
    const video = lookup.data;
    if (video.visibility === "draft" || video.visibility === "private") {
      alert("Draft and private videos cannot be shared. Change the video visibility first.");
      return;
    }
    if (video.status !== "approved" || video.moderation_status !== "clear" ||
        video.copyright_status !== "clear" ||
        (video.scheduled_at && new Date(video.scheduled_at) > new Date())) {
      alert("This video can be shared after its review is complete and its scheduled time has arrived.");
      return;
    }
    const url = new URL(watchUrl(videoId), window.location.origin);
    if (video.visibility === "unlisted") {
      if (!currentSession?.user?.id || currentSession.user.id !== video.user_id) {
        alert("Sign in as the video owner to create an unlisted share link.");
        return;
      }
      const session = await supabase.auth.getSession();
      const endpoint = supabase.supabaseUrl.replace(/\/$/, "") + "/functions/v1/video-access";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          apikey: supabase.supabaseKey,
          Authorization: "Bearer " + (session.data?.session?.access_token || ""),
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({ action: "create", video_id: videoId }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.share_token) throw new Error(data.error || "Could not create an unlisted link.");
      url.searchParams.set("share", data.share_token);
    } else if (video.visibility !== "public") {
      alert("Only public or unlisted videos can be shared.");
      return;
    }
    const shareUrl = url.toString();
    if (navigator.share) await navigator.share({ title: "MeoTube video", url: shareUrl });
    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(shareUrl); alert("Video link copied."); }
    else alert("Share this link: " + shareUrl);
  } catch (error) {
    if (error.name !== "AbortError") alert("Could not share this video: " + (error.message || "Please try again."));
  }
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
    const reportReason = dialog.querySelector("#report-reason").value;
    const reportDetails = dialog.querySelector("#report-details").value.trim();
    let result;
    if (reportReason === "copyright") {
      if (reportDetails.length < 20) {
        submit.disabled = false;
        dialog.querySelector("#report-message").textContent = "For copyright reports, provide at least 20 characters describing the copyrighted work and why you believe it is being used without permission.";
        return;
      }
      result = await supabase.from("copyright_reports").insert({
        reporter_id: currentSession.user.id,
        content_type: "video",
        video_id: videoId,
        reason_code: "copyright_infringement",
        description: reportDetails,
        report_category: "copyright",
        copyright_scope: "video",
        status: "pending"
      });
    } else {
      result = await supabase.from("reports").insert({
        reporter_id: currentSession.user.id,
        video_id: videoId,
        report_type: reportReason,
        details: reportDetails || "Reported from MeoTube website."
      });
    }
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

let headerAccountProfile = { name: "MeoTube user", handle: "", avatar: "", channelId: "" };

async function refreshHeaderProfile(session) {
  const button = $("#header-profile");
  if (!button) return;
  if (!session?.user?.id || !supabase) {
    headerAccountProfile = { name: "MeoTube user", handle: "", avatar: "", channelId: "" };
    button.innerHTML = '<span class="profile-fallback">?</span>';
    closeAccountMenu();
    return;
  }
  const userId = session.user.id;
  const metadata = session.user.user_metadata || {};
  const identity = session.user.identities?.[0]?.identity_data || {};
  const googleAvatar = validImageUrl(metadata.picture || metadata.avatar_url || identity.picture || identity.avatar_url);
  const fallbackLabel = metadata.full_name || metadata.name || session.user.email || "MeoTube user";
  const [profileResult, channelResult] = await Promise.all([
    supabase.from("profiles").select("avatar_url,display_name,username").eq("id", userId).maybeSingle(),
    supabase.from("channels").select("id,channel_name,handle,avatar_url").eq("user_id", userId).order("created_at", { ascending: true }).limit(3)
  ]);
  if (currentSession?.user?.id !== userId) return;
  const profile = profileResult.data || {};
  const channels = channelResult.data || [];
  const channel = channels[0] || {};
  const label = channel.channel_name || profile.display_name || profile.username || fallbackLabel;
  const avatar = validImageUrl(profile.avatar_url) || validImageUrl(channel.avatar_url) || googleAvatar;
  headerAccountProfile = { name: label, handle: channel.handle || profile.username || "", avatar, channelId: channel.id || "", channelCount: channels.length };
  button.setAttribute("aria-label", "Open account profile: " + label);
  button.innerHTML = avatar
    ? '<img src="' + safe(avatar) + '" alt="' + safe(label) + '">'
    : '<span class="profile-fallback">' + safe(label.slice(0, 1).toUpperCase()) + '</span>';
  const menu = $("#account-menu");
  if (menu && !menu.hidden) renderAccountMenu();
}

function closeAccountMenu() {
  const menu = $("#account-menu");
  if (menu) menu.hidden = true;
  $("#header-profile")?.setAttribute("aria-expanded", "false");
}

function getAccountPreferences() {
  try {
    return Object.assign({ theme: "dark", language: "en", restricted: false, location: "Pakistan" },
      JSON.parse(localStorage.getItem("meotube_account_preferences") || "{}"));
  } catch (_) {
    return { theme: "dark", language: "en", restricted: false, location: "Pakistan" };
  }
}
function saveAccountPreferences(prefs) {
  const next = Object.assign(getAccountPreferences(), prefs);
  localStorage.setItem("meotube_account_preferences", JSON.stringify(next));
  applyAccountPreferences();
  return next;
}
function applyAccountPreferences() {
  const prefs = getAccountPreferences();
  document.body.classList.toggle("light-theme", prefs.theme === "light");
  document.documentElement.lang = prefs.language === "ur" ? "ur" : "en";
  document.documentElement.dir = "ltr";
}
function showAccountDialog(titleText, contentHtml) {
  let dialog = $("#account-action-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "account-action-dialog";
    dialog.className = "account-action-dialog";
    document.body.appendChild(dialog);
  }
  dialog.innerHTML = '<form method="dialog" class="account-action-form"><div class="account-action-heading"><h2>' +
    safe(titleText) + '</h2><button type="submit" value="close" aria-label="Close">×</button></div>' +
    contentHtml + '</form>';
  dialog.showModal();
  return dialog;
}
function getStudioPreferences() {
  try { return Object.assign({ currency: "USD" }, JSON.parse(localStorage.getItem("meotube_studio_preferences") || "{}")); }
  catch (_) { return { currency: "USD" }; }
}
async function loadPlatformAgreementsPanel(panel, channelIdOverride = null) {
  panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>MeoTube Agreements</h3><p>Read the current terms and record your acceptance.</p></div></div><p class="studio-settings-note">Loading published agreements…</p>';
  if (!currentSession?.user?.id) {
    panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>MeoTube Agreements</h3><p>Sign in to review and accept agreements.</p></div></div><p class="studio-settings-note">Your acceptance record is linked to your MeoTube account.</p>';
    return;
  }
  const channelId = channelIdOverride || activeChannelData?.channel?.id || null;
  const result = await supabase.rpc("get_my_platform_agreement_status", {p_channel_id:channelId});
  if (result.error) {
    panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>MeoTube Agreements</h3></div></div><p class="studio-settings-note">Could not load agreements: '+safe(result.error.message)+'</p>';
    return;
  }
  const docs = (result.data || []).filter(doc => channelId || doc.agreement_type === "terms_of_service");
  if (!docs.length) {
    panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>MeoTube Agreements</h3></div></div><p class="studio-settings-note">No published agreements are available.</p>';
    return;
  }
  panel.dataset.agreementPanel = "true";
  panel.dataset.agreementChannel = channelId || "";
  panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>MeoTube Agreements</h3><p>Review each current document. Your acceptance is stored against your account and, where applicable, your channel.</p></div></div>' +
    docs.map(doc => {
      const scoped = doc.agreement_type !== "terms_of_service";
      const accepted = doc.accepted === true;
      const disabled = scoped && !channelId;
      const label = doc.agreement_type === "terms_of_service" ? "I agree to the MeoTube Terms of Service" :
        doc.agreement_type === "creator_agreement" ? "I agree to the MeoTube Creator Agreement for this channel" :
        "I agree to the MeoTube Monetization Agreement for this channel";
      return '<article class="studio-agreement-card" data-agreement-type="'+safe(doc.agreement_type)+'" data-agreement-version="'+safe(doc.version)+'">' +
        '<div class="studio-agreement-card-head"><div><h4>'+safe(doc.title)+'</h4><small>Version '+safe(doc.version)+' · Effective '+safe(new Date(doc.effective_at).toLocaleDateString())+'</small></div>' +
        '<span class="studio-agreement-state '+(accepted?'accepted':'pending')+'">'+(accepted?'Accepted':'Not accepted')+'</span></div>' +
        '<details class="studio-agreement-document"><summary>Read full agreement</summary><pre>'+safe(doc.body)+'</pre></details>' +
        '<label class="studio-agreement-accept"><input type="checkbox" data-agreement-accept="'+safe(doc.agreement_type)+'" '+(accepted?'checked':'')+(disabled?' disabled':'')+'><span>'+safe(label)+'</span></label>' +
        (accepted?'<p class="studio-settings-note">Accepted on '+safe(doc.accepted_at ? new Date(doc.accepted_at).toLocaleString() : "recorded")+'.</p>':"") +
        (disabled?'<p class="studio-settings-note">Create or open your channel to accept this channel-specific agreement.</p>':"") +
        '</article>';
    }).join("") +
    '<p class="studio-settings-note">Acceptance records are retained for compliance and version history. These documents are platform terms, not legal advice.</p>';
}

function openStudioSettings(channelIdOverride = null) {
  const prefs = getStudioPreferences();
  let dialog = $("#studio-settings-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "studio-settings-dialog";
    dialog.className = "studio-settings-dialog";
    document.body.appendChild(dialog);
  }
  const categories = [
    ["general","General"],["channel","Channel"],["upload","Upload defaults"],
    ["permissions","Permissions"],["community","Community moderation"],["agreements","Agreements"]
  ];
  dialog.innerHTML =
    '<div class="studio-settings-shell"><header class="studio-settings-header"><div class="studio-settings-brand"><h2>Settings</h2></div><button type="button" class="studio-settings-x" data-settings-close aria-label="Close settings">×</button></header>'+
    '<div class="studio-settings-body"><nav class="studio-settings-categories" aria-label="Settings categories">'+
    categories.map(([id,label])=>'<button type="button" data-settings-category="'+id+'" class="'+(id==="general"?"active":"")+'">'+label+'</button>').join("")+
    '</nav><section class="studio-settings-content" aria-live="polite" data-settings-content>'+
    '<div class="studio-settings-section-title"><div><h3>Default units</h3></div><span class="studio-settings-info" title="This preference is saved on this browser.">?</span></div>'+
    '<label class="studio-settings-field">Currency<select name="currency"><option value="USD">US Dollar — USD (Default)</option><option value="AFN">Afghanistan — AFN (Afghani)</option><option value="AMD">Armenia — AMD (Armenian Dram)</option><option value="AZN">Azerbaijan — AZN (Azerbaijani Manat)</option><option value="BHD">Bahrain — BHD (Bahraini Dinar)</option><option value="BDT">Bangladesh — BDT (Taka)</option><option value="BTN">Bhutan — BTN (Ngultrum)</option><option value="BND">Brunei — BND (Brunei Dollar)</option><option value="KHR">Cambodia — KHR (Riel)</option><option value="CNY">China — CNY (Yuan)</option><option value="EUR">Cyprus — EUR (Euro)</option><option value="GEL">Georgia — GEL (Lari)</option><option value="INR">India — INR (Indian Rupee)</option><option value="IDR">Indonesia — IDR (Rupiah)</option><option value="IRR">Iran — IRR (Iranian Rial)</option><option value="IQD">Iraq — IQD (Iraqi Dinar)</option><option value="ILS">Israel — ILS (New Israeli Shekel)</option><option value="JPY">Japan — JPY (Yen)</option><option value="JOD">Jordan — JOD (Jordanian Dinar)</option><option value="KZT">Kazakhstan — KZT (Tenge)</option><option value="KWD">Kuwait — KWD (Kuwaiti Dinar)</option><option value="KGS">Kyrgyzstan — KGS (Som)</option><option value="LAK">Laos — LAK (Kip)</option><option value="LBP">Lebanon — LBP (Lebanese Pound)</option><option value="MYR">Malaysia — MYR (Ringgit)</option><option value="MVR">Maldives — MVR (Rufiyaa)</option><option value="MNT">Mongolia — MNT (Tugrik)</option><option value="MMK">Myanmar — MMK (Kyat)</option><option value="NPR">Nepal — NPR (Nepalese Rupee)</option><option value="KPW">North Korea — KPW (North Korean Won)</option><option value="OMR">Oman — OMR (Omani Rial)</option><option value="PKR">Pakistan — PKR (Pakistani Rupee)</option><option value="ILS">Palestine — ILS (New Israeli Shekel (commonly used))</option><option value="PHP">Philippines — PHP (Philippine Peso)</option><option value="QAR">Qatar — QAR (Qatari Riyal)</option><option value="RUB">Russia — RUB (Russian Ruble)</option><option value="SAR">Saudi Arabia — SAR (Saudi Riyal)</option><option value="SGD">Singapore — SGD (Singapore Dollar)</option><option value="KRW">South Korea — KRW (South Korean Won)</option><option value="LKR">Sri Lanka — LKR (Sri Lankan Rupee)</option><option value="SYP">Syria — SYP (Syrian Pound)</option><option value="TWD">Taiwan — TWD (New Taiwan Dollar)</option><option value="TJS">Tajikistan — TJS (Somoni)</option><option value="THB">Thailand — THB (Baht)</option><option value="USD">Timor-Leste — USD (US Dollar)</option><option value="TRY">Türkiye — TRY (Turkish Lira)</option><option value="TMT">Turkmenistan — TMT (Manat)</option><option value="AED">United Arab Emirates — AED (UAE Dirham)</option><option value="UZS">Uzbekistan — UZS (Uzbekistani Soʻm)</option><option value="VND">Vietnam — VND (Dong)</option><option value="YER">Yemen — YER (Yemeni Rial)</option><option value="GBP">United Kingdom — GBP (Pound Sterling)</option><option value="CAD">Canada — CAD (Canadian Dollar)</option><option value="AUD">Australia — AUD (Australian Dollar)</option><option value="HKD">Hong Kong — HKD (Hong Kong Dollar)</option><option value="MOP">Macau — MOP (Pataca)</option></select></label>'+
    '<p class="studio-settings-note">Other settings categories will be enabled as their controls are connected.</p></section></div>'+
    '<footer class="studio-settings-footer"><span class="studio-settings-status" data-settings-status>Changes are saved when you select Save.</span><div><button type="button" data-settings-close>Close</button><button type="button" class="studio-settings-save" data-settings-save>Save</button></div></footer></div>';
  dialog.querySelector('[name="currency"]').value = prefs.currency || "USD";
  dialog.querySelectorAll("[data-settings-category]").forEach(button => button.addEventListener("click", async () => {
    dialog.querySelectorAll("[data-settings-category]").forEach(item => item.classList.toggle("active", item===button));
    const panel = dialog.querySelector("[data-settings-content]");
    if (button.dataset.settingsCategory === "general") {
      panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>Default units</h3></div><span class="studio-settings-info" title="This preference is saved on this browser.">?</span></div><label class="studio-settings-field">Currency<select name="currency"><option value="AFN">Afghanistan — AFN (Afghani)</option><option value="AMD">Armenia — AMD (Armenian Dram)</option><option value="AZN">Azerbaijan — AZN (Azerbaijani Manat)</option><option value="BHD">Bahrain — BHD (Bahraini Dinar)</option><option value="BDT">Bangladesh — BDT (Taka)</option><option value="BTN">Bhutan — BTN (Ngultrum)</option><option value="BND">Brunei — BND (Brunei Dollar)</option><option value="KHR">Cambodia — KHR (Riel)</option><option value="CNY">China — CNY (Yuan)</option><option value="EUR">Cyprus — EUR (Euro)</option><option value="GEL">Georgia — GEL (Lari)</option><option value="INR">India — INR (Indian Rupee)</option><option value="IDR">Indonesia — IDR (Rupiah)</option><option value="IRR">Iran — IRR (Iranian Rial)</option><option value="IQD">Iraq — IQD (Iraqi Dinar)</option><option value="ILS">Israel — ILS (New Israeli Shekel)</option><option value="JPY">Japan — JPY (Yen)</option><option value="JOD">Jordan — JOD (Jordanian Dinar)</option><option value="KZT">Kazakhstan — KZT (Tenge)</option><option value="KWD">Kuwait — KWD (Kuwaiti Dinar)</option><option value="KGS">Kyrgyzstan — KGS (Som)</option><option value="LAK">Laos — LAK (Kip)</option><option value="LBP">Lebanon — LBP (Lebanese Pound)</option><option value="MYR">Malaysia — MYR (Ringgit)</option><option value="MVR">Maldives — MVR (Rufiyaa)</option><option value="MNT">Mongolia — MNT (Tugrik)</option><option value="MMK">Myanmar — MMK (Kyat)</option><option value="NPR">Nepal — NPR (Nepalese Rupee)</option><option value="KPW">North Korea — KPW (North Korean Won)</option><option value="OMR">Oman — OMR (Omani Rial)</option><option value="PKR">Pakistan — PKR (Pakistani Rupee)</option><option value="ILS">Palestine — ILS (New Israeli Shekel (commonly used))</option><option value="PHP">Philippines — PHP (Philippine Peso)</option><option value="QAR">Qatar — QAR (Qatari Riyal)</option><option value="RUB">Russia — RUB (Russian Ruble)</option><option value="SAR">Saudi Arabia — SAR (Saudi Riyal)</option><option value="SGD">Singapore — SGD (Singapore Dollar)</option><option value="KRW">South Korea — KRW (South Korean Won)</option><option value="LKR">Sri Lanka — LKR (Sri Lankan Rupee)</option><option value="SYP">Syria — SYP (Syrian Pound)</option><option value="TWD">Taiwan — TWD (New Taiwan Dollar)</option><option value="TJS">Tajikistan — TJS (Somoni)</option><option value="THB">Thailand — THB (Baht)</option><option value="USD">Timor-Leste — USD (US Dollar)</option><option value="TRY">Türkiye — TRY (Turkish Lira)</option><option value="TMT">Turkmenistan — TMT (Manat)</option><option value="AED">United Arab Emirates — AED (UAE Dirham)</option><option value="UZS">Uzbekistan — UZS (Uzbekistani Soʻm)</option><option value="VND">Vietnam — VND (Dong)</option><option value="YER">Yemen — YER (Yemeni Rial)</option><option value="USD">Other — USD (US Dollar)</option><option value="GBP">United Kingdom — GBP (Pound Sterling)</option><option value="CAD">Canada — CAD (Canadian Dollar)</option><option value="AUD">Australia — AUD (Australian Dollar)</option><option value="HKD">Hong Kong — HKD (Hong Kong Dollar)</option><option value="MOP">Macau — MOP (Pataca)</option></select></label><p class="studio-settings-note">Other settings categories will be enabled as their controls are connected.</p>';
      panel.querySelector('[name="currency"]').value = prefs.currency || "USD";
    } else if (button.dataset.settingsCategory === "channel") {
      const channelId = activeChannelData?.channel?.id || "default";
      let channelPrefs = {};
      try { channelPrefs = JSON.parse(localStorage.getItem("meotube_channel_settings_" + channelId) || "{}"); } catch (_) {}
      let keywords = Array.isArray(channelPrefs.keywords) ? channelPrefs.keywords : [];
      const renderKeywords = () => {
        const host = panel.querySelector("[data-channel-keywords]");
        if (!host) return;
        host.innerHTML = keywords.map((word,index)=>'<span class="studio-keyword-chip">'+safe(word)+'<button type="button" data-keyword-remove="'+index+'" aria-label="Remove '+safe(word)+'">×</button></span>').join("");
        host.querySelectorAll("[data-keyword-remove]").forEach(remove=>remove.addEventListener("click",()=>{
          keywords.splice(Number(remove.dataset.keywordRemove),1); renderKeywords();
        }));
      };
      panel.innerHTML = '<div class="studio-channel-tabs" role="tablist"><button type="button" class="active" data-channel-tab="basic">Basic info</button><button type="button" data-channel-tab="advanced">Advanced settings</button><button type="button" data-channel-tab="features">Feature eligibility</button></div>'+
        '<div data-channel-panel><div class="studio-settings-section-title"><div><h3>Country of residence</h3></div></div>'+
        '<label class="studio-settings-field">Country of residence<select name="channel-country"><option>Pakistan</option><option>Afghanistan</option><option>Bangladesh</option><option>India</option><option>United Arab Emirates</option><option>Saudi Arabia</option><option>United Kingdom</option><option>United States</option><option>Canada</option><option>Australia</option><option>Türkiye</option><option>Malaysia</option><option>Indonesia</option><option>Qatar</option><option>Oman</option><option>Kuwait</option><option>Sri Lanka</option><option>Nepal</option><option>Other</option></select></label>'+
        '<p class="studio-channel-help">Choose the country where you are currently based. <a href="https://support.google.com/youtube/" target="_blank" rel="noopener">Learn more</a></p>'+
        '<div class="studio-settings-section-title studio-keywords-heading"><div><h3>Keywords</h3><p>Add words that describe your channel.</p></div><button type="button" data-keywords-clear aria-label="Clear all keywords">×</button></div>'+
        '<div class="studio-keywords-box"><div class="studio-keywords-chips" data-channel-keywords></div><input type="text" data-keyword-input maxlength="60" placeholder="Add a keyword and press Enter or comma"></div>'+
        '<p class="studio-channel-help">Press Enter or comma after each keyword. You can remove individual keywords or clear all.</p></div>';
      panel.querySelector('[name="channel-country"]').value = channelPrefs.country || "Pakistan";
      renderKeywords();
      const keywordInput = panel.querySelector("[data-keyword-input]");
      keywordInput.addEventListener("keydown",event=>{
        if(event.key==="Enter" || event.key===","){
          event.preventDefault(); const word=keywordInput.value.trim().replace(/,$/,"");
          if(word && !keywords.some(item=>item.toLowerCase()===word.toLowerCase())) keywords.push(word);
          keywordInput.value=""; renderKeywords();
        } else if(event.key==="Backspace" && !keywordInput.value && keywords.length){keywords.pop();renderKeywords();}
      });
      keywordInput.addEventListener("blur",()=>{
        const word=keywordInput.value.trim().replace(/,$/,"");
        if(word && !keywords.some(item=>item.toLowerCase()===word.toLowerCase())) keywords.push(word);
        keywordInput.value=""; renderKeywords();
      });
      panel.querySelector("[data-keywords-clear]").addEventListener("click",()=>{keywords=[];renderKeywords();});
      panel.querySelectorAll("[data-channel-tab]").forEach(tab=>tab.addEventListener("click",()=>{
        panel.querySelectorAll("[data-channel-tab]").forEach(item=>item.classList.toggle("active",item===tab));
        const body=panel.querySelector("[data-channel-panel]");
        if(tab.dataset.channelTab==="basic"){
          body.innerHTML='<div class="studio-settings-section-title"><div><h3>Country of residence</h3></div></div><label class="studio-settings-field">Country of residence<select name="channel-country"><option>Pakistan</option><option>Afghanistan</option><option>Bangladesh</option><option>India</option><option>United Arab Emirates</option><option>Saudi Arabia</option><option>United Kingdom</option><option>United States</option><option>Canada</option><option>Australia</option><option>Türkiye</option><option>Malaysia</option><option>Indonesia</option><option>Qatar</option><option>Oman</option><option>Kuwait</option><option>Sri Lanka</option><option>Nepal</option><option>Other</option></select></label><p class="studio-channel-help">Choose the country where you are currently based. <a href="https://support.google.com/youtube/" target="_blank" rel="noopener">Learn more</a></p><div class="studio-settings-section-title studio-keywords-heading"><div><h3>Keywords</h3><p>Add words that describe your channel.</p></div><button type="button" data-keywords-clear aria-label="Clear all keywords">×</button></div><div class="studio-keywords-box"><div class="studio-keywords-chips" data-channel-keywords></div><input type="text" data-keyword-input maxlength="60" placeholder="Add a keyword and press Enter or comma"></div><p class="studio-channel-help">Press Enter or comma after each keyword. You can remove individual keywords or clear all.</p>';
          body.querySelector('[name="channel-country"]').value=channelPrefs.country||"Pakistan";
          const host=body.querySelector("[data-channel-keywords]");
          const draw=()=>{host.innerHTML=keywords.map((word,index)=>'<span class="studio-keyword-chip">'+safe(word)+'<button type="button" data-keyword-remove="'+index+'">×</button></span>').join("");host.querySelectorAll("[data-keyword-remove]").forEach(x=>x.addEventListener("click",()=>{keywords.splice(Number(x.dataset.keywordRemove),1);draw();}));};
          draw();
          const input=body.querySelector("[data-keyword-input]");
          input.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===","){e.preventDefault();const w=input.value.trim().replace(/,$/,"");if(w&&!keywords.some(x=>x.toLowerCase()===w.toLowerCase()))keywords.push(w);input.value="";draw();}});
          input.addEventListener("blur",()=>{const w=input.value.trim().replace(/,$/,"");if(w&&!keywords.some(x=>x.toLowerCase()===w.toLowerCase()))keywords.push(w);input.value="";draw();});
          body.querySelector("[data-keywords-clear]").addEventListener("click",()=>{keywords=[];draw();});
        } else if(tab.dataset.channelTab==="advanced"){
          const channelId=activeChannelData?.channel?.id||"default";
          let advanced={};
          try{advanced=JSON.parse(localStorage.getItem("meotube_channel_advanced_"+channelId)||"{}");}catch(_){}
          const checked=(key,fallback=false)=>((advanced[key]??fallback)?"checked":"");
          const audience=advanced.audience||"review";
          body.innerHTML=
            '<section class="studio-advanced-group"><h3>Audience</h3><p>Simplify your workflow by selecting a channel setting. If you skip this question, you will need to identify each video that is made for kids. This setting affects existing and future videos. Individual video settings can override it.</p><h4>Do you want to set your channel as made for kids?</h4><p>Regardless of your location, you are responsible for complying with applicable children’s privacy laws, including COPPA where it applies. <a href="https://support.google.com/youtube/answer/9528076?hl=en" target="_blank" rel="noopener">What is content made for kids?</a></p>'+
            '<label class="studio-choice"><input type="radio" name="channel-audience" value="kids" '+(audience==="kids"?"checked":"")+'><span><strong>Yes, set this channel as made for kids.</strong><small>I mostly upload content that is made for kids.</small></span></label>'+
            '<label class="studio-choice"><input type="radio" name="channel-audience" value="not-kids" '+(audience==="not-kids"?"checked":"")+'><span><strong>No, set this channel as not made for kids.</strong><small>I almost never upload content that is made for kids.</small></span></label>'+
            '<label class="studio-choice"><input type="radio" name="channel-audience" value="review" '+(audience==="review"?"checked":"")+'><span><strong>I want to review this setting for every video.</strong></span></label>'+
            '<div class="studio-settings-note">When a channel is marked as made for kids, some features such as personalized ads, comments, notifications and stories may be limited or unavailable. <a href="https://support.google.com/youtube/answer/9527654?hl=en" target="_blank" rel="noopener">See details</a>.</div></section>'+
            '<section class="studio-advanced-group"><h3>Google Ads account linking</h3><p>Connect an advertising account to enable permitted campaign measurement and channel insights.</p><button type="button" class="studio-secondary-button" data-link-ads>Link account</button><p class="studio-channel-help" data-ads-status>Not linked</p><a href="https://support.google.com/youtube/answer/3063482?hl=en" target="_blank" rel="noopener">Learn more</a></section>'+
            '<section class="studio-advanced-group"><h3>Automatic captions</h3><label class="studio-toggle-row"><span><strong>Don’t show potentially inappropriate words</strong><small>Automatic captions can make mistakes. This option filters potentially inappropriate words.</small></span><input type="checkbox" name="caption-filter" '+checked("captionFilter")+'></label><a href="https://support.google.com/youtube?p=potentially_inappropriate_words&hl=en" target="_blank" rel="noopener">Learn more</a></section>'+
            '<section class="studio-advanced-group"><h3>Dubbing and languages</h3><label class="studio-toggle-row"><span><strong>Allow automatic dubbing</strong><small>Automatically create translated audio tracks when supported.</small></span><input type="checkbox" name="auto-dubbing" '+checked("autoDubbing")+'></label><label class="studio-toggle-row"><span><strong>Manually review automatic dubs before publishing</strong></span><input type="checkbox" name="review-dubs" '+checked("reviewDubs")+'></label><a href="https://support.google.com/youtube/answer/15569972?hl=en" target="_blank" rel="noopener">Learn more</a></section>'+
            '<section class="studio-advanced-group"><h3>Advertisements</h3><label class="studio-toggle-row"><span><strong>Disable interest-based ads</strong><small>Disabling personalized advertising may reduce revenue and affect measurement features.</small></span><input type="checkbox" name="disable-interest-ads" '+checked("disableInterestAds")+'></label></section>'+
            '<section class="studio-advanced-group"><h3>Clips</h3><label class="studio-toggle-row"><span><strong>Allow viewers to clip my content</strong><small>If disabled, viewers cannot create clips from your videos.</small></span><input type="checkbox" name="allow-clips" '+checked("allowClips",true)+'></label></section>'+
            '<section class="studio-advanced-group"><h3>Video quality enhancements</h3><p>Allow MeoTube to improve visual or audio presentation on supported uploads. Changes here do not modify videos already uploaded.</p><label class="studio-toggle-row"><span><strong>Enhance visual quality</strong></span><input type="checkbox" name="enhance-visual" '+checked("enhanceVisual")+'></label><label class="studio-toggle-row"><span><strong>Enhance audio quality</strong></span><input type="checkbox" name="enhance-audio" '+checked("enhanceAudio")+'></label></section>'+
            '<section class="studio-advanced-group"><h3>Third-party training</h3><label class="studio-toggle-row"><span><strong>Allow third-party companies to train AI models using my channel content</strong><small>Only enable this if you have the necessary rights and intentionally grant this permission. The permission status should be visible for each applicable video.</small></span><input type="checkbox" name="third-party-training" '+checked("thirdPartyTraining")+'></label><a href="https://support.google.com/youtube/answer/15509945?hl=en" target="_blank" rel="noopener">Learn more</a></section>'+
            '<section class="studio-advanced-group"><h3>Other settings</h3><p>Account and content management options for MeoTube.</p><a href="#account" data-advanced-account>Manage MeoTube account</a><span class="studio-channel-help">Content removal and account actions are managed from your MeoTube account.</span></section>';
          body.querySelector("[data-link-ads]").addEventListener("click",()=>{
            body.querySelector("[data-ads-status]").textContent="Google Ads linking is not connected to MeoTube yet.";
          });
          body.querySelector("[data-advanced-account]").addEventListener("click",event=>{
            event.preventDefault(); dialog.close(); openAccountSettings();
          });
        } else {
          body.innerHTML=
            '<div class="studio-settings-section-title studio-feature-intro"><div><h3>Feature eligibility</h3><p>You can manage your access to more features here. Intermediate and advanced features may require additional verification to help keep the MeoTube community safe for everyone.</p><a class="studio-feature-learn" href="https://support.google.com/youtube/answer/9891124?hl=en" target="_blank" rel="noopener">Learn more</a></div></div>'+
            '<details class="studio-feature-tier"><summary class="studio-feature-tier-summary"><span class="studio-feature-tier-title"><span class="studio-feature-number">1</span><span><strong>Standard features</strong><small>Upload videos, create playlists and add collaborators and new videos to playlists</small></span></span><span class="studio-feature-tier-actions"><span class="studio-feature-available">Available</span><span class="studio-feature-chevron">⌄</span></span></summary>'+
              '<div class="studio-feature-tier-content"><div class="studio-feature-option"><span>Upload videos</span><span class="studio-feature-available">Available</span></div>'+
              '<div class="studio-feature-option"><span>Create playlists</span><span class="studio-feature-available">Available</span></div>'+
              '<div class="studio-feature-option"><span>Add collaborators and new videos to playlists</span><span class="studio-feature-available">Available</span></div></div></details>'+
            '<details class="studio-feature-tier"><summary class="studio-feature-tier-summary"><span class="studio-feature-tier-title"><span class="studio-feature-number">2</span><span><strong>Intermediate features</strong><small>Videos over 15 minutes, custom thumbnails, and live streaming</small></span></span><span class="studio-feature-tier-actions"><span class="studio-feature-coming">Coming Soon</span><span class="studio-feature-chevron">⌄</span></span></summary>'+
              '<div class="studio-feature-tier-content"><div class="studio-feature-option"><span>Upload videos longer than 15 minutes</span><span class="studio-feature-coming">Coming Soon</span></div>'+
              '<div class="studio-feature-option"><span>Use custom thumbnails</span><span class="studio-feature-coming">Coming Soon</span></div>'+
              '<div class="studio-feature-option"><span>Live streaming</span><span class="studio-feature-coming">Coming Soon</span></div><div class="studio-feature-verification">Verification options will be available when MeoTube feature eligibility is connected.</div></div></details>'+
            '<details class="studio-feature-tier"><summary class="studio-feature-tier-summary"><span class="studio-feature-tier-title"><span class="studio-feature-number">3</span><span><strong>Advanced features</strong><small>Increased daily video uploads and live streams, and eligibility to apply for monetization</small></span></span><span class="studio-feature-tier-actions"><span class="studio-feature-coming">Coming Soon</span><span class="studio-feature-chevron">⌄</span></span></summary>'+
              '<div class="studio-feature-tier-content"><div class="studio-feature-option"><span>Increased daily video upload limits</span><span class="studio-feature-coming">Coming Soon</span></div>'+
              '<div class="studio-feature-option"><span>Increased live streaming limits</span><span class="studio-feature-coming">Coming Soon</span></div>'+
              '<div class="studio-feature-option"><span>Eligibility to apply for MeoTube monetization</span><span class="studio-feature-coming">Coming Soon</span></div><div class="studio-feature-verification">Additional verification and eligibility checks will be introduced in a future MeoTube update.</div></div></details>';
        }
      }));
    } else if (button.dataset.settingsCategory === "upload") {
      const channelId = channelIdOverride || activeChannelData?.channel?.id || "default";
      let uploadPrefs = {};
      try { uploadPrefs = JSON.parse(localStorage.getItem("meotube_upload_defaults_" + channelId) || "{}"); } catch (_) {}
      let uploadTags = Array.isArray(uploadPrefs.tags) ? [...uploadPrefs.tags] : [];
      const drawUploadTags = () => {
        const host = panel.querySelector("[data-upload-tags]");
        if (!host) return;
        host.innerHTML = uploadTags.map((tag,index) => '<span class="studio-keyword-chip">' + safe(tag) +
          '<button type="button" data-upload-tag-remove="' + index + '" aria-label="Remove ' + safe(tag) + '">×</button></span>').join("");
        host.querySelectorAll("[data-upload-tag-remove]").forEach(remove => remove.addEventListener("click", () => {
          uploadTags.splice(Number(remove.dataset.uploadTagRemove),1); drawUploadTags();
        }));
      };
      const renderUploadBasic = () => {
        panel.querySelectorAll("[data-upload-tab]").forEach(tab => tab.classList.toggle("active", tab.dataset.uploadTab === "basic"));
        panel.querySelector("[data-upload-panel]").innerHTML =
          '<label class="studio-upload-field">Description<textarea name="upload-description" maxlength="5000" rows="6" placeholder="Add a default description for your new videos...">' +
          safe(uploadPrefs.description || "") + '</textarea><span class="studio-upload-counter"><span data-upload-description-count>' +
          (uploadPrefs.description || "").length + '</span>/5000</span></label>' +
          '<p class="studio-settings-note">Every new video starts as Draft. Choose Public, Unlisted, Schedule or Private in that video’s details before uploading.</p>' +
          '<div class="studio-settings-section-title studio-keywords-heading"><div><h3>Tags</h3><p>Add default tags for your uploaded videos.</p></div>' +
          '<button type="button" data-upload-tags-clear aria-label="Clear all tags">×</button></div>' +
          '<div class="studio-keywords-box studio-upload-tags-box"><div class="studio-keywords-chips" data-upload-tags></div>' +
          '<input type="text" data-upload-tag-input maxlength="100" placeholder="Add a tag and press Enter or comma"></div>' +
          '<p class="studio-channel-help">Press Enter or comma to add a tag. Each tag can be removed separately.</p>';
        const description = panel.querySelector('[name="upload-description"]');
        const counter = panel.querySelector("[data-upload-description-count]");
        description.addEventListener("input", () => { counter.textContent = description.value.length; });
        const tagInput = panel.querySelector("[data-upload-tag-input]");
        const addTag = () => {
          const enteredTags = tagInput.value.split(/[,،]/).map(tag => tag.trim()).filter(Boolean);
          enteredTags.forEach(tag => {
            if (!uploadTags.some(item => item.toLowerCase() === tag.toLowerCase())) uploadTags.push(tag);
          });
          tagInput.value = ""; drawUploadTags();
        };
        tagInput.addEventListener("keydown", event => {
          if (event.key === "Enter" || event.key === ",") { event.preventDefault(); addTag(); }
          else if (event.key === "Backspace" && !tagInput.value && uploadTags.length) { uploadTags.pop(); drawUploadTags(); }
        });
        tagInput.addEventListener("blur", addTag);
        panel.querySelector("[data-upload-tags-clear]").addEventListener("click", () => { uploadTags = []; drawUploadTags(); });
        drawUploadTags();
      };
      panel.innerHTML =
        '<div class="studio-channel-tabs" role="tablist"><button type="button" class="active" data-upload-tab="basic">Basic info</button>' +
        '<button type="button" data-upload-tab="music">Music defaults</button>' +
        '<button type="button" data-upload-tab="advanced">Advanced settings</button></div><div data-upload-panel></div>';
      renderUploadBasic();
      const musicPrefsKey = "meotube_music_defaults_" + channelId;
      let musicPrefs = {};
      try { musicPrefs = JSON.parse(localStorage.getItem(musicPrefsKey) || "{}"); } catch (_) {}
      let musicTags = Array.isArray(musicPrefs.tags) ? [...musicPrefs.tags] : [];
      const renderMusicDefaults = () => {
        panel.querySelectorAll("[data-upload-tab]").forEach(item => item.classList.toggle("active", item.dataset.uploadTab === "music"));
        panel.querySelector("[data-upload-panel]").innerHTML =
          '<section class="studio-advanced-group"><h3>Default music details</h3><p>These values are applied when you open Upload Music. A blank title uses each audio filename.</p>' +
          '<label class="studio-upload-field">Default title<input type="text" name="music-default-title" maxlength="200" value="' + safe(musicPrefs.title || "") + '" placeholder="Leave blank to use audio filename"></label>' +
          '<label class="studio-upload-field">Default description<textarea name="music-default-description" rows="5" maxlength="5000" placeholder="Add a default music description...">' + safe(musicPrefs.description || "") + '</textarea></label>' +
          '<div class="studio-upload-grid"><label class="studio-upload-field">Artist<input type="text" name="music-default-artist" maxlength="150" value="' + safe(musicPrefs.artist || "") + '" placeholder="MeoTube"></label>' +
          '<label class="studio-upload-field">Album<input type="text" name="music-default-album" maxlength="150" value="' + safe(musicPrefs.album || "") + '" placeholder="MeoTube"></label>' +
          '<label class="studio-upload-field">Category<select name="music-default-category"><option value="Music">Music</option><option value="Islamic">Islamic</option><option value="General">General</option></select></label></div></section>' +
          '<div class="studio-settings-section-title studio-keywords-heading"><div><h3>Default tags</h3><p>These tags will be added to every new music upload.</p></div><button type="button" data-music-tags-clear aria-label="Clear all music tags">×</button></div>' +
          '<div class="studio-keywords-box studio-upload-tags-box"><div class="studio-keywords-chips" data-music-tags></div><input type="text" data-music-tag-input maxlength="100" placeholder="Add a tag and press Enter or comma"></div>' +
          '<p class="studio-channel-help">Saved separately from your video upload defaults.</p>';
        panel.querySelector('[name="music-default-category"]').value = musicPrefs.category || "Music";
        const tagHost = panel.querySelector("[data-music-tags]");
        const drawMusicTags = () => {
          tagHost.innerHTML = musicTags.map((tag,index) => '<span class="studio-keyword-chip">' + safe(tag) +
            '<button type="button" data-music-tag-remove="' + index + '" aria-label="Remove ' + safe(tag) + '">×</button></span>').join("");
          tagHost.querySelectorAll("[data-music-tag-remove]").forEach(remove => remove.addEventListener("click", () => {
            musicTags.splice(Number(remove.dataset.musicTagRemove),1); drawMusicTags();
          }));
        };
        const tagInput = panel.querySelector("[data-music-tag-input]");
        const addMusicTag = () => {
          const enteredTags = tagInput.value.split(/[,،]/).map(tag => tag.trim()).filter(Boolean);
          enteredTags.forEach(tag => {
            if (!musicTags.some(item => item.toLowerCase() === tag.toLowerCase())) musicTags.push(tag);
          });
          tagInput.value = ""; drawMusicTags();
        };
        tagInput.addEventListener("keydown", event => {
          if (event.key === "Enter" || event.key === ",") { event.preventDefault(); addMusicTag(); }
          else if (event.key === "Backspace" && !tagInput.value && musicTags.length) { musicTags.pop(); drawMusicTags(); }
        });
        tagInput.addEventListener("blur", addMusicTag);
        panel.querySelector("[data-music-tags-clear]").addEventListener("click", () => { musicTags = []; drawMusicTags(); });
        drawMusicTags();
      };
      panel.querySelectorAll("[data-upload-tab]").forEach(tab => tab.addEventListener("click", () => {
        if (tab.dataset.uploadTab === "basic") { renderUploadBasic(); return; }
        if (tab.dataset.uploadTab === "music") { renderMusicDefaults(); return; }
        panel.querySelectorAll("[data-upload-tab]").forEach(item => item.classList.toggle("active", item === tab));
        panel.querySelector("[data-upload-panel]").innerHTML =
          '<section class="studio-advanced-group"><label class="studio-upload-check"><input type="checkbox" name="upload-chapters"><span><strong>Allow automatic chapters and key moments</strong><small>MeoTube may identify useful sections in your video. You can edit chapters for each upload.</small></span></label></section>' +
          '<section class="studio-advanced-group"><h3>Video defaults</h3><div class="studio-upload-grid">' +
          '<label class="studio-upload-field">License<select name="upload-license"><option value="standard">Standard MeoTube License</option><option value="creative-commons">Creative Commons — Attribution</option></select></label>' +
          '<label class="studio-upload-field">Category <span class="studio-upload-help" title="Choose the category that best describes your video.">?</span><select name="upload-category"><option value="">No category selected</option><option value="music">Music</option><option value="education">Education</option><option value="gaming">Gaming</option><option value="entertainment">Entertainment</option><option value="people">People & Blogs</option><option value="news">News & Politics</option><option value="sports">Sports</option><option value="film">Film & Animation</option><option value="howto">Howto & Style</option><option value="science">Science & Technology</option></select></label>' +
          '</div></section>' +
          '<section class="studio-advanced-group"><h3>Language and captions certification</h3><div class="studio-upload-grid">' +
          '<label class="studio-upload-field">Video language<select name="upload-language"><option value="">Not set</option><option value="en">English</option><option value="ur">Urdu</option><option value="ar">Arabic</option><option value="hi">Hindi</option></select></label>' +
          '<label class="studio-upload-field">Caption certification <span class="studio-upload-help" title="Choose the certification that applies to captions in this video.">?</span><select name="upload-caption-cert"><option value="none">None</option><option value="us-broadcast">US broadcast television</option><option value="us-cable">US cable television</option><option value="other">Other</option></select></label>' +
          '<label class="studio-upload-field">Title and description language<select name="upload-title-language"><option value="">Not set</option><option value="en">English</option><option value="ur">Urdu</option><option value="ar">Arabic</option><option value="hi">Hindi</option></select></label>' +
          '</div></section>' +
          '<section class="studio-advanced-group"><h3>Comments <span class="studio-upload-help" title="Choose the default comment behavior for new uploads.">?</span></h3><div class="studio-upload-grid">' +
          '<label class="studio-upload-field">Comments<select name="upload-comments-mode"><option value="on">On</option><option value="off">Off</option></select></label>' +
          '<label class="studio-upload-field">Moderation<select name="upload-moderation"><option value="basic">Basic</option><option value="strict">Strict</option><option value="hold-all">Hold all</option></select></label>' +
          '</div></section>' +
          '<p class="studio-settings-note">These are per-channel defaults saved in this browser. They do not change videos that have already been published.</p>';
        panel.querySelector('[name="upload-category"]').value = uploadPrefs.category || "people";
        panel.querySelector('[name="upload-language"]').value = uploadPrefs.language || "ur";
        panel.querySelector('[name="upload-license"]').value = uploadPrefs.license || "standard";
        panel.querySelector('[name="upload-chapters"]').checked = uploadPrefs.allowChapters !== false;
        panel.querySelector('[name="upload-caption-cert"]').value = uploadPrefs.captionCertification || "none";
        panel.querySelector('[name="upload-title-language"]').value = uploadPrefs.titleLanguage || "ur";
        panel.querySelector('[name="upload-comments-mode"]').value = uploadPrefs.commentsMode || (uploadPrefs.allowComments === false ? "off" : "on");
        panel.querySelector('[name="upload-moderation"]').value = uploadPrefs.moderation || "basic";
      }));
    } else if (button.dataset.settingsCategory === "permissions") {
      const channelId = activeChannelData?.channel?.id;
      const permissionLabels = [
        ["videos.view","View channel videos"],["videos.upload","Upload videos"],
        ["videos.edit","Edit video details"],["videos.delete","Delete videos"],
        ["videos.publish","Publish and schedule videos"],["comments.moderate","Moderate comments"],
        ["analytics.view","View channel analytics"],["team.view","View team members"],
        ["team.invite","Invite team members"]
      ];
      const roleDefaults = {
        manager: {"videos.view":true,"videos.upload":true,"videos.edit":true,"videos.delete":true,"videos.publish":true,"comments.moderate":true,"analytics.view":true,"team.view":true,"team.invite":false},
        editor: {"videos.view":true,"videos.upload":true,"videos.edit":true,"videos.delete":false,"videos.publish":true,"comments.moderate":false,"analytics.view":true,"team.view":false,"team.invite":false},
        editor_limited: {"videos.view":true,"videos.upload":true,"videos.edit":false,"videos.delete":false,"videos.publish":false,"comments.moderate":false,"analytics.view":false,"team.view":false,"team.invite":false},
        viewer: {"videos.view":true,"videos.upload":false,"videos.edit":false,"videos.delete":false,"videos.publish":false,"comments.moderate":false,"analytics.view":true,"team.view":false,"team.invite":false},
        viewer_limited: {"videos.view":true,"videos.upload":false,"videos.edit":false,"videos.delete":false,"videos.publish":false,"comments.moderate":false,"analytics.view":false,"team.view":false,"team.invite":false}
      };
      const roleName = role => ({manager:"Manager",editor:"Editor",editor_limited:"Editor (Limited)",viewer:"Viewer",viewer_limited:"Viewer (Limited)"}[role] || role);
      const renderPermissionsPanel = async () => {
        if (!channelId) {
          panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>Channel permissions</h3><p>Select one of your channels to manage its team.</p></div></div><p class="studio-settings-note">Team access is configured separately for each channel.</p>';
          return;
        }
        panel.innerHTML =
          '<div class="studio-settings-section-title"><div><h3>Channel permissions</h3><p>Invite trusted people and control what they can do on this channel.</p></div><span class="studio-settings-info" title="The channel owner keeps full control. Bank, payout and ownership settings are never shared with team roles.">?</span></div>'+
          '<form class="studio-team-invite-form" data-team-invite-form>'+
            '<label class="studio-team-field">Email address<input type="email" name="team-email" required maxlength="254" placeholder="person@example.com"></label>'+
            '<label class="studio-team-field">Role<select name="team-role"><option value="manager">Manager</option><option value="editor" selected>Editor</option><option value="editor_limited">Editor (Limited)</option><option value="viewer">Viewer</option><option value="viewer_limited">Viewer (Limited)</option></select></label>'+
            '<div class="studio-team-permissions"><strong>Custom permissions</strong><p>Adjust the selected role before sending the invitation.</p><div class="studio-team-permission-grid">'+permissionLabels.map(([key,label])=>'<label><input type="checkbox" data-team-permission="'+key+'"><span>'+label+'</span></label>').join("")+'</div></div>'+
            '<button class="studio-secondary-button studio-team-send" type="submit">Send invitation</button><p class="studio-team-status" data-team-status role="status"></p>'+
          '</form>'+
          '<section class="studio-team-section"><h4>Team members</h4><div data-team-members><p class="studio-team-muted">Loading team members…</p></div></section>'+
          '<section class="studio-team-section"><h4>Pending invitations</h4><div data-team-invitations><p class="studio-team-muted">Loading invitations…</p></div></section>'+
          '<section class="studio-team-section"><h4>Recent team activity</h4><div data-team-activity><p class="studio-team-muted">Loading activity…</p></div></section>';
        const roleSelect = panel.querySelector('[name="team-role"]');
        const setDefaultPermissions = () => {
          const defaults = roleDefaults[roleSelect.value] || roleDefaults.editor;
          panel.querySelectorAll("[data-team-permission]").forEach(input => { input.checked = defaults[input.dataset.teamPermission] === true; });
        };
        roleSelect.addEventListener("change",setDefaultPermissions);
        setDefaultPermissions();
        const status = panel.querySelector("[data-team-status]");
        const loadTeamData = async () => {
          const [members, invitations, activity] = await Promise.all([
            supabase.rpc("channel_team_list",{p_channel_id:channelId}),
            supabase.rpc("channel_team_list_invitations",{p_channel_id:channelId}),
            supabase.rpc("channel_team_activity_list",{p_channel_id:channelId,p_limit:20})
          ]);
          if (members.error) {
            panel.querySelector("[data-team-members]").innerHTML = '<p class="studio-team-muted">'+safe(members.error.message || "Only the channel owner can manage this team.")+'</p>';
            panel.querySelector("[data-team-invitations]").innerHTML = "";
            panel.querySelector("[data-team-activity]").innerHTML = "";
            return;
          }
          const memberRows = members.data || [];
          panel.querySelector("[data-team-members]").innerHTML = memberRows.length ? memberRows.map(member =>
            '<div class="studio-team-row"><div class="studio-team-person"><strong>'+safe(member.display_name || member.email || "Team member")+'</strong><small>'+safe(member.email || "")+' · '+safe(roleName(member.role))+'</small></div><div class="studio-team-actions"><select data-member-role="'+safe(member.member_id)+'" aria-label="Role for '+safe(member.email || "team member")+'">'+
            Object.entries({manager:"Manager",editor:"Editor",editor_limited:"Editor (Limited)",viewer:"Viewer",viewer_limited:"Viewer (Limited)"}).map(([value,label])=>'<option value="'+value+'" '+(member.role===value?"selected":"")+'>'+label+'</option>').join("")+
            '</select><button type="button" class="studio-team-remove" data-member-remove="'+safe(member.member_id)+'">Remove</button></div></div>'
          ).join("") : '<p class="studio-team-muted">No team members have accepted invitations yet.</p>';
          panel.querySelectorAll("[data-member-role]").forEach(select => select.addEventListener("change",async()=>{
            const result=await supabase.rpc("channel_team_update_member",{p_channel_id:channelId,p_member_id:select.dataset.memberRole,p_role:select.value,p_permissions:null});
            if(result.error){status.textContent=result.error.message;return;}
            status.textContent="Team role updated."; await loadTeamData();
          }));
          panel.querySelectorAll("[data-member-remove]").forEach(button=>button.addEventListener("click",async()=>{
            if(!window.confirm("Remove this person from the channel team?")) return;
            const result=await supabase.rpc("channel_team_remove_member",{p_channel_id:channelId,p_member_id:button.dataset.memberRemove});
            if(result.error){status.textContent=result.error.message;return;}
            status.textContent="Team member removed."; await loadTeamData();
          }));
          const inviteRows=invitations.data||[];
          panel.querySelector("[data-team-invitations]").innerHTML=inviteRows.length?inviteRows.map(invite=>
            '<div class="studio-team-row"><div class="studio-team-person"><strong>'+safe(invite.email)+'</strong><small>'+safe(roleName(invite.role))+' · Expires '+safe(new Date(invite.expires_at).toLocaleDateString())+'</small></div><button type="button" class="studio-team-remove" data-invite-revoke="'+safe(invite.invitation_id)+'">Revoke</button></div>'
          ).join(""):'<p class="studio-team-muted">No pending invitations.</p>';
          panel.querySelectorAll("[data-invite-revoke]").forEach(button=>button.addEventListener("click",async()=>{
            const result=await supabase.rpc("channel_team_revoke_invitation",{p_channel_id:channelId,p_invitation_id:button.dataset.inviteRevoke});
            if(result.error){status.textContent=result.error.message;return;}
            status.textContent="Invitation revoked."; await loadTeamData();
          }));
          const activityRows=activity.data||[];
          panel.querySelector("[data-team-activity]").innerHTML=activityRows.length?activityRows.map(item=>
            '<div class="studio-team-activity-row"><span>'+safe(String(item.action||"").replaceAll("."," "))+'</span><small>'+safe(new Date(item.created_at).toLocaleString())+'</small></div>'
          ).join(""):'<p class="studio-team-muted">No team activity recorded yet.</p>';
        };
        panel.querySelector("[data-team-invite-form]").addEventListener("submit",async event=>{
          event.preventDefault();
          const submit=panel.querySelector(".studio-team-send");
          const email=panel.querySelector('[name="team-email"]').value.trim();
          const role=roleSelect.value;
          const permissions=Object.fromEntries(Array.from(panel.querySelectorAll("[data-team-permission]")).map(input=>[input.dataset.teamPermission,input.checked]));
          submit.disabled=true; status.textContent="Sending secure invitation…";
          const result=await supabase.functions.invoke("channel-team-invite-email",{body:{channel_id:channelId,email,role,permissions}});
          submit.disabled=false;
          if(result.error || result.data?.success!==true){
            status.textContent=result.data?.message || result.error?.message || "Invitation could not be sent. Check the email provider and redirect URL configuration.";
            return;
          }
          panel.querySelector('[name="team-email"]').value="";
          status.textContent="Invitation email sent. The invited person must open it and sign in with the same email address.";
          await loadTeamData();
        });
        await loadTeamData();
      };
      renderPermissionsPanel();
    } else if (button.dataset.settingsCategory === "community") {
      const channelId = activeChannelData?.channel?.id;
      if (!channelId) {
        panel.innerHTML = '<div class="studio-settings-section-title"><div><h3>Community moderation</h3><p>Select a channel to manage its community.</p></div></div>';
      } else {
        panel.innerHTML = '<div class="studio-community-moderation" data-moderation-settings>' +
          '<div class="studio-community-tabs" role="tablist" aria-label="Community moderation sections">' +
            '<button type="button" class="active" role="tab" aria-selected="true" data-moderation-tab="content">Content controls</button>' +
            '<button type="button" role="tab" aria-selected="false" data-moderation-tab="users">User management</button>' +
            '<button type="button" role="tab" aria-selected="false" data-moderation-tab="guidelines">Channel guidelines</button>' +
          '</div>' +
          '<section class="studio-community-tab-panel active" role="tabpanel" data-moderation-panel="content">' +
            '<section class="studio-community-card" data-comment-review-card><div class="studio-community-card-heading"><div><h4>Comments review</h4><p>Review comments held for moderation on this channel.</p></div><button type="button" class="studio-community-manage" data-review-refresh>Refresh</button></div><div data-comment-review-list><p class="studio-community-note">Loading comments…</p></div></section>' +
            '<section class="studio-community-card"><div class="studio-community-card-heading"><div><h4>Comments on new content <span class="studio-settings-info" title="Normal comments publish automatically. Comments containing blocked words or detected spam are held for review.">?</span></h4></div></div>' +
              '<div class="studio-community-grid">' +
                '<label class="studio-community-field">Comments<select name="comments-enabled" aria-label="Comments"><option value="on">On</option><option value="off">Off</option></select></label>' +
                '<label class="studio-community-field">Moderation<select name="comment-moderation" aria-label="Comment moderation"><option value="basic">Automatic publish (hold blocked words)</option><option value="strict">Hold all comments for review</option></select></label>' +
              '</div></section>' +
            '<section class="studio-community-card"><div class="studio-community-card-heading"><div><h4>Messages in your live chat</h4></div></div>' +
              '<div class="studio-community-grid single"><label class="studio-community-field">Moderation<select name="live-chat-moderation" aria-label="Live chat moderation"><option value="basic">Basic</option><option value="strict">Strict</option></select></label></div>' +
              '<p class="studio-community-note">Live chat moderation preferences are saved. Enforcement will be connected when MeoTube live chat moderation is integrated.</p></section>' +
            '<section class="studio-community-card"><div class="studio-community-card-heading"><div><h4>Posts in your Community <span class="studio-settings-info" title="Set who can create Community posts and whether posts require review.">?</span></h4></div></div>' +
              '<div class="studio-community-grid">' +
                '<label class="studio-community-field">Viewer posts<select name="viewer-posts-enabled" aria-label="Viewer posts"><option value="on">On</option><option value="off">Off</option></select></label>' +
                '<label class="studio-community-field">Moderation<select name="viewer-posts-moderation" aria-label="Viewer post moderation"><option value="basic">Basic</option><option value="strict">Strict</option></select></label>' +
                '<label class="studio-community-field">Who can post<select name="viewer-posts-who" aria-label="Who can post"><option value="everyone">Everyone</option><option value="subscribers">Subscribers</option></select></label>' +
                '<label class="studio-community-field">Minimum subscription time<select name="minimum-subscription-time" aria-label="Minimum subscription time"><option value="none">No minimum</option><option value="1d">1 day</option><option value="1w">1 week</option><option value="1m">1 month</option><option value="3m">3 months</option></select></label>' +
              '</div><p class="studio-community-note">Viewer post settings are saved. Posting eligibility and post review will be enforced when the Community posting flow is connected.</p></section>' +
            '<section class="studio-community-card"><div class="studio-community-card-heading"><div><h4>Blocked words</h4></div></div><p class="studio-community-note">Comments containing any word or phrase listed here will not publish automatically. They will appear in Comments review for Approve or Reject.</p>' +
              '<label class="studio-community-field">Blocked words<textarea name="moderation-words" rows="4" maxlength="4000" placeholder="Separate words and phrases by commas."></textarea></label></section>' +
            '<section class="studio-community-card"><div class="studio-community-card-heading"><div><h4>Link text</h4></div></div>' +
              '<label class="studio-community-check"><input type="checkbox" name="hold-links-hashtags"><span><strong>Hold comments with hashtags and URLs for review</strong><small>Comments with hashtags and URLs will be held. Channel owners and moderators are exempt. Approved users are exempt from automatic comment holds. URL and hashtag blocking in live chat is not yet connected.</small></span></label></section>' +
          '</section>' +
          '<section class="studio-community-tab-panel" role="tabpanel" data-moderation-panel="users" hidden>' +
            '<div class="studio-community-role-list">' +
              '<article class="studio-community-role-row"><div class="studio-community-role-copy"><h4>Managing moderators</h4><p>Manage trusted moderators who can help manage blocked words and live chat moderation.</p><a href="#" data-role-learn="managing">Learn more</a></div><button type="button" class="studio-community-manage" data-role-manage="moderators">Manage</button></article>' +
              '<article class="studio-community-role-row"><div class="studio-community-role-copy"><h4>Standard moderators</h4><p>Manage moderators who can help review comments, Community posts and live chat.</p><a href="#" data-role-learn="standard">Learn more</a></div><button type="button" class="studio-community-manage" data-role-manage="moderators">Manage</button></article>' +
              '<article class="studio-community-role-row"><div class="studio-community-role-copy"><h4>Approved users</h4><p>Approved users can be allowed to publish comments automatically and participate in live chat without standard holds.</p><a href="#" data-role-learn="approved">Learn more</a></div><button type="button" class="studio-community-manage" data-role-manage="approved">Manage</button></article>' +
              '<article class="studio-community-role-row"><div class="studio-community-role-copy"><h4>Hidden users</h4><p>Manage people whose comments and Community posts should be hidden from your channel.</p><a href="#" data-role-learn="hidden">Learn more</a></div><button type="button" class="studio-community-manage" data-role-manage="hidden">Manage</button></article>' +
              '<article class="studio-community-role-row"><div class="studio-community-role-copy"><h4>Live Redirect users</h4><p>Manage channels that are allowed to redirect viewers to your live streams.</p><a href="#" data-role-learn="redirect">Learn more</a></div><button type="button" class="studio-community-manage" data-role-manage="redirect">Manage</button></article>' +
            '</div>' +
            '<section class="studio-community-card studio-community-hidden-users" data-hidden-users-section hidden><div class="studio-community-card-heading"><div><h4>Hidden users</h4><p>People hidden from your channel’s comments.</p></div></div><div data-hidden-users><p class="studio-community-note">Loading hidden users…</p></div></section>' +
            '<section class="studio-community-card studio-community-user-manager" data-approved-users-section hidden><div class="studio-community-card-heading"><div><h4>Approved users</h4><p>Users on this list bypass automatic comment holds. Hidden-user restrictions still apply.</p></div></div><form class="studio-community-add-form" data-approved-user-form><label>MeoTube username<input name="username" type="text" maxlength="80" placeholder="@username" required></label><button type="submit">Add user</button></form><div data-approved-users><p class="studio-community-note">Open Manage to load approved users.</p></div></section>' +
            '<section class="studio-community-card studio-community-user-manager" data-redirect-users-section hidden><div class="studio-community-card-heading"><div><h4>Live Redirect users</h4><p>Channels listed here are approved redirect partners for this channel.</p></div></div><form class="studio-community-add-form" data-redirect-user-form><label>MeoTube channel handle<input name="handle" type="text" maxlength="80" placeholder="@channelhandle" required></label><button type="submit">Add channel</button></form><div data-redirect-users><p class="studio-community-note">Open Manage to load allowed channels.</p></div><p class="studio-community-note">This list is saved and managed per channel. Live stream redirect handoff must also be connected to the MeoTube live-streaming workflow before it can take effect during a broadcast.</p></section>' +
            '<p class="studio-community-note" data-user-management-status role="status" aria-live="polite"></p>' +
          '</section>' +
          '<section class="studio-community-tab-panel studio-community-guidelines-panel" role="tabpanel" data-moderation-panel="guidelines" hidden>' +
            '<section class="studio-community-guidelines-intro"><h3>Set the tone for conversations on your channel</h3><p>Viewers can review up to three guidelines before their first comment, Community post or live chat message. Clear, friendly rules help everyone understand how to participate.</p><a href="https://support.google.com/youtube/answer/11895180" target="_blank" rel="noopener noreferrer">Learn more</a></section>' +
            '<section class="studio-community-card studio-community-guidelines-card"><div class="studio-community-card-heading"><div><h4>Welcome message <span class="studio-settings-info" title="A short message shown with your channel guidelines.">?</span></h4></div></div><label class="studio-community-guidelines-welcome"><span aria-hidden="true">✉</span><textarea name="community-welcome-message" rows="2" maxlength="500" dir="auto" placeholder="ہمارے چینل میں خوشی آمدید"></textarea></label></section>' +
            '<section class="studio-community-card studio-community-guidelines-card"><div class="studio-community-card-heading"><div><h4>Your guidelines <span class="studio-settings-info" title="Add up to three clear and respectful community rules.">?</span></h4></div></div><div class="studio-community-guideline-list" data-guideline-list></div><button type="button" class="studio-community-add-guideline" data-guideline-add>＋ Add Guideline</button><a href="#" class="studio-community-example-link" data-guideline-example-toggle>Example guidelines</a><div class="studio-community-guideline-examples" data-guideline-examples hidden><p>Choose an example to add it to your list:</p><button type="button" data-guideline-example="ادب سے کمنٹ کریں۔">ادب سے کمنٹ کریں۔</button><button type="button" data-guideline-example="نفرت انگیز یا توہین آمیز زبان استعمال نہ کریں۔">نفرت انگیز یا توہین آمیز زبان استعمال نہ کریں۔</button><button type="button" data-guideline-example="اسپیم یا غیر متعلقہ لنکس شیئر نہ کریں۔">اسپیم یا غیر متعلقہ لنکس شیئر نہ کریں۔</button></div><p class="studio-community-note">You can add up to 3 guidelines. Text can be written in Urdu or English.</p></section>' +
          '</section>' +
          '<p class="studio-settings-status" data-moderation-status role="status" aria-live="polite"></p></div>';
        const box = panel.querySelector("[data-moderation-settings]");
        const status = box.querySelector("[data-moderation-status]");
        const userManagementStatus = box.querySelector("[data-user-management-status]");
        const reviewHost = box.querySelector("[data-comment-review-list]");
        const loadCommentReview = async () => {
          reviewHost.innerHTML = '<p class="studio-community-note">Loading comments…</p>';
          const result = await supabase.from("comments").select("id,video_id,user_id,content,created_at,moderation_status,moderation_reason,videos!inner(title,channel_id)").eq("videos.channel_id",channelId).eq("moderation_status","pending").order("created_at",{ascending:false}).limit(100);
          if(result.error){reviewHost.innerHTML='<p class="studio-community-note">Comments could not be loaded: '+safe(result.error.message)+'</p>';return;}
          const rows=result.data||[];
          if(!rows.length){reviewHost.innerHTML='<p class="studio-community-note">No comments are waiting for review.</p>';return;}
          reviewHost.innerHTML=rows.map(item=>'<article class="studio-team-activity-row studio-comment-review-row"><div><strong>'+safe(item.videos?.title||"Video") +'</strong><p dir="auto">'+safe(item.content||"") +'</p><small>'+safe(item.moderation_status||"pending")+' · '+safe(new Date(item.created_at).toLocaleString())+' · User: '+safe(item.user_id)+'</small></div><div class="studio-comment-review-actions"><button type="button" data-review-approve="'+safe(item.id)+'">Approve</button><button type="button" data-review-hide="'+safe(item.id)+'">Reject</button></div></article>').join("");
          reviewHost.querySelectorAll("[data-review-approve],[data-review-hide]").forEach(button=>button.addEventListener("click",async()=>{
            const action=button.hasAttribute("data-review-approve")?"approve":"hide";
            const commentId=button.dataset.reviewApprove||button.dataset.reviewHide;
            button.disabled=true;
            const changed=await supabase.rpc("moderate_channel_comment",{p_comment_id:commentId,p_action:action,p_reason:action==="hide"?"Hidden from channel moderation review":null});
            if(changed.error||changed.data?.success!==true){status.textContent=changed.error?.message||changed.data?.message||"Comment moderation failed.";button.disabled=false;return;}
            status.textContent=action==="approve"?"Comment approved and published.":"Comment rejected and hidden from viewers.";
            await loadCommentReview();
          }));
        };
        box.querySelector("[data-review-refresh]").addEventListener("click",loadCommentReview);
        await loadCommentReview();
        const approvedSection = box.querySelector("[data-approved-users-section]");
        const redirectSection = box.querySelector("[data-redirect-users-section]");
        const loadApprovedUsers = async () => {
          const host = box.querySelector("[data-approved-users]");
          host.innerHTML = '<p class="studio-community-note">Loading approved users…</p>';
          const result = await supabase.rpc("list_channel_approved_users",{p_channel_id:channelId});
          if (result.error) { host.innerHTML = '<p class="studio-community-note">Could not load approved users: '+safe(result.error.message)+'</p>'; return; }
          const rows = result.data || [];
          host.innerHTML = rows.length ? rows.map(item => '<div class="studio-team-member"><span><strong>'+safe(item.display_name||item.username||"MeoTube user")+'</strong><small>'+(item.username?'@'+safe(item.username):safe(item.user_id))+'</small></span><button type="button" data-remove-approved="'+safe(item.user_id)+'">Remove</button></div>').join("") : '<p class="studio-community-note">No approved users yet.</p>';
          host.querySelectorAll("[data-remove-approved]").forEach(btn => btn.addEventListener("click",async()=>{
            btn.disabled=true;
            const removed=await supabase.rpc("remove_channel_approved_user",{p_channel_id:channelId,p_user_id:btn.dataset.removeApproved});
            if(removed.error){userManagementStatus.textContent="Could not remove approved user: "+removed.error.message;btn.disabled=false;return;}
            userManagementStatus.textContent="Approved user removed.";
            await loadApprovedUsers();
          }));
        };
        const loadRedirectUsers = async () => {
          const host = box.querySelector("[data-redirect-users]");
          host.innerHTML = '<p class="studio-community-note">Loading allowed channels…</p>';
          const result = await supabase.rpc("list_channel_live_redirect_users",{p_channel_id:channelId});
          if (result.error) { host.innerHTML = '<p class="studio-community-note">Could not load Live Redirect users: '+safe(result.error.message)+'</p>'; return; }
          const rows = result.data || [];
          host.innerHTML = rows.length ? rows.map(item => '<div class="studio-team-member"><span><strong>'+safe(item.channel_name||"MeoTube channel")+'</strong><small>'+(item.handle?'@'+safe(item.handle):safe(item.allowed_channel_id))+'</small></span><button type="button" data-remove-redirect="'+safe(item.allowed_channel_id)+'">Remove</button></div>').join("") : '<p class="studio-community-note">No Live Redirect channels have been added.</p>';
          host.querySelectorAll("[data-remove-redirect]").forEach(btn => btn.addEventListener("click",async()=>{
            btn.disabled=true;
            const removed=await supabase.rpc("remove_channel_live_redirect_user",{p_channel_id:channelId,p_allowed_channel_id:btn.dataset.removeRedirect});
            if(removed.error){userManagementStatus.textContent="Could not remove Live Redirect channel: "+removed.error.message;btn.disabled=false;return;}
            userManagementStatus.textContent="Live Redirect channel removed.";
            await loadRedirectUsers();
          }));
        };
        box.querySelector("[data-approved-user-form]").addEventListener("submit",async event=>{
          event.preventDefault();
          const form=event.currentTarget, button=form.querySelector("button[type=submit]");
          const username=form.elements.username.value.trim();
          if(!username)return;
          button.disabled=true;
          const result=await supabase.rpc("add_channel_approved_user",{p_channel_id:channelId,p_username:username});
          button.disabled=false;
          if(result.error){userManagementStatus.textContent="Could not add approved user: "+result.error.message;return;}
          form.reset();
          userManagementStatus.textContent="Approved user added. New comments from this user will bypass automatic holds.";
          await loadApprovedUsers();
        });
        const guidelineList = box.querySelector("[data-guideline-list]");
        const guidelineAdd = box.querySelector("[data-guideline-add]");
        const updateGuidelineRows = () => {
          const rows = [...guidelineList.querySelectorAll("[data-guideline-row]")];
          rows.forEach((row,index) => {
            row.querySelector("[data-guideline-number]").textContent = String(index+1);
            row.querySelector("[data-guideline-remove]").setAttribute("aria-label","Remove guideline "+(index+1));
          });
          guidelineAdd.disabled = rows.length >= 3;
        };
        const addGuidelineRow = (value="") => {
          if(guidelineList.querySelectorAll("[data-guideline-row]").length >= 3) return;
          const row = document.createElement("div");
          row.className = "studio-community-guideline-row";
          row.setAttribute("data-guideline-row","");
          const number = document.createElement("span");
          number.className = "studio-community-guideline-number";
          number.setAttribute("data-guideline-number","");
          const input = document.createElement("input");
          input.type = "text";
          input.name = "community-guideline";
          input.maxLength = 240;
          input.dir = "auto";
          input.placeholder = "مثلاً: ادب سے کمنٹ کریں۔";
          input.value = value;
          input.setAttribute("aria-label","Channel guideline");
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "studio-community-guideline-remove";
          remove.setAttribute("data-guideline-remove","");
          remove.setAttribute("aria-label","Remove guideline");
          remove.textContent = "▱";
          remove.title = "Remove guideline";
          remove.addEventListener("click",()=>{row.remove();updateGuidelineRows();});
          row.append(number,input,remove);
          guidelineList.appendChild(row);
          updateGuidelineRows();
        };
        guidelineAdd.addEventListener("click",()=>addGuidelineRow());
        box.querySelector("[data-guideline-example-toggle]").addEventListener("click",event=>{
          event.preventDefault();
          const examples=box.querySelector("[data-guideline-examples]");
          examples.hidden=!examples.hidden;
        });
        box.querySelectorAll("[data-guideline-example]").forEach(example=>example.addEventListener("click",()=>{
          const value=example.dataset.guidelineExample;
          const inputs=[...guidelineList.querySelectorAll('input[name="community-guideline"]')];
          const empty=inputs.find(input=>!input.value.trim());
          if(empty){empty.value=value;}
          else if(inputs.length<3){addGuidelineRow(value);}
          else{status.textContent="You can add up to 3 guidelines.";return;}
          updateGuidelineRows();
        }));
        box.querySelector("[data-redirect-user-form]").addEventListener("submit",async event=>{
          event.preventDefault();
          const form=event.currentTarget, button=form.querySelector("button[type=submit]");
          const handle=form.elements.handle.value.trim();
          if(!handle)return;
          button.disabled=true;
          const result=await supabase.rpc("add_channel_live_redirect_user",{p_channel_id:channelId,p_handle:handle});
          button.disabled=false;
          if(result.error){userManagementStatus.textContent="Could not add Live Redirect channel: "+result.error.message;return;}
          form.reset();
          userManagementStatus.textContent="Live Redirect channel added to this channel’s allowed list.";
          await loadRedirectUsers();
        });
        box.querySelectorAll("[data-role-learn]").forEach(link => link.addEventListener("click", event => {
          event.preventDefault();
          const descriptions = {
            managing:"Managing moderators: advanced moderator role controls are not yet separated from the existing channel team permissions.",
            standard:"Standard moderators: assign existing channel team roles and permissions from Settings → Permissions.",
            approved:"Approved users: add a MeoTube username to let their new comments bypass automatic holds. Hidden-user restrictions still take priority.",
            hidden:"Hidden users: users hidden from comments can be reviewed and unhidden here.",
            redirect:"Live Redirect users: maintain the list of MeoTube channels approved to redirect viewers to this channel. Live broadcast handoff integration is separate."
          };
          userManagementStatus.textContent = descriptions[link.dataset.roleLearn] || "";
        }));
        box.querySelectorAll("[data-role-manage]").forEach(button => button.addEventListener("click", async () => {
          const kind = button.dataset.roleManage;
          if (kind === "moderators") {
            const permissionsCategory = document.querySelector('[data-settings-category="permissions"]');
            if (permissionsCategory) {
              permissionsCategory.click();
              return;
            }
            userManagementStatus.textContent = "Open Settings → Permissions to manage existing channel team members and roles.";
          } else if (kind === "hidden") {
            const section = box.querySelector("[data-hidden-users-section]");
            section.hidden = !section.hidden;
            if (!section.hidden) section.scrollIntoView({behavior:"smooth",block:"nearest"});
          } else if (kind === "approved") {
            approvedSection.hidden = !approvedSection.hidden;
            if (!approvedSection.hidden) { approvedSection.scrollIntoView({behavior:"smooth",block:"nearest"}); await loadApprovedUsers(); }
          } else if (kind === "redirect") {
            redirectSection.hidden = !redirectSection.hidden;
            if (!redirectSection.hidden) { redirectSection.scrollIntoView({behavior:"smooth",block:"nearest"}); await loadRedirectUsers(); }
          }
        }));
        box.querySelectorAll("[data-moderation-tab]").forEach(tab => tab.addEventListener("click", () => {
          const selected = tab.dataset.moderationTab;
          box.querySelectorAll("[data-moderation-tab]").forEach(item => {
            const active = item === tab;
            item.classList.toggle("active", active);
            item.setAttribute("aria-selected", String(active));
          });
          box.querySelectorAll("[data-moderation-panel]").forEach(section => {
            const active = section.dataset.moderationPanel === selected;
            section.classList.toggle("active", active);
            section.hidden = !active;
          });
          status.textContent = "";
        }));
        const loaded = await supabase.rpc("get_channel_moderation_settings",{p_channel_id:channelId});
        if (loaded.error) {
          status.textContent = "Could not load moderation settings: " + loaded.error.message;
        } else {
          const cfg = loaded.data || {};
          box.querySelector('[name="comments-enabled"]').value = cfg.comments_enabled === false || cfg.comment_mode === "off" ? "off" : "on";
          box.querySelector('[name="comment-moderation"]').value = cfg.comment_moderation || (cfg.comment_mode === "hold_all" ? "strict" : "basic");
          box.querySelector('[name="live-chat-moderation"]').value = cfg.live_chat_moderation || "basic";
          box.querySelector('[name="viewer-posts-enabled"]').value = cfg.viewer_posts_enabled === false ? "off" : "on";
          box.querySelector('[name="viewer-posts-moderation"]').value = cfg.viewer_posts_moderation || "basic";
          box.querySelector('[name="viewer-posts-who"]').value = cfg.viewer_posts_who_can_post || "subscribers";
          box.querySelector('[name="minimum-subscription-time"]').value = cfg.minimum_subscription_time || "1d";
          box.querySelector('[name="hold-links-hashtags"]').checked = !!cfg.hold_links_and_hashtags;
          box.querySelector('[name="moderation-words"]').value = Array.isArray(cfg.blocked_words) ? cfg.blocked_words.join(", ") : "";
          box.querySelector('[name="community-welcome-message"]').value = cfg.welcome_message || "";
          guidelineList.innerHTML = "";
          const savedGuidelines = Array.isArray(cfg.channel_guidelines) ? cfg.channel_guidelines.slice(0,3) : [];
          if(savedGuidelines.length) savedGuidelines.forEach(value=>addGuidelineRow(value));
          else addGuidelineRow();
          status.textContent = "Settings loaded from MeoTube database.";
        }
        const hidden = await supabase.rpc("list_channel_hidden_users",{p_channel_id:channelId});
        const host = box.querySelector("[data-hidden-users]");
        if (hidden.error) host.textContent = "Hidden users could not be loaded: " + hidden.error.message;
        else if (!(hidden.data||[]).length) host.innerHTML = '<p class="studio-community-note">No hidden users.</p>';
        else host.innerHTML = hidden.data.map(item=>'<div class="studio-team-member"><span>'+safe(item.user_id)+'</span><button type="button" data-unhide-user="'+safe(item.user_id)+'">Unhide</button></div>').join("");
        host.querySelectorAll("[data-unhide-user]").forEach(btn=>btn.addEventListener("click",async()=>{
          btn.disabled=true;
          const result=await supabase.rpc("set_channel_hidden_user",{p_channel_id:channelId,p_user_id:btn.dataset.unhideUser,p_hidden:false,p_reason:null});
          if(result.error){status.textContent="Could not unhide user: "+result.error.message;btn.disabled=false;return;}
          btn.closest(".studio-team-member").remove();
          if(!host.children.length)host.innerHTML='<p class="studio-community-note">No hidden users.</p>';
          status.textContent="User unhidden.";
        }));
      }
    } else if (button.dataset.settingsCategory === "agreements") {
      await loadPlatformAgreementsPanel(panel, channelIdOverride);
    }
  }));
  dialog.querySelectorAll("[data-settings-close]").forEach(button=>button.addEventListener("click",()=>dialog.close()));
  dialog.querySelector("[data-settings-save]").addEventListener("click",async()=>{
    const agreementPanel=dialog.querySelector("[data-agreement-panel]");
    if (agreementPanel) {
      if (!currentSession?.user?.id) { dialog.querySelector("[data-settings-status]").textContent="Sign in before accepting agreements."; return; }
      const cards=[...agreementPanel.querySelectorAll("[data-agreement-type]")];
      const missing=cards.filter(card=>!card.querySelector("[data-agreement-accept]")?.checked);
      if (missing.length) { dialog.querySelector("[data-settings-status]").textContent="Please read and accept every available agreement before saving."; return; }
      const channelId=agreementPanel.dataset.agreementChannel || null;
      const acceptances=cards.map(card=>({
        agreement_type:card.dataset.agreementType,
        version:card.dataset.agreementVersion,
        channel_id:card.dataset.agreementType==="terms_of_service" ? null : channelId
      }));
      const save=await supabase.rpc("accept_platform_agreements",{p_acceptances:acceptances});
      if(save.error){dialog.querySelector("[data-settings-status]").textContent="Could not record acceptance: "+save.error.message;return;}
      dialog.querySelector("[data-settings-status]").textContent="Your agreement acceptance has been securely recorded.";
      await loadPlatformAgreementsPanel(agreementPanel, channelId);
      return;
    }
    const moderationBox=dialog.querySelector("[data-moderation-settings]");
    if(moderationBox){
      const channelId=activeChannelData?.channel?.id;
      const words=moderationBox.querySelector('[name="moderation-words"]').value.split(",").map(x=>x.trim()).filter(Boolean).slice(0,100);
      const save=await supabase.rpc("save_channel_moderation_settings",{p_channel_id:channelId,p_settings:{
        comments_enabled:moderationBox.querySelector('[name="comments-enabled"]').value==="on",
        comment_moderation:moderationBox.querySelector('[name="comment-moderation"]').value,
        live_chat_moderation:moderationBox.querySelector('[name="live-chat-moderation"]').value,
        viewer_posts_enabled:moderationBox.querySelector('[name="viewer-posts-enabled"]').value==="on",
        viewer_posts_moderation:moderationBox.querySelector('[name="viewer-posts-moderation"]').value,
        viewer_posts_who_can_post:moderationBox.querySelector('[name="viewer-posts-who"]').value,
        minimum_subscription_time:moderationBox.querySelector('[name="minimum-subscription-time"]').value,
        hold_links_and_hashtags:moderationBox.querySelector('[name="hold-links-hashtags"]').checked,
        spam_filter:true,
        blocked_words:words,
        welcome_message:moderationBox.querySelector('[name="community-welcome-message"]').value,
        channel_guidelines:[...moderationBox.querySelectorAll('input[name="community-guideline"]')].map(input=>input.value.trim()).filter(Boolean).slice(0,3)
      }});
      const status=moderationBox.querySelector("[data-moderation-status]");
      if(save.error){status.textContent="Could not save: "+save.error.message;return;}
      status.textContent="Community moderation settings saved to the database.";
      return;
    }
    const currency=dialog.querySelector('[name="currency"]')?.value;
    if(currency){localStorage.setItem("meotube_studio_preferences",JSON.stringify({currency}));prefs.currency=currency;}
    const channelId=channelIdOverride||activeChannelData?.channel?.id||"default";
    if (dialog.querySelector('[data-upload-panel]')) {
      let existingUpload = {};
      try { existingUpload = JSON.parse(localStorage.getItem("meotube_upload_defaults_" + channelId) || "{}"); } catch (_) {}
      const tagHost = dialog.querySelector("[data-upload-tags]");
      const uploadTags = tagHost
        ? Array.from(tagHost.querySelectorAll(".studio-keyword-chip")).map(chip => chip.firstChild.textContent.trim())
        : (Array.isArray(existingUpload.tags) ? existingUpload.tags : []);
      const fieldValue = (name, fallback) => {
        const field = dialog.querySelector('[name="' + name + '"]');
        return field ? field.value : fallback;
      };
      const uploadData = {
        description: fieldValue("upload-description", existingUpload.description || ""),
        visibility: "draft",
        tags: uploadTags,
        category: fieldValue("upload-category", existingUpload.category || ""),
        language: fieldValue("upload-language", existingUpload.language || ""),
        license: fieldValue("upload-license", existingUpload.license || "standard"),
        allowComments: dialog.querySelector('[name="upload-comments-mode"]')
          ? dialog.querySelector('[name="upload-comments-mode"]').value !== "off"
          : (existingUpload.allowComments !== false),
        allowChapters: dialog.querySelector('[name="upload-chapters"]')
          ? dialog.querySelector('[name="upload-chapters"]').checked : (existingUpload.allowChapters !== false),
        captionCertification: fieldValue("upload-caption-cert", existingUpload.captionCertification || "none"),
        titleLanguage: fieldValue("upload-title-language", existingUpload.titleLanguage || "ur"),
        commentsMode: fieldValue("upload-comments-mode", existingUpload.commentsMode || "on"),
        moderation: fieldValue("upload-moderation", existingUpload.moderation || "basic")
      };
      localStorage.setItem("meotube_upload_defaults_" + channelId, JSON.stringify(uploadData));
    }
    const musicDefaultsPanel = dialog.querySelector('[name="music-default-title"]')?.closest("[data-upload-panel]");
    if (musicDefaultsPanel) {
      let existingMusic = {};
      try { existingMusic = JSON.parse(localStorage.getItem("meotube_music_defaults_" + channelId) || "{}"); } catch (_) {}
      const musicField = (name, fallback) => musicDefaultsPanel.querySelector('[name="' + name + '"]')?.value ?? fallback;
      const musicTagHost = musicDefaultsPanel.querySelector("[data-music-tags]");
      const savedMusicTags = musicTagHost
        ? Array.from(musicTagHost.querySelectorAll(".studio-keyword-chip")).map(chip => chip.firstChild.textContent.trim())
        : (Array.isArray(existingMusic.tags) ? existingMusic.tags : []);
      const musicData = {
        title: musicField("music-default-title", existingMusic.title || ""),
        description: musicField("music-default-description", existingMusic.description || ""),
        artist: musicField("music-default-artist", existingMusic.artist || ""),
        album: musicField("music-default-album", existingMusic.album || ""),
        category: musicField("music-default-category", existingMusic.category || "Music"),
        tags: savedMusicTags
      };
      localStorage.setItem("meotube_music_defaults_" + channelId, JSON.stringify(musicData));
    }
    const country=dialog.querySelector('[name="channel-country"]')?.value;
    if(country){
      let keywords=[];
      dialog.querySelectorAll("[data-channel-keywords] .studio-keyword-chip").forEach(chip=>keywords.push(chip.firstChild.textContent.trim()));
      localStorage.setItem("meotube_channel_settings_"+channelId,JSON.stringify({country,keywords}));
    }
    if(dialog.querySelector('[name="channel-audience"]')){
      const val=name=>!!dialog.querySelector('[name="'+name+'"]')?.checked;
      const audience=dialog.querySelector('[name="channel-audience"]:checked')?.value||"review";
      localStorage.setItem("meotube_channel_advanced_"+channelId,JSON.stringify({
        audience,captionFilter:val("caption-filter"),autoDubbing:val("auto-dubbing"),reviewDubs:val("review-dubs"),
        disableInterestAds:val("disable-interest-ads"),allowClips:val("allow-clips"),enhanceVisual:val("enhance-visual"),
        enhanceAudio:val("enhance-audio"),thirdPartyTraining:val("third-party-training")
      }));
    }
    dialog.querySelector("[data-settings-status]").textContent="Settings saved on this browser.";
    dialog.close();
  });
  dialog.addEventListener("click",event=>{if(event.target===dialog)dialog.close();});
  if(!dialog.open) dialog.showModal();
}
function openAccountSettings() {
  const p = getAccountPreferences();
  const dialog = showAccountDialog("MeoTube settings", 
    '<label>Appearance<select name="theme"><option value="dark">Dark theme</option><option value="light">Light theme</option></select></label>' +
    '<label>Display language<select name="language"><option value="en">English</option><option value="ur">اردو</option></select></label>' +
    '<label>Restricted Mode<select name="restricted"><option value="false">Off</option><option value="true">On</option></select></label>' +
    '<label>Location<select name="location"><option>Pakistan</option><option>United States</option><option>United Kingdom</option><option>India</option><option>United Arab Emirates</option><option>Saudi Arabia</option><option>Canada</option><option>Australia</option></select></label>' +
    '<p class="account-action-note">These preferences are saved on this browser. Restricted Mode applies a basic filter to video titles, descriptions and categories.</p>' +
    '<div class="account-action-buttons"><button type="submit" value="close">Cancel</button><button type="button" class="primary" id="save-account-preferences">Save settings</button></div>');
  dialog.querySelector('[name="theme"]').value = p.theme;
  dialog.querySelector('[name="language"]').value = p.language;
  dialog.querySelector('[name="restricted"]').value = String(Boolean(p.restricted));
  dialog.querySelector('[name="location"]').value = p.location;
  dialog.querySelector("#save-account-preferences").addEventListener("click", () => {
    const form = dialog.querySelector("form");
    saveAccountPreferences({
      theme: form.elements.theme.value,
      language: form.elements.language.value,
      restricted: form.elements.restricted.value === "true",
      location: form.elements.location.value
    });
    dialog.close();
    renderAccountMenu();
    alert("Your MeoTube settings have been saved on this browser.");
    if (view === "home" || view === "shorts") loadVideos();
  });
}
async function openReportHistory() {
  if (!currentSession) { await startGoogleSignIn(); return; }
  const dialog = showAccountDialog("Report history", '<p>Loading your submitted reports…</p>');
  const result = await supabase.from("reports")
    .select("id,report_type,details,status,created_at")
    .eq("reporter_id", currentSession.user.id)
    .order("created_at", { ascending: false }).limit(100);
  if (result.error) {
    dialog.querySelector(".account-action-form").insertAdjacentHTML("beforeend",
      '<p class="account-action-note">Could not load report history: ' + safe(result.error.message) + '</p>');
    return;
  }
  const rows = result.data || [];
  dialog.querySelector(".account-action-form").insertAdjacentHTML("beforeend",
    rows.length ? '<div class="account-report-list">' + rows.map(r =>
      '<article><strong>' + safe(r.report_type) + ' · ' + safe(r.status) + '</strong><p>' +
      safe(r.details || "No details") + '</p><small>' + safe(new Date(r.created_at).toLocaleString()) +
      '</small></article>').join("") + '</div>' : '<p>You have not submitted any reports yet.</p>');
}
async function openMemberships() {
  if (!currentSession) { await startGoogleSignIn(); return; }
  const dialog = showAccountDialog("Purchases and memberships", '<p>Loading membership information…</p>');
  const [membershipResult, plansResult] = await Promise.all([
    supabase.from("premium_memberships")
      .select("plan_id,status,source,starts_at,expires_at")
      .eq("user_id", currentSession.user.id).order("created_at", { ascending: false }).limit(20),
    supabase.from("premium_plans")
      .select("id,name,description,price,currency,billing_period")
      .eq("is_active", true).order("sort_order", { ascending: true })
  ]);
  const form = dialog.querySelector(".account-action-form");
  if (membershipResult.error) {
    form.insertAdjacentHTML("beforeend", '<p class="account-action-note">Membership details are unavailable: ' + safe(membershipResult.error.message) + '</p>');
    return;
  }
  const plans = plansResult.data || [];
  const planById = new Map(plans.map(x => [x.id, x]));
  const memberships = membershipResult.data || [];
  form.insertAdjacentHTML("beforeend",
    '<h3>Your memberships</h3>' +
    (memberships.length ? memberships.map(m => {
      const plan = planById.get(m.plan_id);
      return '<article class="account-membership"><strong>' + safe(plan?.name || "MeoTube membership") +
        '</strong><span>' + safe(m.status || "unknown") + '</span><small>Source: ' + safe(m.source || "not specified") +
        ' · Expires: ' + safe(m.expires_at ? new Date(m.expires_at).toLocaleDateString() : "Not set") + '</small></article>';
    }).join("") : '<p>No membership is currently linked to this account.</p>') +
    '<h3>Available plans</h3>' +
    (plans.length ? plans.map(p => '<article class="account-membership"><strong>' + safe(p.name) +
      '</strong><small>' + safe(p.description || "") + '</small><small>' +
      safe(String(p.price) + " " + (p.currency || "") + " · " + (p.billing_period || "")) +
      '</small></article>').join("") : '<p>No active plans are available.</p>') +
    '<p class="account-action-note">This page currently displays membership information only. Online checkout and payment activation are not connected.</p>');
}
async function exportAccountData() {
  if (!currentSession) { await startGoogleSignIn(); return; }
  const uid = currentSession.user.id;
  const requests = {
    profile: supabase.from("profiles").select("id,username,display_name,avatar_url,bio,created_at,updated_at").eq("id", uid).maybeSingle(),
    channels: supabase.from("channels").select("id,channel_name,handle,description,avatar_url,created_at").eq("user_id", uid),
    videos: supabase.from("videos").select("id,title,description,category,visibility,created_at,views_count").eq("user_id", uid).limit(500),
    subscriptions: supabase.from("subscriptions").select("channel_id,created_at,notifications_enabled").eq("subscriber_id", uid),
    saved_videos: supabase.from("saved_videos").select("video_id,created_at").eq("user_id", uid),
    reactions: supabase.from("video_reactions").select("video_id,reaction_type,created_at").eq("user_id", uid),
    reports: supabase.from("reports").select("report_type,details,status,created_at").eq("reporter_id", uid),
    feedback: supabase.from("user_feedback").select("category,subject,message,status,created_at").eq("user_id", uid)
  };
  const entries = await Promise.all(Object.entries(requests).map(async ([key, query]) => {
    const result = await query;
    return [key, result.error ? { unavailable: result.error.message } : result.data];
  }));
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), account_id: uid, data: Object.fromEntries(entries) }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = "meotube-account-data.json"; link.click();
  URL.revokeObjectURL(url);
}
async function sendAccountFeedback() {
  if (!currentSession) { await startGoogleSignIn(); return; }
  const subject = window.prompt("Feedback subject:");
  if (!subject || !subject.trim()) return;
  const message = window.prompt("Write your feedback:");
  if (!message || !message.trim()) return;
  const result = await supabase.from("user_feedback").insert({
    user_id: currentSession.user.id, category: "website", subject: subject.trim(),
    message: message.trim(), status: "open"
  });
  alert(result.error ? "Feedback could not be sent: " + result.error.message : "Thank you. Your feedback has been submitted.");
}
function channelTimeLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
  if (days < 1) return "today";
  if (days < 30) return days + "d ago";
  if (days < 365) return Math.floor(days / 30) + "mo ago";
  return Math.floor(days / 365) + "y ago";
}
function channelDuration(seconds) {
  const value = Number(seconds || 0);
  if (!value) return "";
  const h = Math.floor(value / 3600);
  const m = Math.floor((value % 3600) / 60);
  const s = value % 60;
  return h ? h + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0")
    : m + ":" + String(s).padStart(2, "0");
}
let activeChannelData = null;
function channelVideoCard(video) {
  const image = video.thumbnail_url
    ? '<img src="' + safe(video.thumbnail_url) + '" alt="" loading="lazy">'
    : '<span class="channel-video-placeholder">▶</span>';
  const duration = channelDuration(video.duration_seconds);
  return '<article class="channel-video-card"><a class="channel-video-thumb" href="' + safe(watchUrl(video.id)) + '">' +
    image + (duration ? '<span class="channel-video-duration">' + safe(duration) + '</span>' : '') +
    '</a><a class="channel-video-title" href="' + safe(watchUrl(video.id)) + '">' + safe(video.title || "Untitled video") +
    '</a><p class="channel-video-meta">' + Number(video.views_count || 0).toLocaleString() + ' views · ' +
    safe(channelTimeLabel(video.created_at)) + '</p></article>';
}
function channelVideoGrid(rows) {
  return rows.length ? '<div class="channel-video-grid">' + rows.map(channelVideoCard).join("") + '</div>'
    : '<div class="channel-empty">No videos in this section yet.</div>';
}
function channelShelf(label, rows, action = "videos") {
  if (!rows.length) return "";
  return '<section class="channel-shelf"><div class="channel-shelf-heading"><h2>' + safe(label) +
    '</h2><button type="button" class="channel-text-button" data-channel-tab="' + safe(action) + '">View all</button></div>' +
    '<div class="channel-horizontal-row">' + rows.map(channelVideoCard).join("") + '</div></section>';
}
const CHANNEL_HOME_SECTION_TYPES = [
  ["trailer","Channel trailer"],
  ["spotlight","Spotlight (for returning subscribers)"],
  ["for_you","For You"],
  ["videos","Videos"],
  ["popular","Popular videos"],
  ["shorts","Short videos"],
  ["collaborations","Collaborations"],
  ["live_now","Live now"],
  ["past_live","Past live streams"],
  ["upcoming_live","Upcoming live streams"],
  ["playlist","Single playlist"],
  ["created_playlists","Created playlists"],
  ["multiple_playlists","Multiple playlists"],
  ["subscriptions","Subscriptions"],
  ["featured_channels","Featured channels"],
  ["top_community_clips","Top community clips"],
  ["posts","Posts"],
  // Keep the legacy section key available for previously saved layouts.
  ["featured","Featured video"],
  ["live","Live streams"]
];
function createDefaultChannelHomeLayout(){
  return [
    {id:"trailer",type:"trailer",enabled:true,video_id:""},
    {id:"featured",type:"featured",enabled:true,video_id:""},
    {id:"for_you",type:"for_you",enabled:true},
    {id:"videos",type:"videos",enabled:true},
    {id:"playlists",type:"created_playlists",enabled:true},
    {id:"shorts",type:"shorts",enabled:true},
    {id:"posts",type:"posts",enabled:true},
    {id:"live",type:"live",enabled:true},
    {id:"collaborations",type:"collaborations",enabled:true}
  ];
}
function channelHomeSectionTitle(section, playlists){
  if(section.type==="playlist"){
    const playlist=playlists.find(p=>p.id===section.playlist_id);
    return "Single playlist: "+(playlist?.title||"Choose a playlist");
  }
  const found=CHANNEL_HOME_SECTION_TYPES.find(x=>x[0]===section.type);
  return found?.[1]||"Home section";
}


function renderConfiguredChannelHome(layout, ch, videos, playlists, posts){
  const publicVideos=videos.filter(v=>v.visibility==="public"&&v.status==="approved"&&v.moderation_status==="clear");
  const longs=publicVideos.filter(v=>!v.is_short&&!v.is_live);
  const shorts=publicVideos.filter(v=>v.is_short&&!v.is_live);
  const liveNow=publicVideos.filter(v=>v.is_live===true&&(v.live_status==="live"||(!v.live_status&&!v.live_ended_at)));
  const pastLive=publicVideos.filter(v=>v.is_live===true&&(v.live_status==="ended"||!!v.live_ended_at));
  const upcomingLive=publicVideos.filter(v=>v.is_live===true&&(v.live_status==="scheduled"||(v.live_status==null&&v.scheduled_at&&new Date(v.scheduled_at)>new Date())));
  const popular=[...longs].sort((a,b)=>Number(b.views_count||0)-Number(a.views_count||0));
  const preferences=activeChannelData?.viewerCategoryPreferences||{};
  const forYou=[...longs].sort((a,b)=>(Number(preferences[b.category]||0)-Number(preferences[a.category]||0))||(Number(b.views_count||0)-Number(a.views_count||0)));
  const videoSection=(label,rows,tab)=>rows.length?'<section class="channel-shelf channel-shelf-'+(tab==="shorts"?"shorts":"videos")+'"><div class="channel-shelf-heading"><h2>'+(tab==="shorts"?'▶ ':'')+safe(label)+' ('+rows.length+')</h2><button type="button" class="channel-text-button" data-channel-tab="'+safe(tab)+'">View all</button></div><div class="channel-horizontal-row '+(tab==="shorts"?"channel-shorts-row":"")+'">'+rows.slice(0,12).map(channelVideoCard).join("")+'</div></section>':'';
  const playlistCard=p=>{
    const items=p.channel_playlist_videos||[],first=items.map(x=>x.videos).find(Boolean);
    return '<article class="channel-playlist-card"><span class="channel-playlist-cover">'+(first?.thumbnail_url?'<img src="'+safe(first.thumbnail_url)+'" alt="">':'<span>▶</span>')+'<b>'+items.length+' videos</b></span><strong>'+safe(p.title||"Playlist")+'</strong><small>'+safe(ch.channel_name||"MeoTube channel")+' · Playlist · '+(p.is_public===false?"Private":"Public")+'</small><button class="channel-playlist-view" type="button" data-channel-tab="playlists">View full playlist</button></article>';
  };
  const channelCard=c=>{
    if(!c?.handle)return "";
    const avatar=c.avatar_url?'<img src="'+safe(c.avatar_url)+'" alt="">':'<span class="channel-avatar-fallback">'+safe((c.channel_name||"M").slice(0,1).toUpperCase())+'</span>';
    return '<a class="channel-card" href="?channel='+encodeURIComponent(c.handle)+'"><span class="channel-avatar">'+avatar+'</span><strong>'+safe(c.channel_name||"MeoTube channel")+'</strong><small>@'+safe(c.handle)+'</small></a>';
  };
  return layout.filter(s=>s.enabled!==false).map(section=>{
    if(section.type==="trailer"||section.type==="featured"||section.type==="spotlight"){
      const isSubscriber=activeChannelData?.isSpotlightSubscriber===true;
      // Visitors see only the channel trailer; returning subscribers see only the featured video.
      if(section.type==="trailer"&&isSubscriber)return "";
      if((section.type==="featured"||section.type==="spotlight")&&!isSubscriber)return "";
      // If both subscriber-only section types exist, render just the first configured one.
      if(section.type==="spotlight"&&layout.some(item=>item.enabled!==false&&item.type==="featured"))return "";
      const selected=section.video_id?longs.find(v=>v.id===section.video_id)||null:null;
      if(!selected)return "";
      const label=section.type==="trailer"?"CHANNEL TRAILER":section.type==="spotlight"?"SPOTLIGHT FOR SUBSCRIBERS":"FEATURED VIDEO";
      const player='<video class="channel-autoplay-video" data-channel-video-id="'+safe(selected.id)+'" autoplay muted playsinline loop preload="none" poster="'+safe(selected.thumbnail_url||"")+'" aria-label="'+safe(selected.title||label)+'"></video>';
      return '<section class="channel-featured channel-home-featured">'+player+'<div class="channel-featured-copy"><span class="channel-eyebrow">'+label+'</span><h2><a href="'+safe(watchUrl(selected.id))+'">'+safe(selected.title||label)+'</a></h2><p>'+Number(selected.views_count||0).toLocaleString()+' views · '+safe(channelTimeLabel(selected.created_at))+'</p></div></section>';
    }
    if(section.type==="for_you")return videoSection("For You",forYou.slice(0,12),"videos");
    if(section.type==="videos")return videoSection("Videos",longs,"videos");
    if(section.type==="popular")return videoSection("Popular videos",popular,"videos");
    if(section.type==="shorts")return videoSection("Short videos",shorts,"shorts");
    if(section.type==="live_now")return videoSection("Live now",liveNow,"live");
    if(section.type==="past_live"||section.type==="live")return videoSection("Past live streams",pastLive,"live");
    if(section.type==="upcoming_live")return videoSection("Upcoming live streams",upcomingLive,"live");
    if(section.type==="playlist"){
      const p=playlists.find(x=>x.id===section.playlist_id);if(!p)return "";
      return '<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Single playlist: '+safe(p.title||"Playlist")+'</h2><button type="button" class="channel-text-button" data-channel-tab="playlists">Open playlist</button></div><div class="channel-playlist-grid">'+playlistCard(p)+'</div></section>';
    }
    if(section.type==="multiple_playlists"){
      const ids=Array.isArray(section.playlist_ids)?section.playlist_ids:[];
      const selected=playlists.filter(p=>!ids.length||ids.includes(p.id));
      return selected.length?'<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Multiple playlists ('+selected.length+')</h2><button type="button" class="channel-text-button" data-channel-tab="playlists">View all</button></div><div class="channel-playlist-grid">'+selected.slice(0,12).map(playlistCard).join("")+'</div></section>':'';
    }
    if(section.type==="created_playlists")return playlists.length?'<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Created playlists ('+playlists.length+')</h2><button type="button" class="channel-text-button" data-channel-tab="playlists">View all</button></div><div class="channel-playlist-grid">'+playlists.slice(0,8).map(playlistCard).join("")+'</div></section>':'';
    if(section.type==="subscriptions"){
      const rows=activeChannelData?.subscribedChannels||[];
      return rows.length?'<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Subscriptions ('+rows.length+')</h2></div><div class="channel-horizontal-row">'+rows.map(channelCard).join("")+'</div></section>':'<section class="channel-shelf"><h2>Subscriptions</h2><p>This channel has not subscribed to other channels yet.</p></section>';
    }
    if(section.type==="featured_channels"){
      const rows=activeChannelData?.featuredChannels||[];
      return rows.length?'<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Featured channels ('+rows.length+')</h2></div><div class="channel-horizontal-row">'+rows.map(channelCard).join("")+'</div></section>':'<section class="channel-shelf"><h2>Featured channels</h2><p>No featured channels selected yet.</p></section>';
    }
    if(section.type==="collaborations"){
      const rows=activeChannelData?.collaborations||[];
      return rows.length?'<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Collaborations ('+rows.length+')</h2></div><div class="channel-horizontal-row">'+rows.map(x=>channelCard(x.channel)).join("")+'</div></section>':'<section class="channel-shelf"><h2>Collaborations</h2><p>No accepted collaborations yet.</p></section>';
    }
    if(section.type==="top_community_clips"){
      const rows=(activeChannelData?.communityClips||[]).filter(x=>x.status==="approved").map(x=>x.video).filter(Boolean).sort((a,b)=>Number(b.views_count||0)-Number(a.views_count||0));
      return '<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Top community clips</h2>'+(currentSession?.user?.id?'<button class="channel-text-button" type="button" data-submit-community-clip>Submit a Short</button>':'')+'</div>'+(rows.length?'<div class="channel-horizontal-row">'+rows.slice(0,12).map(channelVideoCard).join("")+'</div>':'<p>No approved community clips yet.</p>')+'</section>';
    }
    if(section.type==="posts")return posts.length?'<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Posts ('+posts.length+')</h2><button type="button" class="channel-text-button" data-channel-tab="posts">View all</button></div><div class="channel-post-preview channel-post-row">'+posts.slice(0,8).map(p=>'<article><header class="channel-post-author">'+(ch.avatar_url?'<img src="'+safe(ch.avatar_url)+'" alt="">':'<span>'+safe((ch.channel_name||"M").slice(0,1).toUpperCase())+'</span>')+'<div><strong>'+safe(ch.channel_name||"MeoTube channel")+'</strong><small>'+safe(channelTimeLabel(p.created_at))+'</small></div></header><p>'+safe(p.content||"")+'</p><footer><span>👍</span><span>👎</span><span>↪</span></footer></article>').join("")+'</div></section>':'';
    return "";
  }).join("");
}

async function openCommunityClipSubmissionDialog(){
  const channel=activeChannelData?.channel;
  if(!channel?.id)return;
  if(!currentSession?.user?.id){await startGoogleSignIn();return;}
  const result=await supabase.from("videos").select("id,title,thumbnail_url").eq("user_id",currentSession.user.id).eq("is_short",true).eq("status","approved").eq("visibility","public").limit(100);
  if(result.error){alert("Your Shorts could not be loaded: "+result.error.message);return;}
  const rows=result.data||[];
  if(!rows.length){alert("You need an approved public Short before submitting a community clip.");return;}
  let dialog=document.getElementById("community-clip-submit-dialog");
  if(!dialog){
    dialog=document.createElement("dialog");dialog.id="community-clip-submit-dialog";dialog.className="action-dialog";
    dialog.innerHTML='<form id="community-clip-submit-form" class="action-dialog-form"><div class="upload-dialog-heading"><h3>Submit a community clip</h3><button type="button" data-clip-close aria-label="Close">×</button></div><label>Select one of your public Shorts<select name="video_id" required></select></label><p id="community-clip-submit-message" role="status"></p><div class="action-dialog-buttons"><button type="button" class="library-action" data-clip-close>Cancel</button><button class="library-action primary" type="submit">Submit for review</button></div></form>';
    document.body.appendChild(dialog);
    dialog.querySelectorAll("[data-clip-close]").forEach(b=>b.addEventListener("click",()=>dialog.close()));
    dialog.querySelector("form").addEventListener("submit",async event=>{
      event.preventDefault();
      const videoId=event.currentTarget.elements.video_id.value;
      const submit=event.currentTarget.querySelector('[type="submit"]'),message=dialog.querySelector("#community-clip-submit-message");
      submit.disabled=true;
      const inserted=await supabase.from("channel_community_clips").insert({channel_id:dialog.dataset.channelId,video_id:videoId,submitted_by:currentSession.user.id});
      submit.disabled=false;
      if(inserted.error){message.textContent="Submission failed: "+inserted.error.message;return;}
      message.textContent="Submitted. The channel owner will review it before it appears.";
      setTimeout(()=>dialog.close(),900);
    });
  }
  dialog.dataset.channelId=channel.id;
  dialog.querySelector('select[name="video_id"]').innerHTML=rows.map(v=>'<option value="'+safe(v.id)+'">'+safe(v.title||"Short video")+'</option>').join("");
  dialog.querySelector("#community-clip-submit-message").textContent="";
  dialog.showModal();
}
document.addEventListener("click",event=>{
  if(event.target.closest("[data-submit-community-clip]"))openCommunityClipSubmissionDialog();
});

async function startChannelHomeAutoplay() {
  const video = grid.querySelector(".channel-home-featured .channel-autoplay-video");
  if (!video) return;
  const videoId = video.dataset.channelVideoId;
  if (!videoId || video.dataset.sourceLoading === "true") return;
  video.dataset.sourceLoading = "true";
  video.autoplay = true;
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute("autoplay", "");
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  video.preload = "auto";
  try {
    const sessionResult = await supabase.auth.getSession();
    const headers = { apikey: supabase.supabaseKey, Accept: "application/json" };
    if (sessionResult.data?.session?.access_token) headers.Authorization = "Bearer " + sessionResult.data.session.access_token;
    const endpoint = supabase.supabaseUrl.replace(/\/$/, "") + "/functions/v1/video-access?id=" + encodeURIComponent(videoId) + "&format=json";
    const response = await fetch(endpoint, { method: "GET", headers, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.signed_url) throw new Error(data.error || ("Secure channel video access failed (" + response.status + ")"));
    if (!video.isConnected) return;
    const mediaUrl = data.signed_url;
    const isHls = data.playback_format === "hls" || /\.m3u8($|\?)/i.test(mediaUrl);
    if (isHls && video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = mediaUrl;
    } else if (isHls) {
      const Hls = await loadScript("https://cdn.jsdelivr.net/npm/hls.js@1.6.15/dist/hls.min.js");
      if (!video.isConnected) return;
      if (!Hls.isSupported()) throw new Error("This browser does not support HLS playback.");
      const channelHls = new Hls({ enableWorker: true, lowLatencyMode: true });
      channelHls.loadSource(mediaUrl);
      channelHls.attachMedia(video);
      channelHls.on(Hls.Events.ERROR, (_event, info) => {
        if (info.fatal) console.warn("Channel home HLS playback failed:", info.type, info.details);
      });
      video._meotubeChannelHls = channelHls;
    } else {
      video.src = mediaUrl;
    }
    const attemptPlay = () => {
      if (!video.isConnected || document.visibilityState === "hidden") return;
      video.play().catch((error) => console.info("Channel autoplay was blocked or delayed:", error?.name || "playback unavailable"));
    };
    video.addEventListener("loadedmetadata", attemptPlay, { once: true });
    video.addEventListener("canplay", attemptPlay, { once: true });
    video.addEventListener("pause", () => {
      if (video.isConnected && video.currentTime === 0) attemptPlay();
    }, { once: true });
    if (video.readyState >= 2) attemptPlay();
    else video.load();
  } catch (error) {
    console.warn("Channel home autoplay could not start:", error);
    video.dataset.sourceLoading = "false";
  }
}
function renderChannelPage(tab = "home") {
  if (activeChannelData?.channel?.home_tab_enabled === false && tab === "home") tab = "videos";
  if (activeChannelData?.channel?.handle) saveRoute({ channel: activeChannelData.channel.handle, tab, studio: null, page: null });
  document.body.classList.remove("studio-mode");
  if (!activeChannelData) return;
  const { channel: ch, videos, playlists, posts, musicTracks = [] } = activeChannelData;
  const longVideos = videos.filter(v => !v.is_short && !v.is_live);
  const shorts = videos.filter(v => v.is_short);
  const live = videos.filter(v => v.is_live);
  const featured = [...longVideos].sort((a,b) => Number(b.views_count||0)-Number(a.views_count||0))[0] || longVideos[0];
  const channelOwner = activeChannelData?.isChannelOwner === true || currentSession?.user?.id === ch.user_id;
  const banner = (ch.banner_url ? '<img class="channel-banner-image" src="' + safe(ch.banner_url) + '" alt="">' : "") +
    (channelOwner ? '<button type="button" class="channel-image-upload-arrow channel-banner-upload-arrow" data-channel-image-trigger="banner" aria-label="Upload banner" title="Upload banner">↑</button><input type="file" accept="image/jpeg,image/png,image/webp" data-channel-image-input="banner" hidden>' : "");
  const avatar = (ch.avatar_url ? '<img src="' + safe(ch.avatar_url) + '" alt="">' :
    '<span class="channel-avatar-fallback">' + safe((ch.channel_name || "M").slice(0,1).toUpperCase()) + '</span>') +
    (channelOwner ? '<button type="button" class="channel-image-upload-arrow channel-avatar-upload-arrow" data-channel-image-trigger="avatar" aria-label="Upload profile picture" title="Upload profile picture">↑</button><input type="file" accept="image/jpeg,image/png,image/webp" data-channel-image-input="avatar" hidden>' : "");
  const tabs = [["home","Home"],["videos","Videos"],["shorts","Shorts"],["live","Live"],["music","Music"],["playlists","Playlists"],["posts","Posts"]].filter(([key])=>key!=="home"||ch.home_tab_enabled!==false);
  let body = "";
  if (tab === "home") {
    const configuredLayout = Array.isArray(ch.home_layout) && ch.home_layout.length ? ch.home_layout : null;
    if (configuredLayout) {
      body = renderConfiguredChannelHome(configuredLayout, ch, videos, playlists, posts);
    } else body = (featured ? '<section class="channel-featured"><a class="channel-featured-thumb" href="' + safe(watchUrl(featured.id)) + '">' +
      (featured.thumbnail_url ? '<img src="' + safe(featured.thumbnail_url) + '" alt="">' : '<span>▶</span>') +
      (channelDuration(featured.duration_seconds) ? '<b>' + safe(channelDuration(featured.duration_seconds)) + '</b>' : '') +
      '</a><div class="channel-featured-copy"><span class="channel-eyebrow">FEATURED VIDEO</span><h2><a href="' + safe(watchUrl(featured.id)) + '">' +
      safe(featured.title || "Featured video") + '</a></h2><p>' + Number(featured.views_count || 0).toLocaleString() +
      ' views · ' + safe(channelTimeLabel(featured.created_at)) + '</p><details><summary>READ MORE</summary><p>' +
      safe(featured.description || "Watch this featured video from the channel.") + '</p></details></div></section>' : "") +
      channelShelf("For You", [...longVideos].sort((a,b)=>Number(b.views_count||0)-Number(a.views_count||0)).slice(0,12)) +
      channelShelf("Videos", longVideos.slice(0,12)) +
      (playlists.length ? '<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Playlists</h2><button type="button" class="channel-text-button" data-channel-tab="playlists">View all</button></div><div class="channel-playlist-grid">' +
        playlists.slice(0,6).map(p => {
          const items = p.channel_playlist_videos || [];
          const first = items.map(x=>x.videos).find(Boolean);
          return '<button class="channel-playlist-card" type="button" data-channel-tab="playlists"><span class="channel-playlist-cover">' +
            (first?.thumbnail_url ? '<img src="' + safe(first.thumbnail_url) + '" alt="">' : '<span>▶</span>') +
            '<b>' + items.length + ' videos</b></span><strong>' + safe(p.title || "Playlist") +
            '</strong><small>' + safe(p.description || "Playlist") + '</small></button>';
        }).join("") + '</div></section>' : "") +
      (posts.length ? '<section class="channel-shelf"><div class="channel-shelf-heading"><h2>Community</h2><button type="button" class="channel-text-button" data-channel-tab="posts">View all</button></div>' +
        '<div class="channel-post-preview">' + posts.slice(0,2).map(p=>'<article><p>' + safe(p.content || "") +
        '</p><small>' + safe(channelTimeLabel(p.created_at)) + '</small></article>').join("") + '</div></section>' : "");
  } else if (tab === "videos") {
    body = '<section class="channel-tab-content"><h2>Videos</h2>' + channelVideoGrid(longVideos) + '</section>';
  } else if (tab === "shorts") {
    body = '<section class="channel-tab-content"><h2>Shorts</h2>' + channelVideoGrid(shorts) + '</section>';
  } else if (tab === "live") {
    body = '<section class="channel-tab-content"><h2>Live</h2>' + channelVideoGrid(live) + '</section>';
  } else if (tab === "music") {
    body = '<section class="channel-tab-content channel-music-content"><h2>Music</h2>' + renderMusicTrackCards(musicTracks, "This channel has not published any public music yet.") + '</section>';
  } else if (tab === "playlists") {
    body = '<section class="channel-tab-content"><h2>Playlists</h2>' +
      (playlists.length ? '<div class="channel-playlist-grid">' + playlists.map(p => {
        const items = p.channel_playlist_videos || [];
        const first = items.map(x=>x.videos).find(Boolean);
        return '<article class="channel-playlist-card"><span class="channel-playlist-cover">' +
          (first?.thumbnail_url ? '<img src="' + safe(first.thumbnail_url) + '" alt="">' : '<span>▶</span>') +
          '<b>' + items.length + ' videos</b></span><strong>' + safe(p.title || "Playlist") +
          '</strong><small>' + safe(p.description || "") + '</small></article>';
      }).join("") + '</div>' : '<div class="channel-empty">No public playlists yet.</div>') + '</section>';
  } else if (tab === "posts") {
    body = '<section class="channel-tab-content"><h2>Posts</h2>' +
      (posts.length ? '<div class="channel-post-list">' + posts.map(p=>'<article><p>' + safe(p.content || "") +
        '</p><small>' + safe(p.post_type || "post") + ' · ' + safe(channelTimeLabel(p.created_at)) + '</small></article>').join("") +
      '</div>' : '<div class="channel-empty">No community posts yet.</div>') + '</section>';
  }
  const isChannelOwner = activeChannelData?.isChannelOwner === true || currentSession?.user?.id === ch.user_id;
  const teamPermissions = activeChannelData?.teamPermissions || {};
  const canOpenStudio = isChannelOwner || Object.values(teamPermissions).some(value => value === true);
  const channelActions = isChannelOwner
    ? '<div class="channel-owner-actions"><button type="button" class="channel-owner-button" data-channel-action="customize">Customize channel</button><button type="button" class="channel-owner-button" data-channel-action="manage">Manage videos</button><button type="button" class="channel-owner-button" data-channel-tab="posts">Community</button></div>'
    : '<div class="channel-owner-actions">' + (canOpenStudio ? '<button type="button" class="channel-owner-button" data-channel-action="studio">Open Creator Studio</button>' : '') + '<button type="button" class="channel-owner-button" data-channel-tab="posts">Community</button></div>';
  grid.innerHTML = '<section class="channel-page">' +
    '<div class="channel-banner">' + banner + '</div>' +
    '<header class="channel-profile-header"><div class="channel-profile-avatar">' + avatar + '</div>' +
    '<div class="channel-profile-details"><h1>' + safe(ch.channel_name || "MeoTube channel") + '</h1>' +
    '<p class="channel-profile-meta">@' + safe(ch.handle || "channel") + ' · ' +
    Number(ch.subscriber_count || 0).toLocaleString() + ' subscribers · ' + videos.length + ' videos</p>' +
    '<p class="channel-description">' + safe(ch.description || "Welcome to this MeoTube channel.") + '</p>' +
    channelActions + '</div></header>' +
    '<nav class="channel-tabs" aria-label="Channel sections">' +
    tabs.map(([key,label])=>'<button type="button" data-channel-tab="' + key + '" class="' + (tab===key?'active':'') + '">' + label + '</button>').join("") +
    '<button type="button" class="channel-search-toggle" aria-label="Search this channel" data-channel-search-toggle>⌕</button>' +
    '</nav><div class="channel-search-box" hidden><input id="channel-search-input" type="search" placeholder="Search this channel"></div>' +
    '<div class="channel-tab-body">' + body + '</div></section>';
  grid.querySelectorAll("[data-channel-image-trigger]").forEach(button => {
    button.addEventListener("click", () => {
      const kind = button.dataset.channelImageTrigger;
      grid.querySelector('[data-channel-image-input="' + kind + '"]')?.click();
    });
  });
  grid.querySelectorAll("[data-channel-image-input]").forEach(input => {
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      const kind = input.dataset.channelImageInput;
      const user = currentSession?.user;
      const channel = activeChannelData?.channel;
      if (!file) return;
      if (!(activeChannelData?.isChannelOwner === true || user?.id === channel?.user_id) || !user?.id || channel?.user_id !== user.id) {
        alert("Only the channel owner can update channel images.");
        input.value = "";
        return;
      }
      if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
        alert("Choose a JPG, PNG or WebP image up to 5 MB.");
        input.value = "";
        return;
      }
      const button = grid.querySelector('[data-channel-image-trigger="' + kind + '"]');
      if (button) { button.disabled = true; button.textContent = "…"; }
      try {
        const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
        const path = user.id + "/channel-assets/" + kind + "-" + Date.now() + "-" + Math.random().toString(36).slice(2,8) + "." + ext;
        const uploaded = await supabase.storage.from("meotube-channel-assets").upload(path, file, {
          contentType: file.type, cacheControl: "3600", upsert: false
        });
        if (uploaded.error) throw uploaded.error;
        const publicUrl = supabase.storage.from("meotube-channel-assets").getPublicUrl(path).data.publicUrl;
        const column = kind === "avatar" ? "avatar_url" : "banner_url";
        const update = await supabase.from("channels").update({[column]: publicUrl})
          .eq("id", channel.id).eq("user_id", user.id)
          .select("id,user_id,channel_name,handle,avatar_url,banner_url,description,subscriber_count,links,contact_email,watermark_settings,home_layout,home_tab_enabled").single();
        if (update.error) throw update.error;
        activeChannelData.channel = update.data;
        if (headerAccountProfile) headerAccountProfile.avatar = update.data.avatar_url;
        renderChannelPage(tab);
        alert(kind === "avatar" ? "Profile picture uploaded successfully." : "Banner uploaded successfully.");
      } catch (error) {
        console.error("Channel image upload:", error);
        alert("Could not upload image: " + (error.message || "Please try again."));
        if (button) { button.disabled = false; button.textContent = "↑"; }
        input.value = "";
      }
    });
  });
  grid.classList.add("channel-view-grid");
  title.textContent = ch.channel_name || "Channel";
  if (tab === "home") startChannelHomeAutoplay();
  grid.querySelector("[data-channel-search-toggle]")?.addEventListener("click", () => {
    const box = grid.querySelector(".channel-search-box");
    box.hidden = !box.hidden;
    if (!box.hidden) grid.querySelector("#channel-search-input")?.focus();
  });
  grid.querySelector("#channel-search-input")?.addEventListener("input", (event) => {
    const term = event.target.value.trim().toLowerCase();
    const filtered = videos.filter(v => (v.title || "").toLowerCase().includes(term) ||
      (v.description || "").toLowerCase().includes(term));
    const filteredMusic = musicTracks.filter(t => [t.title,t.artist,t.album,t.description].some(v => (v || "").toLowerCase().includes(term)));
    const area = grid.querySelector(".channel-tab-body");
    if (area && term) area.innerHTML = '<section class="channel-tab-content"><h2>Search results</h2>' + channelVideoGrid(filtered) +
      (filteredMusic.length ? '<h2>Audio</h2>' + renderMusicTrackCards(filteredMusic) : '') + '</section>';
    else if (area && !term) renderChannelPage(tab);
  });
}

let channelCustomizationState = null;
function channelCustomizationUrl() {
  const handle = activeChannelData?.channel?.handle || "";
  return handle ? buildRouteUrl({ channel: handle }) : buildRouteUrl({ page: "home" });
}

async function renderStudioDashboard(content, channel, videos) {
 const shorts=videos.filter(v=>v.is_short), latest=shorts[0]||videos[0]||null;
 const totalViews=videos.reduce((n,v)=>n+Number(v.views_count||0),0), ids=videos.map(v=>v.id);
 let comments=[], latestPost=null, channelStrikes=[], appealState=null;
 if(ids.length){const r=await supabase.from("comments").select("id,video_id,user_id,content,created_at,videos(title)").in("video_id",ids).order("created_at",{ascending:false}).limit(5);if(!r.error)comments=r.data||[];}
 if(channel?.id){
   const p=await supabase.from("community_posts").select("id,content,post_type,created_at,media_paths").eq("channel_id",channel.id).order("created_at",{ascending:false}).limit(1).maybeSingle();if(!p.error)latestPost=p.data||null;
   const s=await supabase.from("user_enforcement_actions").select("id,action_type,reason,created_at,status,expires_at,enforcement_category").eq("channel_id",channel.id).eq("user_id",currentSession?.user?.id||"").eq("status","active").order("created_at",{ascending:false}).limit(100);
   if(!s.error)channelStrikes=s.data||[];
   const appealResult=await supabase.rpc("get_my_channel_appeal_status",{p_channel_id:channel.id});
   if(!appealResult.error)appealState=appealResult.data||null;
 }
 const thumb=v=>v?.thumbnail_url?'<img src="'+safe(v.thumbnail_url)+'" alt="" loading="lazy">':'<span class="studio-dash-thumb-placeholder">▶</span>';
 const link=v=>v?'<a href="'+safe(watchUrl(v.id))+'">'+safe(v.title||"Untitled video")+'</a>':'No published videos yet';
 const card=(title,body)=>'<article class="studio-dash-card"><h2>'+title+'</h2>'+body+'</article>';
 const short=card("Latest Short performance",'<div class="studio-dash-feature">'+(latest?thumb(latest):thumb(null))+'<div><strong>'+link(latest)+'</strong><small>'+(latest?safe(channelTimeLabel(latest.created_at)):"Upload a Short to see performance")+'</small></div></div><div class="studio-dash-metrics"><div><strong>'+Number(latest?.views_count||0).toLocaleString()+'</strong><span>Views</span></div><div><strong>—</strong><span>Average percentage viewed</span></div><div><strong>—</strong><span>Likes</span></div></div><p class="studio-note">Retention and like metrics are not available in connected data.</p><button type="button" data-dash-go="content">Catch me up on this video</button>');
 const strikeRows=(category)=>channelStrikes.filter(x=>x.action_type==="strike"&&(x.enforcement_category||"community_guidelines")===category);
 const strikeDetails=(rows,category)=>{
   if(!rows.length)return '<p class="studio-note">No active '+(category==="copyright"?"copyright":"Community Guidelines")+' strikes on this channel.</p>';
   return '<div class="studio-strike-list">'+rows.map(x=>'<article class="studio-strike-item"><div><strong>'+safe(x.action_type==="strike"?"Strike":x.action_type)+'</strong><small>'+safe(x.created_at?new Date(x.created_at).toLocaleString():"Date unavailable")+(x.expires_at?' · Expires '+safe(new Date(x.expires_at).toLocaleDateString()):"")+'</small><p>'+safe(x.reason||"No reason provided")+'</p></div><span class="studio-strike-status">'+safe(x.status||"active")+'</span></article>').join("")+'</div>';
 };
 const copyrightRows=strikeRows("copyright");
 const communityRows=strikeRows("community_guidelines");
 const notice=card("Important notifications",
   '<div class="studio-notification-strikes">'+
   '<button type="button" class="studio-notification-strike" data-strike-toggle="copyright" aria-expanded="false"><span>Copyright strikes</span><strong>'+copyrightRows.length+'</strong><span class="studio-strike-chevron">›</span></button>'+
   '<div class="studio-notification-strike-details" data-strike-details="copyright" hidden>'+strikeDetails(copyrightRows,"copyright")+'</div>'+
   '<button type="button" class="studio-notification-strike" data-strike-toggle="community_guidelines" aria-expanded="false"><span>Community Guidelines strikes</span><strong>'+communityRows.length+'</strong><span class="studio-strike-chevron">›</span></button>'+
   '<div class="studio-notification-strike-details" data-strike-details="community_guidelines" hidden>'+strikeDetails(communityRows,"community_guidelines")+'</div>'+
   '</div><button type="button" data-dash-go="settings">Review settings</button>');
 const news=card("News",'<div class="studio-dash-news-art"><span>MEOTUBE</span><strong>Creator updates</strong></div><p class="studio-note">Official creator news will appear here when published.</p><button type="button" data-dash-go="research">Check it out</button>');
 const commentRows=comments.length?comments.map(c=>{const v=videos.find(x=>x.id===c.video_id);return '<div class="studio-dash-comment"><div><strong>'+safe(c.user_id===currentSession?.user?.id?"You":"Viewer")+'</strong><small>'+safe(channelTimeLabel(c.created_at))+'</small><p>'+safe(c.content||"")+'</p></div>'+(v?.thumbnail_url?'<img src="'+safe(v.thumbnail_url)+'" alt="">':'')+'</div>';}).join(""):'<p class="studio-note">No recent comments found.</p>';
 const comment=card("Comments",commentRows+'<button type="button" data-dash-go="comments">View more</button>');
 const published=videos.slice(0,4).map(v=>'<div class="studio-dash-video">'+thumb(v)+'<div><strong>'+link(v)+'</strong><small>'+Number(v.views_count||0).toLocaleString()+' views · '+safe(channelTimeLabel(v.created_at))+'</small></div></div>').join("");
 const videosCard=card("Published videos",(published||'<p class="studio-note">No published videos yet.</p>')+'<button type="button" data-dash-go="content">Go to videos</button>');
 const analytics=card("Channel analytics",'<div class="studio-dash-subscriber"><span>Current subscribers</span><strong>'+Number(channel.subscriber_count||0).toLocaleString()+'</strong></div><div class="studio-dash-metrics"><div><strong>'+totalViews.toLocaleString()+'</strong><span>Views on loaded videos</span></div><div><strong>'+videos.length+'</strong><span>Published videos loaded</span></div></div><p class="studio-note">28-day watch time and live subscriber history are not connected.</p><button type="button" data-dash-go="analytics">Go to channel insights</button>');
 const subscribers=card("Recent subscribers",'<div class="studio-dash-subscriber"><span>Lifetime subscribers</span><strong>'+Number(channel.subscriber_count||0).toLocaleString()+'</strong></div><p class="studio-note">Individual subscriber profiles are not available in connected channel data.</p><button type="button" data-dash-go="analytics">See all</button>');
 const topRows=[...videos].sort((a,b)=>Number(b.views_count||0)-Number(a.views_count||0)).slice(0,3).map(v=>'<div class="studio-top-content-row"><span title="'+safe(v.title||"Untitled video")+'">'+safe(v.title||"Untitled video")+'</span><strong>'+Number(v.views_count||0).toLocaleString()+'</strong></div>').join("");
 const topContent=card("Top content",'<p class="studio-dash-subtitle">Views · available totals</p>'+(topRows||'<p class="studio-note">No published videos yet.</p>')+'<p class="studio-note">48-hour view history is not available in the current analytics data.</p><button type="button" data-dash-go="analytics">View realtime data</button>');
 const avatar=channel.avatar_url?'<img class="studio-post-avatar" src="'+safe(channel.avatar_url)+'" alt="">':'<span class="studio-post-avatar studio-post-avatar-fallback">'+safe((channel.channel_name||"M").slice(0,1).toUpperCase())+'</span>';
 const rawMedia=Array.isArray(latestPost?.media_paths)?latestPost.media_paths[0]:"";
 const postImage=/^https?:\/\//i.test(rawMedia||"")?'<img class="studio-post-image" src="'+safe(rawMedia)+'" alt="Post image">':'<div class="studio-post-image studio-post-image-empty">Post</div>';
 const postDate=latestPost?.created_at?new Date(latestPost.created_at).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"No posts yet";
 const latestPostCard=card("Latest post",(latestPost?'<div class="studio-post-author">'+avatar+'<strong>'+safe(channel.channel_name||"Your channel")+'</strong><span>·</span><small>'+safe(postDate)+'</small></div><div class="studio-post-content"><p>'+safe(latestPost.content||"")+'</p>'+postImage+'</div><div class="studio-post-metrics"><div><span>Likes</span><strong>—</strong></div><div><span>Comments</span><strong>—</strong></div></div><p class="studio-note">Post likes and comment totals are not currently available.</p>':'<p class="studio-note">You have not published a community post yet.</p>')+'<button type="button" data-dash-go="community">Go to Posts tab</button>');
 let appealHtml="";
 if(appealState && (appealState.moderation_status==="suspended" || appealState.moderation_status==="deleted")){
   const appeal=appealState.appeal||null;
   const deadline=appealState.appeal_deadline?new Date(appealState.appeal_deadline).toLocaleString():"";
   let appealBody="";
   if(appeal?.status==="pending"){
     appealBody='<p class="studio-appeal-status">Your appeal is pending review. Your channel and content remain hidden.</p>';
   }else if(appeal?.status==="rejected"){
     appealBody='<p class="studio-appeal-status is-rejected">Your appeal was rejected. '+(appealState.moderation_status==="deleted"?"Permanent channel and content deletion is queued.":"The channel remains suspended.")+'</p><p>'+safe(appeal.decision_reason||"")+'</p>';
   }else if(appealState.appeal_available){
     appealBody='<form data-channel-appeal-form><label for="channel-appeal-statement">Explain why this suspension should be reviewed</label><textarea id="channel-appeal-statement" name="appeal_statement" minlength="20" maxlength="5000" required rows="5" placeholder="Write at least 20 characters"></textarea><button type="submit">Submit appeal</button></form>';
   }else{
     appealBody='<p class="studio-appeal-status is-rejected">'+(appealState.deletion_queued?"The 7-day appeal period has ended. Channel deletion is pending.":"The appeal period has ended. The channel remains suspended.")+'</p>';
   }
   appealHtml='<section class="studio-channel-appeal"><span class="studio-appeal-kicker">CHANNEL SUSPENDED</span><h2>Channel appeal</h2><p>'+safe(appealState.moderation_reason||"Your channel is suspended after three active strikes within 75 days.")+'</p><p class="studio-note">Appeal deadline: '+safe(deadline)+'</p>'+appealBody+'</section>';
 }
 content.querySelector(".studio-heading")?.insertAdjacentHTML("afterend",appealHtml+'<div class="studio-dashboard-grid">'+short+notice+news+comment+videosCard+analytics+subscribers+topContent+latestPostCard+'</div><footer class="studio-dashboard-footer"><a href="#terms-of-use">Terms of use</a><a href="#privacy-policy">Privacy policy</a><a href="#policies-safety">Policies &amp; Safety</a></footer>');
 const appealForm=content.querySelector("[data-channel-appeal-form]");
 if(appealForm)appealForm.addEventListener("submit",async event=>{
   event.preventDefault();
   const statement=String(appealForm.querySelector("[name=appeal_statement]")?.value||"").trim();
   const button=appealForm.querySelector("button[type=submit]");
   if(statement.length<20){alert("Please enter at least 20 characters.");return;}
   button.disabled=true;button.textContent="Submitting...";
   const result=await supabase.rpc("submit_channel_appeal",{p_channel_id:channel.id,p_appeal_statement:statement});
   if(result.error){alert(result.error.message||"Appeal could not be submitted.");button.disabled=false;button.textContent="Submit appeal";return;}
   appealForm.outerHTML='<p class="studio-appeal-status">Appeal submitted. It is pending review; your channel and content remain hidden.</p>';
 });
 content.querySelectorAll("[data-strike-toggle]").forEach(button=>button.addEventListener("click",()=>{
   const panel=content.querySelector('[data-strike-details="'+button.dataset.strikeToggle+'"]');
   const opening=!!panel?.hidden;
   if(panel)panel.hidden=!opening;
   button.setAttribute("aria-expanded",String(opening));
   button.classList.toggle("expanded",opening);
 }));
 content.querySelectorAll("[data-dash-go]").forEach(b=>b.addEventListener("click",()=>content.closest(".channel-view-grid")?.querySelector('[data-studio-nav="'+b.dataset.dashGo+'"]')?.click()));
}
async function renderStudioCommunity(content, videos, posts) {
  content.insertAdjacentHTML("beforeend",
    '<div class="studio-community-tabs" role="tablist" aria-label="Community sections">'+
    '<button type="button" class="active" data-community-tab="comments" role="tab" aria-selected="true">Comments</button>'+
    '<button type="button" data-community-tab="posts" role="tab" aria-selected="false">Viewer posts</button>'+
    '<button type="button" data-community-tab="mentions" role="tab" aria-selected="false">Mentions</button></div>'+
    '<div class="studio-community-panel" data-community-panel></div>');
  const panel=content.querySelector("[data-community-panel]");
  const tabs=content.querySelectorAll("[data-community-tab]");
  const videoIds=videos.map(v=>v.id);
  let comments=[];
  if(videoIds.length){
    const result=await supabase.from("comments")
      .select("id,video_id,user_id,content,created_at,like_count,is_pinned,videos(title,thumbnail_url)")
      .in("video_id",videoIds).order("created_at",{ascending:false}).limit(150);
    if(result.error){
      panel.innerHTML='<p class="studio-note">Comments could not be loaded: '+safe(result.error.message)+'</p>';
    }else comments=result.data||[];
  }
  const showTab=tab=>{
    tabs.forEach(b=>{const active=b.dataset.communityTab===tab;b.classList.toggle("active",active);b.setAttribute("aria-selected",String(active));});
    if(tab==="posts"){
      panel.innerHTML=posts.length?'<div class="studio-community-posts">'+posts.map(p=>
        '<article class="studio-community-post"><div class="studio-community-post-avatar">M</div><div class="studio-community-post-copy"><strong>'+safe(activeChannelData?.channel?.channel_name||"MeoTube channel")+'</strong><small>'+safe(p.created_at?channelTimeLabel(p.created_at):"")+'</small><p>'+safe(p.content||"Community post")+'</p></div></article>'
      ).join("")+'</div>':'<div class="studio-community-empty">No viewer or channel posts are available yet.</div>';
      return;
    }
    if(tab==="mentions"){
      panel.innerHTML='<div class="studio-community-empty"><strong>Mentions</strong><span>Mentions are not stored in the current MeoTube website data, so there are no verified mentions to display yet.</span></div>';
      return;
    }
    if(!videoIds.length){
      panel.innerHTML='<div class="studio-community-empty">Publish a video first to see its comments here.</div>';
      return;
    }
    panel.innerHTML=
      '<div class="studio-community-filters"><span class="studio-community-filter-icon">☷</span>'+
      '<select data-community-status aria-label="Comment status"><option value="all">Published</option><option value="pinned">Pinned</option></select>'+
      '<select data-community-sort aria-label="Sort comments"><option value="recent">Most recent</option><option value="popular">Most liked</option></select>'+
      '<select data-community-video aria-label="Filter by video"><option value="">All content</option>'+videos.map(v=>'<option value="'+safe(v.id)+'">'+safe(v.title||"Untitled video")+'</option>').join("")+'</select>'+
      '<input type="search" data-community-search placeholder="Search comments" aria-label="Search comments">'+
      '<button type="button" data-community-clear aria-label="Clear filters">×</button></div>'+
      '<div class="studio-community-table-head"><span><input type="checkbox" data-community-select-all aria-label="Select all comments"></span><strong>Comment</strong><strong>Content</strong></div>'+
      '<div class="studio-community-rows" data-community-rows></div>';
    const rowsHost=panel.querySelector("[data-community-rows]");
    const renderRows=()=>{
      const term=(panel.querySelector("[data-community-search]").value||"").trim().toLowerCase();
      const videoId=panel.querySelector("[data-community-video]").value;
      const status=panel.querySelector("[data-community-status]").value;
      const sort=panel.querySelector("[data-community-sort]").value;
      let rows=comments.filter(c=>(!videoId||c.video_id===videoId)&&(!term||(c.content||"").toLowerCase().includes(term))&&(status!=="pinned"||c.is_pinned));
      if(sort==="popular")rows.sort((a,b)=>Number(b.like_count||0)-Number(a.like_count||0));
      rowsHost.innerHTML=rows.length?rows.map(c=>{
        const video=Array.isArray(c.videos)?c.videos[0]:c.videos;
        const own=currentSession?.user?.id===c.user_id;
        const initials=own?"Y":"M";
        return '<article class="studio-community-row"><div class="studio-community-check"><input type="checkbox" data-community-select="'+safe(c.id)+'" aria-label="Select comment"></div>'+
          '<div class="studio-community-comment"><div class="studio-community-author"><span class="studio-community-avatar">'+initials+'</span><strong>@'+safe(String(c.user_id||"viewer").slice(0,8))+'</strong><span class="studio-community-badge">MeoTube</span><time>'+safe(channelTimeLabel(c.created_at))+'</time></div>'+
          '<p>'+safe(c.content||"")+'</p><div class="studio-community-actions"><a href="'+safe(watchUrl(c.video_id))+'">Open video</a><span>'+Number(c.like_count||0)+' likes</span>'+
          (own?'<button type="button" data-community-edit="'+safe(c.id)+'">Edit</button><button type="button" data-community-delete="'+safe(c.id)+'">Delete</button>':'')+'</div></div>'+
          '<a class="studio-community-content" href="'+safe(watchUrl(c.video_id))+'">'+(video?.thumbnail_url?'<img src="'+safe(video.thumbnail_url)+'" alt="">':'<span class="studio-community-thumb-fallback">▶</span>')+
          '<strong>'+safe(video?.title||"MeoTube video")+'</strong></a></article>';
      }).join(""):'<div class="studio-community-empty">No comments match these filters.</div>';
      panel.querySelector("[data-community-select-all]").checked=false;
      rowsHost.querySelectorAll("[data-community-edit]").forEach(button=>button.addEventListener("click",async()=>{
        const item=comments.find(c=>c.id===button.dataset.communityEdit);if(!item)return;
        const value=prompt("Edit your comment",item.content||"");if(value===null)return;
        const next=value.trim();if(!next){alert("Comment cannot be empty.");return;}
        const saved=await supabase.from("comments").update({content:next,updated_at:new Date().toISOString()}).eq("id",item.id).eq("user_id",currentSession.user.id);
        if(saved.error){alert("Could not update comment: "+saved.error.message);return;}
        item.content=next;renderRows();
      }));
      rowsHost.querySelectorAll("[data-community-delete]").forEach(button=>button.addEventListener("click",async()=>{
        const item=comments.find(c=>c.id===button.dataset.communityDelete);if(!item||!confirm("Delete your comment?"))return;
        const removed=await supabase.from("comments").delete().eq("id",item.id).eq("user_id",currentSession.user.id);
        if(removed.error){alert("Could not delete comment: "+removed.error.message);return;}
        comments=comments.filter(c=>c.id!==item.id);renderRows();
      }));
    };
    ["input","change"].forEach(event=>panel.querySelectorAll("[data-community-search],[data-community-video],[data-community-status],[data-community-sort]").forEach(el=>el.addEventListener(event,renderRows)));
    panel.querySelector("[data-community-clear]").addEventListener("click",()=>{
      panel.querySelector("[data-community-search]").value="";
      panel.querySelector("[data-community-video]").value="";
      panel.querySelector("[data-community-status]").value="all";
      panel.querySelector("[data-community-sort]").value="recent";
      renderRows();
    });
    panel.querySelector("[data-community-select-all]").addEventListener("change",e=>{
      panel.querySelectorAll("[data-community-select]").forEach(box=>box.checked=e.target.checked);
    });
    renderRows();
  };
  tabs.forEach(b=>b.addEventListener("click",()=>showTab(b.dataset.communityTab)));
  showTab("comments");
}
async function renderStudioResearch(content) {
  content.insertAdjacentHTML("beforeend",'<form class="studio-toolbar" data-research-form><input type="search" name="term" placeholder="Search video topics and titles" aria-label="Search video topics and titles"><button type="submit">Search</button></form><div class="studio-nav-list" data-research-results><p class="studio-note">Loading popular public videos…</p></div>');
  const form=content.querySelector("[data-research-form]"), results=content.querySelector("[data-research-results]");
  const load=async(term="")=>{
    results.innerHTML='<p class="studio-note">Searching MeoTube…</p>';
    let query=supabase.from("videos").select("id,title,thumbnail_url,views_count,created_at")
      .eq("status","approved").eq("visibility","public");
    if(term)query=query.ilike("title","%"+term.replace(/[%_]/g,"")+"%");
    const response=await query.order("views_count",{ascending:false}).limit(15);
    if(response.error){results.innerHTML='<p class="studio-note">Research results are unavailable: '+safe(response.error.message)+'</p>';return;}
    const rows=response.data||[];
    results.innerHTML=rows.length?rows.map(v=>'<article class="studio-research-card">'+(v.thumbnail_url?'<img src="'+safe(v.thumbnail_url)+'" alt="" loading="lazy">':'')+'<div><strong>'+safe(v.title||"Untitled video")+'</strong><small>'+Number(v.views_count||0).toLocaleString()+' views · '+safe(channelTimeLabel(v.created_at))+'</small><a href="'+safe(watchUrl(v.id))+'">Watch video</a></div></article>').join(""):'<p class="studio-note">No matching public videos were found.</p>';
  };
  form.addEventListener("submit",event=>{event.preventDefault();load(form.elements.term.value.trim());});
  await load();
}
function musicStorageReference(value) {
  if (!value) return null;
  const raw = String(value);
  if (raw.startsWith("storage://")) {
    const rest = raw.slice("storage://".length);
    const slash = rest.indexOf("/");
    return slash > 0 ? { bucket: rest.slice(0, slash), path: rest.slice(slash + 1) } : null;
  }
  try {
    const url = new URL(raw, window.location.origin);
    const match = url.pathname.match(/\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
    return match ? { bucket: match[1], path: decodeURIComponent(match[2]) } : null;
  } catch (_) { return null; }
}
async function signedMusicAssetUrl(value) {
  if (!value) return "";
  const reference = musicStorageReference(value);
  if (!reference) return /^https?:\/\//i.test(String(value)) ? String(value) : "";
  const result = await supabase.storage.from(reference.bucket).createSignedUrl(reference.path, 3600);
  if (result.error) { console.warn("MeoTube music asset URL:", result.error); return ""; }
  return result.data?.signedUrl || "";
}
async function prepareMusicTracks(rows) {
  return Promise.all((rows || []).map(async track => {
    const cached = musicTrackCache.get(String(track.id));
    if (cached?.audioPlaybackUrl) return cached;
    const [audioPlaybackUrl, coverPlaybackUrl] = await Promise.all([
      signedMusicAssetUrl(track.audio_url), signedMusicAssetUrl(track.cover_url)
    ]);
    const prepared = { ...track, audioPlaybackUrl, coverPlaybackUrl };
    musicTrackCache.set(String(track.id), prepared);
    return prepared;
  }));
}
async function fetchMusicSponsoredAd() {
  if (!supabase) return null;
  const placementResult = await supabase.from("sponsored_ad_placements")
    .select("enabled,frequency,format")
    .eq("placement_key", "music")
    .maybeSingle();
  if (placementResult.error || !placementResult.data?.enabled) return null;
  const result = await supabase.from("sponsored_ads")
    .select("id,title,description,media_type,media_url,thumbnail_url,click_url,priority")
    .contains("placement_keys", ["music"])
    .eq("status", "active")
    .order("priority", { ascending: false })
    .limit(5);
  if (result.error || !result.data?.length) return null;
  const ad = result.data.find(item => item.media_url);
  if (!ad) return null;
  const mediaUrl = await signedMusicAssetUrl(ad.media_url);
  const thumbnailUrl = await signedMusicAssetUrl(ad.thumbnail_url);
  return mediaUrl ? { ...ad, mediaPlaybackUrl: mediaUrl, thumbnailPlaybackUrl: thumbnailUrl } : null;
}

function musicCopyrightLabel(status) {
  const value = String(status || "pending").toLowerCase();
  if (value === "claimed") return "Copyright claim reported";
  if (value === "cleared") return "No claim recorded";
  if (value === "rejected") return "Copyright review rejected";
  return "Copyright status pending";
}
function renderMusicTrackCards(tracks, emptyMessage = "No public music tracks yet.") {
  if (!tracks?.length) return '<div class="music-empty">' + safe(emptyMessage) + '</div>';
  return '<div class="music-track-list">' + tracks.map(track => {
    const cover = track.coverPlaybackUrl || "";
    return '<button class="music-track-card" type="button" data-audio-track="' + safe(track.id) + '">' +
      '<span class="music-track-cover">' + (cover ? '<img src="' + safe(cover) + '" alt="" loading="lazy">' : '<span>♫</span>') + '</span>' +
      '<span class="music-track-main"><strong>' + safe(track.title || "Untitled track") + '</strong>' +
      '<small>' + safe(track.artist || "Unknown artist") + (track.category ? ' · ' + safe(track.category) : '') + '</small>' +
      '<span class="music-track-open-label">Open audio player · ▶</span></span></button>';
  }).join("") + '</div>';
}

async function openMusicPlayer(trackId, pushRoute = true) {
  if (!supabase || !trackId) return;
  if (activeHls) { activeHls.destroy(); activeHls = null; }
  view = "music-player";
  category = "All";
  saveRoute({ page: null, watch: null, channel: null, tab: null, studio: null, audio: trackId }, pushRoute ? "push" : "replace");
  title.textContent = "Now playing";
  status.textContent = "Loading audio…";
  if (shortsShelf) shortsShelf.hidden = true;
  if (channelSection) channelSection.hidden = true;
  grid.style.display = "";
  grid.innerHTML = '<div class="empty"><strong>Loading audio…</strong><span>Preparing your player.</span></div>';

  // Reuse tracks and signed URLs already prepared by the music shelf.
  let prepared = Array.from(musicTrackCache.values());
  let track = musicTrackCache.get(String(trackId));
  if (!track?.audioPlaybackUrl) {
    const result = await fetchPublicMusicTracks();
    if (result.error) {
      grid.innerHTML = '<div class="empty"><strong>Audio is unavailable</strong><span>' + safe(result.error.message || "Please try again.") + '</span></div>';
      status.textContent = "Audio unavailable";
      return;
    }
    const selected = (result.data || []).find(item => String(item.id) === String(trackId));
    if (!selected) {
      grid.innerHTML = '<div class="empty"><strong>Audio not found</strong><span>This track may no longer be public.</span></div>';
      status.textContent = "Audio not found";
      return;
    }
    prepared = await prepareMusicTracks(result.data || []);
    track = musicTrackCache.get(String(trackId)) || prepared.find(item => String(item.id) === String(trackId));
  }
  if (!track) {
    grid.innerHTML = '<div class="empty"><strong>Audio not found</strong><span>This track may no longer be public.</span></div>';
    status.textContent = "Audio not found";
    return;
  }
  const sortedRecommendations = prepared.filter(item => String(item.id) !== String(trackId))
    .sort((a,b) => Number(b.category === track.category) - Number(a.category === track.category) ||
      Number(b.artist === track.artist) - Number(a.artist === track.artist) ||
      new Date(b.created_at || 0) - new Date(a.created_at || 0));
  if (pushRoute) musicAutoplayQueue = sortedRecommendations
    .filter(item => item.audioPlaybackUrl)
    .map(item => String(item.id));
  else musicAutoplayQueue = musicAutoplayQueue.filter(id => String(id) !== String(trackId));
  const recommendations = sortedRecommendations.slice(0, 12);
  const cover = track.coverPlaybackUrl
    ? '<img class="music-player-cover" src="' + safe(track.coverPlaybackUrl) + '" alt="' + safe(track.title || "Audio cover") + '">'
    : '<div class="music-player-cover music-player-cover-fallback">♫</div>';
  const brandLetters = "MEOTUBE".split("").map((letter, index) =>
    '<span style="--letter-index:' + index + '">' + letter + '</span>').join("");
  const tagText = Array.isArray(track.tags) ? track.tags.join(", ") : String(track.tags || "");
  grid.innerHTML = '<section class="music-player-page">' +
    '<button class="music-player-back" type="button" data-audio-back>← Back to browsing</button>' +
    '<div class="music-player-stage">' +
    '<div class="music-player-brand" aria-label="MEOTUBE">' + brandLetters + '</div>' +
    '<div class="music-player-center">' + cover +
    '<div class="music-player-wave" aria-hidden="true">' + Array.from({length: 30}, (_, index) => '<i style="--bar-index:' + index + '"></i>').join("") + '</div>' +
    (track.audioPlaybackUrl ? '<audio class="music-player-audio" controls autoplay preload="auto" src="' + safe(track.audioPlaybackUrl) + '"></audio>' :
      '<p class="music-track-unavailable">Audio is not currently available.</p>') +
    '<div class="music-player-title-row"><h2 title="' + safe(track.title || "Untitled track") + '">' + safe(track.title || "Untitled track") + '</h2>' +
    '<details class="music-player-info"><summary aria-label="Show audio details" title="Audio details">···</summary>' +
    '<div class="music-player-info-panel"><h3>' + safe(track.title || "Untitled track") + '</h3>' +
    '<p><strong>Artist</strong><span>' + safe(track.artist || "Unknown artist") + '</span></p>' +
    '<p><strong>Album</strong><span>' + safe(track.album || "Not specified") + '</span></p>' +
    '<p><strong>Category</strong><span>' + safe(track.category || "Not specified") + '</span></p>' +
    '<p><strong>Description</strong><span>' + safe(track.description || "No description provided.") + '</span></p>' +
    (tagText ? '<p><strong>Tags</strong><span>' + safe(tagText) + '</span></p>' : '') +
    '<p><strong>Copyright</strong><span>' + safe(musicCopyrightLabel(track.copyright_status)) + '</span></p></div></details></div>' +
    '<p class="music-player-artist">' + safe(track.artist || "Unknown artist") + '</p>' +
    '</div></div>' +
    '<section class="music-recommendations"><div class="music-feed-heading"><h2>Recommended Audios</h2><span>' + recommendations.length + ' tracks</span></div>' +
    renderMusicTrackCards(recommendations, "No recommended audios are available yet.") + '</section></section>';
  status.textContent = "Audio ready";
  const player = grid.querySelector(".music-player-audio");
  const stage = grid.querySelector(".music-player-stage");
  if (player) player.dataset.trackId = String(track.id);
  player?.addEventListener("play", () => stage?.classList.add("is-playing"));
  player?.addEventListener("pause", () => stage?.classList.remove("is-playing"));
  player?.addEventListener("ended", () => {
    stage?.classList.remove("is-playing");
    const nextTrackId = musicAutoplayQueue[0];
    if (nextTrackId) void openMusicPlayer(nextTrackId, false);
    else status.textContent = "Playlist finished";
  });
  player?.addEventListener("error", () => { status.textContent = "Playback unavailable"; });
  if (player) {
    const playAttempt = player.play();
    if (playAttempt?.catch) playAttempt.catch(() => { status.textContent = "Tap play to start audio"; });
  }

  // Load sponsored artwork after playback is ready, never in the critical start path.
  if (!track.coverPlaybackUrl) {
    const currentTrackId = String(track.id);
    void fetchMusicSponsoredAd().then(ad => {
      const currentPlayer = grid.querySelector(".music-player-audio");
      const currentCover = grid.querySelector(".music-player-center .music-player-cover");
      if (!ad || currentPlayer?.dataset.trackId !== currentTrackId || !currentCover) return;
      const adLink = ad.click_url ? '<a class="music-player-ad-link" href="' + safe(ad.click_url) + '" target="_blank" rel="noopener noreferrer" aria-label="Open sponsored ad"></a>' : '';
      const adMarkup = ad.media_type === "video"
        ? '<div class="music-player-ad-frame"><span class="music-player-ad-label">Sponsored</span><video class="music-player-ad-media" src="' + safe(ad.mediaPlaybackUrl) + '" poster="' + safe(ad.thumbnailPlaybackUrl || "") + '" autoplay muted loop playsinline preload="metadata"></video>' + adLink + '</div>'
        : '<div class="music-player-ad-frame"><span class="music-player-ad-label">Sponsored</span><img class="music-player-ad-media" src="' + safe(ad.thumbnailPlaybackUrl || ad.mediaPlaybackUrl) + '" alt="' + safe(ad.title || "Sponsored ad") + '">' + adLink + '</div>';
      currentCover.outerHTML = adMarkup;
    }).catch(error => console.warn("MeoTube music ad:", error));
  }
}
async function fetchPublicMusicTracks() {
  const rows = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const result = await supabase.from("music_tracks")
      .select("id,title,artist,album,description,tags,audio_url,cover_url,category,duration_seconds,play_count,copyright_status,created_at,channel_id")
      .eq("status", "approved")
      .eq("moderation_status", "approved")
      .eq("visibility", "public")
      .in("copyright_status", ["pending", "cleared", "claimed"])
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (result.error) return { data: null, error: result.error };
    const batch = result.data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: rows, error: null };
}

function searchTextMatches(value, term) {
  return String(value || "").toLocaleLowerCase().includes(term);
}

function rankSearchResult(item, term) {
  const title = String(item.title || "").toLocaleLowerCase();
  if (title === term) return 0;
  if (title.startsWith(term)) return 1;
  if (title.includes(term)) return 2;
  const tags = Array.isArray(item.tags) ? item.tags.join(" ") : item.tags;
  if (searchTextMatches(tags, term) || searchTextMatches(item.hashtags, term)) return 3;
  if (searchTextMatches(item.description, term)) return 4;
  if (searchTextMatches(item.artist, term) || searchTextMatches(item.album, term) || searchTextMatches(item.category, term)) return 5;
  return 99;
}

async function fetchAllPublicSearchVideos() {
  const rows = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const result = await supabase.from("videos")
      .select("id,title,description,tags,hashtags,category,thumbnail_url,created_at,views_count,is_short,is_live,channel_id,channels(channel_name,handle,avatar_url)")
      .eq("status", "approved")
      .eq("moderation_status", "approved")
      .eq("visibility", "public")
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (result.error) return { data: null, error: result.error };
    const batch = result.data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: filterHiddenVideos(rows), error: null };
}

async function appendMusicSearchResults(term, heading = "Audio results", titleMatchesOnly = false) {
  if (!supabase || !term) return;
  const result = await fetchPublicMusicTracks();
  if (result.error) {
    console.warn("MeoTube music search:", result.error);
    grid.insertAdjacentHTML("beforeend", '<div class="empty">Audio search is temporarily unavailable.</div>');
    return;
  }
  const matchingTracks = (result.data || [])
    .filter(track => {
      const rank = rankSearchResult(track, term);
      return titleMatchesOnly ? rank <= 2 : rank > 2 && rank < 99;
    })
    .sort((a, b) => rankSearchResult(a, term) - rankSearchResult(b, term));
  if (!matchingTracks.length) return;
  const tracks = await prepareMusicTracks(matchingTracks);
  grid.insertAdjacentHTML("beforeend", '<section class="music-feed-section music-search-section"><div class="music-feed-heading"><h2>' + safe(heading) + '</h2><span>' + tracks.length + ' tracks</span></div>' +
    renderMusicTrackCards(tracks, "No matching audio tracks.") + '</section>');
}

async function runGlobalSearch(rawTerm) {
  const term = String(rawTerm || "").trim().toLocaleLowerCase();
  if (!term || !supabase) return;
  title.textContent = "Search results";
  status.textContent = "Searching videos and audio…";
  if (shortsShelf) shortsShelf.hidden = true;
  grid.innerHTML = '<div class="empty"><strong>Searching MeoTube…</strong><span>Checking titles, tags, hashtags and descriptions.</span></div>';
  const videoResult = await fetchAllPublicSearchVideos();
  if (videoResult.error) {
    console.error("MeoTube video search:", videoResult.error);
    grid.innerHTML = '<div class="empty"><strong>Video search is unavailable</strong><span>' + safe(videoResult.error.message || "Please try again.") + '</span></div>';
    await appendMusicSearchResults(term, "Audio matching title", true);
    await appendMusicSearchResults(term, "Audio matching tags or description", false);
    status.textContent = "Connected";
    return;
  }
  const videos = (videoResult.data || [])
    .map(video => ({ video, rank: rankSearchResult(video, term) }))
    .filter(item => item.rank < 99)
    .sort((a, b) => a.rank - b.rank || new Date(b.video.created_at || 0) - new Date(a.video.created_at || 0))
    .map(item => item.video);
  loadedVideos = videos;
  grid.innerHTML = "";
  if (videos.length) {
    const titleMatches = videos.filter(v => rankSearchResult(v, term) <= 2);
    const metadataMatches = videos.filter(v => rankSearchResult(v, term) > 2);
    if (titleMatches.length) {
      grid.insertAdjacentHTML("beforeend", '<section class="search-video-section"><div class="music-feed-heading"><h2>Videos matching title</h2><span>' + titleMatches.length + '</span></div></section>');
      const section = grid.lastElementChild;
      const holder = document.createElement("div");
      holder.className = "search-video-results";
      section.appendChild(holder);
      const previousGrid = grid;
      const originalAppend = previousGrid.insertAdjacentHTML.bind(previousGrid);
      // Render through the existing video-card renderer without changing its behavior.
      const savedGridHtml = grid.innerHTML;
      renderVideos(titleMatches);
      const titleCards = grid.innerHTML;
      grid.innerHTML = savedGridHtml + titleCards;
    }
    await appendMusicSearchResults(term, "Audio matching title", true);
    if (metadataMatches.length) {
      grid.insertAdjacentHTML("beforeend", '<section class="search-video-section"><div class="music-feed-heading"><h2>Videos matching tags, hashtags or description</h2><span>' + metadataMatches.length + '</span></div></section>');
      const savedGridHtml = grid.innerHTML;
      renderVideos(metadataMatches);
      const metadataCards = grid.innerHTML;
      grid.innerHTML = savedGridHtml + metadataCards;
    }
  } else {
    await appendMusicSearchResults(term, "Audio matching title", true);
    grid.insertAdjacentHTML("beforeend", '<div class="empty"><strong>No matching videos</strong><span>Checking audio results below.</span></div>');
  }
  await appendMusicSearchResults(term, "Audio matching tags or description", false);
  status.textContent = "Connected";
}

async function loadMusicHomeShelf() {
  const requestedCategory = category;
  if (!supabase || view !== "home" || !["All", "Music"].includes(requestedCategory)) return;
  // music_tracks is the audio library; include every public, approved track
  // regardless of its descriptive category (Naat, Nazm, Music, etc.).
  const result = await fetchPublicMusicTracks();
  if (result.error || !result.data?.length) {
    if (result.error) console.warn("MeoTube home music shelf:", result.error);
    return;
  }
  const tracks = await prepareMusicTracks(result.data);
  if (view !== "home" || category !== requestedCategory) return;
  grid.insertAdjacentHTML("beforeend", '<section class="music-feed-section"><div class="music-feed-heading"><h2>Music</h2><span>' + tracks.length + ' audio tracks</span></div>' +
    renderMusicTrackCards(tracks) + '</section>');
}
document.addEventListener("click", (event) => {
  const audioCard = event.target.closest("[data-audio-track]");
  if (audioCard) {
    event.preventDefault();
    void openMusicPlayer(audioCard.dataset.audioTrack, true);
    return;
  }
  if (event.target.closest("[data-audio-back]")) {
    saveRoute({ audio: null }, "push");
    void restoreRouteFromUrl();
  }
});

async function readMusicDuration(file) {
  return new Promise(resolve => {
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio();
    const finish = value => {
      URL.revokeObjectURL(objectUrl);
      audio.removeAttribute("src");
      audio.load();
      resolve(Number.isFinite(value) && value > 0 ? Math.round(value) : null);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(null);
    audio.src = objectUrl;
  });
}

async function renderStudioAudio(content) {
  content.insertAdjacentHTML("beforeend",'<div class="studio-toolbar"><input type="search" placeholder="Search tracks" aria-label="Search tracks" data-audio-search><select aria-label="Filter music category" data-audio-category><option value="">All categories</option></select></div><div class="studio-nav-list" data-audio-results><p class="studio-note">Loading audio library…</p></div>');
  const results=content.querySelector("[data-audio-results]");
  let audioQuery=supabase.from("music_tracks")
    .select("id,user_id,channel_id,title,artist,album,description,tags,audio_url,cover_url,category,duration_seconds,play_count,copyright_status,visibility")
    .eq("status","approved").eq("moderation_status","approved")
    .in("copyright_status",["pending","cleared","claimed"]);
  if (activeChannelData?.channel?.id) audioQuery=audioQuery.eq("channel_id",activeChannelData.channel.id);
  if (currentSession?.user?.id) audioQuery=audioQuery.eq("user_id",currentSession.user.id);
  const response=await audioQuery
    .order("created_at",{ascending:false}).limit(100);
  if(response.error){results.innerHTML='<p class="studio-note">Audio library could not be loaded: '+safe(response.error.message)+'</p>';return;}
  const tracks=await prepareMusicTracks(response.data||[]), categories=[...new Set(tracks.map(t=>t.category).filter(Boolean))];
  const select=content.querySelector("[data-audio-category]");
  select.innerHTML += categories.map(c=>'<option value="'+safe(c)+'">'+safe(c)+'</option>').join("");
  const render=()=>{
    const term=(content.querySelector("[data-audio-search]")?.value||"").toLowerCase();
    const category=select.value;
    const rows=tracks.filter(t=>(!category||t.category===category)&&(!term||[t.title,t.artist,t.album,t.category].some(v=>(v||"").toLowerCase().includes(term))));
    results.innerHTML=rows.length?rows.map(t=>{
      const url=t.audioPlaybackUrl||"";
      return '<article class="studio-audio-card">'+(t.cover_url?'<img src="'+safe(t.cover_url)+'" alt="" loading="lazy">':'<div class="studio-audio-cover">♫</div>')+'<div class="studio-audio-info"><strong>'+safe(t.title||"Untitled track")+'</strong><small>'+safe(t.artist||"Unknown artist")+' · '+safe(t.category||"Music")+' · '+safe(musicCopyrightLabel(t.copyright_status))+'</small>'+(url?'<audio controls preload="none" src="'+safe(url)+'"></audio>':'<small>Audio URL unavailable</small>')+'<button type="button" class="library-action" data-edit-studio-audio="'+safe(t.id)+'">Edit details</button></div></article>';
    }).join(""):'<p class="studio-note">No tracks match your search.</p>';
  };
  results.addEventListener("click",event=>{
    const button=event.target.closest("[data-edit-studio-audio]");
    if(!button)return;
    const track=tracks.find(item=>String(item.id)===button.dataset.editStudioAudio);
    if(!track)return;
    track.onSaved=render;
    openMusicUploadDetails(track);
  });
  content.querySelector("[data-audio-search]")?.addEventListener("input",render);
  select.addEventListener("change",render);
  render();
}
function renderStudioEarn(content, channel, videos) {
  const channelId = channel?.id;
  content.innerHTML =
    '<div class="studio-earn-page">' +
      '<div class="studio-earn-title"><div><h1>Earn on MeoTube</h1><p>Track your progress toward the MeoTube creator monetization requirements.</p></div><span class="studio-earn-status" data-earn-status>Loading eligibility…</span></div>' +
      '<nav class="studio-earn-tabs" aria-label="Earn sections"><button type="button" class="active" data-earn-tab="overview">Overview</button><button type="button" data-earn-tab="shopping">Shopping</button></nav>' +
      '<section class="studio-earn-overview" data-earn-panel="overview">' +
        '<div class="studio-earn-hero"><div class="studio-earn-art" aria-hidden="true"><span class="earn-art-sun"></span><span class="earn-art-cone"></span><span class="earn-art-leaf">✦</span><span class="earn-art-star">✳</span></div><div class="studio-earn-hero-copy"><span class="studio-earn-eyebrow">CREATOR MONETIZATION</span><h2>Build your channel to qualify</h2><p>All eight requirements are calculated from MeoTube records. Progress bars update from verified channel, playback, invitation and policy data.</p><p class="studio-earn-fast-track" data-earn-fast-track hidden>Shorts fast-track unlocked: 100,000 eligible Shorts views in the last 30 days can qualify your channel without the subscriber and watch-time thresholds. All other requirements still apply.</p></div></div>' +
        '<section class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>Channel activity</h2><p>Live values from the monetization progress service.</p></div></div><div class="studio-earn-metrics">' +
          '<article><span>Subscribers</span><strong data-earn-metric="subscribers">—</strong><small>External channel subscribers</small></article>' +
          '<article><span>Watch time</span><strong data-earn-metric="watch">—</strong><small>Last 90 days · hours</small></article>' +
          '<article><span>Shorts views</span><strong data-earn-metric="shorts">—</strong><small>Last 30 days</small></article>' +
          '<article><span>Original videos</span><strong data-earn-metric="original">—</strong><small>Approved public videos</small></article>' +
        '</div></section>' +
        '<section class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>MeoTube monetization requirements</h2><p>Complete all eight requirements. Each progress percentage is calculated by the backend.</p></div><span class="studio-earn-review-label" data-earn-completion>Checking requirements…</span></div><div class="studio-earn-policy-list" data-earn-requirements><div class="studio-earn-policy-card"><p>Loading verified progress…</p></div></div></section>' +
        '<section class="studio-earn-section studio-earn-notice"><div class="studio-earn-notice-icon">ⓘ</div><div><h2>How progress is counted</h2><p>Watch time is counted over the last 90 days from authenticated playback heartbeats. Shorts views use a rolling 30-day window; views older than 30 days leave the count, so progress can decrease or return to zero. If Shorts views reach 100,000 within that window, the subscriber and watch-time requirements are waived; all other requirements remain. Original videos require a retained original-content declaration. Community Guidelines enforcement is checked against active, unexpired actions. Reused-content flags from the review system can block applications and approvals.</p></div></section>' +
        '<section class="studio-earn-section studio-earn-apply-section"><div class="studio-earn-section-heading"><div><h2>Monetization application</h2><p data-earn-apply-note>Complete the requirements and pass the policy checks to apply.</p></div></div><button type="button" class="studio-earn-apply-button" data-earn-apply disabled>Checking eligibility…</button></section>' +
      '</section>' +
      `<section class="studio-earn-wizard" data-earn-wizard hidden>
<div class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>Creator Monetization Application</h2><p>Complete all six pages. Your application will be sent to the administrator for review.</p></div><span class="studio-earn-review-label" data-wizard-count>Page 1 of 6</span></div><div class="studio-earn-wizard-track"><span data-wizard-indicator="0" class="active">1. Creator</span><span data-wizard-indicator="1">2. Channel</span><span data-wizard-indicator="2">3. Preferences</span><span data-wizard-indicator="3">4. Bank</span><span data-wizard-indicator="4">5. Tax &amp; Payment</span><span data-wizard-indicator="5">6. Agreement</span></div></div>
<section class="studio-earn-info-panel" data-wizard-step="0"><div class="studio-earn-section"><h2>1. Creator Information</h2><p>Provide the account owner's current contact and address information.</p><label>Full legal name<input type="text" data-creator-full-name maxlength="160" autocomplete="name" required></label><label>Username<input type="text" data-creator-username maxlength="80" autocomplete="username" required></label><label>Email address<input type="email" data-creator-email maxlength="254" autocomplete="email" required></label><label>Mobile number<input type="tel" data-user-info-mobile maxlength="24" autocomplete="tel" placeholder="+92 3XX XXXXXXX" required></label><label>Country / Region<input type="text" data-user-info-country maxlength="80" autocomplete="country-name" required></label><label>Full residential or mailing address<textarea data-user-info-address maxlength="500" rows="4" autocomplete="street-address" required></textarea></label><p class="studio-bank-message" data-user-info-message role="status"></p></div></section>
<section class="studio-earn-info-panel" data-wizard-step="1" hidden><div class="studio-earn-section"><h2>2. Channel Information</h2><p>Confirm the channel receiving monetization.</p><dl class="studio-earn-details"><div><dt>Channel name</dt><dd data-channel-info-name>—</dd></div><div><dt>Channel handle</dt><dd data-channel-info-handle>—</dd></div><div><dt>Channel ID</dt><dd data-channel-info-id>—</dd></div><div><dt>Channel URL</dt><dd><a data-channel-info-url target="_blank" rel="noopener">—</a></dd></div></dl><label>Channel country / region<input type="text" data-channel-info-country maxlength="80" autocomplete="country-name" required></label></div></section>
<section class="studio-earn-info-panel" data-wizard-step="2" hidden><div class="studio-earn-section"><h2>3. Monetization Preferences</h2><p>Select the monetization formats you would like the administrator to review. Selection does not guarantee approval or availability.</p><label class="studio-earn-confirm"><input type="checkbox" data-pref-format="video_ads" checked> Video advertising</label><label class="studio-earn-confirm"><input type="checkbox" data-pref-format="shorts_ads" checked> Shorts advertising</label><label class="studio-earn-confirm"><input type="checkbox" data-pref-format="channel_memberships"> Channel memberships (if available)</label><label class="studio-earn-confirm"><input type="checkbox" data-pref-format="sponsorships"> Sponsorship / brand opportunities</label><label>Additional monetization notes (optional)<textarea data-monetization-notes maxlength="1000" rows="4" placeholder="Add any relevant preferences or notes"></textarea></label></div></section>
<section class="studio-earn-info-panel" data-wizard-step="3" hidden><div class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>4. Payout Account Details</h2><p>Select Bank Account or Payoneer. Payout details are encrypted before storage.</p></div><span class="studio-earn-review-label" data-bank-status>Loading bank details…</span></div><form class="studio-bank-form" data-bank-form><label>Payout method<select name="payout_method" data-payout-method required><option value="">Select payout method</option><option value="bank">Bank Account</option><option value="payoneer">Payoneer Account</option></select></label><label>Account holder name<input name="account_holder_name" autocomplete="name" maxlength="120" required></label><div data-bank-fields hidden><label>Bank name<input name="bank_name" maxlength="120"></label><div class="studio-bank-grid"><label>Country<input name="country" maxlength="80" placeholder="Enter bank country"></label><label>Account currency<input name="currency" maxlength="12" placeholder="Enter currency"></label></div><label>Account number<input name="account_number" inputmode="numeric" maxlength="64" autocomplete="off"></label><label>IBAN<input name="iban" maxlength="64" autocomplete="off"></label><p class="studio-bank-hint">Enter an account number or IBAN. At least one is required.</p><div class="studio-bank-grid"><label>SWIFT / BIC (optional)<input name="swift_bic" maxlength="20"></label><label>Branch code (optional)<input name="branch_code" maxlength="32"></label></div><p class="studio-bank-hint">Never share a banking PIN, password or OTP.</p></div><div data-payoneer-fields hidden><label>Payoneer registered email<input name="payoneer_email" type="email" maxlength="254" autocomplete="email"></label><p class="studio-bank-hint">Enter the email registered with Payoneer. Never share your password or verification code.</p></div><p class="studio-bank-message" data-bank-message role="status"></p><button type="submit" data-bank-save hidden>Save</button></form></div></section>
<section class="studio-earn-info-panel" data-wizard-step="4" hidden><div class="studio-earn-section"><h2>5. Payment &amp; Tax Information</h2><p>Provide tax residency and payee information required for payment review. Do not enter passwords, PINs or one-time codes.</p><label>Legal payee name<input type="text" data-tax-payee maxlength="160" autocomplete="name" required></label><label>Tax residence country<input type="text" data-tax-country maxlength="80" autocomplete="country-name" required></label><label>Tax identification number (if applicable)<input type="text" data-tax-id maxlength="80" autocomplete="off"></label><label>Tax classification<select data-tax-class required><option value="">Select classification</option><option value="individual">Individual</option><option value="business">Registered business</option><option value="other">Other / not sure</option></select></label><label>Payment currency<select data-payment-currency required><option value="">Select currency</option><option value="PKR">PKR</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="GBP">GBP</option></select></label><label>Additional tax / payment notes (optional)<textarea data-tax-notes maxlength="1000" rows="3"></textarea></label></div></section>
<section class="studio-earn-info-panel" data-wizard-step="5" hidden><div class="studio-earn-section"><h2>6. Creator Agreement</h2><p>Before submitting, review and accept the current MeoTube agreements in Settings → Agreements. The server verifies the published agreement versions at submission.</p><ul><li>Terms of Service</li><li>Creator Agreement</li><li>Monetization Agreement</li></ul><label class="studio-earn-confirm"><input type="checkbox" data-agreement-confirm> I confirm that I have reviewed and accepted the current required MeoTube agreements, and that the information in this application is accurate.</label><p class="studio-bank-message" data-wizard-submit-message role="status"></p><div class="studio-earn-review-summary" data-wizard-review-summary></div><button type="button" class="studio-earn-apply-button" data-wizard-submit>Submit Application for Review</button></div></section>
<div class="studio-earn-wizard-actions"><button type="button" class="studio-earn-scan-button" data-wizard-back hidden>Back</button><button type="button" class="studio-earn-apply-button" data-wizard-next>Next</button><button type="button" class="studio-earn-scan-button" data-wizard-cancel>Cancel</button></div></section><section class="studio-earn-shopping" data-earn-panel="shopping" hidden><div class="studio-earn-shopping-empty"><span>◇</span><h2>Shopping is not available yet</h2><p>MeoTube Shopping setup and product integrations have not been connected. This section will become available when the feature is launched.</p></div></section>`;

  content.querySelectorAll("[data-earn-tab]").forEach(button => button.addEventListener("click", () => {
    const tab = button.dataset.earnTab;
    content.querySelectorAll("[data-earn-tab]").forEach(item => item.classList.toggle("active", item === button));
    content.querySelectorAll("[data-earn-panel]").forEach(panel => { panel.hidden = panel.dataset.earnPanel !== tab; });
    content.querySelector("[data-earn-wizard]").hidden = true;
  }));

  const bankForm = content.querySelector("[data-bank-form]");
  const bankStatus = content.querySelector("[data-bank-status]");
  const bankMessage = content.querySelector("[data-bank-message]");
  const payoutMethod = content.querySelector("[data-payout-method]");
  const bankFields = content.querySelector("[data-bank-fields]");
  const payoneerFields = content.querySelector("[data-payoneer-fields]");
  const updatePayoutFields = () => {
    const method = payoutMethod?.value || "";
    if (bankFields) bankFields.hidden = method !== "bank";
    if (payoneerFields) payoneerFields.hidden = method !== "payoneer";
    ["bank_name","country","currency"].forEach(key => { if (bankForm.elements[key]) bankForm.elements[key].required = method === "bank"; });
    if (bankForm.elements.payoneer_email) bankForm.elements.payoneer_email.required = method === "payoneer";
  };
  payoutMethod?.addEventListener("change", updatePayoutFields);
  const setBankForm = (account) => {
    if (!bankForm) return;
    ["account_holder_name","bank_name","country","currency","account_number","iban","swift_bic","branch_code","payoneer_email","payout_method"].forEach(key => {
      if (bankForm.elements[key]) bankForm.elements[key].value = account?.[key] || "";
    });
    updatePayoutFields();
  };
  const loadBankAccount = async () => {
    if (!supabase || !channelId) { bankStatus.textContent = "Unavailable"; return; }
    bankStatus.textContent = "Loading…";
    const { data, error } = await supabase.rpc("get_my_channel_payout_account", { p_channel_id: channelId });
    if (error) {
      bankStatus.textContent = "Could not load";
      bankMessage.textContent = error.message || "Bank details could not be loaded.";
      return;
    }
    if (data?.configured && data.account) {
      setBankForm(null);
      bankStatus.textContent = "Existing payout details found";
      bankMessage.textContent = "For this application, select a payout method and re-enter its complete details.";
    } else {
      setBankForm(null);
      bankStatus.textContent = "Not added";
      bankMessage.textContent = "Select Bank Account or Payoneer Account and enter the details for this application.";
    }
  };
  const saveBankAccount = async () => {
    if (!supabase || !channelId || !currentSession?.user?.id || !bankForm.reportValidity()) return false;
    const save = bankForm.querySelector("[data-bank-save]");
    if (save) { save.disabled = true; save.textContent = "Saving securely…"; }
    bankMessage.textContent = "Encrypting and saving bank details…";
    const method = payoutMethod?.value || "";
    const account = Object.fromEntries(["account_holder_name","bank_name","country","currency","account_number","iban","swift_bic","branch_code","payoneer_email"].map(key => [key, bankForm.elements[key]?.value?.trim() || ""]));
    account.payout_method = method;
    if (!account.account_holder_name || !["bank","payoneer"].includes(method)) { bankMessage.textContent = "Select a payout method and enter the account holder name."; return false; }
    if (method === "bank" && (!account.bank_name || !account.country || !account.currency || (!account.account_number && !account.iban))) { bankMessage.textContent = "Complete bank name, country, currency and account number or IBAN."; return false; }
    if (method === "payoneer" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.payoneer_email)) { bankMessage.textContent = "Enter a valid Payoneer registered email."; bankForm.elements.payoneer_email.focus(); return false; }
    const { data, error } = await supabase.rpc("save_my_channel_payout_account", { p_channel_id: channelId, p_account: account });
    if (save) { save.disabled = false; save.textContent = "Save channel bank account"; }
    if (error || !data?.success) {
      bankStatus.textContent = "Not saved";
      bankMessage.textContent = error?.message || "Bank details could not be saved.";
      return false;
    }
    bankStatus.textContent = "Account saved";
    bankMessage.textContent = method === "payoneer" ? "Payoneer account details saved securely. Automatic payouts are not enabled yet." : "This channel’s bank account has been saved securely.";
    return true;
  };
  bankForm?.addEventListener("submit", async event => { event.preventDefault(); await saveBankAccount(); });
  const channelInfo = {
    name: channel?.channel_name || "—",
    handle: channel?.handle ? "@" + channel.handle : "—",
    id: channelId || "—",
    url: channel?.handle ? buildRouteUrl({ channel: channel.handle }) : "",
    country: channel?.country || channel?.country_name || "—",
  };
  content.querySelector("[data-channel-info-name]").textContent = channelInfo.name;
  content.querySelector("[data-channel-info-handle]").textContent = channelInfo.handle;
  content.querySelector("[data-channel-info-id]").textContent = channelInfo.id;
  const channelUrl = content.querySelector("[data-channel-info-url]");
  if (channelUrl) { channelUrl.textContent = channelInfo.url || "—"; if (channelInfo.url) channelUrl.href = new URL(channelInfo.url, window.location.origin).href; else channelUrl.removeAttribute("href"); }
  const channelCountryInput = content.querySelector("[data-channel-info-country]");
  if (channelCountryInput) channelCountryInput.value = channelInfo.country === "—" ? "" : channelInfo.country;
  const loadUserInfo = async () => {
    const user = currentSession?.user;
    if (!user) return;
    const { data } = await supabase.from("profiles").select("username,display_name,mobile_number").eq("id", user.id).maybeSingle();
    const fullNameInput = content.querySelector("[data-creator-full-name]");
    const usernameInput = content.querySelector("[data-creator-username]");
    const emailInput = content.querySelector("[data-creator-email]");
    if (fullNameInput && !latestProgress?.is_demonetized) fullNameInput.value = data?.display_name || user.user_metadata?.full_name || "";
    if (usernameInput && !latestProgress?.is_demonetized) usernameInput.value = data?.username || "";
    if (emailInput && !latestProgress?.is_demonetized) emailInput.value = user.email || "";
    const mobileInput = content.querySelector("[data-user-info-mobile]");
    if (mobileInput && !latestProgress?.is_demonetized) mobileInput.value = data?.mobile_number || "";
    const countryInput = content.querySelector("[data-user-info-country]");
    const addressInput = content.querySelector("[data-user-info-address]");
    if (countryInput && !latestProgress?.is_demonetized) countryInput.value = data?.country || "";
    if (addressInput && !latestProgress?.is_demonetized) addressInput.value = data?.full_address || "";
  };
  loadBankAccount();
  loadUserInfo();
  let wizardStep=0;
  const wizard=content.querySelector("[data-earn-wizard]");
  const wizardSteps=[...content.querySelectorAll("[data-wizard-step]")];
  const wizardNext=content.querySelector("[data-wizard-next]");
  const wizardBack=content.querySelector("[data-wizard-back]");
  const showWizardStep=step=>{wizardStep=step;wizardSteps.forEach((panel,index)=>panel.hidden=index!==step);content.querySelector("[data-wizard-count]").textContent="Page "+(step+1)+" of 6";content.querySelectorAll("[data-wizard-indicator]").forEach((item,index)=>item.classList.toggle("active",index===step));wizardBack.hidden=step===0;wizardNext.hidden=step===5;wizardNext.textContent=step===4?"Review Application":"Next";};
  const openWizard=()=>{
    if(Boolean(latestProgress?.is_demonetized)){
      for(const selector of [
        "[data-creator-full-name]","[data-creator-username]","[data-creator-email]","[data-user-info-mobile]","[data-user-info-country]","[data-user-info-address]",
        "[data-channel-info-country]","[data-tax-payee]","[data-tax-country]","[data-tax-id]",
        "[data-tax-class]","[data-payment-currency]","[data-tax-notes]","[data-monetization-notes]"
      ]){
        const field=content.querySelector(selector);
        if(field)field.value="";
      }
      content.querySelectorAll("[data-pref-format]").forEach(field=>{field.checked=false;});
      const agreement=content.querySelector("[data-agreement-confirm]");
      if(agreement)agreement.checked=false;
      if(bankForm){bankForm.reset();setBankForm(null);}
      if(bankStatus)bankStatus.textContent="Re-enter required";
      if(bankMessage)bankMessage.textContent="For a new application after demonetization, enter and save the complete payout account details again.";
    }
    wizard.hidden=false;
    content.querySelectorAll("[data-earn-panel]").forEach(panel=>panel.hidden=true);
    showWizardStep(0);
    wizard.scrollIntoView({behavior:"smooth",block:"start"});
  };
  content.querySelector("[data-wizard-cancel]")?.addEventListener("click",()=>{wizard.hidden=true;content.querySelectorAll("[data-earn-panel]").forEach(panel=>panel.hidden=panel.dataset.earnPanel!=="overview");});
  wizardBack?.addEventListener("click",()=>showWizardStep(Math.max(0,wizardStep-1)));
  const buildApplicationReview=()=>{
    const val=selector=>content.querySelector(selector)?.value?.trim()||"—";
    const prefs=[...content.querySelectorAll("[data-pref-format]:checked")].map(x=>x.dataset.prefFormat).join(", ")||"None selected";
    const rows=[["Creator",val("[data-creator-full-name]")],["Mobile",val("[data-user-info-mobile]")],["Country",val("[data-user-info-country]")],["Address",val("[data-user-info-address]")],["Channel",channelInfo.name],["Channel handle",channelInfo.handle],["Channel country",val("[data-channel-info-country]")],["Monetization preferences",prefs],["Payout method",val("[data-payout-method]")==="payoneer"?"Payoneer Account":"Bank Account"],["Payout details","Saved securely"],["Legal payee",val("[data-tax-payee]")],["Tax residence",val("[data-tax-country]")],["Tax classification",val("[data-tax-class]")],["Payment currency",val("[data-payment-currency]")]];
    content.querySelector("[data-wizard-review-summary]").innerHTML=rows.map(([k,v])=>"<div><strong>"+safe(k)+"</strong><span>"+safe(v)+"</span></div>").join("");
  };
  wizardNext?.addEventListener("click",async()=>{
    if(wizardStep===0){
      const required=["[data-creator-full-name]","[data-user-info-mobile]","[data-user-info-country]","[data-user-info-address]"];
      for(const selector of required){const field=content.querySelector(selector);if(!field.reportValidity())return;}
      showWizardStep(1);return;
    }
    if(wizardStep===1){
      const field=content.querySelector("[data-channel-info-country]");if(!field.reportValidity())return;
      channelInfo.country=field.value.trim();showWizardStep(2);return;
    }
    if(wizardStep===2){
      if(!content.querySelector("[data-pref-format]:checked")){alert("Select at least one monetization preference.");return;}
      showWizardStep(3);return;
    }
    if(wizardStep===3){
      wizardNext.disabled=true;const label=wizardNext.textContent;wizardNext.textContent="Saving securely…";
      const saved=await saveBankAccount();wizardNext.disabled=false;wizardNext.textContent=label;
      if(saved)showWizardStep(4);return;
    }
    if(wizardStep===4){
      for(const selector of ["[data-tax-payee]","[data-tax-country]","[data-tax-class]","[data-payment-currency]"]){const field=content.querySelector(selector);if(!field.reportValidity())return;}
      buildApplicationReview();showWizardStep(5);
    }
  });
  let latestProgress = null;
  const applyButton = content.querySelector("[data-earn-apply]");
  const applyNote = content.querySelector("[data-earn-apply-note]");
  applyButton?.addEventListener("click", () => { if (!supabase || !channelId || !latestProgress?.can_apply || applyButton.disabled) return; openWizard(); });
  content.querySelector("[data-wizard-submit]")?.addEventListener("click", async () => {
    const submitButton=content.querySelector("[data-wizard-submit]");
    const submitMessage=content.querySelector("[data-wizard-submit-message]");
    const mobile=content.querySelector("[data-user-info-mobile]").value.trim();
    const country=content.querySelector("[data-user-info-country]").value.trim();
    const address=content.querySelector("[data-user-info-address]").value.trim();
    const fullName=content.querySelector("[data-creator-full-name]").value.trim();
    if(!content.querySelector("[data-agreement-confirm]").checked){submitMessage.textContent="Confirm that you have reviewed the required agreements.";return;}
    if(!fullName||!mobile||!country||!address){submitMessage.textContent="Complete all required creator information.";showWizardStep(0);return;}
    const agreementStatus = await supabase.rpc("get_my_platform_agreement_status",{p_channel_id:channelId});
    if (agreementStatus.error) { submitMessage.textContent="Agreement status could not be checked: "+agreementStatus.error.message; return; }
    const requiredAgreements = ["terms_of_service","creator_agreement","monetization_agreement"];
    const acceptedTypes = new Set((agreementStatus.data||[]).filter(item=>item.accepted).map(item=>item.agreement_type));
    const missingAgreements = requiredAgreements.filter(type=>!acceptedTypes.has(type));
    if (missingAgreements.length) {
      openStudioSettings(channelId);
      setTimeout(()=>document.querySelector('[data-settings-category="agreements"]')?.click(),0);
      submitMessage.textContent="Please review and accept the current MeoTube Terms, Creator Agreement and Monetization Agreement in Settings → Agreements.";
      return;
    }
    if (!window.confirm("Submit your MeoTube monetization application for administrator review?")) return;
    submitButton.disabled = true;
    submitButton.textContent = "Submitting…";
    submitMessage.textContent = "Your application is being submitted for review.";
    const { data: result, error } = await supabase.rpc("submit_channel_monetization_application", {
      p_channel_id: channelId,
      p_application: {
        application_source: "creator_studio_earn",
        creator_confirmation: true,
        submitted_at: new Date().toISOString(),
        reused_content_screening_status: latestProgress.reused_content_status || "not_checked",
        user_information: { full_name: fullName, username: content.querySelector("[data-creator-username]").value, email: content.querySelector("[data-creator-email]").value, user_id: currentSession.user.id, mobile_number: mobile, country, full_address: address },
        channel_information: { channel_name: channelInfo.name, handle: channelInfo.handle, channel_id: channelInfo.id, channel_url: channelInfo.url, country: channelInfo.country },
        monetization_preferences: { formats: [...content.querySelectorAll("[data-pref-format]:checked")].map(item=>item.dataset.prefFormat), notes: content.querySelector("[data-monetization-notes]").value.trim() },
        payment_tax_information: { legal_payee_name: content.querySelector("[data-tax-payee]").value.trim(), tax_residence_country: content.querySelector("[data-tax-country]").value.trim(), tax_identification_number: content.querySelector("[data-tax-id]").value.trim(), tax_classification: content.querySelector("[data-tax-class]").value, payment_currency: content.querySelector("[data-payment-currency]").value, notes: content.querySelector("[data-tax-notes]").value.trim() },
        creator_agreement_confirmation: true
      }
    });
    if (error || !result?.success) {
      submitButton.disabled = false;
      submitButton.textContent = "Submit Application";
      submitMessage.textContent = error?.message || "The application could not be submitted. Please try again later.";
      return;
    }
    submitButton.disabled = true;
    submitButton.textContent = "Application submitted";
    submitMessage.textContent = "Your application is pending administrator review. Your mobile number is securely included with this application.";
    applyButton.disabled = true;
    applyButton.textContent = "Application submitted";
    applyNote.textContent = "Your application is pending administrator review.";
    await loadProgress();
  });

  const loadProgress = async () => {
    const status = content.querySelector("[data-earn-status]");
    const host = content.querySelector("[data-earn-requirements]");
    if (!supabase || !channelId) {
      status.textContent = "Unavailable";
      host.innerHTML = '<div class="studio-earn-policy-card"><p>Sign in and select your channel to load monetization progress.</p></div>';
      return;
    }
    const { data, error } = await supabase.rpc("get_my_channel_monetization_progress", { p_channel_id: channelId });
    if (error || !data || !Array.isArray(data.requirement_details)) {
      status.textContent = "Data unavailable";
      host.innerHTML = '<div class="studio-earn-policy-card"><p>' + safe(error?.message || "Verified monetization progress could not be loaded.") + '</p></div>';
      content.querySelector("[data-earn-completion]").textContent = "Progress unavailable";
      return;
    }

    latestProgress = data;
    const completed = data.requirement_details.filter(item => item.completed).length;
    status.textContent = data.eligibility_complete
      ? (data.shorts_fast_track ? "Eligible · Shorts fast-track" : "Eligible to apply")
      : completed + " of 8 requirements met";
    const fastTrackNote = content.querySelector("[data-earn-fast-track]");
    if (fastTrackNote) fastTrackNote.hidden = !data.shorts_fast_track;
    content.querySelector("[data-earn-completion]").textContent = completed + " / 8 completed";
    if (applyButton && applyNote) {
      const activeStrike = Boolean(data.has_active_guideline_strike);
      const reuseBlocked = Boolean(data.reused_content_blocked);
      const alreadySubmitted = Boolean(data.application_already_submitted);
      const applicationStatus = String(data.application_status || "none").toLowerCase();
      applyButton.disabled = !Boolean(data.can_apply);
      if (alreadySubmitted && applicationStatus === "approved") {
        applyButton.textContent = "Monetization approved";
        applyNote.textContent = "Your monetization application has been approved for this channel.";
      } else if (alreadySubmitted && applicationStatus === "pending_review") {
        applyButton.textContent = "Application pending review";
        applyNote.textContent = "Your application has been submitted and is waiting for administrator review.";
      } else if (alreadySubmitted) {
        applyButton.textContent = "Application already submitted";
        applyNote.textContent = "An application is already on record. Contact support if its status looks incorrect.";
      } else if (activeStrike) {
        applyButton.textContent = "Application unavailable";
        const expiry = data.strike_expires_at ? new Date(data.strike_expires_at).toLocaleString() : "";
        applyNote.textContent = expiry
          ? "An active Community Guidelines strike blocks applications until " + expiry + "."
          : "An active Community Guidelines strike blocks applications until it is revoked or expires.";
      } else if (reuseBlocked) {
        applyButton.textContent = "Review required";
        applyNote.textContent = "A suspected or confirmed reused-content match must be reviewed before applying.";
      } else if (!data.eligibility_complete) {
        applyButton.textContent = "Complete requirements first";
        applyNote.textContent = "Finish the remaining monetization requirements to enable the application.";
      } else if (data.can_apply) {
        applyButton.textContent = data.is_demonetized ? "Reapply for monetization" : "Apply for monetization";
        applyNote.textContent = data.is_demonetized
          ? "Your channel is still demonetized. Complete all six application pages again and submit a new application. Monetization can only be restored after administrator approval."
          : (data.reused_content_status === "not_checked" || data.reused_content_status === "unable_to_check"
            ? "External matching is not fully available yet. Your application will still undergo administrator review."
            : "Your channel meets the current requirements and can submit an application for review.");
      }
    }
    content.querySelector('[data-earn-metric="subscribers"]').textContent = Number(data.subscribers || 0).toLocaleString();
    content.querySelector('[data-earn-metric="watch"]').textContent = Number(data.watch_hours_90_days || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
    content.querySelector('[data-earn-metric="shorts"]').textContent = Number(data.shorts_views_30_days || 0).toLocaleString();
    content.querySelector('[data-earn-metric="original"]').textContent = Number(data.original_public_videos || 0).toLocaleString();

    const colorClasses = ["earn-mint","earn-blue","earn-orange","earn-pink","earn-yellow","earn-violet","earn-blue","earn-orange"];
    host.innerHTML = data.requirement_details.map((item, index) => {
      const percent = Math.max(0, Math.min(100, Number(item.percent) || 0));
      const current = Number(item.current || 0);
      const target = Number(item.target || 0);
      const displayNumber = value => Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
      const valueText = item.unit === "clear"
        ? (item.completed ? "Verified" : "Action required")
        : displayNumber(current) + " / " + displayNumber(target) + " " + safe(item.unit || "");
      const state = item.completed ? "Target reached" : (item.unit === "clear" ? "Action required" : (percent > 0 ? "In progress" : "Not started"));
      const fill = "linear-gradient(90deg,#ef5350 0%,#ff9d38 38%,#f5d442 70%,#32c982 100%)";
      return '<article class="studio-earn-policy-card ' + colorClasses[index % colorClasses.length] + '">' +
        '<div class="studio-earn-policy-top"><span class="studio-earn-policy-number">' + String(index + 1).padStart(2, "0") + '</span><div class="studio-earn-policy-copy"><h3>' + safe(item.title || "Requirement") + '</h3><p>' + safe(item.detail || "") + '</p></div><span class="studio-earn-policy-state">' + state + '</span></div>' +
        '<div class="studio-earn-progress" role="progressbar" aria-label="' + safe(item.title || "Requirement") + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + percent + '"><span style="width:' + percent + '%;background:' + fill + '"></span></div>' +
        '<div class="studio-earn-progress-meta"><small>' + valueText + '</small><strong>' + percent + '%</strong></div>' +
      '</article>';
    }).join("");
  };
  loadProgress();
}
function renderChannelContentPage() {
  if (!activeChannelData || !currentSession?.user?.id ||
      !(activeChannelData.isChannelOwner === true || activeChannelData.channel?.user_id === currentSession.user.id)) {
    alert("Only the channel owner can manage channel content.");
    return;
  }
  renderChannelCustomization("profile");
  saveRoute({ channel: activeChannelData.channel.handle, studio: "content", tab: null, page: null });
  const ch = activeChannelData.channel;
  const videos = activeChannelData.videos || [];
  const main = grid.querySelector(".studio-main");
  if (!main) return;
  grid.querySelectorAll("[data-studio-nav]").forEach(item => {
    const active = item.dataset.studioNav === "content";
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  const tabs = [
    ["videos","Videos"],["shorts","Shorts"],["live","Live"],["posts","Posts"],
    ["playlists","Playlists"],["podcasts","Podcasts"],["courses","Courses"],["promotions","Promotions"]
  ];
  const duration = value => {
    const seconds = Math.max(0, Number(value || 0));
    if (!seconds) return "—";
    const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), sec = Math.floor(seconds % 60);
    return h ? h + ":" + String(m).padStart(2,"0") + ":" + String(sec).padStart(2,"0")
      : m + ":" + String(sec).padStart(2,"0");
  };
  const dateLabel = value => value ? new Date(value).toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"}) : "—";
  main.innerHTML =
    '<div class="studio-heading studio-content-heading"><div><h1>Channel content</h1><p>Manage your videos, Shorts, live streams, posts and playlists.</p></div></div>' +
    '<nav class="studio-content-tabs" aria-label="Channel content categories">' +
    tabs.map(([key,label],i)=>'<button type="button" data-content-tab="'+key+'" class="'+(i===0?'active':'')+'">'+label+'</button>').join("") +
    '</nav>' +
    '<div class="studio-content-toolbar"><button type="button" data-content-filter-toggle><span>☷</span> Filter</button><input type="search" data-content-filter placeholder="Filter videos" aria-label="Filter videos" hidden><span class="studio-content-count" data-content-count></span></div><section class="creator-promotion-host" data-creator-promotion-host hidden></section>' +
    '<div class="studio-content-table-wrap"><table class="studio-content-table"><thead><tr><th class="studio-content-check"><input type="checkbox" data-content-select-all aria-label="Select all videos"></th><th>Video</th><th>Restrictions</th><th>Visibility</th><th>Date ↓</th><th>Views</th></tr></thead><tbody data-content-rows></tbody></table></div>' +
    '<div class="studio-content-pagination"><label>Rows per page: <select data-content-page-size><option value="30" selected>30</option><option value="50">50</option><option value="100">100</option></select></label><span data-content-page-range>0–0 of 0</span><div class="studio-content-page-buttons"><button type="button" data-page-first aria-label="First page" title="First page">|‹</button><button type="button" data-page-prev aria-label="Previous page" title="Previous page">‹</button><button type="button" data-page-next aria-label="Next page" title="Next page">›</button><button type="button" data-page-last aria-label="Last page" title="Last page">›|</button></div></div>';
  const rowsHost = main.querySelector("[data-content-rows]");
  const search = main.querySelector("[data-content-filter]");
  const count = main.querySelector("[data-content-count]");
  const pageSizeSelect = main.querySelector("[data-content-page-size]");
  const pageRange = main.querySelector("[data-content-page-range]");
  let activeTab = "videos";
  let currentPage = 1;
  let pageSize = 30;
  const rowsForTab = () => {
    if (activeTab === "shorts") return videos.filter(v => v.is_short);
    if (activeTab === "live") return videos.filter(v => v.is_live);
    if (activeTab === "videos") return videos.filter(v => !v.is_short && !v.is_live);
    if (activeTab === "posts") return activeChannelData.posts || [];
    if (activeTab === "playlists") return activeChannelData.playlists || [];
    return [];
  };
  const renderRows = () => {
    const promotionHost = main.querySelector("[data-creator-promotion-host]");
    const contentToolbar = main.querySelector(".studio-content-toolbar");
    const contentTable = main.querySelector(".studio-content-table-wrap");
    const contentPagination = main.querySelector(".studio-content-pagination");
    if (activeTab === "promotions") {
      if (contentToolbar) contentToolbar.hidden = true;
      if (contentTable) contentTable.hidden = true;
      if (contentPagination) contentPagination.hidden = true;
      if (promotionHost) {
        promotionHost.hidden = false;
        renderCreatorPromotions(promotionHost, ch, videos, supabase);
      }
      return;
    }
    if (contentToolbar) contentToolbar.hidden = false;
    if (contentTable) contentTable.hidden = false;
    if (contentPagination) contentPagination.hidden = false;
    if (promotionHost) promotionHost.hidden = true;
    const term = (search.value || "").trim().toLowerCase();
    const rows = rowsForTab().filter(item => activeTab === "posts" || activeTab === "playlists"
      ? (item.title || item.content || "").toLowerCase().includes(term)
      : (!term || [item.title,item.description].some(value => (value || "").toLowerCase().includes(term))));
    count.textContent = rows.length.toLocaleString() + (activeTab === "posts" ? " posts" : activeTab === "playlists" ? " playlists" : " videos");
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    currentPage = Math.min(currentPage, totalPages);
    const startIndex = rows.length ? (currentPage - 1) * pageSize : 0;
    const endIndex = Math.min(startIndex + pageSize, rows.length);
    const pageRows = rows.slice(startIndex, endIndex);
    pageRange.textContent = rows.length ? (startIndex + 1) + "–" + endIndex + " of about " + rows.length.toLocaleString() : "0–0 of 0";
    main.querySelector("[data-page-first]").disabled = currentPage <= 1 || !rows.length;
    main.querySelector("[data-page-prev]").disabled = currentPage <= 1 || !rows.length;
    main.querySelector("[data-page-next]").disabled = currentPage >= totalPages || !rows.length;
    main.querySelector("[data-page-last]").disabled = currentPage >= totalPages || !rows.length;
    if (activeTab === "posts") {
      rowsHost.innerHTML = pageRows.length ? pageRows.map(p=>'<tr><td></td><td><div class="studio-content-title"><strong>'+safe(p.content||"Community post")+'</strong><small>'+safe(dateLabel(p.created_at))+'</small></div></td><td>—</td><td>—</td><td>'+safe(dateLabel(p.created_at))+'</td><td>—</td></tr>').join("") : '<tr><td colspan="6" class="studio-content-empty">No posts have been published yet.</td></tr>';
      return;
    }
    if (activeTab === "playlists") {
      rowsHost.innerHTML = pageRows.length ? pageRows.map(p=>'<tr><td></td><td><div class="studio-content-title"><strong>'+safe(p.title||"Untitled playlist")+'</strong><small>'+safe(p.description||"")+'</small></div></td><td>—</td><td>'+(p.is_public?"Public":"Private")+'</td><td>'+safe(dateLabel(p.created_at))+'</td><td>—</td></tr>').join("") : '<tr><td colspan="6" class="studio-content-empty">No playlists are available yet.</td></tr>';
      return;
    }
    rowsHost.innerHTML = pageRows.length ? pageRows.map(v=>{
      const visibility = (v.visibility || "private").toLowerCase();
      const isScheduled = v.scheduled_at && new Date(v.scheduled_at) > new Date();
      const visibilityLabel = isScheduled ? "Scheduled" : visibility.charAt(0).toUpperCase()+visibility.slice(1);
      const statusLabel = visibility === "draft" ? "Draft" : isScheduled ? "Scheduled · awaiting review" : v.status === "approved" ? "Published" : (v.status || "Not published");
      const thumbnail = v.thumbnail_url ? '<img src="'+safe(v.thumbnail_url)+'" alt="" loading="lazy">' : '<span class="studio-content-thumb-fallback">▶</span>';
      return '<tr><td class="studio-content-check"><input type="checkbox" data-content-select="'+safe(v.id)+'" aria-label="Select '+safe(v.title||"video")+'"></td>' +
        '<td><div class="studio-content-video"><a class="studio-content-thumb" href="'+safe(watchUrl(v.id))+'">'+thumbnail+'<b>'+safe(duration(v.duration_seconds))+'</b></a>' +
        '<div class="studio-content-title"><strong>'+safe(v.title||"Untitled video")+'</strong><small>'+(v.description?safe(v.description.slice(0,115)):'<span class="studio-content-add-description">Add description</span>')+'</small></div></div></td>' +
        '<td>—</td><td><span class="studio-content-visibility">'+(visibility==="public"?"◉":visibility==="private"?"🔒":"◷")+' '+safe(visibilityLabel)+'</span></td>' +
        '<td><strong>'+safe(dateLabel(v.created_at))+'</strong><small class="studio-content-date-status">'+safe(statusLabel)+'</small></td>' +
        '<td>'+Number(v.views_count||0).toLocaleString()+'</td></tr>';
    }).join("") : '<tr><td colspan="6" class="studio-content-empty">No '+safe(activeTab)+' are available yet.</td></tr>';
    main.querySelector("[data-content-select-all]").checked = false;
  };
  main.querySelectorAll("[data-content-tab]").forEach(button=>button.addEventListener("click",()=>{
    activeTab=button.dataset.contentTab;
    currentPage=1;
    main.querySelectorAll("[data-content-tab]").forEach(tab=>tab.classList.toggle("active",tab===button));
    search.placeholder="Filter "+activeTab;
    renderRows();
  }));
  main.querySelector("[data-content-filter-toggle]")?.addEventListener("click",()=>{
    search.hidden=!search.hidden;
    if(!search.hidden)search.focus();
    else {search.value="";renderRows();}
  });
  search.addEventListener("input",()=>{currentPage=1;renderRows();});
  pageSizeSelect.addEventListener("change",()=>{pageSize=Math.max(1,Number(pageSizeSelect.value)||30);currentPage=1;renderRows();});
  main.querySelector("[data-page-first]")?.addEventListener("click",()=>{currentPage=1;renderRows();});
  main.querySelector("[data-page-prev]")?.addEventListener("click",()=>{currentPage=Math.max(1,currentPage-1);renderRows();});
  main.querySelector("[data-page-next]")?.addEventListener("click",()=>{currentPage+=1;renderRows();});
  main.querySelector("[data-page-last]")?.addEventListener("click",()=>{const term=(search.value||"").trim().toLowerCase();const total=rowsForTab().filter(item=>activeTab==="posts"||activeTab==="playlists"?(item.title||item.content||"").toLowerCase().includes(term):(!term||[item.title,item.description].some(value=>(value||"").toLowerCase().includes(term)))).length;currentPage=Math.max(1,Math.ceil(total/pageSize));renderRows();});
  main.querySelector("[data-content-select-all]")?.addEventListener("change",event=>{
    main.querySelectorAll("[data-content-select]").forEach(box=>box.checked=event.target.checked);
  });
  main.querySelector("[data-content-more]")?.addEventListener("click",()=>alert("Additional content categories will appear here when supported."));

  renderRows();
}


function renderHomeLayoutEditorCard(section,index,layout,ch,videos,playlists) {
  const title=channelHomeSectionTitle(section,playlists);
  const count=section.type==="shorts"?videos.filter(v=>v.is_short).length:section.type==="live_now"?videos.filter(v=>v.live_status==="live").length:section.type==="past_live"||section.type==="live"?videos.filter(v=>v.live_status==="ended").length:section.type==="upcoming_live"?videos.filter(v=>v.live_status==="scheduled").length:section.type==="videos"||section.type==="for_you"||section.type==="popular"?videos.filter(v=>!v.is_short&&!v.is_live).length:section.type==="posts"?(activeChannelData?.posts||[]).length:section.type==="created_playlists"?playlists.length:section.type==="subscriptions"?(activeChannelData?.subscribedChannels||[]).length:section.type==="featured_channels"?(activeChannelData?.featuredChannels||[]).length:section.type==="collaborations"?(activeChannelData?.collaborations||[]).length:section.type==="top_community_clips"?(activeChannelData?.communityClips||[]).filter(x=>x.status==="approved").length:null;
  const candidates=videos.filter(v=>!v.is_short&&!v.is_live&&v.visibility==="public"&&v.status==="approved"), selected=videos.find(v=>v.id===section.video_id);
  let preview=count!==null?'<div class="studio-home-count-preview">'+count+' items available</div>':'<p class="studio-home-description">This section uses channel data and viewer permissions.</p>';
  if(["trailer","featured","spotlight"].includes(section.type)){preview=selected?'<div class="studio-home-item-preview"><img src="'+safe(selected.thumbnail_url||"")+'" alt=""><span><strong>'+safe(selected.title||"Untitled video")+'</strong><small>Selected video</small></span></div>':'<p class="studio-home-description">No video selected.</p>';}
  if(section.type==="collaborations")preview+='<p class="studio-home-description">Invitations: '+(activeChannelData?.collaborationIncoming||[]).length+' received · '+(activeChannelData?.collaborationOutgoing||[]).length+' sent</p>';
  if(section.type==="top_community_clips")preview+='<p class="studio-home-description">'+(activeChannelData?.communityClips||[]).filter(x=>x.status==="pending").length+' clips waiting for review.</p>';
  let chooser="";
  if(["trailer","featured","spotlight"].includes(section.type))chooser="";
  if(section.type==="playlist")chooser='<label>Playlist<select data-home-playlist="'+index+'"><option value="">Choose playlist</option>'+playlists.map(p=>'<option value="'+safe(p.id)+'" '+(section.playlist_id===p.id?"selected":"")+'>'+safe(p.title||"Playlist")+'</option>').join("")+'</select></label>';
  if(section.type==="multiple_playlists")chooser='<label>Choose playlists (select multiple)<select multiple size="4" data-home-playlists="'+index+'">'+playlists.map(p=>'<option value="'+safe(p.id)+'" '+((section.playlist_ids||[]).includes(p.id)?"selected":"")+'>'+safe(p.title||"Playlist")+'</option>').join("")+'</select></label>';
  if(section.type==="featured_channels")chooser='<label>Featured channels (select multiple)<select multiple size="4" data-home-featured="'+index+'">'+(activeChannelData?.availableChannels||[]).map(c=>'<option value="'+safe(c.id)+'" '+((section.featured_channel_ids||activeChannelData?.featuredChannelIds||[]).includes(c.id)?"selected":"")+'>'+safe(c.channel_name||c.handle)+'</option>').join("")+'</select></label>';
  if(section.type==="collaborations"){
    const completed=(activeChannelData?.collaborations||[]).filter(x=>x.channel);
    chooser=completed.length
      ? '<div class="studio-home-description">Completed collaborations: '+completed.map(x=>'<span>'+safe(x.channel.channel_name||x.channel.handle||"Channel")+'</span>').join(" · ")+'</div>'
      : '<p class="studio-home-description">No completed collaborations yet. Accepted collaborations will appear here.</p>';
  }
  if(section.type==="top_community_clips"){
    const pending=(activeChannelData?.communityClips||[]).filter(x=>x.status==="pending");
    if(pending.length)chooser+='<div class="studio-home-description">Pending review:'+pending.map(x=>'<div>'+safe(x.video?.title||"Community Short")+' <button type="button" data-community-review="'+safe(x.id)+'" data-community-status="approved">Approve</button> <button type="button" data-community-review="'+safe(x.id)+'" data-community-status="rejected">Reject</button></div>').join("")+'</div>';
  }
  const videoMenu=["trailer","featured","spotlight"].includes(section.type)?'<button type="button" data-home-change-video="'+index+'">Change video</button><button type="button" data-home-clear-video="'+index+'">Remove video</button>':"";
  return '<article class="studio-home-section-card" draggable="true" data-home-section="'+index+'"><div class="studio-home-section-order"><span title="Drag to reorder">⠿</span><button type="button" data-home-up="'+index+'" '+(index===0?"disabled":"")+'>&uarr;</button><button type="button" data-home-down="'+index+'" '+(index===layout.length-1?"disabled":"")+'>&darr;</button></div><div class="studio-home-section-main"><div class="studio-home-section-heading"><h3>'+safe(title)+(count!==null?' ('+count+')':"")+'</h3><label><input type="checkbox" data-home-enabled="'+index+'" '+(section.enabled!==false?"checked":"")+'> Show</label></div>'+preview+chooser+'</div><div class="studio-home-section-actions"><button type="button" class="studio-home-more" data-home-more="'+index+'" aria-label="Section options" aria-expanded="false" title="More options">⋮</button><div class="studio-home-section-menu" data-home-menu="'+index+'" hidden>'+videoMenu+(["trailer","featured","spotlight"].includes(section.type)?"":'<button type="button" data-home-remove="'+index+'">Remove section</button>')+'</div></div></article>';
}

async function openHomeVideoPicker(sectionIndex) {
  const state=channelCustomizationState, section=state?.homeLayout?.[sectionIndex];
  if(!section||!["trailer","featured","spotlight"].includes(section.type))return;
  let dialog=$("#home-video-picker");
  if(!dialog){
    dialog=document.createElement("dialog");dialog.id="home-video-picker";dialog.className="home-video-picker";
    dialog.innerHTML='<div class="home-video-picker-head"><h2>Choose specific video</h2><button type="button" data-picker-close aria-label="Close">×</button></div><div class="home-video-picker-searches"><label>⌕ <input type="search" data-picker-own placeholder="Search your videos"></label><label>⌕ <input type="search" data-picker-other placeholder="Search videos from other channels"></label></div><div class="home-video-picker-results" data-picker-results></div>';
    document.body.appendChild(dialog);
    dialog.querySelector("[data-picker-close]").onclick=()=>dialog.close();
    dialog.addEventListener("click",e=>{if(e.target===dialog)dialog.close();});
  }
  dialog.dataset.sectionIndex=String(sectionIndex);
  const ownInput=dialog.querySelector("[data-picker-own]"), otherInput=dialog.querySelector("[data-picker-other]"), host=dialog.querySelector("[data-picker-results]");
  ownInput.value="";otherInput.value="";
  const own=(activeChannelData?.videos||[]).filter(v=>!v.is_short&&!v.is_live&&v.visibility==="public"&&v.status==="approved");
  let other=[];
  const render=()=>{
    const ownTerm=ownInput.value.trim().toLowerCase(), otherTerm=otherInput.value.trim().toLowerCase();
    const card=v=>'<button type="button" class="home-video-picker-card" data-picker-video="'+safe(v.id)+'"><span class="home-video-picker-thumb">'+(v.thumbnail_url?'<img src="'+safe(v.thumbnail_url)+'" alt="" loading="lazy">':'▶')+'</span><strong title="'+safe(v.title||"Untitled video")+'">'+safe(v.title||"Untitled video")+'</strong></button>';
    const left=own.filter(v=>!ownTerm||(v.title||"").toLowerCase().includes(ownTerm));
    const right=other.filter(v=>!otherTerm||(v.title||"").toLowerCase().includes(otherTerm)||(v.channels?.channel_name||"").toLowerCase().includes(otherTerm));
    host.innerHTML='<section class="home-video-picker-group"><h3>Your videos</h3><div class="home-video-picker-grid">'+(left.length?left.map(card).join(""):'<p class="home-video-picker-empty">No matching videos.</p>')+'</div></section><section class="home-video-picker-group"><h3>Videos from other channels</h3><div class="home-video-picker-grid">'+(right.length?right.map(card).join(""):'<p class="home-video-picker-empty">No matching videos.</p>')+'</div></section>';
  };
  ownInput.oninput=render;otherInput.oninput=render;
  host.onclick=e=>{
    const button=e.target.closest("[data-picker-video]");if(!button)return;
    const chosen=[...own,...other].find(v=>String(v.id)===button.dataset.pickerVideo);if(!chosen)return;
    const i=Number(dialog.dataset.sectionIndex);if(state.homeLayout[i])state.homeLayout[i].video_id=chosen.id;
    dialog.close();
    const list=grid.querySelector("[data-home-section-list]");
    if(list){list.innerHTML=state.homeLayout.map((x,n)=>renderHomeLayoutEditorCard(x,n,state.homeLayout,activeChannelData.channel,activeChannelData.videos||[],activeChannelData.playlists||[])).join("");bindHomeLayoutEditor();}
  };
  host.innerHTML='<p class="home-video-picker-empty">Loading videos…</p>';
  const channelId=activeChannelData?.channel?.id;
  if(channelId){
    const result=await supabase.from("videos").select("id,title,thumbnail_url,channel_id,channels(channel_name)").eq("visibility","public").eq("status","approved").eq("is_short",false).eq("is_live",false).neq("channel_id",channelId).order("created_at",{ascending:false}).limit(100);
    if(!result.error)other=result.data||[];
  }
  render();if(!dialog.open)dialog.showModal();
}

function bindHomeLayoutEditor() {
  const list=grid.querySelector("[data-home-section-list]"), s=channelCustomizationState;
  if(!list||!s)return;
  const refresh=()=>{list.innerHTML=s.homeLayout.map((x,i)=>renderHomeLayoutEditorCard(x,i,s.homeLayout,activeChannelData.channel,activeChannelData.videos||[],activeChannelData.playlists||[])).join("");bindHomeLayoutEditor();};
  list.querySelectorAll("[data-home-up]").forEach(b=>b.addEventListener("click",()=>{const i=+b.dataset.homeUp;if(i>0){[s.homeLayout[i-1],s.homeLayout[i]]=[s.homeLayout[i],s.homeLayout[i-1]];refresh();}}));
  list.querySelectorAll("[data-home-down]").forEach(b=>b.addEventListener("click",()=>{const i=+b.dataset.homeDown;if(i<s.homeLayout.length-1){[s.homeLayout[i+1],s.homeLayout[i]]=[s.homeLayout[i],s.homeLayout[i+1]];refresh();}}));
  // Delegate removal from the section list so dynamically refreshed cards
  // always use the current section index.
  list.onclick=event=>{
    const change=event.target.closest("[data-home-change-video]");
    const clear=event.target.closest("[data-home-clear-video]");
    if(change){event.preventDefault();event.stopPropagation();openHomeVideoPicker(Number(change.dataset.homeChangeVideo));return;}
    if(clear){event.preventDefault();event.stopPropagation();const i=Number(clear.dataset.homeClearVideo);if(s.homeLayout[i]){s.homeLayout[i].video_id=null;refresh();}return;}
    const button=event.target.closest("[data-home-remove]");
    if(!button||!list.contains(button))return;
    event.preventDefault();
    event.stopPropagation();
    const card=button.closest("[data-home-section]");
    const index=Number(card?.dataset.homeSection);
    if(!Number.isInteger(index)||index<0||index>=s.homeLayout.length)return;
    s.homeLayout.splice(index,1);
    refresh();
  };
  list.querySelectorAll("[data-home-more]").forEach(button=>{
    button.onclick=event=>{
      event.preventDefault();
      event.stopPropagation();
      const menu=button.parentElement.querySelector("[data-home-menu]");
      const opening=!!menu&&menu.hidden;
      list.querySelectorAll("[data-home-menu]").forEach(item=>item.hidden=true);
      list.querySelectorAll("[data-home-more]").forEach(item=>item.setAttribute("aria-expanded","false"));
      if(menu){menu.hidden=!opening;button.setAttribute("aria-expanded",String(opening));}
    };
  });
  list.querySelectorAll("[data-home-enabled]").forEach(b=>b.addEventListener("change",()=>s.homeLayout[+b.dataset.homeEnabled].enabled=b.checked));
  list.querySelectorAll("[data-home-video]").forEach(b=>b.addEventListener("change",()=>s.homeLayout[+b.dataset.homeVideo].video_id=b.value));
  list.querySelectorAll("[data-home-playlist]").forEach(b=>b.addEventListener("change",()=>s.homeLayout[+b.dataset.homePlaylist].playlist_id=b.value));
  list.querySelectorAll("[data-home-playlists]").forEach(b=>b.addEventListener("change",()=>s.homeLayout[+b.dataset.homePlaylists].playlist_ids=Array.from(b.selectedOptions).map(x=>x.value)));
  list.querySelectorAll("[data-home-featured]").forEach(b=>b.addEventListener("change",()=>s.homeLayout[+b.dataset.homeFeatured].featured_channel_ids=Array.from(b.selectedOptions).map(x=>x.value)));

  list.querySelectorAll("[data-community-review]").forEach(button=>button.onclick=async()=>{
    const result=await supabase.from("channel_community_clips").update({status:button.dataset.communityStatus,reviewed_at:new Date().toISOString()}).eq("id",button.dataset.communityReview);
    if(result.error){alert("Clip review could not be saved: "+result.error.message);return;}
    activeChannelData={...activeChannelData,...await loadChannelHomeSectionData(activeChannelData.channel)};
    refresh();
  });
  let dragged=null;
  list.querySelectorAll("[data-home-section]").forEach(card=>{
    card.addEventListener("dragstart",()=>{dragged=+card.dataset.homeSection;});
    card.addEventListener("dragover",e=>e.preventDefault());
    card.addEventListener("drop",e=>{e.preventDefault();const target=+card.dataset.homeSection;if(dragged===null||dragged===target)return;const item=s.homeLayout.splice(dragged,1)[0];s.homeLayout.splice(target,0,item);dragged=null;refresh();});
  });
  const addButton=grid.querySelector("[data-home-add]");
  const addMenu=grid.querySelector("[data-home-add-menu]");
  const closeAddMenu=()=>{if(addMenu)addMenu.hidden=true;if(addButton)addButton.setAttribute("aria-expanded","false");};
  if(addButton&&addMenu){
    addButton.onclick=()=>{
      const opening=addMenu.hidden;
      addMenu.hidden=!opening;
      addButton.setAttribute("aria-expanded",String(opening));
    };
    addMenu.querySelectorAll("[data-home-add-option]").forEach(option=>option.onclick=()=>{
      if(s.homeLayout.length>=17){alert("You can add up to 17 Home sections.");closeAddMenu();return;}
      const type=option.dataset.homeAddOption;
      if((type==="playlist"||type==="multiple_playlists")&&!activeChannelData.playlists?.length){alert("Create a public playlist first.");closeAddMenu();return;}
      if(type!=="playlist"&&type!=="multiple_playlists"&&s.homeLayout.some(section=>section.type===type)){alert("This section is already in your layout.");closeAddMenu();return;}
      const newSection={id:"section-"+Date.now(),type,enabled:true};
      if(type==="playlist")newSection.playlist_id=activeChannelData.playlists[0].id;
      s.homeLayout.push(newSection);
      closeAddMenu();
      refresh();
    });
  }
  const homeToggle=grid.querySelector("[data-home-tab-toggle]");
  if(homeToggle)homeToggle.onclick=event=>{
    s.homeTabEnabled=!s.homeTabEnabled;
    const toggle=event.currentTarget;
    toggle.setAttribute("aria-checked",String(s.homeTabEnabled));
    toggle.classList.toggle("is-on",s.homeTabEnabled);
    toggle.querySelector(".studio-home-toggle-state").textContent=s.homeTabEnabled?"ON":"OFF";
  };
}


function openStudioGuide(mode = "help") {
  let dialog = document.querySelector("#studio-guide-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "studio-guide-dialog";
    dialog.className = "action-dialog studio-guide-dialog";
    dialog.innerHTML = '<form method="dialog" class="action-dialog-form"><div class="upload-dialog-heading"><h2 data-guide-title></h2><button type="submit" aria-label="Close">×</button></div><p data-guide-description></p><label>Find a Studio feature<input type="search" data-guide-search placeholder="Try videos, comments, earnings or settings"></label><div class="studio-guide-results" data-guide-results></div><div class="action-dialog-buttons"><button type="submit" class="library-action">Close</button></div></form>';
    document.body.appendChild(dialog);
  }
  dialog.querySelector("[data-guide-title]").textContent = mode === "ask" ? "Ask Studio · Feature guide" : "MeoTube Studio Help";
  dialog.querySelector("[data-guide-description]").textContent = mode === "ask" ? "Search available Studio tools. This guide opens features; an AI chat assistant is not connected." : "Choose a section to open its connected MeoTube Studio tools.";
  const search = dialog.querySelector("[data-guide-search]");
  const results = dialog.querySelector("[data-guide-results]");
  const items = [
    ["dashboard","Dashboard","Channel overview and important notifications","overview notifications"],
    ["content","Content","Manage uploaded videos and video details","videos uploads"],
    ["analytics","Analytics","Available views, subscribers and channel insights","views subscribers"],
    ["community","Community","Manage channel posts and conversations","posts"],
    ["comments","Comments","Review and moderate comments","moderation"],
    ["earn","Earn","Creator monetization and earnings","monetization revenue"],
    ["audio","Audio library","Browse available audio tracks","audio music"],
    ["customization","Customization","Channel profile, banner, links and Home tab","profile banner layout"],
    ["settings","Settings","Creator and account settings","agreements account"]
  ];
  const render = term => {
    const q = String(term || "").trim().toLowerCase();
    const matches = items.filter(item => !q || item.join(" ").toLowerCase().includes(q));
    results.innerHTML = matches.length ? matches.map(item => '<button type="button" class="studio-guide-result" data-guide-nav="' + item[0] + '"><strong>' + item[1] + '</strong><span>' + item[2] + '</span><b>Open ›</b></button>').join("") : '<p class="studio-note">No matching Studio feature. Try another keyword.</p>';
    results.querySelectorAll("[data-guide-nav]").forEach(button => button.addEventListener("click", () => {
      const nav = grid.querySelector('[data-studio-nav="' + button.dataset.guideNav + '"]');
      dialog.close();
      nav?.click();
    }));
  };
  search.value = "";
  search.oninput = () => render(search.value);
  render("");
  if (!dialog.open) dialog.showModal();
  if (mode === "ask") search.focus();
}

function renderChannelCustomization(tab = "profile") {
  if (!activeChannelData || !currentSession?.user?.id ||
      activeChannelData.channel.user_id !== currentSession.user.id) {
    alert("Only the channel owner can customize this channel.");
    return;
  }
  saveRoute({ channel: activeChannelData.channel.handle, studio: tab, tab: null, page: null });
  document.body.classList.add("studio-mode");
  const ch = activeChannelData.channel;
  if (!channelCustomizationState) {
    const wm = ch.watermark_settings || {};
    channelCustomizationState = {
      original: JSON.parse(JSON.stringify(ch)),
      name: ch.channel_name || "", handle: ch.handle || "", description: ch.description || "",
      contactEmail: ch.contact_email || "",
      links: Array.isArray(ch.links) ? ch.links.map(x => ({title:x.title||"",url:x.url||""})) : [],
      avatarUrl: ch.avatar_url || "", bannerUrl: ch.banner_url || "",
      watermarkUrl: wm.image_url || "", displayTime: wm.display_time || "entire_video",
      homeLayout: Array.isArray(ch.home_layout) && ch.home_layout.length ? ch.home_layout.map(x=>({...x})) : createDefaultChannelHomeLayout(),
      homeTabEnabled: ch.home_tab_enabled !== false,
      startTime: Number(wm.start_time_seconds || 0),
      avatarFile:null,bannerFile:null,watermarkFile:null
    };
  }
  const s = channelCustomizationState;
  s.activeTab = tab;
  const imageCard = (kind,label,url,help) =>
    '<div class="studio-image-setting"><div><h3>'+label+'</h3><p>'+help+'</p>'+
    '<div class="studio-image-preview studio-'+kind+'">'+(url?'<img src="'+safe(url)+'" alt="">':'<span>'+label+'</span>')+'</div></div>'+
    '<div class="studio-image-actions"><button type="button" class="studio-image-upload-button" data-studio-file="'+kind+'">'+
    (kind==="banner"||kind==="avatar" ? '<span class="studio-upload-arrow" aria-hidden="true">↑</span><span>Upload</span>' : 'Change')+'</button>'+
    '<button type="button" class="studio-muted-button" data-studio-remove="'+kind+'">Remove</button>'+
    '<input type="file" accept="image/jpeg,image/png,image/webp" data-studio-input="'+kind+'" hidden></div></div>';
  const links = s.links.map((x,i)=>'<div class="studio-link-row" data-link-row="'+i+'">'+
    '<input data-link-title="'+i+'" maxlength="40" placeholder="Link title" value="'+safe(x.title)+'">'+
    '<input data-link-url="'+i+'" type="url" placeholder="URL (https://…)" value="'+safe(x.url)+'">'+
    '<button type="button" data-link-remove="'+i+'" aria-label="Remove link">×</button></div>').join("");
  grid.classList.add("channel-view-grid");
  grid.innerHTML = '<section class="studio-customize">'+
    ''+

    '<aside class="studio-rail" aria-label="Studio navigation">'+
    '<button type="button" class="studio-rail-profile" title="Channel profile" data-studio-nav="profile"><span class="studio-rail-avatar">'+(ch.avatar_url?'<img src="'+safe(ch.avatar_url)+'" alt="">':'<span>'+safe((ch.channel_name||"M").slice(0,1).toUpperCase())+'</span>')+'</span><span class="studio-rail-profile-name">'+safe(ch.channel_name||"My channel")+'</span></button>'+
    '<button type="button" class="studio-nav-link" data-studio-nav="dashboard">Dashboard</button>'+
    '<button type="button" class="studio-nav-link" data-studio-nav="content">Content</button>'+
    '<button type="button" class="studio-nav-link" data-studio-nav="analytics">Analytics</button>'+
    '<button type="button" class="studio-nav-link" data-studio-nav="community">Community</button>'+
    '<button type="button" class="studio-nav-link" data-studio-nav="earn">Earn</button>'+
    '<button type="button" class="studio-nav-link studio-nav-audio" data-studio-nav="audio">Audio library</button>'+
    '<button type="button" class="studio-nav-link active" data-studio-nav="customization" aria-current="page">Customization</button>'+
    '<div class="studio-rail-bottom-actions">'+
    '<button type="button" class="studio-rail-settings" data-account-action="studio-settings" aria-label="Studio settings" title="Settings"><span class="studio-settings-icon">⚙</span><span class="studio-settings-label">Settings</span></button>'+
    '<button type="button" class="studio-nav-link studio-rail-feedback" data-account-action="feedback" aria-label="Send feedback"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16v11H9l-5 3v-14Z"/><path d="M12 8v4"/><path d="M12 14.8h.01"/></svg><span>Send feedback</span></button>'+
    '</div>'+
    '</aside>'+
    '<div class="studio-main"><div class="studio-heading"><div><h1>Channel dashboard</h1><p>Welcome to your MeoTube creator workspace.</p></div>'+
    '<div class="studio-heading-actions"><button type="button" data-studio-view>View channel</button><button type="button" data-studio-cancel>Cancel</button><button type="button" class="studio-publish" data-studio-publish>Publish</button></div></div>'+
    '<nav class="studio-tabs"><button type="button" data-studio-tab="profile" class="'+(tab==="profile"?"active":"")+'">Profile</button><button type="button" data-studio-tab="home" class="'+(tab==="home"?"active":"")+'">Home tab</button></nav>'+
    (tab==="profile" ?
    '<div class="studio-form"><section class="studio-block"><h2>Banner image</h2><p>Displayed across the top of your channel.</p>'+
    imageCard("banner","Banner image",s.bannerUrl,"For best results on all devices, use a wide image.")+
    '<div class="studio-banner-guides"><span>TV</span><span>Desktop</span><span>All devices</span></div></section>'+
    '<section class="studio-block"><h2>Picture</h2><p>Your profile picture appears across MeoTube.</p>'+
    imageCard("avatar","Profile picture",s.avatarUrl,"Use a clear square image.")+'</section>'+
    '<section class="studio-block"><h2>Name</h2><label>Channel name<input id="studio-name" maxlength="100" value="'+safe(s.name)+'"></label>'+
    '<label>Handle<input id="studio-handle" maxlength="30" value="'+safe(s.handle)+'" placeholder="@yourhandle"></label>'+
    '<label>Description<textarea id="studio-description" maxlength="1000" rows="5">'+safe(s.description)+'</textarea><small><span id="studio-description-count">'+s.description.length+'</span>/1000</small></label>'+
    '<button type="button" class="studio-text-action" data-studio-language>Add language</button></section>'+
    '<section class="studio-block"><h2>Channel URL</h2><p>People can use this URL to find your channel.</p><div class="studio-copy-row"><input readonly value="'+safe(channelCustomizationUrl())+'"><button type="button" data-studio-copy>Copy</button></div></section>'+
    '<section class="studio-block"><h2>Links</h2><p>Share links with your audience. Up to 10 links.</p><div id="studio-links">'+links+'</div><button type="button" class="studio-text-action" data-link-add>＋ Add link</button></section>'+
    '<section class="studio-block"><h2>Contact info</h2><label>Email address<input id="studio-contact-email" type="email" maxlength="254" value="'+safe(s.contactEmail)+'" placeholder="contact@example.com"></label><p>Use an email address viewers can use to contact your channel.</p></section>'+
    '<section class="studio-block studio-watermark-block"><h2>Video watermark</h2><p>The watermark will appear on your videos in the right-hand corner of the video player.</p>'+
    imageCard("watermark","Watermark",s.watermarkUrl,"Recommended: square image, at least 150 × 150 pixels.")+
    '<label>Display time<select id="studio-watermark-time">'+
    '<option value="end_of_video" '+(s.displayTime==="end_of_video"?"selected":"")+'>End of video</option>'+
    '<option value="custom_start_time" '+(s.displayTime==="custom_start_time"?"selected":"")+'>Custom start time</option>'+
    '<option value="entire_video" '+(s.displayTime==="entire_video"?"selected":"")+'>Entire video</option></select></label>'+
    '<label id="studio-watermark-start-wrap" '+(s.displayTime==="custom_start_time"?"":"hidden")+'>Custom start time (seconds)<input id="studio-watermark-start" type="number" min="0" max="86400" value="'+s.startTime+'"></label>'+
    '</section></div>' :
    '<div class="studio-home-editor"><div class="studio-home-tabs-intro"><div><h2>Home tab</h2><p>Show your channel Home tab to highlight and showcase content for your audience.</p></div><button type="button" class="studio-home-toggle '+(s.homeTabEnabled?"is-on":"")+'" data-home-tab-toggle role="switch" aria-checked="'+String(s.homeTabEnabled)+'" aria-label="Show channel Home tab"><span class="studio-home-toggle-track"><span></span></span><span class="studio-home-toggle-state">'+(s.homeTabEnabled?"ON":"OFF")+'</span></button></div>'+
    '<div class="studio-home-layout-head"><div><h2>Layout</h2><p>Customize the layout of your channel homepage with up to 17 sections.</p></div><div class="studio-home-add-controls"><button type="button" class="studio-home-add" data-home-add aria-expanded="false" aria-controls="studio-home-add-menu">＋ Add section</button><div class="studio-home-add-menu" id="studio-home-add-menu" data-home-add-menu hidden>'+CHANNEL_HOME_SECTION_TYPES.map(([type,label])=>'<button type="button" data-home-add-option="'+type+'">'+label+'</button>').join("")+'</div></div></div>'+
    '<div class="studio-home-section-list" data-home-section-list>'+s.homeLayout.map((section,index)=>renderHomeLayoutEditorCard(section,index,s.homeLayout,ch,activeChannelData.videos||[],activeChannelData.playlists||[])).join("")+'</div>'+
    '<p class="studio-home-limit-note">You can add up to 17 sections. Disabled sections are saved but hidden from viewers until enabled.</p></div>')+
    '</div></section>';
  grid.querySelector("[data-studio-menu]")?.addEventListener("click",()=>grid.querySelector(".studio-customize")?.classList.toggle("studio-rail-collapsed"));
  grid.querySelector("[data-studio-brand]")?.addEventListener("click",e=>{e.preventDefault();grid.querySelector('[data-studio-nav="dashboard"]')?.click();});
  grid.querySelectorAll("[data-studio-tab]").forEach(b=>b.addEventListener("click",()=>renderChannelCustomization(b.dataset.studioTab)));
  if(tab==="home")bindHomeLayoutEditor();
  grid.querySelectorAll("[data-studio-nav]").forEach(button=>button.addEventListener("click",()=>{
    const key=button.dataset.studioNav;
    const isOwner = activeChannelData?.isChannelOwner === true || currentSession?.user?.id === activeChannelData?.channel?.user_id;
    const teamPermissions = activeChannelData?.teamPermissions || {};
    const requiredPermission = ({content:"videos.view",analytics:"analytics.view",community:"comments.moderate",comments:"comments.moderate"}[key]);
    if (!isOwner && (["profile","customization","earn"].includes(key) ||
      (requiredPermission && teamPermissions[requiredPermission] !== true) ||
      (key === "dashboard" && !teamPermissions["videos.view"] && !teamPermissions["analytics.view"]))) {
      alert("You do not have permission to open this Creator Studio section.");
      return;
    }
    if (!isRestoringStudioRoute) saveRoute({ channel: activeChannelData?.channel?.handle, studio: key, tab: null, page: null }, "push");
    if(key==="profile"){renderChannelPage("home");return;}
    if(key==="content"){renderChannelContentPage();return;}
    
    if(key==="customization"){renderChannelCustomization("profile");return;}
    const ch=activeChannelData?.channel||{}, videos=activeChannelData?.videos||[], posts=activeChannelData?.posts||[];
    const totalViews=videos.reduce((sum,v)=>sum+Number(v.views_count||0),0);
    const content=grid.querySelector(".studio-main"); if(!content)return;
     if(key==="analytics"){renderStudioAnalytics(content, activeChannelData?.channel, activeChannelData?.videos || []); return;}
    if(key==="community"){content.innerHTML='<div class="studio-heading"><div><h1>Community</h1><p>Manage conversations and posts on your MeoTube channel.</p></div><div class="studio-heading-actions"><button type="button" data-studio-return>Channel customization</button><button type="button" data-studio-view>View channel</button></div></div>';content.querySelector("[data-studio-return]")?.addEventListener("click",()=>renderChannelCustomization("profile"));content.querySelector("[data-studio-view]")?.addEventListener("click",()=>renderChannelPage("home"));renderStudioCommunity(content,videos,posts);return;}
    grid.querySelectorAll("[data-studio-nav]").forEach(item=>{item.classList.toggle("active",item.dataset.studioNav===key);if(item.dataset.studioNav===key)item.setAttribute("aria-current","page");else item.removeAttribute("aria-current");});
    const sections={
      dashboard:{title:"Channel dashboard",description:"An overview of your channel.",body:""},
      content:{title:"Content",description:"Videos published on this channel.",body:videos.length?'<div class="studio-nav-list">'+videos.map(v=>'<article><strong>'+safe(v.title||"Untitled video")+'</strong><small>'+Number(v.views_count||0).toLocaleString()+' views</small></article>').join("")+'</div>':'<p class="studio-note">No channel videos are available yet.</p>'},
      analytics:{title:"Analytics",description:"A basic overview using available channel data.",body:'<div class="studio-overview-grid"><article><strong>'+videos.length+'</strong><span>Total videos</span></article><article><strong>'+totalViews.toLocaleString()+'</strong><span>Views on loaded videos</span></article><article><strong>'+Number(ch.subscriber_count||0).toLocaleString()+'</strong><span>Subscribers</span></article></div><p class="studio-note">Detailed charts and date-range reports are not connected yet.</p>'},
      community:{title:"Community",description:"Recent posts from your channel.",body:posts.length?'<div class="studio-nav-list">'+posts.map(p=>'<article><strong>'+safe(p.content||"Community post")+'</strong><small>'+safe(p.created_at?new Date(p.created_at).toLocaleString():"")+'</small></article>').join("")+'</div>':'<p class="studio-note">No community posts are available yet.</p>'},
      comments:{title:"Comments",description:"Read and manage your own comments on channel videos.",body:""},
      research:{title:"Research",description:"Explore popular public videos and search topics on MeoTube.",body:""},
      earn:{title:"Earn",description:"Review channel activity and creator monetization availability.",body:""},
      audio:{title:"Audio library",description:"Browse and preview approved public audio tracks.",body:""},
      settings:{title:"Studio settings",description:"Settings for your MeoTube creator workspace.",body:'<div class="studio-nav-list"><article><strong>Channel customization</strong><small>Manage your channel name, profile image, banner, links and watermark from Customization.</small></article><article><strong>Account settings</strong><small>Account-level preferences are managed from your MeoTube account menu.</small></article><article><strong>More Studio settings</strong><small>Additional creator settings will appear here when they are connected.</small></article></div>'}
    };
    const section=sections[key]||sections.dashboard;
    content.innerHTML='<div class="studio-heading"><div><h1>'+section.title+'</h1><p>'+section.description+'</p></div><div class="studio-heading-actions"><button type="button" data-studio-return>Channel customization</button><button type="button" data-studio-view>View channel</button></div></div>'+section.body;
    content.querySelector("[data-studio-return]")?.addEventListener("click",()=>renderChannelCustomization("profile"));
    content.querySelector("[data-studio-view]")?.addEventListener("click",()=>renderChannelPage("home"));
    if(key==="dashboard")renderStudioDashboard(content,ch,videos);
    else if(key==="comments")renderStudioComments(content,videos);
    else if(key==="research")renderStudioResearch(content);
    else if(key==="audio")renderStudioAudio(content);
    else if(key==="earn")renderStudioEarn(content,ch,videos);
  }));
  grid.querySelector("#studio-description")?.addEventListener("input",e=>{grid.querySelector("#studio-description-count").textContent=e.target.value.length;s.description=e.target.value;});
  grid.querySelector("#studio-watermark-time")?.addEventListener("change",e=>{grid.querySelector("#studio-watermark-start-wrap").hidden=e.target.value!=="custom_start_time";});
  grid.querySelectorAll("[data-link-title]").forEach(e=>e.addEventListener("input",()=>{const i=Number(e.dataset.linkTitle);s.links[i].title=e.value;}));
  grid.querySelectorAll("[data-link-url]").forEach(e=>e.addEventListener("input",()=>{const i=Number(e.dataset.linkUrl);s.links[i].url=e.value;}));
}
async function saveChannelCustomization() {
  const s=channelCustomizationState, ch=activeChannelData?.channel, user=currentSession?.user;
  if(!s||!ch||!user?.id||ch.user_id!==user.id){alert("Channel owner verification failed.");return;}
  if(s.activeTab==="home"){
    if(!Array.isArray(s.homeLayout)||s.homeLayout.length>17){alert("Home tab supports up to 17 sections.");return;}
    const button=grid.querySelector("[data-studio-publish]");if(button){button.disabled=true;button.textContent="Publishing…";}
    try{
      const {data,error}=await supabase.from("channels").update({home_layout:s.homeLayout,home_tab_enabled:s.homeTabEnabled}).eq("id",ch.id).eq("user_id",user.id)
        .select("id,user_id,channel_name,handle,avatar_url,banner_url,description,subscriber_count,links,contact_email,watermark_settings,home_layout,home_tab_enabled").single();
      if(error)throw error;
      const featuredSection=s.homeLayout.find(section=>section.type==="featured_channels");
      if(featuredSection){
        const wanted=[...new Set(featuredSection.featured_channel_ids||activeChannelData.featuredChannelIds||[])];
        const existing=await supabase.from("channel_featured_channels").select("id,featured_channel_id").eq("channel_id",ch.id);
        if(existing.error)throw existing.error;
        const remove=(existing.data||[]).filter(row=>!wanted.includes(row.featured_channel_id)).map(row=>row.id);
        const add=wanted.filter(id=>!(existing.data||[]).some(row=>row.featured_channel_id===id));
        if(remove.length){
          const deleted=await supabase.from("channel_featured_channels").delete().in("id",remove);
          if(deleted.error)throw deleted.error;
        }
        if(add.length){
          const inserted=await supabase.from("channel_featured_channels").insert(add.map((id,index)=>({channel_id:ch.id,featured_channel_id:id,position:index})));
          if(inserted.error)throw inserted.error;
        }
      }
      activeChannelData.channel=data;
      Object.assign(activeChannelData,await loadChannelHomeSectionData(data));
      channelCustomizationState=null;
      renderChannelPage("home");
      alert("MeoTube Home tab layout published.");
    }catch(error){console.error("Home tab layout:",error);alert("Could not publish Home tab layout: "+(error.message||"Please try again."));if(button){button.disabled=false;button.textContent="Publish";}}
    return;
  }
  s.name=grid.querySelector("#studio-name")?.value.trim()??s.name;
  s.handle=(grid.querySelector("#studio-handle")?.value||s.handle).trim().replace(/^@/,"");
  s.description=grid.querySelector("#studio-description")?.value??s.description;
  s.contactEmail=grid.querySelector("#studio-contact-email")?.value.trim()??s.contactEmail;
  s.displayTime=grid.querySelector("#studio-watermark-time")?.value||s.displayTime;
  s.startTime=Math.max(0,Number(grid.querySelector("#studio-watermark-start")?.value||0));
  if(!s.name||!s.handle){alert("Channel name and handle are required.");return;}
  if(s.contactEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.contactEmail)){alert("Enter a valid contact email.");return;}
  for(const l of s.links){if((l.title||l.url)&&(!l.title||!validImageUrl(l.url))){alert("Each link needs a title and a valid http/https URL.");return;}}
  const upload=async(file,kind)=>{
    if(!file)return null;
    if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024)throw new Error("Choose a JPG, PNG or WebP image up to 5 MB.");
    const ext=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg";
    const path=user.id+"/channel-assets/"+kind+"-"+Date.now()+"-"+Math.random().toString(36).slice(2,8)+"."+ext;
    const {error}=await supabase.storage.from("meotube-channel-assets").upload(path,file,{contentType:file.type,upsert:false});
    if(error)throw error;
    return supabase.storage.from("meotube-channel-assets").getPublicUrl(path).data.publicUrl;
  };
  const button=grid.querySelector("[data-studio-publish]"); if(button){button.disabled=true;button.textContent="Publishing…";}
  try{
    const avatar=await upload(s.avatarFile,"avatar");
    const banner=await upload(s.bannerFile,"banner");
    const watermark=await upload(s.watermarkFile,"watermark");
    if(avatar)s.avatarUrl=avatar;if(banner)s.bannerUrl=banner;if(watermark)s.watermarkUrl=watermark;
    const {data,error}=await supabase.from("channels").update({
      channel_name:s.name,handle:s.handle,description:s.description,
      avatar_url:s.avatarUrl||null,banner_url:s.bannerUrl||null,
      links:s.links.filter(x=>x.title&&x.url),contact_email:s.contactEmail||null,
      watermark_settings:{image_url:s.watermarkUrl||null,display_time:s.displayTime,start_time_seconds:s.startTime}
    }).eq("id",ch.id).eq("user_id",user.id)
      .select("id,user_id,channel_name,handle,avatar_url,banner_url,description,subscriber_count,links,contact_email,watermark_settings,home_layout,home_tab_enabled").single();
    if(error)throw error;
    activeChannelData.channel=data;headerAccountProfile.name=data.channel_name;headerAccountProfile.handle=data.handle;headerAccountProfile.avatar=data.avatar_url;
    channelCustomizationState=null;renderChannelPage("home");alert("Channel customization published.");
  }catch(error){console.error("Channel customization:",error);alert("Could not publish channel changes: "+(error.message||"Please try again."));if(button){button.disabled=false;button.textContent="Publish";}}
}

function openCreateChannelDialog() {
  if (!currentSession?.user?.id || !supabase) { openSignIn(); return; }
  const dialog = showAccountDialog("Create a MeoTube channel",
    '<p class="account-action-note">You can create up to 3 channels with this Google account. Existing channels are not affected.</p>' +
    '<label>Channel name<input id="new-channel-name" maxlength="100" required placeholder="Your channel name"></label>' +
    '<label>Channel handle<input id="new-channel-handle" maxlength="30" required placeholder="@yourhandle" autocomplete="off"></label>' +
    '<p class="account-action-note">Use 3–30 letters, numbers, underscores or periods. Your handle must be unique.</p>' +
    '<label>Description (optional)<textarea id="new-channel-description" maxlength="1000" rows="4" placeholder="Tell viewers about your channel"></textarea></label>' +
    '<p id="new-channel-error" class="account-action-note" role="alert"></p>' +
    '<div class="account-action-buttons"><button type="button" data-create-channel-cancel>Cancel</button><button type="button" class="primary" id="new-channel-submit">Create channel</button></div>');
  const nameInput = dialog.querySelector("#new-channel-name");
  const handleInput = dialog.querySelector("#new-channel-handle");
  const errorBox = dialog.querySelector("#new-channel-error");
  const submit = dialog.querySelector("#new-channel-submit");
  handleInput.addEventListener("input", () => {
    const raw = handleInput.value.trim().replace(/^@+/, "").toLowerCase();
    handleInput.value = raw.replace(/[^a-z0-9_.]/g, "");
  });
  dialog.querySelector("[data-create-channel-cancel]")?.addEventListener("click", () => dialog.close());
  submit.addEventListener("click", async () => {
    const channelName = nameInput.value.trim();
    const handle = handleInput.value.trim().replace(/^@+/, "").toLowerCase();
    const description = dialog.querySelector("#new-channel-description").value.trim();
    if (channelName.length < 2 || channelName.length > 100) {
      errorBox.textContent = "Channel name must be between 2 and 100 characters."; nameInput.focus(); return;
    }
    if (!/^[a-z0-9_.]{3,30}$/.test(handle)) {
      errorBox.textContent = "Handle must be 3–30 characters and use only letters, numbers, underscores or periods."; handleInput.focus(); return;
    }
    submit.disabled = true; submit.textContent = "Creating…"; errorBox.textContent = "";
    const countResult = await supabase.from("channels").select("id", { count: "exact", head: true }).eq("user_id", currentSession.user.id);
    if (countResult.error) {
      errorBox.textContent = "Could not verify your channel limit: " + countResult.error.message;
      submit.disabled = false; submit.textContent = "Create channel"; return;
    }
    if (Number(countResult.count || 0) >= 3) {
      errorBox.textContent = "This Google account already has 3 channels. You cannot create a fourth channel.";
      submit.disabled = false; submit.textContent = "Create channel"; return;
    }
    const result = await supabase.from("channels").insert({
      user_id: currentSession.user.id,
      channel_name: channelName,
      handle,
      description: description || null
    }).select("id,channel_name,handle,avatar_url").single();
    if (result.error) {
      const message = String(result.error.message || "");
      errorBox.textContent = message.includes("EMAIL_CHANNEL_LIMIT_REACHED")
        ? "This Google account already has 3 channels. You cannot create a fourth channel."
        : message.toLowerCase().includes("duplicate") || message.toLowerCase().includes("unique")
          ? "That handle is already in use. Please choose another."
          : "Channel could not be created: " + message;
      submit.disabled = false; submit.textContent = "Create channel"; return;
    }
    const created = result.data;
    dialog.close();
    await refreshHeaderProfile(currentSession);
    headerAccountProfile.name = created.channel_name;
    headerAccountProfile.handle = created.handle;
    headerAccountProfile.avatar = validImageUrl(created.avatar_url);
    headerAccountProfile.channelId = created.id;
    alert("Your MeoTube channel has been created.");
    await openOwnChannel(created.id);
  });
}

async function openOwnChannel(channelIdOverride = null) {
  const channelId = channelIdOverride || headerAccountProfile.channelId;
  if (!channelId) { alert("Your MeoTube channel is not available yet."); return; }
  const [channelResult, videosResult, playlistsResult, postsResult] = await Promise.all([
    supabase.from("channels").select("id,user_id,channel_name,handle,avatar_url,banner_url,description,subscriber_count,links,contact_email,watermark_settings,home_layout,home_tab_enabled")
      .eq("id", channelId).maybeSingle(),
    supabase.from("videos").select("id,title,description,category,thumbnail_url,created_at,views_count,is_short,is_live,duration_seconds,channel_id,visibility,status,moderation_status,live_status,scheduled_at,live_started_at,live_ended_at")
      .eq("channel_id", channelId)
      .order("created_at", { ascending: false }).limit(1000),
    supabase.from("channel_playlists")
      .select("id,title,description,is_public,created_at,channel_playlist_videos(position,videos(id,title,thumbnail_url,duration_seconds,views_count,created_at))")
      .eq("channel_id", channelId).eq("is_public", true).order("created_at", { ascending: false }).limit(24),
    supabase.from("community_posts").select("id,content,post_type,created_at")
      .eq("channel_id", channelId).order("created_at", { ascending: false }).limit(30)
  ]);
  if (channelResult.error || !channelResult.data) {
    alert("Your channel could not be loaded: " + (channelResult.error?.message || "Channel not found."));
    return;
  }
  if (videosResult.error) {
    alert("Channel videos could not be loaded: " + videosResult.error.message);
    return;
  }
  headerAccountProfile.name = channelResult.data.channel_name || headerAccountProfile.name;
  headerAccountProfile.handle = channelResult.data.handle || "";
  headerAccountProfile.avatar = validImageUrl(channelResult.data.avatar_url) || headerAccountProfile.avatar;
  headerAccountProfile.channelId = channelResult.data.id;
  const profileButton = $("#header-profile");
  if (profileButton) {
    profileButton.setAttribute("aria-label", "Open account profile: " + headerAccountProfile.name);
    profileButton.innerHTML = headerAccountProfile.avatar
      ? '<img src="' + safe(headerAccountProfile.avatar) + '" alt="' + safe(headerAccountProfile.name) + '">'
      : '<span class="profile-fallback">' + safe(headerAccountProfile.name.slice(0, 1).toUpperCase()) + '</span>';
  }
  activeChannelData = {
    channel: channelResult.data,
    videos: videosResult.data || [],
    playlists: playlistsResult.error ? [] : playlistsResult.data || [],
    posts: postsResult.error ? [] : postsResult.data || [],
    ...(await loadChannelHomeSectionData(channelResult.data))
  };
  view = "channel";
  saveRoute({ channel: channelResult.data.handle, tab: "home", studio: null, page: null }, "push");
  closeDrawer();
  closeAccountMenu();
  $(".welcome")?.setAttribute("hidden", "");
  $(".category-row")?.setAttribute("hidden", "");
  $(".section-heading")?.setAttribute("hidden", "");
  if (shortsShelf) shortsShelf.hidden = true;
  channelSection.hidden = true;
  renderChannelPage("home");
}

function renderAccountMenu() {
  if (!currentSession) return;
  let menu = $("#account-menu");
  if (!menu) {
    menu = document.createElement("div");
    menu.id = "account-menu";
    menu.className = "account-menu";
    menu.hidden = true;
    menu.setAttribute("role", "menu");
    $(".header-actions")?.appendChild(menu);
  }
  const prefs = getAccountPreferences();
  const userEmail = currentSession.user.email || "";
  const avatar = headerAccountProfile.avatar
    ? '<img class="account-menu-avatar" src="' + safe(headerAccountProfile.avatar) + '" alt="">'
    : '<span class="account-menu-avatar account-menu-avatar-fallback">' + safe((headerAccountProfile.name || "M").slice(0,1).toUpperCase()) + '</span>';
  const channelUrl = headerAccountProfile.handle ? buildRouteUrl({ channel: headerAccountProfile.handle }) : "";
  const row = (icon, label, action, trailing = "") =>
    '<button class="account-menu-row" type="button" role="menuitem" data-account-action="' + safe(action) + '">' +
    '<span class="account-menu-icon" aria-hidden="true">' + icon + '</span><span class="account-menu-label">' + label + '</span>' +
    (trailing ? '<span class="account-menu-trailing">' + trailing + '</span>' : '') + '</button>';
  const divider = '<div class="account-menu-divider"></div>';
  const ur = prefs.language === "ur";
  const t = ur ? {
    google:"گوگل اکاؤنٹ", switch:"اکاؤنٹ تبدیل کریں", family:"فیملی سینٹر", signout:"سائن آؤٹ",
    studio:"میوٹیوب کریئیٹر اسٹوڈیو", purchases:"خریداری اور ممبرشپس", data:"میوٹیوب میں آپ کا ڈیٹا",
    appearance:"ظاہری شکل", language:"زبان", restricted:"Restricted Mode", location:"مقام",
    shortcuts:"کی بورڈ شارٹ کٹس", settings:"ترتیبات", reports:"رپورٹ ہسٹری", help:"مدد", feedback:"رائے بھیجیں",
    view:"اپنا چینل دیکھیں", create:"چینل بنائیں"
  } : {
    google:"Google Account", switch:"Switch account", family:"Family Centre", signout:"Sign out",
    studio:"MeoTube Creator Studio", purchases:"Purchases and memberships", data:"Your data in MeoTube",
    appearance:"Appearance", language:"Display language", restricted:"Restricted Mode", location:"Location",
    shortcuts:"Keyboard shortcuts", settings:"Settings", reports:"Report history", help:"Help", feedback:"Send feedback",
    view:"View your channel", create:"Create channel"
  };
  menu.innerHTML =
    '<div class="account-menu-profile">' + avatar +
      '<div class="account-menu-identity"><strong>' + safe(headerAccountProfile.name) + '</strong>' +
      '<small>' + safe(headerAccountProfile.handle ? '@' + headerAccountProfile.handle : userEmail) + '</small>' +
      (channelUrl ? '<button type="button" class="account-channel-link" data-account-action="channel">' + t.view + '</button>' : '<small class="account-no-channel">Channel not set up</small>') +
      '</div></div>' + divider +
    row("＋", t.create + " (" + Number(headerAccountProfile.channelCount || 0) + "/3)", "create-channel") + divider +
    row('Ⓖ', t.google, 'google') +
    row('♙', t.switch, 'switch', '›') +
    row('♧', t.family, 'family', '›') +
    row('⇥', t.signout, 'signout') + divider +
    row('⬡', t.studio, 'studio') +
    row('＄', t.purchases, 'purchases', '›') + divider +
    row('◈', t.data, 'data') +
    row('☾', t.appearance + ': ' + (prefs.theme === "light" ? (ur ? "روشن" : "Light theme") : (ur ? "ڈارک" : "Dark theme")), 'appearance', '›') +
    row('文', t.language + ': ' + (prefs.language === "ur" ? "اردو" : "English"), 'language', '›') +
    row('◉', t.restricted + ': ' + (prefs.restricted ? "On" : "Off"), 'restricted', '›') +
    row('◎', t.location + ': ' + safe(prefs.location), 'location', '›') +
    row('⌨', t.shortcuts, 'shortcuts') + divider +
    row('⚙', t.settings, 'settings') +
    row('⚑', t.reports, 'reports') +
    row('ⓘ', t.help, 'help') +
    row('▣', t.feedback, 'feedback');
}
function openAccountMenu() {
  if (!currentSession) return;
  renderAccountMenu();
  const menu = $("#account-menu");
  if (!menu) return;
  menu.hidden = false;
  $("#header-profile")?.setAttribute("aria-expanded", "true");
}
async function handleAccountMenuAction(action) {
  closeAccountMenu();
  if (action === "create-channel") {
    await openCreateChannelDialog();
  } else if (action === "channel") {
    await openOwnChannel();
  } else if (action === "google") {
    window.open("https://myaccount.google.com/", "_blank", "noopener,noreferrer");
  } else if (action === "switch") {
    const result = await supabase.auth.signOut();
    if (result.error) { alert(result.error.message); return; }
    updateAuthButton(null);
    await startGoogleSignIn();
  } else if (action === "signout") {
    const result = await supabase.auth.signOut();
    if (result.error) { alert(result.error.message); return; }
    updateAuthButton(null);
    setView("home");
  } else if (action === "studio") {
    // Open the signed-in creator's channel workspace, then land on the Studio dashboard.
    await openOwnChannel();
    const ownChannel = activeChannelData?.channel;
    if (ownChannel && currentSession?.user?.id === ownChannel.user_id) {
      renderChannelCustomization("profile");
      const dashboardButton = grid.querySelector('[data-studio-nav="dashboard"]');
      if (dashboardButton) dashboardButton.click();
    }
  } else if (action === "family") {
    showAccountDialog("Family Centre",
      '<p>Family Centre is not yet connected to guardian accounts on MeoTube.</p>' +
      '<p class="account-action-note">You can manage this browser’s Restricted Mode in Settings. Guardian linking and shared family controls require a separate verified feature.</p>');
  } else if (action === "purchases") {
    await openMemberships();
  } else if (action === "data") {
    await exportAccountData();
  } else if (action === "studio-settings") {
    openStudioSettings();
} else if (action === "appearance" || action === "language" || action === "restricted" || action === "location" || action === "settings") {
    openAccountSettings();
  } else if (action === "shortcuts") {
    showAccountDialog("Keyboard shortcuts", '<ul><li><strong>/</strong> focuses video search.</li><li><strong>Esc</strong> closes open menus and dialogs.</li></ul>');
  } else if (action === "reports") {
    await openReportHistory();
  } else if (action === "help") {
    showAccountDialog("MeoTube Help", '<p>For help, use the MeoTube website feedback option. Your message will be sent to the MeoTube feedback inbox for review.</p>');
  } else if (action === "feedback") {
    await sendAccountFeedback();
  }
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

  // Always ask Google to show its account chooser, including after sign-out.
  const result = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: new URL(BASE_URL, window.location.origin).toString(),
      queryParams: { prompt: "select_account" }
    }
  });
  if (result.error) alert("Google sign-in could not start: " + result.error.message);
}

function trackPromotionEvent(promotionId, eventType) {
  if (!supabase || !promotionId || !["impression", "click"].includes(eventType)) return Promise.resolve();
  return supabase.rpc("creator_promotion_track_event", { p_promotion_id: promotionId, p_event: eventType });
}
function observePromotionImpressions(root = grid) {
  if (!root || !("IntersectionObserver" in window)) return;
  const seenKey = "meotube_promotion_impressions_v1";
  let seen = new Set();
  try { seen = new Set(JSON.parse(sessionStorage.getItem(seenKey) || "[]")); } catch (_) {}
  const cards = [...root.querySelectorAll("[data-promotion-card]")];
  if (!cards.length) return;
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting || entry.intersectionRatio < 0.5) return;
      const id = entry.target.dataset.promotionCard;
      if (!id || seen.has(id)) { observer.unobserve(entry.target); return; }
      seen.add(id);
      try { sessionStorage.setItem(seenKey, JSON.stringify([...seen])); } catch (_) {}
      trackPromotionEvent(id, "impression").catch(error => console.warn("Promotion impression tracking:", error));
      observer.unobserve(entry.target);
    });
  }, { threshold: [0.5] });
  cards.forEach(card => observer.observe(card));
}
function wirePromotionClicks(root = grid) {
  if (!root || root.dataset.promotionClicksWired === "yes") return;
  root.dataset.promotionClicksWired = "yes";
  root.addEventListener("click", async event => {
    const link = event.target.closest(".creator-promo-feed-cta, .creator-promo-feed-thumbnail, .creator-promo-feed-card .video-title");
    if (!link) return;
    const card = link.closest("[data-promotion-card]");
    const url = link.getAttribute("href");
    if (!card || !url || url === "#") return;
    event.preventDefault();
    const external = link.target === "_blank";
    const newWindow = external ? window.open("about:blank", "_blank") : null;
    try { await trackPromotionEvent(card.dataset.promotionCard, "click"); }
    catch (error) { console.warn("Promotion click tracking:", error); }
    if (external) {
      if (newWindow) newWindow.location.href = url;
    } else {
      window.location.assign(url);
    }
  });
}
function renderPromotionCard(promotion) {
  const channel = promotion.channel || {};
  const video = promotion.video || null;
  const channelUrl = channel.handle ? buildRouteUrl({ channel: channel.handle }) : "#";
  const isBusiness = promotion.promotion_type === "business";
  const isVideo = promotion.promotion_type === "video" && video?.id;
  const targetUrl = isBusiness
    ? (/^(https?:\/\/|mailto:|tel:)/i.test(promotion.business_url || "") ? promotion.business_url : "#")
    : isVideo ? watchUrl(video.id) : channelUrl;
  const imageUrl = isVideo ? video.thumbnail_url : channel.avatar_url;
  const heading = isVideo ? (video.title || promotion.title || "Promoted video")
    : isBusiness ? (promotion.business_name || promotion.title || "Promoted business")
    : (channel.channel_name || promotion.title || "Promoted channel");
  const creatorName = channel.channel_name || "MeoTube creator";
  const actionLabel = promotion.cta_label || (isVideo ? "Watch Video" : isBusiness ? "Visit Website" : "Visit Channel");
  const external = isBusiness ? ' target="_blank" rel="noopener noreferrer"' : "";
  const image = imageUrl ? '<img src="' + safe(imageUrl) + '" alt="" loading="lazy">' : '<span class="placeholder">M</span>';
  return '<article class="video-card creator-promo-feed-card" data-promotion-card="' + safe(promotion.id) + '">' +
    '<a class="thumbnail creator-promo-feed-thumbnail" href="' + safe(targetUrl) + '"' + external + '>' + image +
    '<span class="creator-promo-feed-label">Promoted</span></a>' +
    '<div class="video-info"><span class="avatar">' + safe(creatorName.slice(0, 1).toUpperCase()) + '</span>' +
    '<div class="video-details"><a class="video-title" href="' + safe(targetUrl) + '"' + external + '>' + safe(heading) + '</a>' +
    '<p>' + safe(promotion.title || "Promotion") + '</p><small>' + safe(creatorName) + '</small>' +
    '<a class="creator-promo-feed-cta" href="' + safe(targetUrl) + '"' + external + '>' + safe(actionLabel) + '</a>' +
    '</div></div></article>';
}

function renderVideos(rows, promotions = []) {
  if (!rows.length && !promotions.length) {
    showEmpty("No videos to show yet", "Videos allowed by MeoTube public access policies will appear here.");
    return;
  }
  const cards = rows.map((v) => {
    const channel = Array.isArray(v.channels) ? v.channels[0] : v.channels;
    const image = v.thumbnail_url
      ? '<img src="' + safe(v.thumbnail_url) + '" alt="" loading="lazy">'
      : '<span class="placeholder">M</span>';
    const href = watchUrl(v.id);
    return '<article class="video-card" data-video-card="' + safe(v.id) + '"><a class="thumbnail" href="' + href + '">' + image + '</a><div class="video-info"><span class="avatar">' + safe((channel?.channel_name || "M").slice(0, 1).toUpperCase()) + '</span><div class="video-details"><div class="video-title-row"><a class="video-title" href="' + href + '">' + safe(v.title || "Untitled video") + '</a><button class="video-more" type="button" data-video-menu="' + safe(v.id) + '" aria-label="Video options" aria-haspopup="menu" aria-expanded="false">⋮</button></div><p>' + safe(channel?.channel_name || "MeoTube creator") + '</p><small>' + Number(v.views_count || 0).toLocaleString() + ' views</small><div class="video-menu" data-menu-for="' + safe(v.id) + '" role="menu" hidden><button type="button" role="menuitem" data-action="watch-later" data-video-id="' + safe(v.id) + '">Save to Watch Later</button><button type="button" role="menuitem" data-action="playlist" data-video-id="' + safe(v.id) + '">Save to playlist</button><button type="button" role="menuitem" data-action="download" data-video-id="' + safe(v.id) + '">Download</button><button type="button" role="menuitem" data-action="share" data-video-id="' + safe(v.id) + '">Share</button><button type="button" role="menuitem" data-action="not-interested" data-video-id="' + safe(v.id) + '">Not interested</button><button type="button" role="menuitem" data-action="no-channel" data-video-id="' + safe(v.id) + '" data-channel-id="' + safe(v.channel_id || "") + '">Don&#39;t recommend channel</button><button type="button" role="menuitem" data-action="report" data-video-id="' + safe(v.id) + '">Report</button></div></div></div></article>';
  });
  promotions.slice(0, 3).forEach((promotion, index) => {
    cards.splice(Math.min(3 + index * 9, cards.length), 0, renderPromotionCard(promotion));
  });
  grid.innerHTML = cards.join("");
  wirePromotionClicks(grid);
  observePromotionImpressions(grid);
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
  let activePromotions = [];
  if (view === "home" && category === "All") {
    const promotionsResult = await supabase.rpc("get_active_creator_promotions", { p_limit: 3 });
    if (promotionsResult.error) {
      console.warn("MeoTube creator promotions feed:", promotionsResult.error);
    } else {
      activePromotions = Array.isArray(promotionsResult.data)
        ? promotionsResult.data
        : (promotionsResult.data?.promotions || []);
    }
  }
  status.textContent = "Connected";
  renderVideos(loadedVideos, activePromotions);
  if (view === "home") { loadShortsShelf(); loadMusicHomeShelf(); }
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


function buildRouteUrl(params = {}) {
  const url = new URL(BASE_URL, window.location.origin);
  Object.entries(params).forEach(([key, value]) => {
    if (value === null || value === undefined || value === "") url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  });
  return url.pathname + url.search;
}
function saveRoute(params = {}, mode = "replace") {
  const url = buildRouteUrl(params);
  if (mode === "push") history.pushState({}, "", url);
  else history.replaceState({}, "", url);
}
function currentRouteParams() { return new URLSearchParams(window.location.search); }


async function loadChannelHomeSectionData(channel) {
  const channelId=channel.id;
  const [featured,collabOut,collabIn,clips,subscriptions,availableChannels]=await Promise.all([
    supabase.from("channel_featured_channels").select("id,position,featured_channel:channels!channel_featured_channels_featured_channel_id_fkey(id,channel_name,handle,avatar_url)").eq("channel_id",channelId).order("position",{ascending:true}),
    supabase.from("channel_collaborations").select("id,status,partner_channel_id,partner:channels!channel_collaborations_partner_channel_id_fkey(id,channel_name,handle,avatar_url)").eq("channel_id",channelId).order("created_at",{ascending:false}),
    supabase.from("channel_collaborations").select("id,status,channel_id,partner:channels!channel_collaborations_channel_id_fkey(id,channel_name,handle,avatar_url)").eq("partner_channel_id",channelId).order("created_at",{ascending:false}),
    supabase.from("channel_community_clips").select("id,status,video_id,submitted_by,created_at,videos(id,title,description,thumbnail_url,views_count,created_at,is_short,is_live,duration_seconds,channel_id,visibility,status,live_status,scheduled_at)").eq("channel_id",channelId).order("created_at",{ascending:false}).limit(50),
    supabase.from("channel_subscriptions").select("id,channel_id,subscribed_channel:channels!channel_subscriptions_channel_id_fkey(id,channel_name,handle,avatar_url)").eq("subscriber_channel_id",channelId).order("created_at",{ascending:false}).limit(50),
    supabase.from("channels").select("id,channel_name,handle,avatar_url").neq("id",channelId).order("channel_name",{ascending:true}).limit(100)
  ]);
  let isSpotlightSubscriber=false,viewerCategoryPreferences={};
  if(currentSession?.user?.id){
    const likes=await supabase.from("video_reactions").select("videos(category)").eq("user_id",currentSession.user.id).eq("reaction_type","like").limit(100);
    for(const row of likes.data||[]){
      const likedVideo=Array.isArray(row.videos)?row.videos[0]:row.videos;
      const key=likedVideo?.category;
      if(key)viewerCategoryPreferences[key]=(viewerCategoryPreferences[key]||0)+1;
    }
    const userId=currentSession.user.id;
    const [accountSub,ownedChannels]=await Promise.all([
      supabase.from("subscriptions").select("id").eq("subscriber_id",userId).eq("channel_id",channelId).limit(1),
      supabase.from("channels").select("id").eq("user_id",userId)
    ]);
    isSpotlightSubscriber=!!(accountSub.data||[]).length;
    const ownedIds=(ownedChannels.data||[]).map(x=>x.id).filter(Boolean);
    if(!isSpotlightSubscriber&&ownedIds.length){
      const channelSub=await supabase.from("channel_subscriptions").select("id").eq("channel_id",channelId).in("subscriber_channel_id",ownedIds).limit(1);
      isSpotlightSubscriber=!!(channelSub.data||[]).length;
    }
  }
  return {
    featuredChannels:(featured.data||[]).map(x=>x.featured_channel).filter(Boolean),
    featuredChannelIds:(featured.data||[]).map(x=>x.featured_channel?.id).filter(Boolean),
    collaborations:(collabOut.data||[]).filter(x=>x.status==="accepted").map(x=>({id:x.id,channel:x.partner})).concat((collabIn.data||[]).filter(x=>x.status==="accepted").map(x=>({id:x.id,channel:x.partner}))).filter(x=>x.channel),
    collaborationOutgoing:(collabOut.data||[]).filter(x=>x.status==="pending"),
    collaborationIncoming:(collabIn.data||[]).filter(x=>x.status==="pending"),
    communityClips:(clips.data||[]).map(x=>({...x,video:Array.isArray(x.videos)?x.videos[0]:x.videos})).filter(x=>x.video),
    subscribedChannels:(subscriptions.data||[]).map(x=>x.subscribed_channel).filter(Boolean),
    availableChannels:availableChannels.error?[]:availableChannels.data||[],
    isSpotlightSubscriber,
    viewerCategoryPreferences
  };
}

async function loadChannelByHandle(handle, tab = "home", studioTab = "") {
  if (studioTab && supabase) { const sessionResult = await supabase.auth.getSession(); updateAuthButton(sessionResult.data?.session || null); }
  if (!supabase || !handle) { showEmpty("Channel is unavailable"); return; }
  const { data: channel, error } = await supabase.from("channels")
    .select("id,user_id,channel_name,handle,avatar_url,banner_url,description,subscriber_count,links,contact_email,watermark_settings,home_layout,home_tab_enabled")
    .ilike("handle", handle).maybeSingle();
  if (error || !channel) { showEmpty("Channel not found", error?.message || "This channel may no longer be available."); return; }
  const isChannelOwner = currentSession?.user?.id === channel.user_id;
  let teamAccess = { is_owner: isChannelOwner, is_team_member: false, permissions: {} };
  if (!isChannelOwner && currentSession) {
    const accessResult = await supabase.rpc("channel_team_get_access", { p_channel_id: channel.id });
    if (!accessResult.error && accessResult.data) teamAccess = accessResult.data;
  }
  const teamPermissions = teamAccess.permissions || {};
  const canAccessStudio = isChannelOwner || (teamAccess.is_team_member === true &&
    Object.values(teamPermissions).some(value => value === true));
  const videosQuery = supabase.from("videos").select("id,title,description,video_url,thumbnail_url,created_at,views_count,is_short,is_live,duration_seconds,channel_id,visibility,status,moderation_status,live_status,scheduled_at,live_started_at,live_ended_at")
    .eq("channel_id", channel.id);
  const musicTracksQuery = supabase.from("music_tracks")
    .select("id,title,artist,album,description,audio_url,cover_url,category,duration_seconds,play_count,visibility,status,moderation_status,copyright_status,created_at,channel_id")
    .eq("channel_id", channel.id).order("created_at", { ascending: false }).limit(100);
  musicTracksQuery.eq("status", "approved").eq("moderation_status", "approved").eq("visibility", "public");
  if (!isChannelOwner && !teamAccess.is_team_member) videosQuery.eq("visibility", "public").eq("status", "approved");
  const [videosResult, playlistsResult, postsResult, musicTracksResult] = await Promise.all([
    videosQuery.order("created_at", { ascending: false }).limit(1000),
    supabase.from("channel_playlists").select("id,title,description,is_public,created_at,channel_playlist_videos(position,videos(id,title,thumbnail_url,duration_seconds,views_count,created_at))")
      .eq("channel_id", channel.id).eq("is_public", true).order("created_at", { ascending: false }).limit(24),
    supabase.from("community_posts").select("id,content,post_type,created_at")
      .eq("channel_id", channel.id).order("created_at", { ascending: false }).limit(30),
    musicTracksQuery
  ]);
  if (videosResult.error) { showEmpty("Channel videos could not be loaded", videosResult.error.message); return; }
  let channelVideos=videosResult.data||[];
  const selectedHomeVideoIds=[...new Set((Array.isArray(channel.home_layout)?channel.home_layout:[]).filter(item=>["trailer","featured","spotlight"].includes(item.type)&&item.video_id).map(item=>item.video_id))].filter(id=>!channelVideos.some(video=>video.id===id));
  if(selectedHomeVideoIds.length){
    const selectedResult=await supabase.from("videos").select("id,title,description,thumbnail_url,created_at,views_count,is_short,is_live,duration_seconds,channel_id,visibility,status,moderation_status,live_status,scheduled_at,live_started_at,live_ended_at").in("id",selectedHomeVideoIds).eq("visibility","public").eq("status","approved");
    if(!selectedResult.error)channelVideos=channelVideos.concat(selectedResult.data||[]);
  }
  const musicTracks = await prepareMusicTracks(musicTracksResult.error ? [] : musicTracksResult.data || []);
  activeChannelData = { channel, videos: channelVideos, playlists: playlistsResult.error ? [] : playlistsResult.data || [], posts: postsResult.error ? [] : postsResult.data || [], musicTracks, isChannelOwner, isTeamMember: teamAccess.is_team_member === true, teamPermissions, ...(await loadChannelHomeSectionData(channel)) };
  view = "channel";
  closeDrawer();
  $(".welcome")?.setAttribute("hidden", "");
  $(".category-row")?.setAttribute("hidden", "");
  $(".section-heading")?.setAttribute("hidden", "");
  if (shortsShelf) shortsShelf.hidden = true;
  channelSection.hidden = true;
  if (studioTab && canAccessStudio) {
    const requiredPermission = ({content:"videos.view",analytics:"analytics.view",community:"comments.moderate",comments:"comments.moderate"}[studioTab]);
    if (!isChannelOwner && (["profile","home","earn","customization"].includes(studioTab) ||
      (requiredPermission && teamPermissions[requiredPermission] !== true) ||
      (studioTab === "dashboard" && !teamPermissions["videos.view"] && !teamPermissions["analytics.view"]))) {
      showEmpty("You do not have permission to open this Creator Studio section.");
      return;
    }
    channelCustomizationState = null;
    if (studioTab === "content") {
      renderChannelContentPage();
    } else if (studioTab === "profile" || studioTab === "home") {
      renderChannelCustomization(studioTab);
    } else {
      renderChannelCustomization("profile");
      const studioButton = grid.querySelector('[data-studio-nav="' + CSS.escape(studioTab) + '"]');
      if (studioButton) {
        isRestoringStudioRoute = true;
        try { studioButton.click(); } finally { isRestoringStudioRoute = false; }
        saveRoute({ channel: handle, studio: studioTab, tab: null, page: null });
      } else renderChannelCustomization("profile");
    }
  } else renderChannelPage(tab);
}

function setView(next, options = {}) {
  if (!options.skipRoute) saveRoute({ page: next });
  document.body.classList.remove("studio-mode");
  view = next;
  grid.classList.remove("channel-view-grid");
  activeChannelData = null;
  if (next === "shorts") category = "All";
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === next));
  channelSection.hidden = true;
  if (shortsShelf) shortsShelf.hidden = next !== "home" || category !== "All";
  $(".welcome")?.toggleAttribute("hidden", next !== "home");
  $(".category-row")?.toggleAttribute("hidden", next !== "home");
  title.textContent = ({ home: "Recommended videos", shorts: "Shorts", you: "", history: "History", playlists: "Playlists", "watch-later": "Watch later", subscriptions: "Subscriptions" })[next] || "Recommended videos";
  $(".section-heading")?.toggleAttribute("hidden", next === "you");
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


async function attachChannelVideoWatermark(player, videoData) {
  const channelId=videoData?.channel_id||videoData?.channel?.id;
  if(!channelId||!player)return;
  const {data,error}=await supabase.from("channels").select("watermark_settings").eq("id",channelId).maybeSingle();
  if(error||!data?.watermark_settings?.image_url)return;
  const settings=data.watermark_settings,wrap=player.parentElement;
  if(!wrap)return;
  wrap.style.position="relative";
  let mark=wrap.querySelector(".meotube-video-watermark");
  if(!mark){mark=document.createElement("img");mark.className="meotube-video-watermark";mark.alt="Channel watermark";mark.draggable=false;wrap.appendChild(mark);}
  mark.src=settings.image_url;
  const mode=settings.display_time||"entire_video",start=Math.max(0,Number(settings.start_time_seconds||0));
  const update=()=>{
    const duration=Number(player.duration),time=Number(player.currentTime);
    let visible=mode==="entire_video";
    if(mode==="custom_start_time")visible=time>=start;
    if(mode==="end_of_video")visible=Number.isFinite(duration)&&duration>0&&duration-time<=15&&duration-time>=0;
    mark.hidden=!visible||player.paused&&player.ended;
  };
  player.addEventListener("timeupdate",update);
  player.addEventListener("loadedmetadata",update);
  player.addEventListener("play",update);
  player.addEventListener("pause",update);
  player.addEventListener("ended",()=>{mark.hidden=true;});
  update();
}

async function finishActiveWatchSession() {
  watchTrackingGeneration++;
  if (watchHeartbeatTimer) { clearInterval(watchHeartbeatTimer); watchHeartbeatTimer = null; }
  if (activeWatchPageHideHandler) {
    window.removeEventListener("pagehide", activeWatchPageHideHandler);
    activeWatchPageHideHandler = null;
  }
  const sessionId = activeWatchSessionId;
  activeWatchSessionId = null;
  if (sessionId && supabase) {
    const { error } = await supabase.rpc("finish_video_watch_session", { p_session_id: sessionId });
    if (error) console.warn("MeoTube watch session finish:", error);
  }
}

async function startWatchTimeTracking(player, videoId) {
  if (!supabase || !currentSession?.user?.id || !player || player.paused ||
      document.visibilityState !== "visible" || activeWatchSessionId) return;
  const generation = watchTrackingGeneration;
  const { data: sessionId, error } = await supabase.rpc("start_video_watch_session", {
    p_video_id: videoId,
    p_initial_position_seconds: Number(player.currentTime || 0)
  });
  if (error || !sessionId) {
    if (error) console.warn("MeoTube watch session start:", error);
    return;
  }
  if (generation !== watchTrackingGeneration || player.paused || document.visibilityState !== "visible") {
    await supabase.rpc("finish_video_watch_session", { p_session_id: sessionId });
    return;
  }
  activeWatchSessionId = sessionId;
  watchHeartbeatTimer = setInterval(async () => {
    if (activeWatchSessionId !== sessionId) return;
    if (player.paused || player.ended || document.visibilityState !== "visible") {
      await finishActiveWatchSession();
      return;
    }
    const { error: heartbeatError } = await supabase.rpc("heartbeat_video_watch_session", {
      p_session_id: sessionId,
      p_position_seconds: Number(player.currentTime || 0)
    });
    if (heartbeatError) {
      console.warn("MeoTube watch heartbeat:", heartbeatError);
      await finishActiveWatchSession();
    }
  }, 15000);

  if (activeWatchVisibilityHandler) document.removeEventListener("visibilitychange", activeWatchVisibilityHandler);
  if (activeWatchPageHideHandler) window.removeEventListener("pagehide", activeWatchPageHideHandler);
  activeWatchVisibilityHandler = () => {
    if (document.visibilityState !== "visible") void finishActiveWatchSession();
    else if (!player.paused && !player.ended) void startWatchTimeTracking(player, videoId);
  };
  activeWatchPageHideHandler = () => { void finishActiveWatchSession(); };
  document.addEventListener("visibilitychange", activeWatchVisibilityHandler);
  window.addEventListener("pagehide", activeWatchPageHideHandler);
}

async function loadWatch(videoId) {
  const shareToken = currentRouteParams().get("share") || "";
  await finishActiveWatchSession();
  saveRoute({ [WATCH_PARAM]: videoId, ...(shareToken ? { share: shareToken } : {}) });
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
  grid.innerHTML = '<section style="max-width:960px;margin:0 auto"><a href="' + BASE_URL + '" style="display:inline-block;color:#ffd600;margin:4px 0 16px;text-decoration:none">← Back to videos</a><div style="position:relative;width:100%;aspect-ratio:16/9;background:#000;border-radius:12px;overflow:hidden"><video id="meotube-player" controls playsinline preload="metadata" style="width:100%;height:100%;display:block;background:#000"></video></div><h2 id="watch-title" style="margin:18px 0 8px;font-size:21px">Loading video…</h2><p id="watch-description" style="color:#aaa;white-space:pre-wrap;line-height:1.6"></p><div id="watch-message" class="empty" hidden></div></section>';
  if (!supabase || !isSupabaseConfigured) {
    status.textContent = "Setup needed";
    showWatchError("MeoTube connection is not configured.");
    return;
  }
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const headers = { apikey: supabase.supabaseKey, Accept: "application/json" };
    if (sessionData?.session?.access_token) headers.Authorization = "Bearer " + sessionData.session.access_token;
    const endpointUrl = new URL(supabase.supabaseUrl.replace(/\/$/, "") + "/functions/v1/video-access");
    endpointUrl.searchParams.set("id", videoId);
    endpointUrl.searchParams.set("format", "json");
    if (shareToken) endpointUrl.searchParams.set("share", shareToken);
    const response = await fetch(endpointUrl.toString(), { method: "GET", headers, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.signed_url) throw new Error(data.error || ("Secure video access failed (" + response.status + ")"));
    $("#watch-title").textContent = data.video?.title || "MeoTube video";
    $("#watch-description").textContent = data.video?.description || "";
    const player = $("#meotube-player");
    await attachChannelVideoWatermark(player, data.video);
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
    player.addEventListener("play", () => { void startWatchTimeTracking(player, videoId); });
    player.addEventListener("pause", () => { void finishActiveWatchSession(); });
    player.addEventListener("ended", () => { void finishActiveWatchSession(); });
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
  saveRoute({ page: next }, "push");
  if (activeHls) { activeHls.destroy(); activeHls = null; }
  grid.style.display = "";
  closeDrawer();
  setView(next);
});
$("#menu-toggle")?.addEventListener("click", toggleDrawer);
$("#drawer-backdrop")?.addEventListener("click", closeDrawer);
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeDrawer(); });
document.addEventListener("click", async (event) => {
  const channelTab = event.target.closest("[data-channel-tab]");
  if (channelTab && activeChannelData) {
    event.preventDefault();
    saveRoute({ channel: activeChannelData.channel.handle, tab: channelTab.dataset.channelTab, studio: null, page: null }, "push");
    renderChannelPage(channelTab.dataset.channelTab);
    return;
  }
  const studioTabButton = event.target.closest("[data-studio-tab]");
  if (studioTabButton && activeChannelData) {
    event.preventDefault();
    saveRoute({ channel: activeChannelData.channel.handle, studio: studioTabButton.dataset.studioTab, tab: null, page: null }, "push");
    renderChannelCustomization(studioTabButton.dataset.studioTab);
    return;
  }
  const channelAction = event.target.closest("[data-channel-action]");
  if (channelAction) {
    event.preventDefault();
    if (channelAction.dataset.channelAction === "studio") {
      const handle = activeChannelData?.channel?.handle;
      if (handle) await loadChannelByHandle(handle,"home","dashboard");
    } else if (channelAction.dataset.channelAction === "manage") {
      const isOwner = activeChannelData?.isChannelOwner === true ||
        currentSession?.user?.id === activeChannelData?.channel?.user_id;
      if (isOwner) renderChannelContentPage();
      else showEmpty("You do not have permission to manage this channel's videos.");
    } else if (activeChannelData?.isChannelOwner) {
      channelCustomizationState = null;
      saveRoute({ channel: activeChannelData?.channel?.handle, studio: "profile", tab: null, page: null }, "push");
      renderChannelCustomization("profile");
    } else {
      showEmpty("Only the channel owner can customize channel appearance.");
    }
    return;
  }

  const studioFileButton=event.target.closest("[data-studio-file]");
  if(studioFileButton){grid.querySelector('[data-studio-input="'+studioFileButton.dataset.studioFile+'"]')?.click();return;}
  const studioInput=event.target.closest("[data-studio-input]");
  if(studioInput&&studioInput.files?.[0]){
    const kind=studioInput.dataset.studioInput,file=studioInput.files[0],s=channelCustomizationState;
    if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024){alert("Choose a JPG, PNG or WebP image up to 5 MB.");studioInput.value="";return;}
    const url=URL.createObjectURL(file);
    if(kind==="avatar"){s.avatarFile=file;s.avatarUrl=url;}else if(kind==="banner"){s.bannerFile=file;s.bannerUrl=url;}else{s.watermarkFile=file;s.watermarkUrl=url;}
    renderChannelCustomization("profile");return;
  }
  const removeStudio=event.target.closest("[data-studio-remove]");
  if(removeStudio){const s=channelCustomizationState,k=removeStudio.dataset.studioRemove;if(k==="avatar"){s.avatarFile=null;s.avatarUrl="";}else if(k==="banner"){s.bannerFile=null;s.bannerUrl="";}else{s.watermarkFile=null;s.watermarkUrl="";}renderChannelCustomization("profile");return;}
  if(event.target.closest("[data-studio-publish]")){await saveChannelCustomization();return;}
  if(event.target.closest("[data-studio-cancel]")){channelCustomizationState=null;saveRoute({channel:activeChannelData?.channel?.handle,tab:"home",studio:null,page:null},"push");renderChannelPage("home");return;}
  if(event.target.closest("[data-studio-view]")){channelCustomizationState=null;saveRoute({channel:activeChannelData?.channel?.handle,tab:"home",studio:null,page:null},"push");renderChannelPage("home");return;}
  if(event.target.closest("[data-studio-copy]")){const input=grid.querySelector(".studio-copy-row input");if(input){input.select();navigator.clipboard?.writeText(input.value).catch(()=>{});}return;}
  if(event.target.closest("[data-link-add]")){const s=channelCustomizationState;if(s.links.length>=10){alert("You can add up to 10 links.");return;}s.links.push({title:"",url:""});renderChannelCustomization("profile");return;}
  const removeLink=event.target.closest("[data-link-remove]");if(removeLink){channelCustomizationState.links.splice(Number(removeLink.dataset.linkRemove),1);renderChannelCustomization("profile");return;}
  if(event.target.closest("[data-studio-language]")){alert("Additional channel languages will be available in a future update.");return;}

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

document.addEventListener("change", (event) => {
  const input=event.target.closest("[data-studio-input]");
  if(!input||!input.files?.[0]||!channelCustomizationState)return;
  const kind=input.dataset.studioInput,file=input.files[0];
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024){alert("Choose a JPG, PNG or WebP image up to 5 MB.");input.value="";return;}
  const url=URL.createObjectURL(file),s=channelCustomizationState;
  if(kind==="avatar"){s.avatarFile=file;s.avatarUrl=url;}
  else if(kind==="banner"){s.bannerFile=file;s.bannerUrl=url;}
  else{s.watermarkFile=file;s.watermarkUrl=url;}
  renderChannelCustomization("profile");
});

const DAILY_UPLOAD_LIMITS = Object.freeze({ shorts: 5, audios: 5, longVideos: 2 });

function pakistanCurrentDayRange() {
  const shifted = new Date(Date.now() + 5 * 60 * 60 * 1000);
  const startUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 5 * 60 * 60 * 1000;
  return {
    start: new Date(startUtc).toISOString(),
    end: new Date(startUtc + 24 * 60 * 60 * 1000).toISOString()
  };
}

async function getDailyUploadUsage(userId = currentSession?.user?.id) {
  if (!userId) throw new Error("Please sign in to check your daily upload allowance.");
  const range = pakistanCurrentDayRange();
  const [shorts, longVideos, audios] = await Promise.all([
    supabase.from("videos").select("id", { count: "exact", head: true })
      .eq("user_id", userId).eq("is_live", false).eq("is_short", true)
      .gte("created_at", range.start).lt("created_at", range.end),
    supabase.from("videos").select("id", { count: "exact", head: true })
      .eq("user_id", userId).eq("is_live", false).eq("is_short", false)
      .gte("created_at", range.start).lt("created_at", range.end),
    supabase.from("music_tracks").select("id", { count: "exact", head: true })
      .eq("user_id", userId).gte("created_at", range.start).lt("created_at", range.end)
  ]);
  for (const result of [shorts, longVideos, audios]) {
    if (result.error) throw new Error("Could not verify today's upload allowance: " + result.error.message);
  }
  return {
    shorts: shorts.count || 0,
    longVideos: longVideos.count || 0,
    audios: audios.count || 0
  };
}

function dailyUploadLimitMessage(error) {
  const raw = String(error?.message || error || "");
    const match = raw.match(/DAILY_UPLOAD_LIMIT:(SHORT|LONG_VIDEO|AUDIO):(\d+)/i);
  if (!match) return raw || "Upload failed.";
  const labels = { SHORT: "Shorts", LONG_VIDEO: "long videos", AUDIO: "audio tracks" };
  return "Daily limit reached: you can upload up to " + match[2] + " " + labels[match[1].toUpperCase()] + " per day. The limit resets at midnight Pakistan time.";
}

const websiteUploadQueue = [];
let websiteUploadBusy = false;

function parseVideoTags(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(/[,،]/);
  const seen = new Set();
  return values.map(tag => String(tag || "").trim()).filter(tag => {
    const key = tag.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toLocalDateTimeInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = number => String(number).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) +
    "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function uploadQueueStatus(item) {
  if (item.status === "done") {
    if (item.visibility === "draft") return "Uploaded · Draft saved";
    if (item.visibility === "scheduled") return "Uploaded · scheduled";
    return "Uploaded · awaiting review";
  }
  return item.status === "uploading" ? "Uploading…" : item.status === "error" ? "Failed" : "Ready";
}

function renderWebsiteUploadQueue() {
  const list = $("#upload-queue-list");
  if (!list) return;
  list.innerHTML = websiteUploadQueue.map((item, index) =>
    '<button type="button" class="upload-queue-item" data-upload-edit="' + index + '">' +
      '<span class="upload-queue-thumb">▶</span><span class="upload-queue-copy"><strong>' + safe(item.title || item.file.name) +
      '</strong><small>' + safe(uploadQueueStatus(item)) + '</small></span><span class="upload-queue-state">' +
      (item.status === "done" ? "✓" : item.status === "error" ? "!" : "›") + '</span></button>'
  ).join("");
  const count = $("#upload-queue-count");
  if (count) count.textContent = websiteUploadQueue.filter(x => x.status === "done").length + "/" + websiteUploadQueue.length;
  const panel = $("#upload-queue-panel");
  if (panel) panel.hidden = websiteUploadQueue.length === 0;
}

function openUploadDetails(index) {
  const item = websiteUploadQueue[index];
  if (!item) return;
  let panel = $("#upload-details-dialog");
  if (!panel) {
    panel = document.createElement("dialog");
    panel.id = "upload-details-dialog";
    panel.className = "upload-details-dialog";
    panel.innerHTML = '<form id="upload-details-form" class="upload-details-form">' +
      '<div class="upload-dialog-heading"><h2>Video details</h2><button type="button" id="close-upload-details">×</button></div>' +
      '<video id="upload-details-preview" controls playsinline></video>' +
      '<label>Title<input name="title" maxlength="150" required></label>' +
      '<label>Description<textarea name="description" rows="5" maxlength="5000"></textarea></label>' +
      '<label>Hashtags<input name="hashtags" maxlength="500" placeholder="#MeoTube #Video"></label>' +
      '<label>Tags<input name="tags" maxlength="1000" placeholder="gaming, music, tutorial"></label>' +
      '<label>Category<select name="category"><option>General</option><option>Music</option><option>Islamic</option><option>Gaming</option><option>Live</option><option>Movies</option><option>Dramas</option><option>Live TV</option></select></label>' +
      '<label>Visibility<select name="visibility"><option value="draft">Draft (default)</option><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="scheduled">Schedule</option><option value="private">Private</option></select></label>' +
      '<div data-schedule-fields hidden><label>Publish date and time<input name="scheduled_at" type="datetime-local"></label><small>Scheduled time uses your device’s local time. The video remains hidden until its scheduled time and review approval.</small></div>' +
      '<p class="upload-details-visibility-note">Public and scheduled videos become visible only after required review is complete.</p>' +
      '<label>Audience<select name="made_for_kids"><option value="false">No, it’s not made for kids</option><option value="true">Yes, it’s made for kids</option></select></label>' +
      '<label>Thumbnail (optional)<input name="thumbnail" type="file" accept="image/jpeg,image/png,image/webp"></label>' +
      '<label class="upload-checkbox"><input name="is_short" type="checkbox"> Upload as a Short</label>' +
      '<p id="upload-details-message" role="status"></p>' +
      '<div class="action-dialog-buttons"><button type="button" id="cancel-upload-details" class="library-action">Cancel</button><button type="submit" class="library-action primary">Save details</button></div>' +
      '</form>';
    document.body.appendChild(panel);
    $("#close-upload-details").addEventListener("click", () => panel.close());
    $("#cancel-upload-details").addEventListener("click", () => panel.close());
    const syncScheduleFields = () => {
      const form = $("#upload-details-form");
      const scheduled = form.elements.visibility.value === "scheduled";
      const fields = panel.querySelector("[data-schedule-fields]");
      if (fields) fields.hidden = !scheduled;
      form.elements.scheduled_at.required = scheduled;
    };
    $("#upload-details-form").elements.visibility.addEventListener("change", syncScheduleFields);
    $("#upload-details-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const current = websiteUploadQueue[Number(panel.dataset.index)];
      if (!current) return;
      current.title = form.elements.title.value.trim();
      current.description = form.elements.description.value.trim();
      current.hashtags = form.elements.hashtags.value.trim();
      current.tags = form.elements.tags.value.trim();
      current.category = form.elements.category.value;
      const nextVisibility = form.elements.visibility.value;
      let scheduledAt = null;
      if (nextVisibility === "scheduled") {
        const localSchedule = form.elements.scheduled_at.value;
        const scheduleDate = localSchedule ? new Date(localSchedule) : null;
        if (!scheduleDate || Number.isNaN(scheduleDate.getTime()) || scheduleDate <= new Date()) {
          alert("Choose a valid future date and time for the scheduled video.");
          return;
        }
        scheduledAt = scheduleDate.toISOString();
      }
      current.visibility = nextVisibility;
      current.scheduled_at = scheduledAt;
      current.made_for_kids = form.elements.made_for_kids.value === "true";
      current.is_short = form.elements.is_short.checked;
      current.thumbnail = form.elements.thumbnail.files?.[0] || current.thumbnail || null;
      $("#upload-details-message").textContent = "Details saved for this upload.";
      renderWebsiteUploadQueue();
      setTimeout(() => { if (panel.open) panel.close(); }, 450);
    });
  }
  panel.dataset.index = String(index);
  const form = $("#upload-details-form");
  form.reset();
  form.elements.title.value = item.title;
  form.elements.description.value = item.description;
  form.elements.hashtags.value = item.hashtags;
  form.elements.tags.value = item.tags;
  form.elements.category.value = item.category;
  form.elements.visibility.value = item.visibility || "draft";
  form.elements.scheduled_at.value = toLocalDateTimeInput(item.scheduled_at);
  const scheduleFields = panel.querySelector("[data-schedule-fields]");
  if (scheduleFields) scheduleFields.hidden = form.elements.visibility.value !== "scheduled";
  form.elements.scheduled_at.required = form.elements.visibility.value === "scheduled";
  form.elements.made_for_kids.value = String(item.made_for_kids);
  form.elements.is_short.checked = item.is_short;
  const preview = $("#upload-details-preview");
  if (item.previewUrl) preview.src = item.previewUrl;
  $("#upload-details-message").textContent = "";
  panel.showModal();
}

async function uploadOneWebsiteVideo(item) {
  const userId = currentSession.user.id;
  const videoId = crypto.randomUUID();
  const extensions = {"video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov"};
  const ext = extensions[item.file.type];
  const videoPath = userId + "/" + videoId + "/source." + ext;
  let thumbnailPath = null;
  let videoUploaded = false;
  item.status = "uploading";
  item.error = "";
  renderWebsiteUploadQueue();
  try {
    const usage = await getDailyUploadUsage(userId);
    const quotaKey = item.is_short ? "shorts" : "longVideos";
    const quotaLimit = DAILY_UPLOAD_LIMITS[quotaKey];
    if (usage[quotaKey] >= quotaLimit) {
      throw new Error("Daily limit reached: " + (item.is_short ? "5 Shorts" : "2 long videos") + " per day. The limit resets at midnight Pakistan time.");
    }
    const videoUpload = await supabase.storage.from("MeoTube-videos").upload(videoPath, item.file, {
      cacheControl:"3600", contentType:item.file.type, upsert:false
    });
    if (videoUpload.error) throw new Error(videoUpload.error.message);
    videoUploaded = true;
    let thumbnailUrl = null;
    if (item.thumbnail) {
      const types = {"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};
      const thumbExt = types[item.thumbnail.type];
      if (!thumbExt || item.thumbnail.size > 5 * 1024 * 1024) throw new Error("Thumbnail must be JPG, PNG or WebP and no larger than 5 MB.");
      thumbnailPath = userId + "/" + videoId + "/thumbnail." + thumbExt;
      const thumb = await supabase.storage.from("meotube-thumbnails").upload(thumbnailPath,item.thumbnail,{
        cacheControl:"3600",contentType:item.thumbnail.type,upsert:false
      });
      if (thumb.error) throw new Error(thumb.error.message);
      thumbnailUrl = supabase.storage.from("meotube-thumbnails").getPublicUrl(thumbnailPath).data.publicUrl;
    }
    const channel = await supabase.from("channels").select("id").eq("user_id",userId).limit(1).maybeSingle();
    if (channel.error) throw new Error(channel.error.message);
    const inserted = await supabase.from("videos").insert({
      id:videoId,user_id:userId,title:item.title,description:item.description,
      category:item.category,hashtags:item.hashtags,tags:parseVideoTags(item.tags).join(", "),
      visibility:item.visibility === "scheduled" ? "public" : (item.visibility || "draft"),
      scheduled_at:item.visibility === "scheduled" ? item.scheduled_at : null,
      made_for_kids:item.made_for_kids,
      video_url:videoPath,thumbnail_url:thumbnailUrl,channel_id:channel.data?.id || null,
      status:"pending_review",moderation_status:"pending",copyright_status:"pending",
      is_short:item.is_short,views_count:0
    });
    if (inserted.error) throw new Error(inserted.error.message);
    item.status = "done";
  } catch(error) {
    if (thumbnailPath) await supabase.storage.from("meotube-thumbnails").remove([thumbnailPath]).catch(() => {});
    if (videoUploaded) await supabase.storage.from("MeoTube-videos").remove([videoPath]).catch(() => {});
    item.status = "error";
    item.error = dailyUploadLimitMessage(error) || "Upload failed.";
    console.error("MeoTube upload item:",error);
  }
  renderWebsiteUploadQueue();
}

async function startWebsiteUploadQueue() {
  if (websiteUploadBusy) return;
  if (!currentSession?.user?.id) { await startGoogleSignIn(); return; }
  if (!websiteUploadQueue.length) return;
  const invalid = websiteUploadQueue.find(x => !x.title.trim());
  if (invalid) {
    alert("Please open each video and add its title before uploading.");
    return;
  }
  try {
    const usage = await getDailyUploadUsage();
    const pending = websiteUploadQueue.filter(item => item.status !== "done");
    const neededShorts = pending.filter(item => item.is_short).length;
    const neededLong = pending.filter(item => !item.is_short).length;
    if (usage.shorts + neededShorts > DAILY_UPLOAD_LIMITS.shorts ||
        usage.longVideos + neededLong > DAILY_UPLOAD_LIMITS.longVideos) {
      alert("Today's remaining allowance: " + Math.max(0, DAILY_UPLOAD_LIMITS.shorts - usage.shorts) + " Shorts and " + Math.max(0, DAILY_UPLOAD_LIMITS.longVideos - usage.longVideos) + " long videos. Your current queue exceeds this allowance. The limits reset at midnight Pakistan time.");
      return;
    }
  } catch (error) {
    alert(dailyUploadLimitMessage(error));
    return;
  }
  websiteUploadBusy = true;
  const button = $("#start-upload-queue");
  if (button) { button.disabled = true; button.textContent = "Uploading…"; }
  for (const item of websiteUploadQueue) {
    if (item.status === "done") continue;
    await uploadOneWebsiteVideo(item);
  }
  websiteUploadBusy = false;
  if (button) { button.disabled = false; button.textContent = "Upload all"; }
  renderWebsiteUploadQueue();
}

document.addEventListener("submit", async (event) => {
  if (event.target.id === "video-upload-form") {
    event.preventDefault();
    const picker = event.target.elements.videos;
    const files = Array.from(picker.files || []);
    if (!files.length) return;
    if (files.length > 5) { alert("Select up to 5 videos at once."); return; }
    if (websiteUploadQueue.length + files.length > 5) { alert("The upload queue supports a maximum of 5 videos."); return; }
    for (const file of files) {
      if (!videoFileMime(file)) { alert("Choose MP4, WebM or MOV video files only. Audio files are not accepted here."); return; }
      if (file.size > 100 * 1024 * 1024) { alert(file.name + " is larger than 100 MB."); return; }
    }
    const channelId = activeChannelData?.channel?.id || headerAccountProfile?.channelId || "default";
    let uploadDefaults = {};
    try { uploadDefaults = JSON.parse(localStorage.getItem("meotube_upload_defaults_" + channelId) || "{}"); } catch (_) {}
    const defaultCategoryMap = {
      music:"Music", gaming:"Gaming", film:"Movies", people:"General", entertainment:"General",
      education:"General", news:"General", sports:"General", howto:"General", science:"General"
    };
    const defaultCategory = defaultCategoryMap[String(uploadDefaults.category || "").toLowerCase()] || "General";
    const defaultTags = parseVideoTags(uploadDefaults.tags).join(", ");
    for (const file of files) {
      websiteUploadQueue.push({
        file, title:file.name.replace(/\.[^.]+$/,""), description:uploadDefaults.description || "",
        hashtags:"",tags:defaultTags,category:defaultCategory,visibility:"draft",scheduled_at:null,
        made_for_kids:false,is_short:false,thumbnail:null,status:"ready",
        previewUrl:URL.createObjectURL(file)
      });
    }
    renderWebsiteUploadQueue();
    event.target.reset();
    $("#video-upload-dialog").close();
    $("#upload-queue-panel").hidden = false;
  }
  if (event.target.id === "music-upload-form") {
    event.preventDefault();
    await startMusicUploadQueue(event.target);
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
  saveRoute({ page: view, category: category === "All" ? null : category }, "push");
  if (shortsShelf) shortsShelf.hidden = category !== "All" || view !== "home";
  document.querySelectorAll("[data-category]").forEach((chip) => chip.classList.toggle("selected", chip === b));
  loadVideos();
}));

$("#search-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const term = $("#search-input").value.trim();
  if (!term) return;
  saveRoute({ page: "search", q: term }, "push");
  await runGlobalSearch(term);
});

$("#header-profile")?.addEventListener("click", async (event) => {
  event.stopPropagation();
  if (!currentSession) { await startGoogleSignIn(); return; }
  const menu = $("#account-menu");
  if (menu && !menu.hidden) closeAccountMenu();
  else openAccountMenu();
});

document.addEventListener("click", (event) => {
  const actionButton = event.target.closest("[data-account-action]");
  if (actionButton) {
    event.preventDefault();
    handleAccountMenuAction(actionButton.dataset.accountAction);
    return;
  }
  if (!event.target.closest("#account-menu") && !event.target.closest("#header-profile")) closeAccountMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeAccountMenu();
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


const uploadQueuePanel = document.createElement("section");
uploadQueuePanel.id = "upload-queue-panel";
uploadQueuePanel.className = "upload-queue-panel";
uploadQueuePanel.hidden = true;
uploadQueuePanel.innerHTML = '<header><strong>Uploads</strong><span id="upload-queue-count">0/0</span><button type="button" id="upload-queue-toggle" aria-label="Minimize uploads">−</button></header><div id="upload-queue-list"></div><button type="button" id="start-upload-queue" class="library-action primary">Upload all</button>';
document.body.appendChild(uploadQueuePanel);
$("#upload-queue-toggle").addEventListener("click",()=>uploadQueuePanel.classList.toggle("minimized"));
$("#upload-queue-list").addEventListener("click",event=>{
  const row=event.target.closest("[data-upload-edit]");
  if(row) openUploadDetails(Number(row.dataset.uploadEdit));
});
$("#start-upload-queue").addEventListener("click",startWebsiteUploadQueue);

async function openUploadDialog() {
  if (!currentSession?.user?.id) { await startGoogleSignIn(); return; }
  let channelId = activeChannelData?.channel?.id || null;
  if (!channelId) {
    const ownChannel = await supabase.from("channels").select("id").eq("user_id",currentSession.user.id).limit(1).maybeSingle();
    channelId = ownChannel.data?.id || null;
  }
  if (!channelId) { alert("Create or open your MeoTube channel before uploading."); return; }
  const agreementStatus = await supabase.rpc("get_my_platform_agreement_status",{p_channel_id:channelId});
  if (agreementStatus.error) { alert("Creator agreement status could not be checked: "+agreementStatus.error.message); return; }
  const creatorAgreement = (agreementStatus.data||[]).find(item=>item.agreement_type==="creator_agreement");
  if (!creatorAgreement?.accepted) {
    openStudioSettings(channelId);
    setTimeout(()=>document.querySelector('[data-settings-category="agreements"]')?.click(),0);
    alert("Please accept the current Creator Agreement in Settings → Agreements before uploading.");
    return;
  }
  let dialog = $("#video-upload-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "video-upload-dialog";
    dialog.className = "action-dialog upload-dialog";
    dialog.innerHTML = '<form id="video-upload-form" class="action-dialog-form"><div class="upload-dialog-heading"><h3>Upload videos</h3><button id="close-video-upload" type="button" aria-label="Close">×</button></div>' +
      '<div class="upload-drop-area"><div class="upload-arrow">⬆</div><p>Drag and drop video files to upload</p><label class="select-files-button">Select files<input name="videos" type="file" accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime" multiple required></label><small>Choose 1 to 5 videos · MP4, WebM or MOV · Max 100 MB each</small></div>' +
      '<p id="video-upload-message" role="status"></p><div class="action-dialog-buttons"><button id="cancel-video-upload" type="button" class="library-action">Close</button><button id="submit-video-upload" type="submit" class="library-action primary">Add to upload list</button></div></form>';
    document.body.appendChild(dialog);
    $("#close-video-upload").addEventListener("click", () => dialog.close());
    $("#cancel-video-upload").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    const picker=$("#video-upload-form").elements.videos;
    picker.addEventListener("change",()=>{$("#video-upload-message").textContent=picker.files.length+" video(s) selected.";});
    const area=dialog.querySelector(".upload-drop-area");
    area.addEventListener("dragover",e=>{e.preventDefault();area.classList.add("dragging");});
    area.addEventListener("dragleave",()=>area.classList.remove("dragging"));
    area.addEventListener("drop",e=>{
      e.preventDefault();area.classList.remove("dragging");
      const dt=new DataTransfer();
      Array.from(e.dataTransfer.files).filter(x=>videoFileMime(x)).slice(0,5).forEach(x=>dt.items.add(x));
      picker.files=dt.files;
      $("#video-upload-message").textContent=picker.files.length+" video(s) selected.";
    });
  }
  $("#video-upload-message").textContent="";
  $("#video-upload-form").reset();
  dialog.showModal();
}

async function openMusicUploadDialog(selectedFiles = null, directUpload = false) {
  if (!currentSession?.user?.id) { await startGoogleSignIn(); return; }
  const userId = currentSession.user.id;
  let channel = activeChannelData?.channel?.user_id === userId ? activeChannelData.channel : null;
  if (!channel) {
    const result = await supabase.from("channels").select("id,channel_name").eq("user_id", userId).order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (result.error || !result.data) { alert("Create your MeoTube channel before uploading music."); return; }
    channel = result.data;
  }
  const agreementStatus = await supabase.rpc("get_my_platform_agreement_status", { p_channel_id: channel.id });
  if (agreementStatus.error) { alert("Creator agreement status could not be checked: " + agreementStatus.error.message); return; }
  const creatorAgreement = (agreementStatus.data || []).find(item => item.agreement_type === "creator_agreement");
  if (!creatorAgreement?.accepted) {
    openStudioSettings(channel.id);
    setTimeout(() => document.querySelector('[data-settings-category="agreements"]')?.click(), 0);
    alert("Please accept the current Creator Agreement in Settings → Agreements before uploading.");
    return;
  }
  if (!selectedFiles) {
    let pickerDialog = $("#music-file-picker-dialog");
    if (!pickerDialog) {
      pickerDialog = document.createElement("dialog");
      pickerDialog.id = "music-file-picker-dialog";
      pickerDialog.className = "action-dialog upload-dialog music-file-picker-dialog";
      pickerDialog.innerHTML = '<form id="music-file-picker-form" class="action-dialog-form"><div class="upload-dialog-heading"><h3>Upload Music</h3><button type="button" id="close-music-file-picker" aria-label="Close">×</button></div>' +
        '<div class="upload-drop-area"><div class="upload-arrow">↑</div><p>Drag and drop audio files to upload</p><label class="select-files-button">Select files<input name="audio" type="file" accept=".mp3,.m4a,.aac,.flac,.ogg,.opus,.wav,.webm,audio/mpeg,audio/mp4,audio/aac,audio/flac,audio/ogg,audio/opus,audio/wav,audio/webm" multiple required></label><small>Choose 1 to 5 audio files · MP3, M4A, AAC, FLAC, OGG, OPUS, WAV or WebM · Max 100 MB each</small></div>' +
        '<label class="music-rights-confirm"><input name="rights_confirmed" type="checkbox" required> I confirm that I own these audio files or have permission to upload and share them.</label><p id="music-file-picker-message" role="status"></p><div class="action-dialog-buttons"><button id="cancel-music-file-picker" type="button" class="library-action">Close</button><button id="add-music-to-upload-list" type="button" class="library-action primary" disabled>Select audio files</button></div></form>';
      document.body.appendChild(pickerDialog);
      const pickerForm = $("#music-file-picker-form");
      const picker = pickerForm.elements.audio;
      const chooseFiles = () => {
        if (!pickerForm.elements.rights_confirmed.checked) {
          $("#music-file-picker-message").textContent = "Please confirm that you own these audio files or have permission to upload them.";
          return;
        }
        picker.click();
      };
      const selectButton = $("#add-music-to-upload-list");
      const rightsCheck = pickerForm.elements.rights_confirmed;
      rightsCheck.addEventListener("change", () => { selectButton.disabled = !rightsCheck.checked; });
      selectButton.addEventListener("click", chooseFiles);
      picker.addEventListener("change", async () => {
        const files = Array.from(picker.files || []);
        const message = $("#music-file-picker-message");
        if (!files.length) return;
        if (files.length < 1 || files.length > 5) { message.textContent = "Choose between 1 and 5 audio files."; picker.value = ""; return; }
        for (const file of files) {
          if (!musicFileMime(file)) { message.textContent = file.name + ": choose an audio-only file (MP3, M4A, AAC, FLAC, OGG, OPUS, WAV or audio WebM). Video files are not accepted."; picker.value = ""; return; }
          if (file.size > 100 * 1024 * 1024) { message.textContent = file.name + " is larger than 100 MB."; picker.value = ""; return; }
        }
        picker.disabled = true;
        pickerDialog.close();
        await openMusicUploadDialog(files, true);
        picker.disabled = false;
        picker.value = "";
      });
      $("#close-music-file-picker").addEventListener("click", () => pickerDialog.close());
      $("#cancel-music-file-picker").addEventListener("click", () => pickerDialog.close());
      pickerDialog.addEventListener("click", event => { if (event.target === pickerDialog) pickerDialog.close(); });
      const area = pickerDialog.querySelector(".upload-drop-area");
      area.addEventListener("click", event => {
        if (!event.target.closest(".select-files-button")) chooseFiles();
      });
      area.addEventListener("dragover", event => { event.preventDefault(); area.classList.add("dragging"); });
      area.addEventListener("dragleave", () => area.classList.remove("dragging"));
      area.addEventListener("drop", async event => {
        event.preventDefault(); area.classList.remove("dragging");
        const transfer = new DataTransfer();
        Array.from(event.dataTransfer.files).filter(file => musicFileMime(file)).slice(0, 5).forEach(file => transfer.items.add(file));
        picker.files = transfer.files;
        const files = Array.from(picker.files || []);
        if (!files.length) { $("#music-file-picker-message").textContent = "Choose audio files only."; return; }
        for (const file of files) {
          if (file.size > 100 * 1024 * 1024) { $("#music-file-picker-message").textContent = file.name + " is larger than 100 MB."; return; }
        }
        pickerDialog.close();
        await openMusicUploadDialog(files, true);
      });
    }
    $("#music-file-picker-form").reset();
    $("#music-file-picker-message").textContent = "";
    pickerDialog.showModal();
    return;
  }
  let dialog = $("#music-upload-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "music-upload-dialog";
    dialog.className = "action-dialog upload-dialog music-upload-dialog";
    dialog.innerHTML = '<form id="music-upload-form" class="action-dialog-form">' +
      '<div class="upload-dialog-heading"><h3>Upload Music</h3><button type="button" id="close-music-upload" aria-label="Close">×</button></div>' +
      '<p class="music-upload-note">Upload one or more audio files for your channel. Each filename is used as its track title.</p>' +
      '<label class="music-file-picker">Audio files (select multiple)<input name="audio" type="file" accept=".mp3,.m4a,.aac,.flac,.ogg,.opus,.wav,.webm,audio/*" multiple required></label>' +
      '<p class="music-upload-note">Each filename becomes that track’s title. Tracks upload one by one.</p>' +
      '<label>Artist<input name="artist" type="text" maxlength="150" required></label>' +
      '<label>Album (optional)<input name="album" type="text" maxlength="150"></label>' +
      '<label>Description<textarea name="description" rows="4" maxlength="5000"></textarea></label>' +
      '<label>Category<select name="category"><option>Music</option><option>Islamic</option><option>General</option></select></label>' +
      '<label>Visibility<select name="visibility"><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option><option value="draft">Draft</option></select></label>' +
      '<label class="music-cover-picker">Thumbnail / Cover image<input name="cover" type="file" accept="image/jpeg,image/png,image/webp"></label>' +
      '<img id="music-cover-preview" class="music-cover-preview" alt="Selected music thumbnail" hidden>' +
      '<label class="music-rights-confirm"><input name="rights_confirmed" type="checkbox" required> I confirm that I own this audio or have permission to upload and share it.</label>' +
      '<p id="music-upload-message" role="status"></p>' +
      '<div class="action-dialog-buttons"><button type="button" id="cancel-music-upload" class="library-action">Cancel</button><button type="submit" id="submit-music-upload" class="library-action primary">Upload Music</button></div>' +
      '</form>';
    document.body.appendChild(dialog);
    $("#close-music-upload").addEventListener("click", () => dialog.close());
    $("#cancel-music-upload").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    const form = $("#music-upload-form");
    form.elements.audio.addEventListener("change", () => {
      const files = Array.from(form.elements.audio.files || []);
      $("#music-upload-message").textContent = files.length ? files.length + " audio file(s) selected." : "";
    });
    form.elements.cover.addEventListener("change", () => {
      const file = form.elements.cover.files?.[0];
      const preview = $("#music-cover-preview");
      if (!file) { preview.hidden = true; preview.removeAttribute("src"); return; }
      if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
      preview.dataset.objectUrl = URL.createObjectURL(file);
      preview.src = preview.dataset.objectUrl;
      preview.hidden = false;
    });
  }
  const form = $("#music-upload-form");
  form.reset();
  const audioTransfer = new DataTransfer();
  selectedFiles.forEach(file => audioTransfer.items.add(file));
  form.elements.audio.files = audioTransfer.files;
  $("#music-upload-message").textContent = selectedFiles.length + " audio file(s) selected. Add track details and continue.";
  let musicDefaults = {};
  try { musicDefaults = JSON.parse(localStorage.getItem("meotube_music_defaults_" + channel.id) || "{}"); } catch (_) {}
  form.elements.artist.value = musicDefaults.artist || channel.channel_name || "MeoTube";
  form.elements.album.value = musicDefaults.album || "";
  form.elements.description.value = musicDefaults.description || "";
  form.elements.category.value = musicDefaults.category || "Music";
  $("#music-cover-preview").hidden = true;
  $("#music-cover-preview").removeAttribute("src");
  $("#music-upload-message").textContent = "";
  dialog.dataset.channelId = channel.id;
  if (directUpload) {
    await startMusicUploadQueue(form);
    return;
  }
  dialog.showModal();
}
function musicFileMime(file) {
  const ext = String(file.name || "").split(".").pop().toLowerCase();
  const types = {
    mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac",
    flac: "audio/flac", ogg: "audio/ogg", opus: "audio/opus",
    wav: "audio/wav", webm: "audio/webm"
  };
  const expected = types[ext] || "";
  if (!expected) return "";
  const actual = String(file.type || "").toLowerCase();
  return !actual || (actual.startsWith("audio/") && !actual.startsWith("video/")) ? expected : "";
}

function videoFileMime(file) {
  const ext = String(file.name || "").split(".").pop().toLowerCase();
  const types = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
  const expected = types[ext] || "";
  const actual = String(file.type || "").toLowerCase();
  return expected && (!actual || actual === expected) ? expected : "";
}
const musicUploadQueue = [];
let musicUploadBusy = false;

function ensureMusicUploadQueuePanel() {
  let panel = $("#music-upload-queue-panel");
  if (panel) return panel;
  panel = document.createElement("section");
  panel.id = "music-upload-queue-panel";
  panel.className = "upload-queue-panel music-upload-queue-panel";
  panel.hidden = true;
  panel.innerHTML = '<header><strong>Music uploads</strong><span id="music-upload-queue-count">0/0</span><button type="button" id="music-upload-queue-toggle" aria-label="Minimize music uploads">−</button></header><div id="music-upload-queue-list"></div>';
  document.body.appendChild(panel);
  $("#music-upload-queue-toggle").addEventListener("click", () => panel.classList.toggle("minimized"));
  $("#music-upload-queue-list").addEventListener("click", event => {
    const row = event.target.closest("[data-music-queue-index]");
    if (!row) return;
    const item = musicUploadQueue[Number(row.dataset.musicQueueIndex)];
    if (item) openMusicUploadDetails(item);
  });
  return panel;
}

function renderMusicUploadQueue() {
  const panel = ensureMusicUploadQueuePanel();
  $("#music-upload-queue-list").innerHTML = musicUploadQueue.map(item => {
    const progress = Math.max(0, Math.min(100, Number(item.progress) || 0));
    const showProgress = item.status === "uploading" || item.status === "done";
    return '<button type="button" class="upload-queue-item music-upload-queue-item" data-music-queue-index="' + musicUploadQueue.indexOf(item) + '" aria-label="Edit audio details: ' + safe(item.title) + '"><span class="upload-queue-thumb">♫</span><span class="upload-queue-copy"><strong>' +
      safe(item.title) + '</strong><small>' + safe(item.status === "done" ? "Uploaded · published · Copyright status pending" :
        item.status === "uploading" ? (item.stage || "Uploading…") + " " + progress + "%" :
        item.status === "error" ? "Failed: " + (item.error || "Upload failed") : "Waiting") +
      '</small>' + (showProgress ? '<span class="music-upload-progress"><span style="width:' + (item.status === "done" ? 100 : progress) + '%"></span></span>' : '') +
      '</span><span class="upload-queue-state">' +
      (item.status === "done" ? "✓" : item.status === "error" ? "!" : item.status === "uploading" ? "…" : "•") +
      '</span></button>';
  }).join("");
  $("#music-upload-queue-count").textContent =
    musicUploadQueue.filter(item => item.status === "done").length + "/" + musicUploadQueue.length;
  panel.hidden = musicUploadQueue.length === 0;
}

function openMusicUploadDetails(item) {
  let dialog = $("#music-upload-details-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "music-upload-details-dialog";
    dialog.className = "action-dialog music-upload-dialog";
    dialog.innerHTML =
      '<form id="music-upload-details-form" class="action-dialog-form">' +
      '<div class="upload-dialog-heading"><h3>Audio details</h3><button type="button" id="close-music-upload-details" aria-label="Close">×</button></div>' +
      '<label>Title<input name="title" type="text" maxlength="180" required></label>' +
      '<label>Description<textarea name="description" rows="5" maxlength="5000"></textarea></label>' +
      '<label>Artist<input name="artist" type="text" maxlength="180" required></label>' +
      '<label>Album<input name="album" type="text" maxlength="180"></label>' +
      '<label>Tags (comma separated)<input name="tags" type="text" maxlength="1000"></label>' +
      '<label>Category<select name="category"><option>Music</option><option>Islamic</option><option>General</option></select></label>' +
      '<p id="music-upload-details-status" role="status"></p>' +
      '<div class="action-dialog-buttons"><button type="button" id="cancel-music-upload-details" class="library-action">Close</button><button type="submit" class="library-action primary">Save details</button></div>' +
      '</form>';
    document.body.appendChild(dialog);
    $("#close-music-upload-details").addEventListener("click", () => dialog.close());
    $("#cancel-music-upload-details").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    $("#music-upload-details-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const activeItem = dialog._musicUploadItem;
      if (!activeItem) return;
      const submit = form.querySelector('button[type="submit"]');
      const message = $("#music-upload-details-status");
      const values = {
        title: form.elements.title.value.trim(),
        description: form.elements.description.value.trim(),
        artist: form.elements.artist.value.trim(),
        album: form.elements.album.value.trim(),
        tags: form.elements.tags.value.split(/[,،]/).map(tag => tag.trim()).filter(Boolean),
        category: form.elements.category.value
      };
      if (!values.title || !values.artist) { message.textContent = "Title and artist are required."; return; }
      submit.disabled = true;
      message.textContent = "Saving…";
      Object.assign(activeItem, values);
      try {
        if (activeItem.rowSaved && activeItem.trackId) {
          const result = await supabase.from("music_tracks").update(values)
            .eq("id", activeItem.trackId).eq("user_id", currentSession.user.id);
          if (result.error) throw new Error(result.error.message);
        }
        message.textContent = activeItem.rowSaved ? "Audio details updated." : "Details saved. They will be included when this upload finishes.";
        renderMusicUploadQueue();
        if (typeof activeItem.onSaved === "function") activeItem.onSaved();
        submit.disabled = false;
      } catch (error) {
        message.textContent = "Could not save details: " + (error.message || "Unknown error");
        submit.disabled = false;
      }
    });
  }
  if (item.id && !item.trackId) item.trackId = item.id;
  if (item.id) item.rowSaved = true;
  dialog._musicUploadItem = item;
  const form = $("#music-upload-details-form");
  form.elements.title.value = item.title || "";
  form.elements.description.value = item.description || "";
  form.elements.artist.value = item.artist || "";
  form.elements.album.value = item.album || "";
  form.elements.tags.value = Array.isArray(item.tags) ? item.tags.join(", ") : "";
  form.elements.category.value = item.category || "Music";
  $("#music-upload-details-status").textContent =
    item.status === "done" ? "Published audio · copyright status is shown separately." :
    item.status === "error" ? "Upload failed: " + (item.error || "Please retry the upload.") :
    "Upload status: " + (item.stage || item.status || "Waiting");
  dialog.showModal();
}

function uploadMusicFileWithProgress(bucket, path, file, contentType, onProgress) {
  return new Promise(async (resolve, reject) => {
    try {
      const sessionResult = await supabase.auth.getSession();
      const accessToken = sessionResult.data?.session?.access_token;
      if (!accessToken) throw new Error("Your session expired. Please sign in again.");
      const encodedPath = path.split("/").map(encodeURIComponent).join("/");
      const endpoint = supabase.supabaseUrl.replace(/\/$/, "") +
        "/storage/v1/object/" + encodeURIComponent(bucket) + "/" + encodedPath;
      const xhr = new XMLHttpRequest();
      xhr.open("POST", endpoint, true);
      xhr.setRequestHeader("apikey", supabase.supabaseKey);
      xhr.setRequestHeader("Authorization", "Bearer " + accessToken);
      xhr.setRequestHeader("Content-Type", contentType);
      xhr.setRequestHeader("Cache-Control", "max-age=3600");
      xhr.setRequestHeader("x-upsert", "false");
      xhr.upload.addEventListener("progress", event => {
        if (event.lengthComputable && typeof onProgress === "function") {
          onProgress(Math.min(100, Math.round(event.loaded / event.total * 100)));
        }
      });
      xhr.addEventListener("load", () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          if (typeof onProgress === "function") onProgress(100);
          resolve({ data: xhr.responseText ? JSON.parse(xhr.responseText) : {}, error: null });
        } else {
          let message = "Storage upload failed (" + xhr.status + ").";
          try { message = JSON.parse(xhr.responseText).message || message; } catch (_) {}
          reject(new Error(message));
        }
      });
      xhr.addEventListener("error", () => reject(new Error("Network error while uploading the file.")));
      xhr.addEventListener("abort", () => reject(new Error("Upload was cancelled.")));
      xhr.send(file);
    } catch (error) { reject(error); }
  });
}

async function uploadOneMusicTrack(item) {
  const userId = currentSession.user.id;
  const trackId = item.trackId || crypto.randomUUID();
  item.trackId = trackId;
  const audioExt = item.file.name.split(".").pop().toLowerCase();
  const audioPath = userId + "/" + trackId + "." + audioExt;
  const coverExt = item.coverFile ? ({"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[item.coverFile.type]) : "";
  const coverPath = item.coverFile ? userId + "/covers/" + trackId + "." + coverExt : null;
  const bucket = "meotube-music-public";
  let audioUploaded = false, coverUploaded = false, rowSaved = false;
  item.status = "uploading";
  item.stage = "Checking daily allowance…";
  renderMusicUploadQueue();
  try {
    const usage = await getDailyUploadUsage(userId);
    if (usage.audios >= DAILY_UPLOAD_LIMITS.audios) {
      throw new Error("Daily limit reached: 5 audio tracks per day. The limit resets at midnight Pakistan time.");
    }
    item.stage = "Uploading audio…";
    renderMusicUploadQueue();
    const audioResult = await uploadMusicFileWithProgress(
      bucket, audioPath, item.file, musicFileMime(item.file),
      progress => { item.progress = progress; renderMusicUploadQueue(); }
    );
    if (audioResult.error) throw new Error(audioResult.error.message);
    audioUploaded = true;
    let coverUrl = "";
    if (item.coverFile) {
      item.stage = "Uploading cover…";
      renderMusicUploadQueue();
      item.progress = 0;
      const coverResult = await uploadMusicFileWithProgress(
        bucket, coverPath, item.coverFile, item.coverFile.type,
        progress => { item.progress = progress; renderMusicUploadQueue(); }
      );
      if (coverResult.error) throw new Error(coverResult.error.message);
      coverUploaded = true;
      coverUrl = supabase.storage.from(bucket).getPublicUrl(coverPath).data.publicUrl;
    }
    item.stage = "Saving details…";
    renderMusicUploadQueue();
    const duration = await Promise.race([
      readMusicDuration(item.file),
      new Promise(resolve => setTimeout(() => resolve(null), 1500))
    ]);
    const inserted = await supabase.from("music_tracks").insert({
      id: trackId, user_id: userId, channel_id: item.channelId,
      title: item.title, artist: item.artist, album: item.album,
      description: item.description, tags: item.tags || [],
      audio_url: supabase.storage.from(bucket).getPublicUrl(audioPath).data.publicUrl,
      cover_url: coverUrl, category: item.category,
      duration_seconds: duration, play_count: 0,
      visibility: item.visibility,
      status: "approved", moderation_status: "approved", copyright_status: "pending"
    });
    if (inserted.error) throw new Error(inserted.error.message);
    rowSaved = true;
    item.rowSaved = true;
    item.status = "done";
    item.progress = 100;
    item.stage = "";
    item.published = true;
  } catch (error) {
    if (!rowSaved) {
      if (coverUploaded) await supabase.storage.from(bucket).remove([coverPath]).catch(() => {});
      if (audioUploaded) await supabase.storage.from(bucket).remove([audioPath]).catch(() => {});
    }
    item.status = "error";
    item.error = dailyUploadLimitMessage(error) || "Music upload failed.";
    console.error("MeoTube music upload:", error);
  }
  renderMusicUploadQueue();
}

async function startMusicUploadQueue(form) {
  if (!currentSession?.user?.id) { await startGoogleSignIn(); return; }
  const files = Array.from(form.elements.audio.files || []);
  const coverFile = form.elements.cover.files?.[0] || null;
  const message = $("#music-upload-message");
  if (!files.length) { message.textContent = "Select at least one audio file."; return; }
  const channelId = $("#music-upload-dialog").dataset.channelId;
  if (!channelId) { message.textContent = "Your channel could not be found."; return; }
  try {
    const usage = await getDailyUploadUsage();
    const remaining = Math.max(0, DAILY_UPLOAD_LIMITS.audios - usage.audios);
    if (files.length > remaining) {
      message.textContent = "You can upload " + remaining + " more audio track(s) today. The daily limit is 5 and resets at midnight Pakistan time.";
      return;
    }
  } catch (error) {
    message.textContent = dailyUploadLimitMessage(error);
    return;
  }
  for (const file of files) {
    if (!musicFileMime(file)) { message.textContent = file.name + ": choose an audio-only file (MP3, M4A, AAC, FLAC, OGG, OPUS, WAV or audio WebM). Video files are not accepted."; return; }
    if (file.size > 100 * 1024 * 1024) { message.textContent = file.name + " is larger than 100 MB."; return; }
  }
  if (coverFile && (!["image/jpeg","image/png","image/webp"].includes(coverFile.type) || coverFile.size > 5 * 1024 * 1024)) {
    message.textContent = "Thumbnail must be JPG, PNG or WebP and no larger than 5 MB.";
    return;
  }
  let musicDefaults = {};
  try { musicDefaults = JSON.parse(localStorage.getItem("meotube_music_defaults_" + channelId) || "{}"); } catch (_) {}
  const common = {
    channelId, artist: form.elements.artist.value.trim(),
    album: form.elements.album.value.trim(), description: form.elements.description.value.trim(),
    category: form.elements.category.value, visibility: form.elements.visibility.value, coverFile,
    tags: Array.isArray(musicDefaults.tags) ? musicDefaults.tags : []
  };
  if (!common.artist) { message.textContent = "Enter an artist name."; return; }
  for (const file of files) {
    musicUploadQueue.push({
      ...common, file, title: (musicDefaults.title || "").trim() || file.name.slice(0, file.name.lastIndexOf(".") > 0 ? file.name.lastIndexOf(".") : file.name.length).trim() || file.name,
      status: "ready", error: "", stage: ""
    });
  }
  $("#music-upload-dialog").close();
  form.reset();
  $("#music-cover-preview").hidden = true;
  $("#music-cover-preview").removeAttribute("src");
  renderMusicUploadQueue();
  ensureMusicUploadQueuePanel().classList.remove("minimized");
  if (musicUploadBusy) return;
  musicUploadBusy = true;
  for (const item of musicUploadQueue) {
    if (item.status === "done") continue;
    await uploadOneMusicTrack(item);
  }
  musicUploadBusy = false;
  if (musicUploadQueue.some(item => item.status === "done")) {
    try {
      if (view === "home") await loadVideos();
      else if (view === "channel" && activeChannelData?.channel?.handle) {
        await loadChannelByHandle(activeChannelData.channel.handle, "music");
      }
    } catch (refreshError) { console.warn("Music upload refresh:", refreshError); }
  }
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
      '<button type="button" role="menuitem" data-upload-action="music"><span>Upload Music</span></button>' +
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
  } else if (action === "music") {
    await openMusicUploadDialog();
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

applyAccountPreferences();

if (supabase) {
  supabase.auth.getSession().then(({ data }) => updateAuthButton(data?.session || null));
  supabase.auth.onAuthStateChange((_event, session) => { updateAuthButton(session); updateNotificationBadge(0); if (["you","watch-later","subscriptions","playlists"].includes(view)) setView(view); });
}

function roleNameForInvite(role) {
  return ({manager:"Manager",editor:"Editor",editor_limited:"Editor (Limited)",viewer:"Viewer",viewer_limited:"Viewer (Limited)"}[role] || "team member");
}

async function restoreRouteFromUrl() {
  if (activeHls) { activeHls.destroy(); activeHls = null; }
  if (supabase) {
    const sessionResult = await supabase.auth.getSession();
    updateAuthButton(sessionResult.data?.session || null);
  }
  const params = currentRouteParams();
  const teamInviteToken = params.get("team_invite");
  if (teamInviteToken) {
    if (!currentSession) {
      showEmpty("Sign in to accept this team invitation", "Open the invitation email link again after signing in with the invited email address.");
      return;
    }
    const accepted = await supabase.rpc("channel_team_accept_invite",{p_token:teamInviteToken});
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("team_invite");
    window.history.replaceState({},document.title,cleanUrl.pathname+cleanUrl.search+cleanUrl.hash);
    if (accepted.error) {
      showEmpty("Invitation was not accepted",accepted.error.message);
    } else {
      showEmpty("Team invitation accepted","You now have "+safe(roleNameForInvite(accepted.data?.role))+" access to this MeoTube channel.");
    }
    return;
  }
  const audioId = params.get("audio");
  if (audioId) { await openMusicPlayer(audioId, false); return; }
  const videoId = params.get(WATCH_PARAM);
  grid.style.display = "";
  if (videoId) { await loadWatch(videoId); return; }
  const handle = params.get("channel");
  if (handle) { await loadChannelByHandle(handle, params.get("tab") || "home", params.get("studio") || ""); return; }
  channelCustomizationState = null;
  activeChannelData = null;
  const page = params.get("page") || "home";
  if (page === "my-videos") { document.body.classList.remove("studio-mode"); grid.classList.remove("channel-view-grid"); await loadOwnVideos(); return; }
  if (page === "liked-videos") { document.body.classList.remove("studio-mode"); await loadLikedVideos(); return; }
  if (page === "playlist") { document.body.classList.remove("studio-mode"); setView("playlists", { skipRoute: true }); return; }
  if (page === "search") {
    category = "All";
    setView("home", { skipRoute: true });
    const term = (params.get("q") || "").trim().toLowerCase();
    if (term) {
      $("#search-input").value = params.get("q") || "";
      await runGlobalSearch(term);
    }
    return;
  }
  category = params.get("category") || "All";
  document.querySelectorAll("[data-category]").forEach(chip => chip.classList.toggle("selected", chip.dataset.category === category));
  setView(page, { skipRoute: true });
}
window.addEventListener("popstate", restoreRouteFromUrl);
restoreRouteFromUrl();
