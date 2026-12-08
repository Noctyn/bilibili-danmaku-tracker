const DEFAULT_BILI_FACE = "https://i0.hdslb.com/bfs/face/member/noface.jpg";
const GITHUB_SVG_PATH = "M512 42.666667A464.64 464.64 0 0 0 42.666667 502.186667 460.373333 460.373333 0 0 0 363.52 938.666667c23.466667 4.266667 32-9.813333 32-22.186667v-78.08c-130.56 27.733333-158.293333-61.44-158.293333-61.44a122.026667 122.026667 0 0 0-52.053334-67.413333c-42.666667-28.16 3.413333-27.733333 3.413334-27.733334a98.56 98.56 0 0 1 71.68 47.36 101.12 101.12 0 0 0 136.533333 37.973334 99.413333 99.413333 0 0 1 29.866667-61.44c-104.106667-11.52-213.333333-50.773333-213.333334-226.986667a177.066667 177.066667 0 0 1 47.36-124.16 161.28 161.28 0 0 1 4.693334-121.173333s39.68-12.373333 128 46.933333a455.68 455.68 0 0 1 234.666666 0c89.6-59.306667 128-46.933333 128-46.933333a161.28 161.28 0 0 1 4.693334 121.173333A177.066667 177.066667 0 0 1 810.666667 477.866667c0 176.64-110.08 215.466667-213.333334 226.986666a106.666667 106.666667 0 0 1 32 85.333334v125.866666c0 14.933333 8.533333 26.88 32 22.186667A460.8 460.8 0 0 0 981.333333 502.186667 464.64 464.64 0 0 0 512 42.666667";

const userInfoCache = new Map();
let activeQueryToken = 0;
let pendingContextTarget = null;
let menuInjectSeq = 0;
let mainInitialized = false;

function initPkg_Main() {
    if (mainInitialized) {
        return;
    }
    mainInitialized = true;
    initPkg_Main_Func();
    initDmTipObserver();
}

function getEventPath(e) {
    if (typeof e.composedPath === "function") {
        const composed = e.composedPath();
        if (Array.isArray(composed) && composed.length > 0) {
            return composed;
        }
    }
    if (Array.isArray(e.path) && e.path.length > 0) {
        return e.path;
    }
    const list = [];
    let cur = e.target;
    while (cur) {
        list.push(cur);
        cur = cur.parentElement;
    }
    return list;
}

function findDanmakuTargetFromEvent(e) {
    const path = getEventPath(e);
    for (let i = 0; i < path.length; i++) {
        const el = path[i];
        if (!el || el.nodeType !== 1) {
            continue;
        }
        const cls = typeof el.className === "string" ? el.className : "";
        if (cls.includes("dm-info-row") || cls.includes("danmaku-info-row")) {
            const timeEl = el.querySelector(".danmaku-info-time, .dm-info-time");
            const dmEl = el.querySelector(".danmaku-info-danmaku, .dm-info-dm");
            const dateEl = el.querySelector(".danmaku-info-date, .dm-info-date");
            const progressText = (timeEl?.textContent || "").trim();
            const content = (dmEl?.getAttribute("title") || dmEl?.textContent || "").trim();
            const dateStr = (dateEl?.textContent || "").trim();
            if (!content) {
                return null;
            }
            return {
                content,
                progressText: progressText || "--:--",
                sec: toSecond(progressText),
                dateStr,
                isFloating: false,
                clientX: e.clientX,
                clientY: e.clientY,
                anchorRect: el.getBoundingClientRect()
            };
        }
        if (cls.includes("bili-dm") || cls.includes("b-danmaku") || cls.includes("bpx-player-dm-item")) {
            const content = (el.textContent || "").trim();
            if (!content) {
                return null;
            }
            const video = document.querySelector(".bpx-player-video-wrap video, video");
            const sec = video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : NaN;
            return {
                content,
                progressText: Number.isFinite(sec) ? formatSeconds(sec * 1000) : "--:--",
                sec,
                dateStr: "",
                isFloating: true,
                clientX: e.clientX,
                clientY: e.clientY,
                anchorRect: null
            };
        }
    }
    return null;
}

function findActiveContextMenu() {
    for (let i = 0; i < DOM_MENU_SELECTORS.length; i++) {
        const el = document.querySelector(DOM_MENU_SELECTORS[i]);
        if (el) {
            return el;
        }
    }
    return null;
}

