(function () {
  "use strict";

  const STORAGE_KEY = "soe_essay_studio_2026_v1";
  const TOPICS = window.ESSAY_TOPICS || [];

  const GUIDED_SLOTS = [
    { label: "第 1 段 · 引论（破题 + 总论点）", target: 130, tip: "时代背景（1句）+ 材料核心痛点（1句）+ 亮出中心总论点（1句）。" },
    { label: "第 2 段 · 分论点一（首在……）", target: 200, tip: "首句亮明分论点 + 为什么重要 + 反面痛点对照 + 具体政策/产业举措。" },
    { label: "第 3 段 · 分论点二（重在……）", target: 200, tip: "换一个不重叠的维度展开（如技术/机制/场景/协同），植入 2–3 个政策热词。" },
    { label: "第 4 段 · 分论点三（贵在……）", target: 180, tip: "安全底线、制度保障或人才支撑维度，体现辩证思维与系统观念。" },
    { label: "第 5 段 · 结尾（升华 + 表态）", target: 120, tip: "金句收束 + 总结呼应标题与三个分论点 + 落脚高质量发展或央企青年担当。" }
  ];

  const CATEGORIES = [
    { id: "all", label: "全部题目" },
    { id: "ai", label: "人工智能+与数字经济" },
    { id: "nqpf", label: "新质生产力与央企担当" },
    { id: "reform", label: "改革/统一大市场/内需" },
    { id: "green", label: "绿色双碳与产业安全" },
    { id: "livelihood", label: "民生“投资于人”与治理" }
  ];

  function defaultState() {
    return {
      filter: "all",
      currentTopicId: TOPICS[0] ? TOPICS[0].id : null,
      leftTab: "material", // 'material' | 'outline' | 'sample'
      writeMode: "free", // 'free' | 'guided'
      drafts: {}, // { [topicId]: { title, body, updatedAt } }
      versions: {}, // { [topicId]: [ { id, title, body, words, savedAt } ] }
      rubricChecks: {}, // { [topicId]: [bool, ...] }
      revealOutline: {}, // { [topicId]: bool }
      revealSample: {}, // { [topicId]: bool }
      annotateSample: true,
      serifSample: false
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return { ...defaultState(), ...JSON.parse(raw) };
    } catch {
      return defaultState();
    }
  }

  let state = loadState();
  let timerTotalSec = 40 * 60;
  let timerRemSec = 40 * 60;
  let timerRunning = false;
  let timerHandle = null;

  // Prompt modal state
  let promptModeId = "coach";
  let promptForceBlank = false;
  let promptCustomOverride = null; // { title, body, words } when opening from version history

  let currentToolkitId = window.WRITING_TOOLKIT[0].id;

  const $ = (id) => document.getElementById(id);

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function countWords(text) {
    return String(text || "").replace(/\s+/g, "").length;
  }

  function countParagraphs(text) {
    return String(text || "")
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean).length;
  }

  function getTopic(id) {
    return TOPICS.find((t) => t.id === id) || TOPICS[0];
  }

  function getDraft(topicId) {
    if (!state.drafts[topicId]) {
      state.drafts[topicId] = { title: "", body: "", updatedAt: null };
    }
    return state.drafts[topicId];
  }

  let toastTimer = null;
  function showToast(msg, ms = 2600) {
    const el = $("toast");
    el.textContent = msg;
    el.style.display = "block";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.style.display = "none";
    }, ms);
  }

  async function copyToClipboard(text, okMsg = "已复制到剪贴板！") {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(okMsg);
        return true;
      }
    } catch {
      // fallback
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast(okMsg);
      return true;
    } catch {
      showToast("复制失败，请手动全选复制", 3000);
      return false;
    } finally {
      document.body.removeChild(ta);
    }
  }

  // ==================== 计时器 ====================
  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function renderTimer() {
    $("timerText").textContent = fmtTime(timerRemSec);
    $("btnTimerToggle").textContent = timerRunning ? "⏸" : "▶";
    $("timerPill").classList.toggle("warn", timerRemSec <= 5 * 60);
  }

  function startTimer() {
    timerRunning = true;
    clearInterval(timerHandle);
    timerHandle = setInterval(() => {
      if (!timerRunning) return;
      if (timerRemSec > 0) {
        timerRemSec -= 1;
        renderTimer();
        if (timerRemSec === 5 * 60) showToast("⏰ 距离本次定时写作还剩 5 分钟，准备收尾升华！", 3500);
        if (timerRemSec === 0) {
          pauseTimer();
          showToast("🔔 定时结束！现在可以点击右下角生成 AI 批改 Prompt 了。", 4000);
        }
      }
    }, 1000);
    renderTimer();
  }

  function pauseTimer() {
    timerRunning = false;
    clearInterval(timerHandle);
    renderTimer();
  }

  function resetTimer(minutes) {
    pauseTimer();
    const mins = Number(minutes || $("timerPreset").value || 40);
    timerTotalSec = mins * 60;
    timerRemSec = timerTotalSec;
    renderTimer();
  }

  function getMinutesUsed() {
    const elapsed = Math.max(0, timerTotalSec - timerRemSec);
    if (elapsed < 30) return null;
    return Math.max(1, Math.round(elapsed / 60));
  }

  // ==================== 视图切换 ====================
  function showView(view) {
    if (window.InterviewModule) window.InterviewModule.hide();
    const isHome = view === "home";
    $("viewHome").style.display = isHome ? "block" : "none";
    $("viewStudio").style.display = isHome ? "none" : "grid";
    $("studioTimerWrap").style.display = isHome ? "none" : "flex";
    $("btnBackHub").style.display = isHome ? "none" : "inline-block";
    $("btnBackHub").textContent = "← 题目大厅";
    document.querySelectorAll(".nav-tab").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-nav") === "essay");
    });

    if (isHome) {
      pauseTimer();
      renderHome();
    } else {
      renderStudio();
    }
  }

  function hideEssayViews() {
    pauseTimer();
    $("viewHome").style.display = "none";
    $("viewStudio").style.display = "none";
    $("studioTimerWrap").style.display = "none";
  }

  // ==================== 大厅视图 ====================
  function renderHome() {
    $("statTotalTopics").textContent = `${TOPICS.length} 篇`;
    let practiced = 0;
    let totalWords = 0;
    let totalVersions = 0;

    TOPICS.forEach((t) => {
      const d = state.drafts[t.id];
      const w = d ? countWords(d.body) : 0;
      if (w >= 30) practiced += 1;
      totalWords += w;
      totalVersions += (state.versions[t.id] || []).length;
    });

    $("statPracticed").textContent = `${practiced} 篇`;
    $("statTotalWords").textContent = `${totalWords} 字`;
    $("statVersions").textContent = `${totalVersions} 份`;

    // Category filter bar
    const fBar = $("categoryFilters");
    fBar.innerHTML = CATEGORIES.map((c) => {
      const cnt = c.id === "all" ? TOPICS.length : TOPICS.filter((t) => t.category === c.id).length;
      return `<button class="filter-chip ${state.filter === c.id ? "active" : ""}" data-cat="${c.id}">${escapeHtml(c.label)} (${cnt})</button>`;
    }).join("");

    fBar.querySelectorAll(".filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filter = btn.getAttribute("data-cat");
        saveState();
        renderHome();
      });
    });

    // Topic grid
    const list = state.filter === "all" ? TOPICS : TOPICS.filter((t) => t.category === state.filter);
    const grid = $("topicGrid");
    grid.innerHTML = list
      .map((t) => {
        const idx = TOPICS.findIndex((x) => x.id === t.id) + 1;
        const d = state.drafts[t.id];
        const w = d ? countWords(d.body) : 0;
        const vers = (state.versions[t.id] || []).length;
        const statusBadge =
          w >= t.minWords
            ? `<span class="badge badge-green">已达标 · ${w} 字</span>`
            : w > 0
              ? `<span class="badge badge-gold">草稿中 · ${w} 字</span>`
              : `<span class="badge badge-gray">未练</span>`;

        return `
          <div class="topic-card" data-tid="${t.id}">
            <div class="topic-card-top">
              <span class="topic-num">TOPIC ${String(idx).padStart(2, "0")} · ${escapeHtml(t.categoryLabel)}</span>
              <span class="badge badge-crimson">${escapeHtml(t.hotTag)}</span>
            </div>
            <h3>${escapeHtml(t.title)}</h3>
            <div class="topic-buzz">
              ${t.buzzwords
                .slice(0, 5)
                .map((b) => `<span class="buzz-pill">${escapeHtml(b)}</span>`)
                .join("")}
            </div>
            <div class="topic-card-foot">
              <span>${t.minWords}–${t.maxWords} 字 · ${vers} 个存档</span>
              ${statusBadge}
            </div>
          </div>
        `;
      })
      .join("");

    grid.querySelectorAll(".topic-card").forEach((card) => {
      card.addEventListener("click", () => {
        state.currentTopicId = card.getAttribute("data-tid");
        state.leftTab = "material";
        saveState();
        resetTimer(getTopic(state.currentTopicId).recommendedMinutes);
        showView("studio");
      });
    });
  }

  // ==================== 写作工坊视图 ====================
  function renderStudio() {
    const topic = getTopic(state.currentTopicId);
    const draft = getDraft(topic.id);

    $("essayTitleInput").value = draft.title || "";
    $("freeEssayTextarea").value = draft.body || "";
    $("targetWordRange").textContent = `(目标 ${topic.minWords}–${topic.maxWords} 字)`;
    $("curVersionCount").textContent = String((state.versions[topic.id] || []).length);

    const idx = TOPICS.findIndex((t) => t.id === topic.id);
    $("btnPrevTopic").disabled = idx <= 0;
    $("btnNextTopic").disabled = idx >= TOPICS.length - 1;

    renderWriteMode();
    renderLeftPane();
    updateLiveStats();
  }

  function getHitBuzzwords(topic, fullText) {
    const src = String(fullText || "");
    return topic.buzzwords.filter((bw) => {
      const clean = bw.replace(/[“”"']/g, "");
      if (src.includes(clean)) return true;
      // Match short core keyword if phrase is long (> 6 chars)
      if (clean.length > 6 && src.includes(clean.slice(0, 4))) return true;
      return false;
    });
  }

  function updateLiveStats() {
    const topic = getTopic(state.currentTopicId);
    const draft = getDraft(topic.id);
    const titleLen = countWords(draft.title);
    const bodyWords = countWords(draft.body);
    const paras = countParagraphs(draft.body);
    const hits = getHitBuzzwords(topic, `${draft.title}\n${draft.body}`);

    $("titleLenHint").textContent = `${titleLen} 字${titleLen >= 10 && titleLen <= 20 ? " ✓" : ""}`;
    $("liveWordCount").textContent = String(bodyWords);
    $("liveParaCount").textContent = String(paras);
    $("liveBuzzHit").textContent = `${hits.length} / ${topic.buzzwords.length}`;

    const pct = Math.min(100, Math.round((bodyWords / topic.minWords) * 100));
    $("wordProgressFill").style.width = `${pct}%`;

    const tag = $("wordStatusTag");
    if (bodyWords === 0) {
      tag.textContent = "待起笔";
      tag.className = "status-tag";
    } else if (bodyWords < topic.minWords) {
      tag.textContent = `还差 ${topic.minWords - bodyWords} 字达标`;
      tag.className = "status-tag short";
    } else if (bodyWords <= topic.maxWords) {
      tag.textContent = "✓ 字数落在黄金区间";
      tag.className = "status-tag ok";
    } else {
      tag.textContent = `略超上限 ${bodyWords - topic.maxWords} 字（建议精炼）`;
      tag.className = "status-tag long";
    }

    // Update live buzzword pill highlights in material tab if visible
    if (state.leftTab === "material") {
      document.querySelectorAll("#materialBuzzWrap .buzz-pill").forEach((pill) => {
        const bw = pill.getAttribute("data-bw");
        pill.classList.toggle("hit", hits.includes(bw));
      });
    }
  }

  // ==================== 自由模式 / 五段引导模式同步 ====================
  function splitBodyTo5(body) {
    const parts = String(body || "")
      .split(/\r?\n+/)
      .map((x) => x.trim())
      .filter(Boolean);
    const out = ["", "", "", "", ""];
    if (parts.length <= 5) {
      parts.forEach((p, i) => {
        out[i] = p;
      });
    } else {
      for (let i = 0; i < 4; i++) out[i] = parts[i];
      out[4] = parts.slice(4).join("\n");
    }
    return out;
  }

  function renderWriteMode() {
    const isGuided = state.writeMode === "guided";
    $("btnModeFree").classList.toggle("active", !isGuided);
    $("btnModeGuided").classList.toggle("active", isGuided);
    $("freeEditorWrap").style.display = isGuided ? "none" : "flex";
    $("guidedEditorWrap").style.display = isGuided ? "flex" : "none";

    const topic = getTopic(state.currentTopicId);
    const draft = getDraft(topic.id);

    if (!isGuided) {
      $("freeEssayTextarea").value = draft.body || "";
      return;
    }

    const parts = splitBodyTo5(draft.body);
    const wrap = $("guidedEditorWrap");
    wrap.innerHTML = GUIDED_SLOTS.map((slot, i) => {
      const w = countWords(parts[i]);
      return `
        <div class="g-card">
          <div class="g-head">
            <strong>${escapeHtml(slot.label)}</strong>
            <span class="muted" id="gCnt-${i}">${w} / 建议约 ${slot.target} 字</span>
          </div>
          <div class="g-tip">${escapeHtml(slot.tip)}</div>
          <textarea class="g-textarea" data-gidx="${i}" placeholder="在此撰写本段...">${escapeHtml(parts[i])}</textarea>
        </div>
      `;
    }).join("");

    wrap.querySelectorAll(".g-textarea").forEach((ta) => {
      ta.addEventListener("input", () => {
        const vals = Array.from(wrap.querySelectorAll(".g-textarea")).map((el) => el.value.trim());
        draft.body = vals.filter(Boolean).join("\n\n");
        draft.updatedAt = Date.now();
        const gi = Number(ta.getAttribute("data-gidx"));
        $(`gCnt-${gi}`).textContent = `${countWords(ta.value)} / 建议约 ${GUIDED_SLOTS[gi].target} 字`;
        saveState();
        updateLiveStats();
      });
    });
  }

  // ==================== 左侧面板渲染（材料 / 提纲 / 范文） ====================
  function renderLeftPane() {
    const topic = getTopic(state.currentTopicId);
    const draft = getDraft(topic.id);
    const pane = $("leftPaneContent");
    const idx = TOPICS.findIndex((t) => t.id === topic.id) + 1;

    document.querySelectorAll(".ltab").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-ltab") === state.leftTab);
    });

    if (state.leftTab === "material") {
      const hits = getHitBuzzwords(topic, `${draft.title}\n${draft.body}`);
      const checks = state.rubricChecks[topic.id] || topic.rubric.map(() => false);
      pane.innerHTML = `
        <div class="hero-badges" style="margin-bottom:8px;">
          <span class="badge badge-navy">第 ${idx} / ${TOPICS.length} 题 · ${escapeHtml(topic.categoryLabel)}</span>
          <span class="badge badge-crimson">${escapeHtml(topic.hotTag)}</span>
        </div>
        <h2 class="ref-title">${escapeHtml(topic.title)}</h2>
        <div class="material-card">${escapeHtml(topic.material)}</div>

        <div class="ref-section-title">
          <span>🔥 本题高频政策热词（写进正文自动变绿 · 点击复制）</span>
        </div>
        <div class="topic-buzz" id="materialBuzzWrap" style="margin-bottom:14px;">
          ${topic.buzzwords
            .map(
              (bw) =>
                `<button type="button" class="buzz-pill ${hits.includes(bw) ? "hit" : ""}" data-bw="${escapeHtml(bw)}" title="点击复制该热词">${escapeHtml(bw)}</button>`
            )
            .join("")}
        </div>

        <div class="ref-section-title">
          <span>📋 阅卷核心评分维度（写完可勾选自查）</span>
        </div>
        <div class="rubric-box">
          ${topic.rubric
            .map(
              (r, i) => `
            <label class="rubric-row">
              <input type="checkbox" data-ridx="${i}" ${checks[i] ? "checked" : ""} />
              <span>${escapeHtml(r)}</span>
            </label>
          `
            )
            .join("")}
        </div>
      `;

      pane.querySelectorAll("#materialBuzzWrap .buzz-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          const bw = btn.getAttribute("data-bw");
          copyToClipboard(bw, `已复制热词「${bw}」`);
        });
      });

      pane.querySelectorAll("input[data-ridx]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const ri = Number(cb.getAttribute("data-ridx"));
          const arr = state.rubricChecks[topic.id] || topic.rubric.map(() => false);
          arr[ri] = cb.checked;
          state.rubricChecks[topic.id] = arr;
          saveState();
        });
      });
      return;
    }

    if (state.leftTab === "outline") {
      if (!state.revealOutline[topic.id]) {
        pane.innerHTML = `
          <h2 class="ref-title">🧭 破题思路与五段三分式提纲</h2>
          <div class="spoiler-gate">
            <p>为锻炼真实考场独立审题立意能力，破题提纲默认折叠。<br/>建议先自己思考 2 分钟列出 3 个分论点，卡壳时再展开参考！</p>
            <button class="btn-secondary" id="btnUnlockOutline">展开本题破题思路与参考提纲</button>
          </div>
        `;
        $("btnUnlockOutline").addEventListener("click", () => {
          state.revealOutline[topic.id] = true;
          saveState();
          renderLeftPane();
        });
        return;
      }

      const o = topic.outline;
      pane.innerHTML = `
        <div class="ref-section-title" style="margin-top:0;">
          <span>🧭 破题思路与五段三分式参考骨架</span>
          <button class="btn-sm btn-outline" id="btnHideOutline">重新隐藏</button>
        </div>
        <div class="outline-card">
          <h4>一、高分参考标题（点击填入右侧标题栏）</h4>
          ${o.sampleTitles
            .map(
              (st) => `
            <div class="sample-title-chip">
              <span>《${escapeHtml(st)}》</span>
              <button class="btn-sm btn-outline" data-use-title="${escapeHtml(st)}">填入</button>
            </div>
          `
            )
            .join("")}
        </div>
        <div class="outline-card">
          <h4>二、第 1 段 · 引论破题方向</h4>
          <div>${escapeHtml(o.hook)}</div>
        </div>
        <div class="outline-card">
          <h4>三、第 2–4 段 · 三个核心分论点</h4>
          <ul>
            ${o.points.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
          </ul>
        </div>
        <div class="outline-card">
          <h4>四、第 5 段 · 结尾升华方向</h4>
          <div>${escapeHtml(o.ending)}</div>
        </div>
      `;

      $("btnHideOutline").addEventListener("click", () => {
        state.revealOutline[topic.id] = false;
        saveState();
        renderLeftPane();
      });

      pane.querySelectorAll("[data-use-title]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = btn.getAttribute("data-use-title");
          draft.title = val;
          $("essayTitleInput").value = val;
          saveState();
          updateLiveStats();
          showToast("已将参考标题填入右侧标题栏");
        });
      });
      return;
    }

    // Sample essay tab
    if (!state.revealSample[topic.id]) {
      pane.innerHTML = `
        <h2 class="ref-title">🏆 850 字高分范文与结构拆解</h2>
        <div class="spoiler-gate">
          <p>建议完成自己的初稿后再对照范文学习结构与表达，进步最快！<br/>如果你想先精读仿写一篇找找“公文语感”，也可以立即展开。</p>
          <button class="btn-primary" id="btnUnlockSample">展开 850 字参考范文</button>
        </div>
      `;
      $("btnUnlockSample").addEventListener("click", () => {
        state.revealSample[topic.id] = true;
        saveState();
        renderLeftPane();
      });
      return;
    }

    const paras = topic.sampleEssay
      .split(/\r?\n+/)
      .map((x) => x.trim())
      .filter(Boolean);
    const sampleWords = countWords(paras.slice(1).join(""));
    const roleLabels = ["", "引论·破题立意", "分论点一", "分论点二", "分论点三", "结尾·升华收束"];

    const highlightHtml = (text) => {
      let html = escapeHtml(text);
      if (state.annotateSample) {
        topic.buzzwords.forEach((bw) => {
          const clean = bw.replace(/[“”"']/g, "");
          if (clean.length >= 3) {
            const esc = escapeHtml(clean);
            html = html.split(esc).join(`<mark class="hl-buzz">${esc}</mark>`);
          }
        });
      }
      return html;
    };

    pane.innerHTML = `
      <div class="ref-section-title" style="margin-top:0;flex-wrap:wrap;gap:6px;">
        <span>🏆 参考范文（正文 ${sampleWords} 字）</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn-sm btn-outline" id="btnToggleAnnotate">${state.annotateSample ? "隐藏结构与热词标注" : "开启结构与热词标注"}</button>
          <button class="btn-sm btn-outline" id="btnToggleSerif">${state.serifSample ? "切换无衬线" : "切换公文宋体"}</button>
          <button class="btn-sm btn-outline" id="btnHideSample">收起</button>
        </div>
      </div>
      <div class="sample-paper ${state.serifSample ? "serif" : ""}">
        ${paras
          .map((p, i) => {
            if (i === 0) return `<div class="sample-para is-title">${escapeHtml(p)}</div>`;
            const badge =
              state.annotateSample && roleLabels[i]
                ? `<span class="para-role-tag">${roleLabels[i]}</span>`
                : "";
            return `<div class="sample-para">${badge}${highlightHtml(p)}</div>`;
          })
          .join("")}
      </div>
    `;

    $("btnToggleAnnotate").addEventListener("click", () => {
      state.annotateSample = !state.annotateSample;
      saveState();
      renderLeftPane();
    });
    $("btnToggleSerif").addEventListener("click", () => {
      state.serifSample = !state.serifSample;
      saveState();
      renderLeftPane();
    });
    $("btnHideSample").addEventListener("click", () => {
      state.revealSample[topic.id] = false;
      saveState();
      renderLeftPane();
    });
  }

  // ==================== AI 批改诊断 Prompt 弹窗 ====================
  function openPromptModal({ blank = false, mode = "coach", override = null } = {}) {
    promptForceBlank = blank;
    promptModeId = mode;
    promptCustomOverride = override;
    renderPromptModal();
    $("modalPrompt").style.display = "flex";
  }

  function renderPromptModal() {
    const inStudio = $("viewStudio").style.display !== "none";
    const useBlank = promptForceBlank || (!inStudio && !promptCustomOverride);
    const topic = useBlank ? null : getTopic(state.currentTopicId);
    const draft = topic ? getDraft(topic.id) : { title: "", body: "" };
    const titleVal = promptCustomOverride ? promptCustomOverride.title : draft.title;
    const bodyVal = promptCustomOverride ? promptCustomOverride.body : draft.body;
    const wordsVal = promptCustomOverride ? promptCustomOverride.words : countWords(bodyVal);

    $("promptModalTitle").textContent = useBlank
      ? "🤖 通用标准 AI 申论批改与诊断 Prompt（空白模板）"
      : `🤖 本题专属 AI 批改诊断 Prompt（已自动填入你的文章 · ${wordsVal} 字）`;

    $("btnToggleBlankPrompt").style.display = inStudio || promptCustomOverride ? "inline-block" : "none";
    $("btnToggleBlankPrompt").textContent = promptForceBlank ? "切回当前文章专属 Prompt" : "切换为通用空白模板";

    const tabWrap = $("promptModeTabs");
    tabWrap.innerHTML = window.AI_PROMPT_MODES.map(
      (m) => `
      <button class="filter-chip ${m.id === promptModeId ? "active" : ""}" data-pmode="${m.id}">
        ${escapeHtml(m.shortName)}（${escapeHtml(m.badge)}）
      </button>
    `
    ).join("");

    tabWrap.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        promptModeId = btn.getAttribute("data-pmode");
        renderPromptModal();
      });
    });

    const activeMode = window.AI_PROMPT_MODES.find((m) => m.id === promptModeId) || window.AI_PROMPT_MODES[0];
    $("promptModeDesc").textContent = activeMode.desc;

    const promptText = window.buildAiPrompt({
      mode: promptModeId,
      topic,
      userTitle: useBlank ? "" : titleVal,
      userBody: useBlank ? "" : bodyVal,
      wordCount: useBlank ? 0 : wordsVal,
      minutesUsed: useBlank ? null : getMinutesUsed()
    });
    $("promptPreviewArea").value = promptText;
  }

  // ==================== 模板与金句库弹窗 ====================
  function renderToolkitModal() {
    const tabs = $("toolkitTabs");
    tabs.innerHTML = window.WRITING_TOOLKIT.map(
      (s) =>
        `<button class="filter-chip ${s.id === currentToolkitId ? "active" : ""}" data-tk="${s.id}">${escapeHtml(s.title)}</button>`
    ).join("");

    tabs.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentToolkitId = btn.getAttribute("data-tk");
        renderToolkitModal();
      });
    });

    const sec = window.WRITING_TOOLKIT.find((s) => s.id === currentToolkitId) || window.WRITING_TOOLKIT[0];
    const body = $("toolkitBody");
    if (sec.phrases) {
      body.innerHTML = sec.phrases
        .map(
          (p, i) => `
        <div class="phrase-item">
          <div>
            <span class="badge badge-navy">${escapeHtml(p.tag)}</span>
            <div class="phrase-text">${escapeHtml(p.text)}</div>
          </div>
          <button class="btn-sm btn-outline" style="flex-shrink:0;" data-cp-phrase="${i}">复制金句</button>
        </div>
      `
        )
        .join("");
      body.querySelectorAll("[data-cp-phrase]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = sec.phrases[Number(btn.getAttribute("data-cp-phrase"))];
          copyToClipboard(p.text, "已复制该条时政金句！");
        });
      });
    } else {
      body.innerHTML = sec.html;
    }
  }

  // ==================== 历史版本弹窗 ====================
  function renderVersionsModal() {
    const topic = getTopic(state.currentTopicId);
    const list = state.versions[topic.id] || [];
    const body = $("versionsBody");
    if (!list.length) {
      body.innerHTML = `<div style="text-align:center;color:#64748b;padding:30px;">本题尚无历史存档。写完一稿后可点击「💾 存为历史版本」，方便对照 AI 批改建议写第 2 稿对比进步！</div>`;
      return;
    }
    body.innerHTML = list
      .slice()
      .reverse()
      .map(
        (v, idx) => `
      <div class="ver-card">
        <div class="ver-head">
          <strong>第 ${list.length - idx} 稿 · 《${escapeHtml(v.title || "未拟标题")}》</strong>
          <span class="muted">${escapeHtml(v.savedAt)} · ${v.words} 字</span>
        </div>
        <div class="ver-preview">${escapeHtml(v.body)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-sm btn-outline" data-ver-restore="${v.id}">恢复到写作区</button>
          <button class="btn-sm btn-primary" data-ver-prompt="${v.id}">🤖 为此稿生成 AI 批改 Prompt</button>
          <button class="btn-sm btn-outline" data-ver-del="${v.id}">删除</button>
        </div>
      </div>
    `
      )
      .join("");

    body.querySelectorAll("[data-ver-restore]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const vid = btn.getAttribute("data-ver-restore");
        const found = list.find((x) => x.id === vid);
        if (!found) return;
        const d = getDraft(topic.id);
        d.title = found.title;
        d.body = found.body;
        saveState();
        $("modalVersions").style.display = "none";
        renderStudio();
        showToast("已将该历史版本恢复至写作区");
      });
    });

    body.querySelectorAll("[data-ver-prompt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const vid = btn.getAttribute("data-ver-prompt");
        const found = list.find((x) => x.id === vid);
        if (!found) return;
        $("modalVersions").style.display = "none";
        openPromptModal({ blank: false, mode: "coach", override: found });
      });
    });

    body.querySelectorAll("[data-ver-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const vid = btn.getAttribute("data-ver-del");
        state.versions[topic.id] = list.filter((x) => x.id !== vid);
        saveState();
        $("curVersionCount").textContent = String(state.versions[topic.id].length);
        renderVersionsModal();
      });
    });
  }

  // ==================== 导出 Markdown ====================
  function exportCurrentMarkdown() {
    const topic = getTopic(state.currentTopicId);
    const draft = getDraft(topic.id);
    const words = countWords(draft.body);
    const prompt = window.buildAiPrompt({
      mode: "coach",
      topic,
      userTitle: draft.title,
      userBody: draft.body,
      wordCount: words,
      minutesUsed: getMinutesUsed()
    });

    const md = [
      `# ${draft.title || topic.title}`,
      "",
      `- **所属专题**：${topic.categoryLabel}（${topic.hotTag}）`,
      `- **练习原题**：${topic.title}`,
      `- **有效字数**：${words} 字`,
      `- **导出时间**：${new Date().toLocaleString("zh-CN")}`,
      "",
      "## 一、我的习作",
      "",
      draft.body || "（尚未撰写正文）",
      "",
      "## 二、850 字高分参考范文",
      "",
      topic.sampleEssay,
      "",
      "## 三、可直接发给 AI 的标准批改诊断 Prompt",
      "",
      "```markdown",
      prompt,
      "```"
    ].join("\n");

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `申论精训_${topic.id}_${words}字.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("已导出包含习作、范文与 AI 批改 Prompt 的 Markdown 文件！");
  }

  // ==================== 护眼夜间模式切换 ====================
  const THEME_KEY = "soe_studio_theme_v1";
  function updateThemeBtn() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const btn = $("btnToggleTheme");
    if (btn) {
      btn.textContent = isDark ? "☀️ 日间" : "🌙 夜间";
      btn.title = isDark ? "切换为日间亮色模式" : "切换为护眼黑暗模式";
    }
  }

  function toggleTheme() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    if (next === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
    updateThemeBtn();
    showToast(next === "dark" ? "🌙 已开启护眼黑暗模式" : "☀️ 已切换为日间模式", 1800);
  }

  // ==================== 事件绑定 ====================
  function initEvents() {
    updateThemeBtn();
    const themeBtn = $("btnToggleTheme");
    if (themeBtn) themeBtn.addEventListener("click", toggleTheme);

    $("btnGoHome").addEventListener("click", () => showView("home"));
    $("btnBackHub").addEventListener("click", () => {
      if (window.InterviewModule && window.InterviewModule.isActive()) {
        window.InterviewModule.showHub();
      } else {
        showView("home");
      }
    });

    $("btnQuickStart").addEventListener("click", () => {
      state.currentTopicId = TOPICS[0].id;
      state.leftTab = "material";
      saveState();
      resetTimer(TOPICS[0].recommendedMinutes);
      showView("studio");
    });

    $("btnHeroPrompt").addEventListener("click", () => openPromptModal({ blank: true, mode: "coach" }));
    $("btnOpenUniversalPrompt").addEventListener("click", () => openPromptModal({ blank: true, mode: "coach" }));

    $("btnHeroToolkit").addEventListener("click", () => {
      currentToolkitId = "skeleton";
      renderToolkitModal();
      $("modalToolkit").style.display = "flex";
    });
    $("btnOpenToolkit").addEventListener("click", () => {
      renderToolkitModal();
      $("modalToolkit").style.display = "flex";
    });

    // Left tabs
    $("leftTabs").querySelectorAll(".ltab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.leftTab = btn.getAttribute("data-ltab");
        saveState();
        renderLeftPane();
      });
    });

    // Write modes
    $("btnModeFree").addEventListener("click", () => {
      state.writeMode = "free";
      saveState();
      renderWriteMode();
    });
    $("btnModeGuided").addEventListener("click", () => {
      state.writeMode = "guided";
      saveState();
      renderWriteMode();
    });

    // Title & Free textarea input
    $("essayTitleInput").addEventListener("input", (e) => {
      const d = getDraft(state.currentTopicId);
      d.title = e.target.value;
      d.updatedAt = Date.now();
      saveState();
      updateLiveStats();
    });

    $("freeEssayTextarea").addEventListener("input", (e) => {
      const d = getDraft(state.currentTopicId);
      d.body = e.target.value;
      d.updatedAt = Date.now();
      saveState();
      updateLiveStats();
    });

    // Timer controls
    $("timerPreset").addEventListener("change", (e) => resetTimer(e.target.value));
    $("btnTimerToggle").addEventListener("click", () => (timerRunning ? pauseTimer() : startTimer()));
    $("btnTimerReset").addEventListener("click", () => resetTimer($("timerPreset").value));

    // Versions / Export / Clear
    $("btnSaveVersion").addEventListener("click", () => {
      const topic = getTopic(state.currentTopicId);
      const d = getDraft(topic.id);
      const w = countWords(d.body);
      if (w < 20) {
        showToast("正文不足 20 字，多写一点再存档吧！");
        return;
      }
      if (!state.versions[topic.id]) state.versions[topic.id] = [];
      state.versions[topic.id].push({
        id: "v_" + Date.now(),
        title: d.title,
        body: d.body,
        words: w,
        savedAt: new Date().toLocaleString("zh-CN")
      });
      saveState();
      $("curVersionCount").textContent = String(state.versions[topic.id].length);
      showToast(`💾 已保存为第 ${state.versions[topic.id].length} 稿（${w} 字）！`);
    });

    $("btnViewVersions").addEventListener("click", () => {
      renderVersionsModal();
      $("modalVersions").style.display = "flex";
    });

    $("btnExportMd").addEventListener("click", exportCurrentMarkdown);

    $("btnClearDraft").addEventListener("click", () => {
      if (!window.confirm("确定清空当前题目的标题与正文草稿吗？（已保存的历史版本不受影响）")) return;
      const d = getDraft(state.currentTopicId);
      d.title = "";
      d.body = "";
      saveState();
      renderStudio();
      showToast("已清空当前草稿");
    });

    // Topic prev / next
    $("btnPrevTopic").addEventListener("click", () => {
      const idx = TOPICS.findIndex((t) => t.id === state.currentTopicId);
      if (idx > 0) {
        state.currentTopicId = TOPICS[idx - 1].id;
        state.leftTab = "material";
        saveState();
        resetTimer(getTopic(state.currentTopicId).recommendedMinutes);
        renderStudio();
      }
    });
    $("btnNextTopic").addEventListener("click", () => {
      const idx = TOPICS.findIndex((t) => t.id === state.currentTopicId);
      if (idx < TOPICS.length - 1) {
        state.currentTopicId = TOPICS[idx + 1].id;
        state.leftTab = "material";
        saveState();
        resetTimer(getTopic(state.currentTopicId).recommendedMinutes);
        renderStudio();
      }
    });

    // AI Prompt triggers
    $("btnQuickCopyCoach").addEventListener("click", () => {
      const topic = getTopic(state.currentTopicId);
      const d = getDraft(topic.id);
      const w = countWords(d.body);
      if (w < 20) {
        showToast("你还没有写正文哦，已为你打开 Prompt 预览窗口", 2800);
        openPromptModal({ blank: false, mode: "coach" });
        return;
      }
      const text = window.buildAiPrompt({
        mode: "coach",
        topic,
        userTitle: d.title,
        userBody: d.body,
        wordCount: w,
        minutesUsed: getMinutesUsed()
      });
      copyToClipboard(text, "✅ 已复制「全能 AI 批改诊断 Prompt」，直接去粘贴给 AI 即可！");
    });

    $("btnOpenPromptModal").addEventListener("click", () => openPromptModal({ blank: false, mode: "coach" }));

    $("btnToggleBlankPrompt").addEventListener("click", () => {
      promptForceBlank = !promptForceBlank;
      renderPromptModal();
    });

    $("btnCopyPromptText").addEventListener("click", () => {
      copyToClipboard($("promptPreviewArea").value, "✅ 已复制完整 AI 批改 Prompt，去粘贴给 AI 即可开始诊断！");
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $(btn.getAttribute("data-close")).style.display = "none";
      });
    });

    ["modalPrompt", "modalToolkit", "modalVersions"].forEach((mid) => {
      $(mid).addEventListener("click", (e) => {
        if (e.target === $(mid)) $(mid).style.display = "none";
      });
    });
  }

  // Expose hooks for interview.js cross-navigation
  window.StudioToast = showToast;
  window.StudioCopy = copyToClipboard;
  window.StudioHideEssayViews = hideEssayViews;
  window.StudioShowEssayHub = () => showView("home");

  // Boot
  initEvents();
  renderTimer();
  showView("home");
})();
