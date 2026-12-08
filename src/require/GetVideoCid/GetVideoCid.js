/**
 * Extract BV ID from current page URL path or query parameters.
 */
function extractCurrentBvid() {
    try {
        const pathMatch = location.pathname.match(/\/(BV[0-9A-Za-z]+)/);
        if (pathMatch) {
            return pathMatch[1];
        }
        const params = new URLSearchParams(location.search);
        const qBvid = params.get("bvid");
        if (qBvid && /^BV[0-9A-Za-z]+$/.test(qBvid)) {
            return qBvid;
        }
    } catch (_) {}
    return "";
}

/**
 * Get current 1-based part number (?p=N) from URL query string.
 */
function getCurrentPartNumber() {
    try {
        const raw = parseInt(new URLSearchParams(location.search).get("p") || "1", 10);
        return Number.isFinite(raw) && raw > 0 ? raw : 1;
    } catch (_) {
        return 1;
    }
}

/**
 * Resolve the active video's CID across normal videos, multi-P, bangumi, cheese, and medialist.
 */
async function resolveCurrentCid() {
    const currentHref = typeof location !== "undefined" ? location.href : "";
    if (typeof danmakuStore !== "undefined" && danmakuStore.cid && danmakuStore.pageUrl === currentHref) {
        return String(danmakuStore.cid);
    }

    try {
        const manifestCid = PAGE_WINDOW.player?.getManifest?.()?.cid;
        if (manifestCid) {
            return String(manifestCid);
        }
    } catch (_) {}

    const urlBvid = extractCurrentBvid();
    const partNum = getCurrentPartNumber();

    try {
        const state = PAGE_WINDOW.__INITIAL_STATE__;
        if (state) {
            if (state.epInfo?.cid && location.pathname.includes("/bangumi/")) {
                return String(state.epInfo.cid);
            }
            const stateBvid = state.videoData?.bvid || state.bvid || "";
            const bvidMatches = !urlBvid || !stateBvid || stateBvid === urlBvid;
            if (bvidMatches) {
                const pages = state.videoData?.pages;
                if (Array.isArray(pages) && pages[partNum - 1]?.cid) {
                    return String(pages[partNum - 1].cid);
                }
                if (state.videoData?.cid) {
                    return String(state.videoData.cid);
                }
                if (state.cidMap) {
                    const mapKeys = Object.keys(state.cidMap);
                    if (mapKeys.length > 0) {
                        const cids = state.cidMap[mapKeys[0]]?.cids;
                        if (cids) {
                            if (cids[String(partNum)]) {
                                return String(cids[String(partNum)]);
                            }
                            const cidKeys = Object.keys(cids);
                            if (cidKeys.length > 0 && cids[cidKeys[0]]) {
                                return String(cids[cidKeys[0]]);
                            }
                        }
                    }
                }
            }
        }
    } catch (_) {}

    try {
        if (PAGE_WINDOW.bpNC_1?.config?.cid) {
            return String(PAGE_WINDOW.bpNC_1.config.cid);
        }
    } catch (_) {}

    if (urlBvid) {
        try {
            const res = await fetchWithTimeout(
                `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(urlBvid)}`,
                { credentials: "include" },
                10000
            );
            if (res.ok) {
                const json = await res.json();
                if (json?.code === 0 && json.data) {
                    const pages = json.data.pages;
                    if (Array.isArray(pages) && pages[partNum - 1]?.cid) {
                        return String(pages[partNum - 1].cid);
                    }
                    if (json.data.cid) {
                        return String(json.data.cid);
                    }
                }
            }
        } catch (_) {}
    }

    return typeof danmakuStore !== "undefined" && danmakuStore.cid ? String(danmakuStore.cid) : "";
}