function closeActiveContextMenu(menu) {
    if (!menu) {
        return;
    }
    if (menu.classList.contains("bpx-player-active")) {
        menu.classList.remove("bpx-player-active");
    } else if (menu.classList.contains("player-auxiliary-context-menu-container")) {
        menu.style.display = "none";
    }
}

function injectMenuItem(seq) {
    if (seq !== menuInjectSeq || !pendingContextTarget) {
        return false;
    }
    const menu = findActiveContextMenu();
    if (!menu) {
        return false;
    }
    const container = menu.tagName === "UL" ? menu : (menu.querySelector("ul") || menu);
    let li = container.querySelector("#query-sender");
    if (li) {
        return true;
    }

    li = document.createElement("li");
    li.id = "query-sender";
    li.className = "context-line context-menu-function bdt-menu-item";

    const link = document.createElement("a");
    link.className = "context-menu-a js-action";
    link.href = "javascript:void(0);";
    link.setAttribute("data-disabled", "0");
    link.textContent = "查看发送者";
    li.appendChild(link);

    li.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        const target = pendingContextTarget;
        closeActiveContextMenu(menu);
        if (target) {
            openAndQuerySender(target);
        }
    });

    container.appendChild(li);
    return true;
}

function initPkg_Main_Func() {
    document.addEventListener("contextmenu", (e) => {
        const target = findDanmakuTargetFromEvent(e);
        if (!target) {
            pendingContextTarget = null;
            document.querySelectorAll("#query-sender").forEach((el) => el.remove());
            return;
        }
        pendingContextTarget = target;
        const seq = ++menuInjectSeq;
        setTimeout(() => {
            if (!injectMenuItem(seq)) {
                setTimeout(() => injectMenuItem(seq), 60);
            }
        }, 0);
    }, true);

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            removeSenderInfoWrap();
        }
    });

    document.addEventListener("mousedown", (e) => {
        const panel = document.querySelector(".bdt-panel");
        if (!panel) {
            return;
        }
        if (panel.contains(e.target)) {
            return;
        }
        if (e.target && typeof e.target.closest === "function" && (e.target.closest("#query-sender") || e.target.closest(".bdt-dm-tip-sender"))) {
            return;
        }
        removeSenderInfoWrap();
    });
}

function createSenderIconSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "19");
    svg.setAttribute("height", "19");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");

    const head = document.createElementNS(svgNS, "circle");
    head.setAttribute("cx", "10");
    head.setAttribute("cy", "8");
    head.setAttribute("r", "3.5");
    svg.appendChild(head);

    const bodyPath = document.createElementNS(svgNS, "path");
    bodyPath.setAttribute("d", "M3.5 19.5c0-3.2 2.9-5.5 6.5-5.5 1.4 0 2.7.35 3.75.95");
    svg.appendChild(bodyPath);

    const glass = document.createElementNS(svgNS, "circle");
    glass.setAttribute("cx", "17.5");
    glass.setAttribute("cy", "16.5");
    glass.setAttribute("r", "2.8");
    svg.appendChild(glass);

    const handle = document.createElementNS(svgNS, "path");
    handle.setAttribute("d", "M19.6 18.6l2.1 2.1");
    svg.appendChild(handle);

    return svg;
}

function extractCleanDmText(dmEl) {
    if (!dmEl) {
        return "";
    }
    if (typeof dmEl.cloneNode !== "function") {
        return (dmEl.textContent || "").trim();
    }
    const clone = dmEl.cloneNode(true);
    if (typeof clone.querySelectorAll === "function") {
        clone.querySelectorAll(".b-danmaku-liked-icon, .b-danmaku-high-like-num, .bili-danmaku-x-high-like-num").forEach((n) => n.remove());
    }
    return (clone.textContent || "").trim();
}

