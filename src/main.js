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
        '<section class="studio-earn-section studio-earn-scan-section"><div class="studio-earn-section-heading"><div><h2>Free reused-content screening</h2><p data-earn-scan-note>Run an exact-file fingerprint scan of approved public videos on your channel. No external video files are downloaded.</p></div></div><button type="button" class="studio-earn-scan-button" data-earn-scan>Scan channel videos</button></section>' +
        '<section class="studio-earn-section studio-earn-apply-section"><div class="studio-earn-section-heading"><div><h2>Monetization application</h2><p data-earn-apply-note>Complete the requirements and pass the policy checks to apply.</p></div></div><button type="button" class="studio-earn-apply-button" data-earn-apply disabled>Checking eligibility…</button></section>' +
      '</section>' +
      `<section class="studio-earn-wizard" data-earn-wizard hidden>
<div class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>Monetization application</h2><p>Complete each page in order. Your progress is kept as you move between steps.</p></div><span class="studio-earn-review-label" data-wizard-count>Step 1 of 3</span></div><div class="studio-earn-wizard-track"><span data-wizard-indicator="0" class="active">1. Bank Account</span><span data-wizard-indicator="1">2. Channel Info</span><span data-wizard-indicator="2">3. User Info</span></div></div>
<section class="studio-earn-info-panel" data-wizard-step="0"><div class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>Bank Account</h2><p>Channel payout account. Details are encrypted in the database.</p></div><span class="studio-earn-review-label" data-bank-status>Loading bank details…</span></div><form class="studio-bank-form" data-bank-form><label>Account holder name<input name="account_holder_name" autocomplete="name" maxlength="120" required></label><label>Bank name<input name="bank_name" maxlength="120" required></label><div class="studio-bank-grid"><label>Country<input name="country" value="Pakistan" maxlength="80" required></label><label>Account currency<input name="currency" value="PKR" maxlength="12" required></label></div><label>Account number<input name="account_number" inputmode="numeric" maxlength="64" autocomplete="off"></label><label>IBAN<input name="iban" maxlength="64" autocomplete="off"></label><p class="studio-bank-hint">Enter an account number or IBAN. At least one is required.</p><div class="studio-bank-grid"><label>SWIFT / BIC (optional)<input name="swift_bic" maxlength="20"></label><label>Branch code (optional)<input name="branch_code" maxlength="32"></label></div><p class="studio-bank-hint">Never share your banking PIN, password or OTP.</p><p class="studio-bank-message" data-bank-message role="status"></p><button type="submit" data-bank-save hidden>Save</button></form></div></section>
<section class="studio-earn-info-panel" data-wizard-step="1" hidden><div class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>Channel Info</h2><p>Information for the channel selected for this application.</p></div></div><dl class="studio-earn-details"><div><dt>Channel Name</dt><dd data-channel-info-name>—</dd></div><div><dt>Channel Handle</dt><dd data-channel-info-handle>—</dd></div><div><dt>Channel ID</dt><dd data-channel-info-id>—</dd></div><div><dt>Channel URL</dt><dd><a data-channel-info-url target="_blank" rel="noopener">—</a></dd></div><div><dt>Channel Country</dt><dd><input type="text" data-channel-info-country maxlength="80" autocomplete="country-name" placeholder="Country" required></dd></div></dl></div></section>
<section class="studio-earn-info-panel" data-wizard-step="2" hidden><div class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>User Info</h2><p>Account owner information and contact details.</p></div></div><dl class="studio-earn-details"><div><dt>Full Name</dt><dd data-user-info-name>—</dd></div><div><dt>Username</dt><dd data-user-info-username>—</dd></div><div><dt>Email Address</dt><dd data-user-info-email>—</dd></div><div><dt>Mobile Number</dt><dd><input type="tel" data-user-info-mobile maxlength="24" autocomplete="tel" placeholder="+92 3XX XXXXXXX" required></dd></div><div><dt>Country</dt><dd><input type="text" data-user-info-country maxlength="80" autocomplete="country-name" placeholder="Country" required></dd></div><div><dt>Full Address</dt><dd><textarea data-user-info-address maxlength="500" rows="3" autocomplete="street-address" placeholder="Full residential or mailing address" required></textarea></dd></div><div><dt>User ID</dt><dd data-user-info-id>—</dd></div></dl><p class="studio-bank-message" data-user-info-message role="status"></p></div></section>
<section class="studio-earn-info-panel" data-wizard-review hidden><div class="studio-earn-section"><div class="studio-earn-section-heading"><div><h2>Review &amp; Submit</h2><p>Check your information before sending the application.</p></div></div><div class="studio-earn-review-summary" data-wizard-review-summary></div><label class="studio-earn-confirm"><input type="checkbox" data-wizard-confirm> I confirm that the information provided is accurate.</label><p class="studio-bank-message" data-wizard-submit-message role="status"></p><button type="button" class="studio-earn-apply-button" data-wizard-submit>Submit Application</button></div></section>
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
  const setBankForm = (account) => {
    if (!bankForm) return;
    ["account_holder_name","bank_name","country","currency","account_number","iban","swift_bic","branch_code"].forEach(key => {
      if (bankForm.elements[key]) bankForm.elements[key].value = account?.[key] || (key === "country" ? "Pakistan" : key === "currency" ? "PKR" : "");
    });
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
      setBankForm(data.account);
      bankStatus.textContent = "Account saved";
      bankMessage.textContent = "A bank account is saved for this channel. You can update it below.";
    } else {
      setBankForm(null);
      bankStatus.textContent = "Not added";
      bankMessage.textContent = "Add a bank account for this channel before submitting a monetization application.";
    }
  };
  const saveBankAccount = async () => {
    if (!supabase || !channelId || !currentSession?.user?.id || !bankForm.reportValidity()) return false;
    const save = bankForm.querySelector("[data-bank-save]");
    if (save) { save.disabled = true; save.textContent = "Saving securely…"; }
    bankMessage.textContent = "Encrypting and saving bank details…";
    const account = Object.fromEntries(["account_holder_name","bank_name","country","currency","account_number","iban","swift_bic","branch_code"].map(key => [key, bankForm.elements[key].value.trim()]));
    if (!account.account_number && !account.iban) { bankMessage.textContent = "Enter an account number or IBAN."; bankForm.elements.account_number.focus(); return false; }
    const { data, error } = await supabase.rpc("save_my_channel_payout_account", { p_channel_id: channelId, p_account: account });
    if (save) { save.disabled = false; save.textContent = "Save channel bank account"; }
    if (error || !data?.success) {
      bankStatus.textContent = "Not saved";
      bankMessage.textContent = error?.message || "Bank details could not be saved.";
      return false;
    }
    bankStatus.textContent = "Account saved";
    bankMessage.textContent = "This channel’s bank account has been saved securely.";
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
    content.querySelector("[data-user-info-name]").textContent = data?.display_name || user.user_metadata?.full_name || "—";
    content.querySelector("[data-user-info-username]").textContent = data?.username || "—";
    content.querySelector("[data-user-info-email]").textContent = user.email || "—";
    content.querySelector("[data-user-info-id]").textContent = user.id;
    const mobileInput = content.querySelector("[data-user-info-mobile]");
    if (mobileInput) mobileInput.value = data?.mobile_number || "";
    const countryInput = content.querySelector("[data-user-info-country]");
    const addressInput = content.querySelector("[data-user-info-address]");
    if (countryInput) countryInput.value = data?.country || "";
    if (addressInput) addressInput.value = data?.full_address || "";
  };
  loadBankAccount();
  loadUserInfo();
  let wizardStep=0;
  const wizard=content.querySelector("[data-earn-wizard]");
  const wizardSteps=[...content.querySelectorAll("[data-wizard-step]")];
  const wizardReview=content.querySelector("[data-wizard-review]");
  const wizardNext=content.querySelector("[data-wizard-next]");
  const wizardBack=content.querySelector("[data-wizard-back]");
  const showWizardStep=step=>{wizardStep=step;wizardSteps.forEach((panel,index)=>panel.hidden=index!==step);wizardReview.hidden=step!==3;content.querySelector("[data-wizard-count]").textContent=step===3?"Final review":"Step "+(step+1)+" of 3";content.querySelectorAll("[data-wizard-indicator]").forEach((item,index)=>item.classList.toggle("active",index===step));wizardBack.hidden=step===0;wizardNext.hidden=step===3;wizardNext.textContent=step===2?"Review Application":"Next";};
  const openWizard=()=>{wizard.hidden=false;content.querySelectorAll("[data-earn-panel]").forEach(panel=>panel.hidden=true);showWizardStep(0);wizard.scrollIntoView({behavior:"smooth",block:"start"});};
  content.querySelector("[data-wizard-cancel]")?.addEventListener("click",()=>{wizard.hidden=true;content.querySelectorAll("[data-earn-panel]").forEach(panel=>panel.hidden=panel.dataset.earnPanel!=="overview");});
  wizardBack?.addEventListener("click",()=>showWizardStep(Math.max(0,wizardStep-1)));
  wizardNext?.addEventListener("click",async()=>{if(wizardStep===0){wizardNext.disabled=true;const label=wizardNext.textContent;wizardNext.textContent="Saving securely…";const saved=await saveBankAccount();wizardNext.disabled=false;wizardNext.textContent=label;if(saved)showWizardStep(1);return;}if(wizardStep===1){const channelCountry=content.querySelector("[data-channel-info-country]");if(!channelCountry.reportValidity())return;channelInfo.country=channelCountry.value.trim();showWizardStep(2);return;}if(wizardStep===2){const mobile=content.querySelector("[data-user-info-mobile]"),country=content.querySelector("[data-user-info-country]"),address=content.querySelector("[data-user-info-address]");if(!mobile.reportValidity()||!country.reportValidity()||!address.reportValidity())return;const rows=[["Bank Account","Saved securely"],["Channel Name",channelInfo.name],["Channel Handle",channelInfo.handle],["Channel ID",channelInfo.id],["Channel URL",channelInfo.url||"—"],["Channel Country",channelInfo.country],["Full Name",content.querySelector("[data-user-info-name]").textContent],["Username",content.querySelector("[data-user-info-username]").textContent],["Email Address",content.querySelector("[data-user-info-email]").textContent],["Mobile Number",mobile.value.trim()],["Country",country.value.trim()],["Full Address",address.value.trim()],["User ID",currentSession?.user?.id||"—"]];content.querySelector("[data-wizard-review-summary]").innerHTML=rows.map(([k,v])=>"<div><strong>"+safe(k)+"</strong><span>"+safe(v)+"</span></div>").join("");showWizardStep(3);}});

  let latestProgress = null;
  const applyButton = content.querySelector("[data-earn-apply]");
  const applyNote = content.querySelector("[data-earn-apply-note]");
  const scanButton = content.querySelector("[data-earn-scan]");
  const scanNote = content.querySelector("[data-earn-scan-note]");
  scanButton?.addEventListener("click", async () => {
    if (!supabase || !channelId || scanButton.disabled) return;
    scanButton.disabled = true;
    scanButton.textContent = "Scanning…";
    let rounds = 0;
    let hasMore = true;
    try {
      while (hasMore && rounds < 20) {
        rounds += 1;
        scanNote.textContent = "Checking channel videos in small batches (" + rounds + ").";
        const { data: result, error } = await supabase.functions.invoke("monetization-reuse-screening", {
          body: { channel_id: channelId }
        });
        if (error || !result?.success) {
          throw new Error(error?.message || result?.error || "Screening could not be completed.");
        }
        hasMore = Boolean(result.has_more);
        if (Array.isArray(result.results)) {
          const failed = result.results.filter(item => item.status === "unable_to_check").length;
          if (failed) scanNote.textContent = failed + " video(s) need administrator review because they could not be fingerprinted.";
        }
      }
      await loadProgress();
      if (hasMore) {
        scanButton.disabled = false;
        scanButton.textContent = "Continue screening";
        scanNote.textContent = "The first 100 videos were processed. Press Continue screening to process the remaining videos.";
      } else {
        scanButton.disabled = Boolean(latestProgress?.reused_content_scan_complete);
        scanButton.textContent = latestProgress?.reused_content_scan_complete ? "Internal scan complete" : "Retry screening";
        scanNote.textContent = latestProgress?.reused_content_blocked
          ? "A possible match or an unreadable video needs administrator review before monetization can proceed."
          : "Internal exact-file scan completed. External platform matching is limited to reference hashes supplied through permitted sources; this is not a full YouTube, Facebook or TikTok scan.";
      }
    } catch (error) {
      scanButton.disabled = false;
      scanButton.textContent = "Retry screening";
      scanNote.textContent = error?.message || "Screening failed. Please retry.";
    }
  });
  applyButton?.addEventListener("click", () => { if (!supabase || !channelId || !latestProgress?.can_apply || applyButton.disabled) return; openWizard(); });
  content.querySelector("[data-wizard-submit]")?.addEventListener("click", async () => {
    const submitButton=content.querySelector("[data-wizard-submit]");
    const submitMessage=content.querySelector("[data-wizard-submit-message]");
    const mobile=content.querySelector("[data-user-info-mobile]").value.trim();
    const country=content.querySelector("[data-user-info-country]").value.trim();
    const address=content.querySelector("[data-user-info-address]").value.trim();
    if(!content.querySelector("[data-wizard-confirm]").checked){submitMessage.textContent="Please confirm that the information is accurate.";return;}
    if(!mobile||!country||!address){submitMessage.textContent="Complete Mobile Number, Country and Full Address.";showWizardStep(2);return;}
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
        user_information: { full_name: content.querySelector("[data-user-info-name]").textContent, username: content.querySelector("[data-user-info-username]").textContent, email: content.querySelector("[data-user-info-email]").textContent, user_id: currentSession.user.id, mobile_number: mobile, country, full_address: address },
        channel_information: { channel_name: channelInfo.name, handle: channelInfo.handle, channel_id: channelInfo.id, channel_url: channelInfo.url, country: channelInfo.country }
      }
    });
    if (error || !result?.success) {
      submitButton.disabled = false;
      submitButton.textContent = "Submit Application";
      submitMessage.textContent = error?.message || "The application could not be submitted. Please try again later.";
      return;
    }
    const profileSave = await supabase.from("profiles").update({ mobile_number: mobile, updated_at: new Date().toISOString() }).eq("id", currentSession.user.id);
    if (profileSave.error) submitMessage.textContent = "Application submitted, but mobile number could not be updated in your profile.";
    submitButton.disabled = true;
    submitButton.textContent = "Application submitted";
    if (!profileSave.error) submitMessage.textContent = "Your application is pending administrator review.";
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
    if (scanButton && scanNote) {
      scanButton.disabled = Boolean(data.reused_content_scan_complete);
      scanButton.textContent = data.reused_content_scan_complete ? "Internal scan complete" : "Scan channel videos";
      if (data.reused_content_scan_complete && !data.reused_content_blocked) {
        scanNote.textContent = "Internal exact-file scan completed. External platform matching remains limited to authorized reference hashes; this does not scan every public video on YouTube, Facebook or TikTok.";
      } else if (data.reused_content_blocked) {
        scanNote.textContent = "A possible match or a video that could not be checked requires administrator review.";
      } else {
        scanNote.textContent = "Run the free exact-file scan before applying. Videos are processed in small batches.";
      }
    }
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
      applyButton.disabled = !Boolean(data.can_apply);
      if (alreadySubmitted) {
        applyButton.textContent = "Application already submitted";
        applyNote.textContent = "An application is already pending or approved.";
      } else if (activeStrike) {
        applyButton.textContent = "Application unavailable";
        const expiry = data.strike_expires_at ? new Date(data.strike_expires_at).toLocaleString() : "";
        applyNote.textContent = expiry
          ? "An active Community Guidelines strike blocks applications until " + expiry + "."
          : "An active Community Guidelines strike blocks applications until it is revoked or expires.";
      } else if (reuseBlocked) {
        applyButton.textContent = "Review required";
        applyNote.textContent = "A suspected or confirmed reused-content match must be reviewed before applying.";
      } else if (!data.reused_content_scan_complete) {
        applyButton.textContent = "Screen channel videos first";
        applyNote.textContent = "Run the free internal exact-file screening before submitting an application.";
      } else if (!data.eligibility_complete) {
        applyButton.textContent = "Complete requirements first";
        applyNote.textContent = "Finish the remaining monetization requirements to enable the application.";
      } else if (data.can_apply) {
        applyButton.textContent = "Apply for monetization";
        applyNote.textContent = data.reused_content_status === "not_checked" || data.reused_content_status === "unable_to_check"
          ? "External matching is not fully available yet. Your application will still undergo administrator review."
          : "Your channel meets the current requirements and can submit an application for review.";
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
      activeChannelData.channel.user_id !== currentSession.user.id) {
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