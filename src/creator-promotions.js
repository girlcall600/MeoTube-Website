const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, ch => ({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
}[ch]));

const statusLabel = (status) => ({
  pending_review:"Pending review", active:"Active", paused:"Paused",
  rejected:"Rejected", expired:"Expired", completed:"Completed"
}[status] || status || "Unknown");

export async function renderCreatorPromotions(host, channel, videos, supabase) {
  if (!host || host.dataset.loading === "yes") return;
  host.dataset.loading = "yes";
  host.innerHTML = '<div class="creator-promo-loading">Loading channel promotions…</div>';
  try {
    const [settingsResult, listResult] = await Promise.all([
      supabase.rpc("creator_promotion_settings_get"),
      supabase.rpc("creator_promotion_list", { p_channel_id: channel.id })
    ]);
    if (settingsResult.error) throw settingsResult.error;
    if (listResult.error) throw listResult.error;
    const settings = settingsResult.data || {};
    const promotions = listResult.data?.promotions || [];
    const availableVideos = (videos || []).filter(v =>
      !v.is_live && v.status === "approved" && v.visibility === "public"
    );
    const options = [
      ["video","Promote a video",settings.video_enabled],
      ["channel","Promote this channel",settings.channel_enabled],
      ["business","Promote a business",settings.business_enabled]
    ];
    const typeOptions = options.map(([value,label,enabled]) =>
      '<option value="'+value+'" '+(!enabled?"disabled":"")+'>'+label+(!enabled?" (Unavailable)":"")+'</option>'
    ).join("");
    const durationOptions = Array.from({length:Math.max(1,Math.min(30,Number(settings.max_duration_days)||30))},(_,i)=>
      '<option value="'+(i+1)+'">'+(i+1)+' day'+(i?'s':'')+'</option>'
    ).join("");
    const videoOptions = availableVideos.map(v =>
      '<option value="'+escapeHtml(v.id)+'">'+escapeHtml(v.title || "Untitled video")+'</option>'
    ).join("");
    const card = p => '<article class="creator-promo-card">'+
      '<div class="creator-promo-card-top"><div><span class="creator-promo-type">'+escapeHtml(p.promotion_type)+'</span><h3>'+escapeHtml(p.title)+'</h3></div>'+
      '<span class="creator-promo-status status-'+escapeHtml(p.status)+'">'+escapeHtml(statusLabel(p.status))+'</span></div>'+
      (p.description?'<p>'+escapeHtml(p.description)+'</p>':'')+
      '<div class="creator-promo-meta"><span>Duration: '+Number(p.duration_days)+' days</span>'+
      '<span>Impressions: '+Number(p.impressions_count||0).toLocaleString()+'</span>'+
      '<span>Clicks: '+Number(p.clicks_count||0).toLocaleString()+'</span></div>'+
      (p.reviewer_note?'<p class="creator-promo-note">Admin note: '+escapeHtml(p.reviewer_note)+'</p>':'')+
      (p.ends_at?'<small>Ends: '+escapeHtml(new Date(p.ends_at).toLocaleString())+'</small>':'')+
      '</article>';
    host.innerHTML =
      '<div class="creator-promo-heading"><div><h2>Promote your channel</h2><p>Submit a promotion request for review. No payment is collected in this test setup.</p></div></div>'+
      (!settings.system_enabled?'<div class="creator-promo-notice">Channel promotions are currently disabled by the administrator.</div>':
      '<form class="creator-promo-form" data-creator-promo-form>'+
        '<label>Promotion type<select name="promotion_type" required>'+typeOptions+'</select></label>'+
        '<label>Promotion title<input name="title" required minlength="3" maxlength="120" placeholder="Enter a clear promotion title"></label>'+
        '<label>Description<textarea name="description" rows="3" maxlength="1000" placeholder="Describe what viewers will see"></textarea></label>'+
        '<label data-promo-field="video" class="creator-promo-video-field">Choose your public video'+
          '<input type="hidden" name="video_id" value="">'+
          '<button type="button" class="creator-promo-video-trigger" data-video-picker-trigger aria-expanded="false"><span data-video-picker-selected>Select a video</span><span aria-hidden="true">▾</span></button>'+
          '<div class="creator-promo-video-picker" data-video-picker hidden>'+
          (availableVideos.length?availableVideos.map(v=>'<button type="button" class="creator-promo-video-option" data-video-id="'+escapeHtml(v.id)+'" data-video-title="'+escapeHtml(v.title||"Untitled video")+'">'+
            (v.thumbnail_url?'<img src="'+escapeHtml(v.thumbnail_url)+'" alt="" loading="lazy">':'<span class="creator-promo-video-placeholder">Video</span>')+
            '<span class="creator-promo-video-option-title">'+escapeHtml(v.title||"Untitled video")+'</span>'+
            (Number(v.duration_seconds)>0?'<small>'+Math.floor(Number(v.duration_seconds)/60)+':'+String(Math.floor(Number(v.duration_seconds)%60)).padStart(2,"0")+'</small>':'')+
          '</button>').join(""):'<div class="creator-promo-video-empty">No public approved videos found.</div>')+
          '</div></label>'+
        '<label data-promo-field="business" hidden>Business name<input name="business_name" maxlength="120" placeholder="Business name"></label>'+
        '<label data-promo-field="business" hidden>Website or contact link<input name="business_url" type="url" placeholder="https://example.com"></label>'+
        '<label>Call-to-action button<select name="cta_label" required></select></label>'+
        '<label>Duration<select name="duration_days" data-promo-duration>'+
          '<option value="3">3 days</option><option value="7">1 week</option><option value="10">10 days</option>'+
          '<option value="14">2 weeks</option><option value="20">20 days</option><option value="21">3 weeks</option>'+
          '<option value="25">25 days</option><option value="28">4 weeks</option><option value="custom">Custom days…</option>'+
          '</select><input type="number" name="duration_custom" data-promo-custom-days min="1" max="'+Number(settings.max_duration_days||30)+'" step="1" placeholder="Enter number of days" hidden>'+
          '<small class="creator-promo-duration-help">Choose a preset or enter your own number of days.</small></label>'+
        '<div class="creator-promo-form-actions"><button class="studio-primary-button" type="submit">Submit for review</button><span>Requests are reviewed by MeoTube Admin.</span></div>'+
      '</form>')+
      '<div class="creator-promo-list-heading"><h3>Your promotion requests</h3><span>'+promotions.length+' total</span></div>'+
      (promotions.length?'<div class="creator-promo-list">'+promotions.map(card).join("")+'</div>':'<div class="creator-promo-empty">You have not submitted any promotion requests yet.</div>');
    const form = host.querySelector("[data-creator-promo-form]");
    if (form) {
      const type = form.elements.promotion_type;
      const cta = form.elements.cta_label;
      const sync = () => {
        const value = type.value;
        host.querySelectorAll("[data-promo-field]").forEach(el => {
          el.hidden = !el.dataset.promoField.split(" ").includes(value);
        });
        if (form.elements.video_id) form.elements.video_id.required = value === "video";
        if (form.elements.business_name) form.elements.business_name.required = value === "business";
        if (form.elements.business_url) form.elements.business_url.required = value === "business";
        const choices = value === "video" ? ["Watch Video","Subscribe"] :
          value === "channel" ? ["Visit Channel","Subscribe"] : ["Visit Website","Contact Business"];
        cta.innerHTML = choices.map(x=>'<option value="'+x+'">'+x+'</option>').join("");
      };
      type.addEventListener("change",sync);
      sync();
      const videoPicker = form.querySelector("[data-video-picker]");
      const videoTrigger = form.querySelector("[data-video-picker-trigger]");
      const videoHidden = form.elements.video_id;
      videoTrigger?.addEventListener("click",()=>{
        const opening=videoPicker.hidden;
        videoPicker.hidden=!opening;
        videoTrigger.setAttribute("aria-expanded",String(opening));
      });
      videoPicker?.querySelectorAll("[data-video-id]").forEach(option=>option.addEventListener("click",()=>{
        videoHidden.value=option.dataset.videoId;
        videoPicker.hidden=true;
        videoTrigger.setAttribute("aria-expanded","false");
        videoTrigger.querySelector("[data-video-picker-selected]").textContent=option.dataset.videoTitle;
        videoPicker.querySelectorAll(".creator-promo-video-option").forEach(x=>x.classList.toggle("selected",x===option));
      }));
      const durationSelect=form.querySelector("[data-promo-duration]");
      const customDays=form.querySelector("[data-promo-custom-days]");
      durationSelect?.addEventListener("change",()=>{
        const custom=durationSelect.value==="custom";
        customDays.hidden=!custom;
        customDays.required=custom;
        if(custom) customDays.focus();
      });
      form.addEventListener("submit",async event=>{
        event.preventDefault();
        const button=form.querySelector('button[type="submit"]');
        button.disabled=true;button.textContent="Submitting…";
        const values=Object.fromEntries(new FormData(form).entries());
        const result=await supabase.rpc("creator_promotion_submit",{
          p_channel_id:channel.id,p_type:values.promotion_type,p_title:values.title,
          p_description:values.description||"",p_video_id:values.promotion_type==="video"?values.video_id:null,
          p_business_name:values.promotion_type==="business"?values.business_name:null,
          p_business_url:values.promotion_type==="business"?values.business_url:null,
          p_cta_label:values.cta_label,p_duration_days:values.duration_days==="custom"?Number(values.duration_custom):Number(values.duration_days)
        });
        if(result.error){
          button.disabled=false;button.textContent="Submit for review";
          alert(result.error.message||"Could not submit promotion request.");
          return;
        }
        host.dataset.loading="no";
        await renderCreatorPromotions(host,channel,videos,supabase);
      });
    }
    const adminResult = await supabase.rpc("admin_creator_promotions_list");
    if (!adminResult.error && adminResult.data) {
      const all = adminResult.data.promotions || [];
      const admin = document.createElement("section");
      admin.className="creator-promo-admin";
      const adminSettings = adminResult.data.settings || {};
      admin.innerHTML='<form class="creator-promo-admin-settings" data-admin-promo-settings>'+
        '<h3>Promotion settings</h3>'+
        '<label><input type="checkbox" name="system_enabled" '+(adminSettings.system_enabled?'checked':'')+'> Enable promotions</label>'+
        '<label><input type="checkbox" name="video_enabled" '+(adminSettings.video_enabled?'checked':'')+'> Video</label>'+
        '<label><input type="checkbox" name="channel_enabled" '+(adminSettings.channel_enabled?'checked':'')+'> Channel</label>'+
        '<label><input type="checkbox" name="business_enabled" '+(adminSettings.business_enabled?'checked':'')+'> Business</label>'+
        '<label><input type="checkbox" name="require_approval" '+(adminSettings.require_approval?'checked':'')+'> Require admin approval</label>'+
        '<label>Maximum duration (days)<input type="number" name="max_duration_days" min="1" max="30" value="'+Number(adminSettings.max_duration_days||30)+'"></label>'+
        '<button type="submit">Save settings</button></form>'+
        '<div class="creator-promo-list-heading"><h3>Admin promotion review</h3><span>'+all.length+' requests</span></div>'+
        (all.length?'<div class="creator-promo-list">'+all.map(p=>card(p)+
          (p.status==="pending_review"||p.status==="paused"?'<div class="creator-promo-review-actions" data-review-id="'+escapeHtml(p.id)+'"><button type="button" data-review-status="active">Approve &amp; activate</button><button type="button" data-review-status="rejected">Reject</button></div>':
          p.status==="active"?'<div class="creator-promo-review-actions" data-review-id="'+escapeHtml(p.id)+'"><button type="button" data-review-status="paused">Pause</button></div>':"")
        ).join("")+'</div>':'<div class="creator-promo-empty">No promotion requests to review.</div>');
      const settingsForm=admin.querySelector("[data-admin-promo-settings]");
      settingsForm?.addEventListener("submit",async event=>{
        event.preventDefault();
        const b=settingsForm.querySelector('button[type="submit"]');
        const v=Object.fromEntries(new FormData(settingsForm).entries());
        b.disabled=true;b.textContent="Saving…";
        const saved=await supabase.rpc("admin_creator_promotion_settings_save",{
          p_system_enabled:settingsForm.elements.system_enabled.checked,
          p_video_enabled:settingsForm.elements.video_enabled.checked,
          p_channel_enabled:settingsForm.elements.channel_enabled.checked,
          p_business_enabled:settingsForm.elements.business_enabled.checked,
          p_require_approval:settingsForm.elements.require_approval.checked,
          p_max_duration_days:Number(v.max_duration_days)
        });
        b.disabled=false;b.textContent="Save settings";
        if(saved.error){alert(saved.error.message||"Settings could not be saved.");return;}
        alert("Promotion settings saved.");
        host.dataset.loading="no";
        await renderCreatorPromotions(host,channel,videos,supabase);
      });
      /* admin review actions are wired below */
      admin.querySelectorAll("[data-review-id] button").forEach(button=>button.addEventListener("click",async()=>{
        const row=button.closest("[data-review-id]");
        const result=await supabase.rpc("admin_creator_promotion_review",{
          p_id:row.dataset.reviewId,p_status:button.dataset.reviewStatus,p_note:""
        });
        if(result.error){alert(result.error.message||"Review action failed.");return;}
        host.dataset.loading="no";
        await renderCreatorPromotions(host,channel,videos,supabase);
      }));
    }
  } catch (error) {
    host.innerHTML='<div class="creator-promo-error">Promotions could not be loaded: '+escapeHtml(error.message||"Unknown error")+'</div>';
  } finally {
    host.dataset.loading="no";
  }
}