function findHoveredFloatingDanmakuEl(tipEl) {
    const pausedDm = document.querySelector(".bili-danmaku-x-dm.bili-danmaku-x-paused, .b-danmaku.b-danmaku-paused");
    if (pausedDm) {
        return pausedDm;
    }
    if (!tipEl || typeof tipEl.getBoundingClientRect !== "function") {
        return null;
    }
    const tipRect = tipEl.getBoundingClientRect();
    const tipCenterX = tipRect.left + tipRect.width / 2;
    const isAbove = typeof tipEl.className === "string" && (tipEl.className.includes("showT") || tipEl.className.includes("showLT") || tipEl.className.includes("showRT"));
    const candidates = document.querySelectorAll(".bili-danmaku-x-dm.bili-danmaku-x-show, .b-danmaku");
    let bestEl = null;
    let bestScore = Infinity;
    for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (typeof el.getBoundingClientRect !== "function") {
            continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
            continue;
        }
        if (tipCenterX < rect.left - 36 || tipCenterX > rect.right + 36) {
            continue;
        }
        const dy = isAbove ? (rect.top - tipRect.bottom) : (tipRect.top - rect.bottom);
        if (dy < -24 || dy > 64) {
            continue;
        }
        const dmCenterX = rect.left + rect.width / 2;
        const score = Math.abs(dy) * 3 + Math.abs(dmCenterX - tipCenterX) * 0.25;
        if (score < bestScore) {
            bestScore = score;
            bestEl = el;
        }
    }
    return bestEl;
}

function handleDmTipSenderClick(tipEl) {
    const video = document.querySelector(".bpx-player-video-wrap video, video");
    const sec = video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : NaN;
    const dmEl = findHoveredFloatingDanmakuEl(tipEl);
    const domText = extractCleanDmText(dmEl);
    const dmid = (hoveredDanmakuState.dmid && Date.now() - hoveredDanmakuState.updatedAt < 60000)
        ? hoveredDanmakuState.dmid
        : "";
    const tipRect = tipEl && typeof tipEl.getBoundingClientRect === "function"
        ? tipEl.getBoundingClientRect()
        : { left: 400, top: 200, width: 208, height: 42, bottom: 242 };

    if (tipEl && tipEl.classList) {
        tipEl.classList.add("bpx-player-hide");
    }

    openAndQuerySender({
        content: domText || "视频弹幕",
        progressText: Number.isFinite(sec) ? formatSeconds(sec * 1000) : "--:--",
        sec,
        dateStr: "",
        isFloating: true,
        dmid,
        domText,
        clientX: tipRect.left + tipRect.width / 2,
        clientY: tipRect.bottom,
        anchorRect: tipRect
    });
}

function enhanceDmTipToolbar(tipEl) {
    if (!tipEl || tipEl.nodeType !== 1 || tipEl.getAttribute("data-bdt-enhanced") === "1") {
        return;
    }
    tipEl.setAttribute("data-bdt-enhanced", "1");

    const btn = document.createElement("div");
    btn.className = "bdt-dm-tip-sender";
    btn.title = "查看发送者";
    btn.setAttribute("aria-label", "查看发送者");
    btn.appendChild(createSenderIconSvg());

    btn.addEventListener("mousedown", (evt) => {
        evt.stopPropagation();
    });
    btn.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        handleDmTipSenderClick(tipEl);
    });

    tipEl.appendChild(btn);
}

function initDmTipObserver() {
    document.querySelectorAll(".bpx-player-dm-tip").forEach(enhanceDmTipToolbar);
    if (typeof MutationObserver !== "function") {
        return;
    }
    const root = document.documentElement || document.body;
    if (!root) {
        return;
    }
    const observer = new MutationObserver((mutations) => {
        for (let i = 0; i < mutations.length; i++) {
            const added = mutations[i].addedNodes;
            if (!added) continue;
            for (let j = 0; j < added.length; j++) {
                const node = added[j];
                if (!node || node.nodeType !== 1) continue;
                if (node.classList && node.classList.contains("bpx-player-dm-tip")) {
                    enhanceDmTipToolbar(node);
                } else if (typeof node.querySelector === "function") {
                    const tip = node.querySelector(".bpx-player-dm-tip");
                    if (tip) {
                        enhanceDmTipToolbar(tip);
                    }
                }
            }
        }
    });
    observer.observe(root, { childList: true, subtree: true });
}

