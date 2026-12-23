(function () {
  "use strict";

  const IV_STORAGE_KEY = "soe_interview_prep_2026_v1";
  const QUESTIONS = window.INTERVIEW_QUESTIONS || [];
  const CATS = window.INTERVIEW_CATEGORIES || [];

  function defaultIvState() {
    return {
      filter: "all",
      currentId: QUESTIONS[0] ? QUESTIONS[0].id : null,
      leftTab: "question", // 'question' | 'framework' | 'sample'
      answers: {}, // { [id]: string }
      mastered: {}, // { [id]: bool }
      revealFramework: {},
      revealSample: {}
    };
  }

  function loadIvState() {
    try {
      const raw = localStorage.getItem(IV_STORAGE_KEY);
      if (!raw) return defaultIvState();
      return { ...defaultIvState(), ...JSON.parse(raw) };
    } catch {
      return defaultIvState();
    }
  }

  let ivState = loadIvState();
  let ivTimerSec = 120;
  let ivTimerRunning = false;
  let ivTimerHandle = null;

  // Speech recognition state
  let recognition = null;
  let isRecording = false;

  // Interview AI Prompt modal state
  let ivPromptMode = "eval";
  let ivPromptBlank = false;
  let ivRescueTab = "tech_blank";

  const $ = (id) => document.getElementById(id);

  function saveIvState() {
    try {
      localStorage.setItem(IV_STORAGE_KEY, JSON.stringify(ivState));
    } catch {
      // ignore quota
    }
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatRich(s) {
    return esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  }

  function normalizeFollowUp(f) {
    if (f && typeof f === "object") {
      return { q: String(f.q || ""), a: String(f.a || "") };
    }
    return { q: String(f || ""), a: "" };
  }

  function renderFollowUpsBlock(q, heading, openByDefault) {
    const items = (q.followUps || []).map(normalizeFollowUp);
    if (!items.length) return "";
    const anyAnswer = items.some((x) => x.a);
    return `
      <div class="outline-card fu-card" style="margin-top:14px;">
        <div class="fu-head">
          <h4 style="color:var(--navy);margin:0;">${esc(heading)}</h4>
          ${anyAnswer ? `<button type="button" class="btn-sm btn-outline fu-toggle-all" data-open="${openByDefault ? "1" : "0"}">${openByDefault ? "收起全部答案" : "展开全部答案"}</button>` : ""}
        </div>
        <div class="fu-list">
          ${items
            .map((fu, i) => {
              if (!fu.a) {
                return `<div class="fu-item fu-item-plain"><span class="fu-badge">追问 ${i + 1}</span><span>${formatRich(fu.q)}</span></div>`;
              }
              const ansParas = fu.a
                .split(/\r?\n+/)
                .map((x) => x.trim())
                .filter(Boolean);
              const ansSec = estimateSpeechSec(fu.a);
              return `
                <details class="fu-item" ${openByDefault ? "open" : ""}>
                  <summary class="fu-q">
                    <span class="fu-badge">追问 ${i + 1}</span>
                    <span class="fu-q-text">${formatRich(fu.q)}</span>
                    <span class="fu-chevron">参考应对 ▾</span>
                  </summary>
                  <div class="fu-a">
                    <div class="fu-a-bar">
                      <span>💡 高分参考应对（约 ${countChars(fu.a)} 字 · ${fmtDur(ansSec)}）</span>
                      <button type="button" class="btn-xs btn-outline fu-copy-btn" data-fu-idx="${i}">复制话术</button>
                    </div>
                    <div class="fu-a-body">
                      ${ansParas.map((p) => `<p>${formatRich(p)}</p>`).join("")}
                    </div>
                  </div>
                </details>
              `;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  function bindFollowUpEvents(pane, q) {
    const toggleAllBtn = pane.querySelector(".fu-toggle-all");
    if (toggleAllBtn) {
      toggleAllBtn.addEventListener("click", () => {
        const currentlyOpen = toggleAllBtn.getAttribute("data-open") === "1";
        const nextOpen = !currentlyOpen;
        pane.querySelectorAll("details.fu-item").forEach((el) => {
          el.open = nextOpen;
        });
        toggleAllBtn.setAttribute("data-open", nextOpen ? "1" : "0");
        toggleAllBtn.textContent = nextOpen ? "收起全部答案" : "展开全部答案";
      });
    }
    const items = (q.followUps || []).map(normalizeFollowUp);
    pane.querySelectorAll(".fu-copy-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const i = Number(btn.getAttribute("data-fu-idx"));
        if (items[i] && items[i].a) {
          copyText(items[i].a.replace(/\*\*/g, ""), `已复制「追问 ${i + 1}」高分参考应对话术！`);
        }
      });
    });
  }

  function countChars(text) {
    return String(text || "").replace(/\s+/g, "").length;
  }

  // 央企面试稳重语速约 220 字/分钟
  function estimateSpeechSec(text) {
    const chars = countChars(text);
    if (!chars) return 0;
    return Math.max(1, Math.round((chars / 220) * 60));
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m > 0 ? `${m} 分 ${r} 秒` : `${r} 秒`;
  }

  function fmtClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function getQ(id) {
    return QUESTIONS.find((x) => x.id === id) || QUESTIONS[0];
  }

  function showToast(msg, ms = 2600) {
    if (window.StudioToast) {
      window.StudioToast(msg, ms);
      return;
    }
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.style.display = "block";
    setTimeout(() => {
      el.style.display = "none";
    }, ms);
  }

  async function copyText(text, okMsg) {
    if (window.StudioCopy) return window.StudioCopy(text, okMsg);
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(okMsg);
      return true;
    }
  }

  // ==================== 面试计时器 ====================
  function renderIvTimer() {
    const el = $("ivTimerClock");
    if (!el) return;
    el.textContent = fmtClock(ivTimerSec);
    $("btnIvTimerToggle").textContent = ivTimerRunning ? "⏸ 暂停" : "▶ 开始计时";
    el.classList.toggle("warn-text", ivTimerSec <= 30 && ivTimerRunning);
  }

  function stopIvTimer() {
    ivTimerRunning = false;
    clearInterval(ivTimerHandle);
    renderIvTimer();
  }

  function startIvTimer() {
    ivTimerRunning = true;
    clearInterval(ivTimerHandle);
    ivTimerHandle = setInterval(() => {
      if (!ivTimerRunning) return;
      if (ivTimerSec > 0) {
        ivTimerSec -= 1;
        renderIvTimer();
        if (ivTimerSec === 30) showToast("⏰ 距离建议口述时间还剩 30 秒，准备收尾总结！", 3000);
        if (ivTimerSec === 0) {
          stopIvTimer();
          showToast("🔔 时间到！可点击下方按钮让 AI 终面官点评并追问。", 3500);
        }
      }
    }, 1000);
    renderIvTimer();
  }

  function resetIvTimer(sec) {
    stopIvTimer();
    ivTimerSec = Number(sec || 120);
    renderIvTimer();
  }

  // ==================== 浏览器语音口述转文字 ====================
  function stopSpeech() {
    if (recognition && isRecording) {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    }
    isRecording = false;
    const btn = $("btnIvVoice");
    if (btn) {
      btn.textContent = "🎙️ 语音口述转文字";
      btn.classList.remove("recording");
    }
  }

  function toggleSpeech() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("当前浏览器不支持语音听写（推荐使用 Chrome/Edge，或直接打字写要点）", 3500);
      return;
    }
    if (isRecording) {
      stopSpeech();
      showToast("已停止语音听写");
      return;
    }
    try {
      recognition = new SpeechRec();
      recognition.lang = "zh-CN";
      recognition.continuous = true;
      recognition.interimResults = false;

      recognition.onstart = () => {
        isRecording = true;
        const btn = $("btnIvVoice");
        if (btn) {
          btn.textContent = "⏹ 停止录音（正在听写...）";
          btn.classList.add("recording");
        }
        showToast("🎙️ 请对着麦克风开口模拟作答，语音将自动转为文字...", 2800);
      };

      recognition.onresult = (event) => {
        let chunk = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) {
            chunk += event.results[i][0].transcript;
          }
        }
        if (chunk) {
          const ta = $("ivAnswerTextarea");
          if (ta) {
            const sep = ta.value && !ta.value.endsWith("\n") ? " " : "";
            ta.value = ta.value + sep + chunk;
            ivState.answers[ivState.currentId] = ta.value;
            saveIvState();
            updateIvLiveStats();
          }
        }
      };

      recognition.onerror = (e) => {
        stopSpeech();
        showToast(`语音识别中断：${e.error || "请检查麦克风权限"}`, 3000);
      };

      recognition.onend = () => {
        stopSpeech();
      };

      recognition.start();
    } catch (err) {
      stopSpeech();
      showToast(`无法启动语音听写：${err.message}`, 3000);
    }
  }

  // ==================== 视图切换（与 app.js 协同） ====================
  function showInterviewHub() {
    stopIvTimer();
    stopSpeech();
    if (window.StudioHideEssayViews) window.StudioHideEssayViews();
    $("viewInterviewHub").style.display = "block";
    $("viewInterviewStudio").style.display = "none";
    $("btnBackHub").style.display = "none";
    updateTopNav("interview");
    renderInterviewHub();
  }

  function showInterviewStudio(qId) {
    stopSpeech();
    if (qId) ivState.currentId = qId;
    ivState.leftTab = "question";
    saveIvState();
    if (window.StudioHideEssayViews) window.StudioHideEssayViews();
    $("viewInterviewHub").style.display = "none";
    $("viewInterviewStudio").style.display = "grid";
    $("btnBackHub").style.display = "inline-block";
    $("btnBackHub").textContent = "← 面试题库";
    updateTopNav("interview");
    const q = getQ(ivState.currentId);
    resetIvTimer(q.targetSec || 120);
    renderInterviewStudio();
  }

  function hideInterviewViews() {
    stopIvTimer();
    stopSpeech();
    $("viewInterviewHub").style.display = "none";
    $("viewInterviewStudio").style.display = "none";
  }

  function updateTopNav(activeModule) {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-nav") === activeModule);
    });
  }

  // ==================== 面试题库大厅渲染 ====================
  function renderInterviewHub() {
    const practicedCnt = QUESTIONS.filter((q) => countChars(ivState.answers[q.id]) >= 15).length;
    const masteredCnt = QUESTIONS.filter((q) => ivState.mastered[q.id]).length;
    const totalChars = QUESTIONS.reduce((acc, q) => acc + countChars(ivState.answers[q.id]), 0);

    $("ivStatTotal").textContent = `${QUESTIONS.length} 题`;
    $("ivStatPracticed").textContent = `${practicedCnt} 题`;
    $("ivStatMastered").textContent = `${masteredCnt} 题`;
    $("ivStatWords").textContent = `${totalChars} 字`;

    const fBar = $("ivCategoryFilters");
    fBar.innerHTML = CATS.map((c) => {
      const cnt = c.id === "all" ? QUESTIONS.length : QUESTIONS.filter((q) => q.category === c.id).length;
      return `<button class="filter-chip ${ivState.filter === c.id ? "active" : ""}" data-ivcat="${c.id}">${esc(c.label)} (${cnt})</button>`;
    }).join("");

    fBar.querySelectorAll(".filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        ivState.filter = btn.getAttribute("data-ivcat");
        saveIvState();
        renderInterviewHub();
      });
    });

    const list = ivState.filter === "all" ? QUESTIONS : QUESTIONS.filter((q) => q.category === ivState.filter);
    const grid = $("ivTopicGrid");
    grid.innerHTML = list
      .map((q) => {
        const idx = QUESTIONS.findIndex((x) => x.id === q.id) + 1;
        const chars = countChars(ivState.answers[q.id]);
        const isMaster = Boolean(ivState.mastered[q.id]);
        const statusHtml = isMaster
          ? `<span class="badge badge-green">已熟练掌握 ✓</span>`
          : chars >= 15
            ? `<span class="badge badge-gold">已草拟 · ${chars} 字</span>`
            : `<span class="badge badge-gray">待演练</span>`;

        return `
          <div class="topic-card" data-ivid="${q.id}">
            <div class="topic-card-top">
              <span class="topic-num">Q${String(idx).padStart(2, "0")} · ${esc(q.categoryLabel)}</span>
              <span class="badge badge-navy">${esc(q.tag)}</span>
            </div>
            <h3>${esc(q.question)}</h3>
            <div style="font-size:12.5px;color:var(--muted);flex:1;">
              🎯 ${esc(q.intent.slice(0, 62))}${q.intent.length > 62 ? "…" : ""}
            </div>
            <div class="topic-card-foot">
              <span>建议口述 ${fmtDur(q.targetSec)} · ${q.followUps.length} 个追问含参考答复</span>
              ${statusHtml}
            </div>
          </div>
        `;
      })
      .join("");

    grid.querySelectorAll(".topic-card").forEach((card) => {
      card.addEventListener("click", () => {
        showInterviewStudio(card.getAttribute("data-ivid"));
      });
    });
  }

  // ==================== 面试练习工作台渲染 ====================
  function renderInterviewStudio() {
    const q = getQ(ivState.currentId);
    const idx = QUESTIONS.findIndex((x) => x.id === q.id);

    $("ivAnswerTextarea").value = ivState.answers[q.id] || "";
    $("ivTargetTimeBadge").textContent = `建议口述时长：${fmtDur(q.targetSec)}（约 ${Math.round((q.targetSec / 60) * 200)}–${Math.round((q.targetSec / 60) * 240)} 字）`;

    const mBtn = $("btnIvToggleMastered");
    const isMaster = Boolean(ivState.mastered[q.id]);
    mBtn.textContent = isMaster ? "✓ 已掌握（点击取消）" : "○ 标记为已掌握";
    mBtn.classList.toggle("active", isMaster);

    $("btnIvPrev").disabled = idx <= 0;
    $("btnIvNext").disabled = idx >= QUESTIONS.length - 1;

    renderIvLeftPane();
    updateIvLiveStats();
    renderIvTimer();
  }

  function updateIvLiveStats() {
    const q = getQ(ivState.currentId);
    const ans = ivState.answers[q.id] || "";
    const chars = countChars(ans);
    const estSec = estimateSpeechSec(ans);
    $("ivLiveChars").textContent = String(chars);
    $("ivLiveEstTime").textContent = fmtDur(estSec);

    const tag = $("ivTimeStatusTag");
    if (chars === 0) {
      tag.textContent = "待模拟作答";
      tag.className = "status-tag";
    } else if (estSec < q.targetSec * 0.6) {
      tag.textContent = "内容偏单薄（建议补充具体场景/分点）";
      tag.className = "status-tag short";
    } else if (estSec <= q.targetSec * 1.25) {
      tag.textContent = "✓ 时长与体量处于面试黄金区间";
      tag.className = "status-tag ok";
    } else {
      tag.textContent = "略偏长（面试口述建议精炼防考官打断）";
      tag.className = "status-tag long";
    }
  }

  function renderIvLeftPane() {
    const q = getQ(ivState.currentId);
    const idx = QUESTIONS.findIndex((x) => x.id === q.id) + 1;
    const pane = $("ivLeftPane");

    document.querySelectorAll(".iv-ltab").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-ivtab") === ivState.leftTab);
    });

    if (ivState.leftTab === "question") {
      pane.innerHTML = `
        <div class="hero-badges" style="margin-bottom:8px;">
          <span class="badge badge-navy">第 ${idx} / ${QUESTIONS.length} 题 · ${esc(q.categoryLabel)}</span>
          <span class="badge badge-crimson">${esc(q.tag)}</span>
          <span class="badge badge-gold">${esc(q.difficulty)}</span>
        </div>
        <h2 class="ref-title" style="white-space:pre-wrap;">${esc(q.question)}</h2>

        <div class="outline-card" style="margin-top:14px;border-left:4px solid var(--navy);">
          <h4 style="color:var(--navy);">🎯 考官核心考察意图</h4>
          <div>${formatRich(q.intent)}</div>
        </div>

        <div class="outline-card pitfall-card">
          <h4>⚠️ 极易扣分的常见雷区</h4>
          <ul>
            ${q.pitfalls.map((p) => `<li>${formatRich(p)}</li>`).join("")}
          </ul>
        </div>

        ${renderFollowUpsBlock(q, "🔥 考官大概率紧接着问的「连环追问」（点击展开参考应对）", false)}
      `;
      bindFollowUpEvents(pane, q);
      return;
    }

    if (ivState.leftTab === "framework") {
      if (!ivState.revealFramework[q.id]) {
        pane.innerHTML = `
          <h2 class="ref-title">🧭 高分答题结构框架</h2>
          <div class="spoiler-gate">
            <p>建议先合上提示，在右侧自己花 1 分钟列出“第一、第二、第三”思路要点，再对照高分结构查漏补缺！</p>
            <button class="btn-secondary" id="btnUnlockIvFw">展开本题高分答题框架</button>
          </div>
        `;
        $("btnUnlockIvFw").addEventListener("click", () => {
          ivState.revealFramework[q.id] = true;
          saveIvState();
          renderIvLeftPane();
        });
        return;
      }

      pane.innerHTML = `
        <div class="ref-section-title" style="margin-top:0;">
          <span>🧭 推荐答题逻辑骨架</span>
          <button class="btn-sm btn-outline" id="btnHideIvFw">重新隐藏</button>
        </div>
        <div class="outline-card">
          <ul>
            ${q.framework.map((step) => `<li style="white-space:pre-wrap;">${formatRich(step)}</li>`).join("")}
          </ul>
        </div>
      `;
      $("btnHideIvFw").addEventListener("click", () => {
        ivState.revealFramework[q.id] = false;
        saveIvState();
        renderIvLeftPane();
      });
      return;
    }

    // Sample spoken answer
    if (!ivState.revealSample[q.id]) {
      pane.innerHTML = `
        <h2 class="ref-title">🏆 满分口述逐字稿参考</h2>
        <div class="spoiler-gate">
          <p>强烈建议先自己开口说一遍（或用右侧语音听写/打字记录一稿），再对照范答学习“央企考官爱听的表达节奏”！</p>
          <button class="btn-primary" id="btnUnlockIvSample">展开满分口述参考稿</button>
        </div>
      `;
      $("btnUnlockIvSample").addEventListener("click", () => {
        ivState.revealSample[q.id] = true;
        saveIvState();
        renderIvLeftPane();
      });
      return;
    }

    const paras = q.sampleAnswer.split(/\r?\n+/).map((x) => x.trim()).filter(Boolean);
    const sampleSec = estimateSpeechSec(q.sampleAnswer);
    pane.innerHTML = `
      <div class="ref-section-title" style="margin-top:0;">
        <span>🏆 满分口述参考稿（约 ${countChars(q.sampleAnswer)} 字 · 读完约 ${fmtDur(sampleSec)}）</span>
        <div style="display:flex;gap:6px;">
          <button class="btn-sm btn-outline" id="btnCopyIvSample">复制范答</button>
          <button class="btn-sm btn-outline" id="btnHideIvSample">收起</button>
        </div>
      </div>
      <div class="sample-paper">
        ${paras.map((p) => `<div class="sample-para" style="text-indent:0;">${formatRich(p)}</div>`).join("")}
      </div>
      ${renderFollowUpsBlock(q, "🔥 准备好应对这几个连环追问（含高分参考话术）", true)}
    `;
    bindFollowUpEvents(pane, q);
    $("btnCopyIvSample").addEventListener("click", () => copyText(q.sampleAnswer.replace(/\*\*/g, ""), "已复制本题口述参考范答！"));
    $("btnHideIvSample").addEventListener("click", () => {
      ivState.revealSample[q.id] = false;
      saveIvState();
      renderIvLeftPane();
    });
  }

  // ==================== 面试 AI 考官 Prompt 弹窗 ====================
  function openIvPromptModal({ mode = "eval", blank = false } = {}) {
    ivPromptMode = mode;
    ivPromptBlank = blank;
    renderIvPromptModal();
    $("modalIvPrompt").style.display = "flex";
  }

  function renderIvPromptModal() {
    const inStudio = $("viewInterviewStudio").style.display !== "none";
    const useBlank = ivPromptBlank || !inStudio;
    const qObj = useBlank ? null : getQ(ivState.currentId);
    const ans = qObj ? ivState.answers[qObj.id] || "" : "";
    const estSec = estimateSpeechSec(ans);

    $("ivPromptModalTitle").textContent = useBlank
      ? "🎤 通用央企 AI 面试官点评与模拟对练 Prompt"
      : `🎤 本题专属 AI 面试官点评 Prompt（已带入你的回答 · 约 ${fmtDur(estSec)}）`;

    $("btnIvToggleBlank").style.display = inStudio ? "inline-block" : "none";
    $("btnIvToggleBlank").textContent = ivPromptBlank ? "切回当前题专属 Prompt" : "切为空白通用模板";

    const tabs = $("ivPromptModeTabs");
    tabs.innerHTML = window.INTERVIEW_AI_MODES.map(
      (m) => `
      <button class="filter-chip ${m.id === ivPromptMode ? "active" : ""}" data-ivpm="${m.id}">
        ${esc(m.shortName)}（${esc(m.badge)}）
      </button>
    `
    ).join("");
    tabs.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        ivPromptMode = b.getAttribute("data-ivpm");
        renderIvPromptModal();
      });
    });

    const curM = window.INTERVIEW_AI_MODES.find((m) => m.id === ivPromptMode) || window.INTERVIEW_AI_MODES[0];
    $("ivPromptModeDesc").textContent = curM.desc;
    $("ivPromptPreview").value = window.buildInterviewAiPrompt({
      mode: ivPromptMode,
      qObj,
      userAnswer: useBlank ? "" : ans,
      estSeconds: useBlank ? 0 : estSec
    });
  }

  function drawRandomQuestion() {
    const pool = ivState.filter === "all" ? QUESTIONS : QUESTIONS.filter((q) => q.category === ivState.filter);
    const unmastered = pool.filter((q) => !ivState.mastered[q.id]);
    const targetPool = unmastered.length ? unmastered : pool;
    const picked = targetPool[Math.floor(Math.random() * targetPool.length)];
    if (!picked) return;
    showInterviewStudio(picked.id);
    startIvTimer();
    showToast("🎲 随机抽题成功！倒计时已启动，请开始模拟作答！", 3200);
  }

  function exportIvMarkdown() {
    const q = getQ(ivState.currentId);
    const ans = ivState.answers[q.id] || "";
    const prompt = window.buildInterviewAiPrompt({
      mode: "eval",
      qObj: q,
      userAnswer: ans,
      estSeconds: estimateSpeechSec(ans)
    });
    const md = [
      `# 面试复盘：${q.question}`,
      "",
      `- **题型分类**：${q.categoryLabel}（${q.tag}）`,
      `- **我的口述估算时长**：${fmtDur(estimateSpeechSec(ans))}（${countChars(ans)} 字）`,
      "",
      "## 一、我的口述逐字稿 / 要点",
      ans || "（暂未填写）",
      "",
      "## 二、高分口述参考稿",
      q.sampleAnswer,
      "",
      "## 三、考官连环追问与参考应对",
      ...q.followUps.map((f, i) => {
        const fu = normalizeFollowUp(f);
        return fu.a
          ? `### 追问 ${i + 1}：${fu.q}\n\n${fu.a}\n`
          : `${i + 1}. ${fu.q}`;
      }),
      "",
      "## 四、AI 终面官点评 Prompt",
      "```markdown",
      prompt,
      "```"
    ].join("\n");

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `面试精训_${q.id}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("已导出本题面试复盘与 AI 点评 Markdown！");
  }

  // ==================== 万能救场与高压破局速查卡弹窗 ====================
  function openIvRescueModal(tabId) {
    const guide = window.INTERVIEW_RESCUE_GUIDE || [];
    if (!guide.length) return;
    if (tabId) ivRescueTab = tabId;
    renderIvRescueModal();
    $("modalIvRescue").style.display = "flex";
  }

  function renderIvRescueModal() {
    const guide = window.INTERVIEW_RESCUE_GUIDE || [];
    const cur = guide.find((g) => g.id === ivRescueTab) || guide[0];
    if (!cur) return;

    const tabs = $("ivRescueTabs");
    tabs.innerHTML = guide
      .map(
        (g) => `
      <button class="filter-chip ${g.id === cur.id ? "active" : ""}" data-rtab="${g.id}">
        ${esc(g.title)}
      </button>
    `
      )
      .join("");
    tabs.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        ivRescueTab = b.getAttribute("data-rtab");
        renderIvRescueModal();
      });
    });

    const drillMap = {
      tech_blank: { id: "iv-25", label: "🎯 去演练「陌生技术题救场」真题" },
      pressure: { id: "iv-26", label: "🎯 去演练「高压否定反杀」真题" },
      blank_mind: { id: "iv-27", label: "🎯 去演练「陌生业务/断片万能骨架」真题" },
      cheat_phrases: { id: "iv-28", label: "🎯 去演练「连环深挖触底收场」真题" }
    };
    const drill = drillMap[cur.id];

    const body = $("ivRescueBody");
    if (cur.phrases) {
      body.innerHTML = `
        <div class="rescue-intro">
          <span class="badge badge-crimson">${esc(cur.badge)}</span>
          <p>${formatRich(cur.intro)}</p>
        </div>
        <div class="rescue-phrase-grid">
          ${cur.phrases
            .map(
              (p, i) => `
            <div class="rescue-phrase-card">
              <div class="rescue-phrase-head">
                <span class="fu-badge">${esc(p.scene)}</span>
                <button type="button" class="btn-xs btn-outline rescue-copy-p" data-pidx="${i}">复制这句</button>
              </div>
              <div class="rescue-phrase-text">“${formatRich(p.text)}”</div>
            </div>
          `
            )
            .join("")}
        </div>
        ${
          drill
            ? `<div class="rescue-cta-row"><button type="button" class="btn-primary" id="btnRescueGoDrill">${esc(drill.label)}</button></div>`
            : ""
        }
      `;
      body.querySelectorAll(".rescue-copy-p").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = cur.phrases[Number(btn.getAttribute("data-pidx"))];
          if (p) copyText(p.text, `已复制「${p.scene}」救场金句！`);
        });
      });
    } else {
      body.innerHTML = `
        <div class="rescue-intro">
          <span class="badge badge-crimson">${esc(cur.badge)}</span>
          <p>${formatRich(cur.intro)}</p>
        </div>
        <div class="rescue-steps">
          ${(cur.steps || [])
            .map(
              (s) => `
            <div class="rescue-step-card">
              <div class="rescue-step-label">${esc(s.label)}</div>
              <div class="rescue-step-text">${formatRich(s.text)}</div>
            </div>
          `
            )
            .join("")}
        </div>
        ${
          cur.redlines && cur.redlines.length
            ? `
          <div class="outline-card pitfall-card" style="margin-top:12px;">
            <h4>⚠️ 绝对不能踩的红线</h4>
            <ul>${cur.redlines.map((r) => `<li>${formatRich(r)}</li>`).join("")}</ul>
          </div>
        `
            : ""
        }
        ${
          drill
            ? `<div class="rescue-cta-row"><button type="button" class="btn-primary" id="btnRescueGoDrill">${esc(drill.label)}</button></div>`
            : ""
        }
      `;
    }

    const goBtn = $("btnRescueGoDrill");
    if (goBtn && drill) {
      goBtn.addEventListener("click", () => {
        $("modalIvRescue").style.display = "none";
        showInterviewStudio(drill.id);
      });
    }
  }

  // ==================== 绑定事件 ====================
  function initInterviewEvents() {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nav = btn.getAttribute("data-nav");
        if (nav === "interview") {
          showInterviewHub();
        } else {
          hideInterviewViews();
          if (window.StudioShowEssayHub) window.StudioShowEssayHub();
        }
      });
    });

    const heroBtn = $("btnHeroInterview");
    if (heroBtn) {
      heroBtn.addEventListener("click", () => showInterviewHub());
    }

    $("btnIvOpenRescue").addEventListener("click", () => openIvRescueModal("tech_blank"));
    $("btnIvStudioRescue").addEventListener("click", () => openIvRescueModal("tech_blank"));
    $("btnIvRandomStart").addEventListener("click", drawRandomQuestion);
    $("btnIvStartFirst").addEventListener("click", () => showInterviewStudio(QUESTIONS[0].id));
    $("btnIvUniversalPrompt").addEventListener("click", () => openIvPromptModal({ mode: "eval", blank: true }));

    $("ivLeftTabs").querySelectorAll(".iv-ltab").forEach((btn) => {
      btn.addEventListener("click", () => {
        ivState.leftTab = btn.getAttribute("data-ivtab");
        saveIvState();
        renderIvLeftPane();
      });
    });

    $("ivAnswerTextarea").addEventListener("input", (e) => {
      ivState.answers[ivState.currentId] = e.target.value;
      saveIvState();
      updateIvLiveStats();
    });

    $("btnIvTimerToggle").addEventListener("click", () => (ivTimerRunning ? stopIvTimer() : startIvTimer()));
    $("btnIvTimerReset").addEventListener("click", () => resetIvTimer(getQ(ivState.currentId).targetSec));
    $("btnIvVoice").addEventListener("click", toggleSpeech);

    $("btnIvToggleMastered").addEventListener("click", () => {
      ivState.mastered[ivState.currentId] = !ivState.mastered[ivState.currentId];
      saveIvState();
      renderInterviewStudio();
      showToast(ivState.mastered[ivState.currentId] ? "✓ 已标记为熟练掌握！" : "已取消掌握标记");
    });

    $("btnIvRandomNext").addEventListener("click", drawRandomQuestion);
    $("btnIvExportMd").addEventListener("click", exportIvMarkdown);
    $("btnIvClearAns").addEventListener("click", () => {
      if (!window.confirm("确定清空本题的模拟回答草稿吗？")) return;
      ivState.answers[ivState.currentId] = "";
      saveIvState();
      renderInterviewStudio();
    });

    $("btnIvPrev").addEventListener("click", () => {
      const idx = QUESTIONS.findIndex((x) => x.id === ivState.currentId);
      if (idx > 0) showInterviewStudio(QUESTIONS[idx - 1].id);
    });
    $("btnIvNext").addEventListener("click", () => {
      const idx = QUESTIONS.findIndex((x) => x.id === ivState.currentId);
      if (idx < QUESTIONS.length - 1) showInterviewStudio(QUESTIONS[idx + 1].id);
    });

    $("btnIvQuickCopyPrompt").addEventListener("click", () => {
      const q = getQ(ivState.currentId);
      const ans = ivState.answers[q.id] || "";
      if (countChars(ans) < 10) {
        showToast("你还没填模拟回答，已为你打开 AI 面试官 Prompt 窗口", 2600);
        openIvPromptModal({ mode: "eval", blank: false });
        return;
      }
      const txt = window.buildInterviewAiPrompt({
        mode: "eval",
        qObj: q,
        userAnswer: ans,
        estSeconds: estimateSpeechSec(ans)
      });
      copyText(txt, "✅ 已复制「AI 终面官点评 + 追问 Prompt」，去粘贴给 AI 即可开始模拟面！");
    });

    $("btnIvOpenPromptModal").addEventListener("click", () => openIvPromptModal({ mode: "eval", blank: false }));
    $("btnIvToggleBlank").addEventListener("click", () => {
      ivPromptBlank = !ivPromptBlank;
      renderIvPromptModal();
    });
    $("btnIvCopyPrompt").addEventListener("click", () => {
      copyText($("ivPromptPreview").value, "✅ 已复制 AI 面试官 Prompt！");
    });

    $("modalIvPrompt").addEventListener("click", (e) => {
      if (e.target === $("modalIvPrompt")) $("modalIvPrompt").style.display = "none";
    });
    $("modalIvRescue").addEventListener("click", (e) => {
      if (e.target === $("modalIvRescue")) $("modalIvRescue").style.display = "none";
    });
  }

  // Expose hooks for app.js cross-navigation
  window.InterviewModule = {
    showHub: showInterviewHub,
    showStudio: showInterviewStudio,
    hide: hideInterviewViews,
    isActive: () =>
      $("viewInterviewHub").style.display !== "none" || $("viewInterviewStudio").style.display !== "none"
  };

  initInterviewEvents();
})();