function normalizeCardApiUser(data, fallbackUid) {
    const card = data?.card;
    if (!card || !card.mid) {
        return null;
    }
    const mid = String(card.mid || fallbackUid);
    const vipActive = card.vip?.status === 1;
    const vipText = vipActive ? (card.vip?.label?.text || "大会员") : "";
    return {
        mid,
        name: card.name || `UID:${mid}`,
        face: normalizeHttps(card.face || ""),
        sign: card.sign || "",
        level: Number(card.level_info?.current_level) || 0,
        rank: 0,
        silence: Number(card.spacesta) < 0 ? 1 : 0,
        fans: Number.isFinite(Number(data.follower)) ? Number(data.follower) : (Number(card.fans) || 0),
        archiveCount: Number.isFinite(Number(data.archive_count)) ? Number(data.archive_count) : null,
        officialTitle: card.Official?.title || "",
        vipLabel: vipText,
        enriched: true
    };
}

function normalizeVcCardUser(u) {
    if (!u || !u.mid) {
        return null;
    }
    const mid = String(u.mid);
    return {
        mid,
        name: u.name || `UID:${mid}`,
        face: normalizeHttps(u.face || ""),
        sign: u.sign || "",
        level: Number(u.level) || 0,
        rank: Number(u.rank) || 0,
        silence: Number(u.silence) || 0,
        fans: null,
        archiveCount: null,
        officialTitle: "",
        vipLabel: "",
        enriched: false
    };
}

function fetchMobileSpaceFallback(uid) {
    return new Promise((resolve) => {
        if (typeof GM_xmlhttpRequest !== "function") {
            resolve(null);
            return;
        }
        let settled = false;
        let fallbackTimer = null;
        function finish(val) {
            if (settled) {
                return;
            }
            settled = true;
            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
            }
            resolve(val);
        }
        fallbackTimer = setTimeout(() => finish(null), 9000);
        GM_xmlhttpRequest({
            method: "GET",
            url: `https://m.bilibili.com/space/${uid}`,
            timeout: 8000,
            headers: {
                "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1"
            },
            anonymous: typeof GM === "object" && GM?.info?.scriptHandler === "Violentmonkey",
            responseType: "text",
            onload: (response) => {
                try {
                    const html = response.responseText || response.response || "";
                    const parser = new DOMParser();
                    const doc = parser.parseFromString(html, "text/html");
                    const name = getStrMiddle(html, "<title>", "的个人空间");
                    const headImg = doc?.querySelector(".m-space-info")?.querySelector(".face")?.querySelector("img");
                    const face = normalizeHttps(headImg?.getAttribute("src") || headImg?.src || "");
                    if (!doc || !name || !face) {
                        finish(null);
                        return;
                    }
                    const sign = (doc.querySelector(".desc .content")?.textContent || "").trim();
                    finish({
                        mid: String(uid),
                        name,
                        face,
                        sign,
                        level: 1,
                        rank: 0,
                        silence: 0,
                        fans: null,
                        archiveCount: null,
                        officialTitle: "",
                        vipLabel: "",
                        enriched: false
                    });
                } catch (_) {
                    finish(null);
                }
            },
            onerror: () => finish(null),
            ontimeout: () => finish(null),
            onabort: () => finish(null)
        });
    });
}

async function fetchSingleCardWithFallback(uid) {
    try {
        const res = await fetchWithTimeout(
            `https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(uid)}`,
            { credentials: "include" },
            10000
        );
        if (res.ok) {
            const json = await res.json();
            if (json?.code === 0 && json.data?.card) {
                const user = normalizeCardApiUser(json.data, uid);
                userInfoCache.set(String(uid), user);
                return user;
            }
            if (json?.code === -404) {
                userInfoCache.set(String(uid), null);
                return null;
            }
        }
    } catch (_) {}

    const mobileUser = await fetchMobileSpaceFallback(uid);
    if (mobileUser) {
        userInfoCache.set(String(uid), mobileUser);
    }
    return mobileUser;
}

async function fetchCardApiWithConcurrency(uids, limit = 3) {
    let cursor = 0;
    const workerCount = Math.min(limit, uids.length);
    const workers = [];
    for (let i = 0; i < workerCount; i++) {
        workers.push((async () => {
            while (cursor < uids.length) {
                const idx = cursor++;
                await fetchSingleCardWithFallback(uids[idx]);
            }
        })());
    }
    await Promise.all(workers);
}

async function fetchUsersBatch(uidChunk) {
    try {
        const res = await fetchWithTimeout(
            `https://api.vc.bilibili.com/account/v1/user/cards?uids=${uidChunk.map(encodeURIComponent).join(",")}`,
            { credentials: "include" },
            10000
        );
        if (res.ok) {
            const json = await res.json();
            if (json?.code === 0 && Array.isArray(json.data)) {
                const foundSet = new Set();
                for (let i = 0; i < json.data.length; i++) {
                    const user = normalizeVcCardUser(json.data[i]);
                    if (user) {
                        foundSet.add(user.mid);
                        const existing = userInfoCache.get(user.mid);
                        if (!existing || !existing.enriched) {
                            userInfoCache.set(user.mid, user);
                        }
                    }
                }
                for (let i = 0; i < uidChunk.length; i++) {
                    const uidStr = String(uidChunk[i]);
                    if (!foundSet.has(uidStr)) {
                        userInfoCache.set(uidStr, null);
                    }
                }
                return;
            }
        }
    } catch (_) {}

    await fetchCardApiWithConcurrency(uidChunk, 3);
}

function sortCandidateUsers(users) {
    return users.slice().sort((a, b) => {
        const aHasLv = a.level > 0 ? 1 : 0;
        const bHasLv = b.level > 0 ? 1 : 0;
        if (aHasLv !== bHasLv) return bHasLv - aHasLv;

        if (a.silence !== b.silence) return a.silence - b.silence;
        if (a.level !== b.level) return b.level - a.level;

        const aCustomFace = a.face && !a.face.includes("noface") ? 1 : 0;
        const bCustomFace = b.face && !b.face.includes("noface") ? 1 : 0;
        if (aCustomFace !== bCustomFace) return bCustomFace - aCustomFace;

        return Number(a.mid) - Number(b.mid);
    });
}

/**
 * Fetch and rank user profiles for candidate UIDs via batch API with card and mobile fallbacks.
 */
async function fetchUsersByUids(uidList) {
    const uniqueUids = [];
    const seen = new Set();
    for (let i = 0; i < uidList.length; i++) {
        const uidStr = String(uidList[i]);
        if (!seen.has(uidStr)) {
            seen.add(uidStr);
            uniqueUids.push(uidStr);
        }
    }

    const uncached = uniqueUids.filter((uid) => !userInfoCache.has(uid));
    for (let i = 0; i < uncached.length; i += 50) {
        await fetchUsersBatch(uncached.slice(i, i + 50));
    }

    const users = [];
    for (let i = 0; i < uniqueUids.length; i++) {
        const cached = userInfoCache.get(uniqueUids[i]);
        if (cached) {
            users.push(cached);
        }
    }
    return sortCandidateUsers(users);
}

function enrichTopCandidates(users, queryToken, onUpdate) {
    const targets = users.filter((u) => u.level >= 1 && !u.enriched).slice(0, 3);
    targets.forEach(async (u) => {
        try {
            const res = await fetchWithTimeout(
                `https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(u.mid)}`,
                { credentials: "include" },
                10000
            );
            if (!res.ok || queryToken !== activeQueryToken) {
                return;
            }
            const json = await res.json();
            if (queryToken !== activeQueryToken || json?.code !== 0 || !json.data?.card) {
                return;
            }
            const full = normalizeCardApiUser(json.data, u.mid);
            if (!full) {
                return;
            }
            userInfoCache.set(full.mid, full);
            onUpdate(full);
        } catch (_) {}
    });
}

function computePanelPosition(target) {
    const panelWidth = 320;
    const estHeight = 320;
    const margin = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = target.clientX - panelWidth - 12;
    let top = target.clientY - 24;

    if (target.isFloating && target.anchorRect) {
        left = target.anchorRect.left + target.anchorRect.width / 2 - panelWidth / 2;
        top = target.anchorRect.bottom + 8;
        if (top + estHeight > vh - margin) {
            top = Math.max(margin, target.anchorRect.top - estHeight - 8);
        }
    } else if (!target.isFloating) {
        const danmukuBox = document.getElementById("danmukuBox");
        if (danmukuBox) {
            const boxRect = danmukuBox.getBoundingClientRect();
            if (boxRect.width > 0 && boxRect.height > 0) {
                left = boxRect.left + Math.max(0, (boxRect.width - panelWidth) / 2);
                top = (target.anchorRect ? target.anchorRect.bottom + 8 : target.clientY + 10);
                if (top + estHeight > vh - margin && target.anchorRect) {
                    top = Math.max(margin, target.anchorRect.top - estHeight - 8);
                }
            }
        }
    }

    if (left < margin) {
        left = Math.min(vw - panelWidth - margin, Math.max(margin, target.clientX + 12));
    }
    left = Math.max(margin, Math.min(left, vw - panelWidth - margin));
    top = Math.max(margin, Math.min(top, vh - estHeight - margin));
    return { left, top };
}

function createCloseIconSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute("d", "M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.75.75 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.75.75 0 1 1-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z");
    svg.appendChild(path);
    return svg;
}

function createGithubIconSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 1024 1024");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute("d", GITHUB_SVG_PATH);
    svg.appendChild(path);
    return svg;
}

function updatePanelPreview(preview, info) {
    if (!preview || !info) {
        return;
    }
    preview.textContent = "";

    const timeSpan = document.createElement("span");
    timeSpan.className = "bdt-dm-time";
    timeSpan.textContent = info.progressText || "--:--";
    preview.appendChild(timeSpan);

    if (info.dateStr) {
        const dateSpan = document.createElement("span");
        dateSpan.className = "bdt-dm-date";
        dateSpan.textContent = info.dateStr;
        preview.appendChild(dateSpan);
    }

    const dmText = document.createElement("span");
    dmText.className = "bdt-dm-text";
    dmText.textContent = info.content || "";
    dmText.title = info.content || "";
    preview.appendChild(dmText);
}

function createPanelElements(target) {
    removeSenderInfoWrap();

    const panel = document.createElement("div");
    panel.className = "bdt-panel";
    const pos = computePanelPosition(target);
    panel.style.left = `${Math.round(pos.left)}px`;
    panel.style.top = `${Math.round(pos.top)}px`;

    const header = document.createElement("div");
    header.className = "bdt-header";

    const headerLeft = document.createElement("div");
    headerLeft.className = "bdt-header-left";

    const ghLink = document.createElement("a");
    ghLink.className = "bdt-github";
    ghLink.href = "https://github.com/qianjiachun/bilibili-danmaku-tracker";
    ghLink.target = "_blank";
    ghLink.rel = "noopener noreferrer";
    ghLink.title = "点个Star吧~";
    ghLink.appendChild(createGithubIconSvg());

    const title = document.createElement("span");
    title.className = "bdt-title";
    title.textContent = "弹幕发送者";

    const countBadge = document.createElement("span");
    countBadge.className = "bdt-count-badge";
    countBadge.textContent = "查询中";

    headerLeft.appendChild(ghLink);
    headerLeft.appendChild(title);
    headerLeft.appendChild(countBadge);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "bdt-close";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.appendChild(createCloseIconSvg());
    closeBtn.addEventListener("click", removeSenderInfoWrap);

    header.appendChild(headerLeft);
    header.appendChild(closeBtn);

    const preview = document.createElement("div");
    preview.className = "bdt-dm-preview";
    updatePanelPreview(preview, target);

    const body = document.createElement("div");
    body.className = "bdt-body";

    for (let i = 0; i < 2; i++) {
        const sk = document.createElement("div");
        sk.className = "bdt-skeleton";
        const av = document.createElement("div");
        av.className = "bdt-skeleton-avatar";
        const lines = document.createElement("div");
        lines.className = "bdt-skeleton-lines";
        const l1 = document.createElement("div");
        l1.className = "bdt-skeleton-line is-short";
        const l2 = document.createElement("div");
        l2.className = "bdt-skeleton-line is-long";
        lines.appendChild(l1);
        lines.appendChild(l2);
        sk.appendChild(av);
        sk.appendChild(lines);
        body.appendChild(sk);
    }

    panel.appendChild(header);
    panel.appendChild(preview);
    panel.appendChild(body);
    const mountHost = document.fullscreenElement || document.body;
    mountHost.appendChild(panel);

    return { panel, body, countBadge, preview };
}

function buildUserCardElement(user) {
    const card = document.createElement("div");
    card.className = "bdt-card";
    card.setAttribute("data-mid", user.mid);

    const spaceUrl = `https://space.bilibili.com/${encodeURIComponent(user.mid)}`;

    const avatarLink = document.createElement("a");
    avatarLink.className = "bdt-avatar-link";
    avatarLink.href = spaceUrl;
    avatarLink.target = "_blank";
    avatarLink.rel = "noopener noreferrer";

    const img = document.createElement("img");
    img.className = "bdt-avatar";
    img.src = user.face || DEFAULT_BILI_FACE;
    img.alt = user.name;
    img.setAttribute("referrerpolicy", "no-referrer");
    img.loading = "lazy";
    img.addEventListener("error", () => {
        if (img.src !== DEFAULT_BILI_FACE) {
            img.src = DEFAULT_BILI_FACE;
        }
    });
    avatarLink.appendChild(img);

    const main = document.createElement("div");
    main.className = "bdt-card-main";

    const top = document.createElement("div");
    top.className = "bdt-card-top";

    const nameLink = document.createElement("a");
    nameLink.className = "bdt-name";
    nameLink.href = spaceUrl;
    nameLink.target = "_blank";
    nameLink.rel = "noopener noreferrer";
    nameLink.textContent = user.name;
    nameLink.title = user.name;
    top.appendChild(nameLink);

    const lv = document.createElement("span");
    const lvNum = Math.max(0, Math.min(6, Number(user.level) || 0));
    lv.className = `bdt-lv bdt-lv-${lvNum}`;
    lv.textContent = `LV${lvNum}`;
    top.appendChild(lv);

    if (user.silence === 1) {
        const banBadge = document.createElement("span");
        banBadge.className = "bdt-badge bdt-badge-ban";
        banBadge.textContent = "已封禁";
        top.appendChild(banBadge);
    } else if (user.officialTitle) {
        const offBadge = document.createElement("span");
        offBadge.className = "bdt-badge";
        offBadge.textContent = user.officialTitle;
        offBadge.title = user.officialTitle;
        top.appendChild(offBadge);
    } else if (user.vipLabel) {
        const vipBadge = document.createElement("span");
        vipBadge.className = "bdt-badge bdt-badge-vip";
        vipBadge.textContent = user.vipLabel;
        top.appendChild(vipBadge);
    }

    const meta = document.createElement("div");
    meta.className = "bdt-card-meta";

    const uidSpan = document.createElement("span");
    uidSpan.className = "bdt-uid";
    uidSpan.textContent = `UID: ${user.mid}`;
    meta.appendChild(uidSpan);

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "bdt-copy-btn";
    copyBtn.textContent = "复制";
    copyBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(user.mid).then(() => {
                copyBtn.textContent = "已复制";
                copyBtn.classList.add("is-copied");
                setTimeout(() => {
                    copyBtn.textContent = "复制";
                    copyBtn.classList.remove("is-copied");
                }, 1500);
            }).catch(() => {});
        }
    });
    meta.appendChild(copyBtn);

    const fansSpan = document.createElement("span");
    fansSpan.className = "bdt-fans";
    if (user.fans !== null && Number.isFinite(user.fans)) {
        fansSpan.textContent = `粉丝 ${formatCompactCount(user.fans)}`;
    }
    meta.appendChild(fansSpan);

    const signDiv = document.createElement("div");
    signDiv.className = user.sign ? "bdt-card-sign" : "bdt-card-sign is-empty";
    signDiv.textContent = user.sign || "暂无简介";
    if (user.sign) {
        signDiv.title = user.sign;
    }

    main.appendChild(top);
    main.appendChild(meta);
    main.appendChild(signDiv);

    card.appendChild(avatarLink);
    card.appendChild(main);
    return card;
}

function updateRenderedCard(body, enrichedUser) {
    const existing = body.querySelector(`.bdt-card[data-mid="${CSS.escape(enrichedUser.mid)}"]`);
    if (!existing) {
        return;
    }
    const replacement = buildUserCardElement(enrichedUser);
    existing.replaceWith(replacement);
}

function renderEmptyMessage(body, message, subText, retryTarget) {
    body.textContent = "";
    const wrap = document.createElement("div");
    wrap.className = retryTarget ? "bdt-error" : "bdt-empty";
    wrap.textContent = message;
    if (subText) {
        const sub = document.createElement("div");
        sub.className = "bdt-empty-sub";
        sub.textContent = subText;
        wrap.appendChild(sub);
    }
    if (retryTarget) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "bdt-retry-btn";
        btn.textContent = "重试";
        btn.addEventListener("click", () => openAndQuerySender(retryTarget));
        wrap.appendChild(btn);
    }
    body.appendChild(wrap);
}

function renderUsersIntoBody(body, countBadge, users, hashes, queryToken) {
    body.textContent = "";
    const likelyUsers = users.filter((u) => u.level >= 1);
    const lv0Users = users.filter((u) => u.level === 0);

    if (likelyUsers.length > 0) {
        countBadge.textContent = `${likelyUsers.length} 个候选`;
        likelyUsers.forEach((u) => body.appendChild(buildUserCardElement(u)));

        if (lv0Users.length > 0) {
            const toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = "bdt-lv0-toggle";
            const lv0Wrap = document.createElement("div");
            lv0Wrap.className = "bdt-lv0-list is-hidden";
            lv0Users.forEach((u) => lv0Wrap.appendChild(buildUserCardElement(u)));

            let expanded = false;
            const updateLabel = () => {
                toggleBtn.textContent = expanded
                    ? `收起 ${lv0Users.length} 个 Lv0 碰撞账号`
                    : `展开 ${lv0Users.length} 个 Lv0 账号（通常无法发弹幕）`;
            };
            updateLabel();
            toggleBtn.addEventListener("click", () => {
                expanded = !expanded;
                lv0Wrap.classList.toggle("is-hidden", !expanded);
                updateLabel();
            });
            body.appendChild(toggleBtn);
            body.appendChild(lv0Wrap);
        }

        enrichTopCandidates(likelyUsers, queryToken, (updated) => {
            if (queryToken === activeQueryToken) {
                updateRenderedCard(body, updated);
            }
        });
        return;
    }

    if (lv0Users.length > 0) {
        countBadge.textContent = `${lv0Users.length} 个 Lv0`;
        const hint = document.createElement("div");
        hint.className = "bdt-hint";
        hint.textContent = "仅匹配到 Lv0 账号（原发送者可能已注销或为 11 位以上新 UID）";
        body.appendChild(hint);
        lv0Users.forEach((u) => body.appendChild(buildUserCardElement(u)));
        return;
    }

    countBadge.textContent = "0 个结果";
    renderEmptyMessage(
        body,
        "未匹配到有效账号，可能已注销或为 11 位以上新 UID",
        `midHash: ${hashes.join(", ")}`,
        null
    );
}

async function openAndQuerySender(target) {
    const { body, countBadge, preview } = createPanelElements(target);
    const queryToken = ++activeQueryToken;

    try {
        let hashes = [];
        if (target.dmid) {
            const entry = await lookupDanmakuByDmid(target.dmid, target.sec);
            if (queryToken !== activeQueryToken) {
                return;
            }
            if (entry && (!target.domText || entry.content === target.domText)) {
                updatePanelPreview(preview, {
                    progressText: formatSeconds(entry.sec * 1000),
                    dateStr: entry.dateStr,
                    content: entry.content
                });
                hashes = [entry.midHash];
            }
        }
        if (hashes.length === 0) {
            hashes = await lookupDanmakuHashes(target);
        }
        if (queryToken !== activeQueryToken) {
            return;
        }
        if (!hashes || hashes.length === 0) {
            countBadge.textContent = "未命中";
            renderEmptyMessage(
                body,
                "暂未在当前分片匹配到该弹幕记录",
                "可能是历史弹幕或刚发送的新弹幕，请刷新页面或拖动进度条后重试",
                target
            );
            return;
        }

        const uidSet = new Set();
        for (let i = 0; i < hashes.length; i++) {
            const cracked = uhash2uid(hashes[i]);
            for (let j = 0; j < cracked.length; j++) {
                uidSet.add(cracked[j]);
            }
        }
        const uidList = Array.from(uidSet);
        if (uidList.length === 0) {
            countBadge.textContent = "0 个结果";
            renderEmptyMessage(
                body,
                "未反查到 10 位以内 UID",
                `midHash: ${hashes.join(", ")}`,
                null
            );
            return;
        }

        const users = await fetchUsersByUids(uidList);
        if (queryToken !== activeQueryToken) {
            return;
        }
        renderUsersIntoBody(body, countBadge, users, hashes, queryToken);
    } catch (err) {
        if (queryToken !== activeQueryToken) {
            return;
        }
        countBadge.textContent = "查询失败";
        renderEmptyMessage(
            body,
            "查询发送者失败，可能触发网络异常或风控",
            err?.message || "",
            target
        );
    }
}

function removeSenderInfoWrap() {
    activeQueryToken++;
    const list = document.querySelectorAll(".bdt-panel");
    for (let i = 0; i < list.length; i++) {
        list[i].remove();
    }
}
