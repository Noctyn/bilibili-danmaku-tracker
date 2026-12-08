const danmakuStore = {
    cid: "",
    pageUrl: "",
    loadedSegments: new Set(),
    inFlightSegments: new Map(),
    byExactKey: new Map(),
    byTimeKey: new Map(),
    byContent: new Map(),
    byContentSeen: new Map(),
    byDmid: new Map()
};

const hoveredDanmakuState = {
    dmid: "",
    oid: "",
    updatedAt: 0
};

/**
 * Reset the danmaku index when switching to a new video CID.
 */
function resetDanmakuStore(newCid) {
    danmakuStore.cid = newCid ? String(newCid) : "";
    danmakuStore.pageUrl = typeof location !== "undefined" ? location.href : "";
    danmakuStore.loadedSegments.clear();
    danmakuStore.inFlightSegments.clear();
    danmakuStore.byExactKey.clear();
    danmakuStore.byTimeKey.clear();
    danmakuStore.byContent.clear();
    danmakuStore.byContentSeen.clear();
    danmakuStore.byDmid.clear();
    hoveredDanmakuState.dmid = "";
    hoveredDanmakuState.oid = "";
    hoveredDanmakuState.updatedAt = 0;
}

function addToMapSet(map, key, value) {
    let set = map.get(key);
    if (!set) {
        set = new Set();
        map.set(key, set);
    }
    set.add(value);
}

/**
 * Index decoded danmaku items by exact date-time, video second, and content.
 */
function handleDanmakuList(list) {
    if (!Array.isArray(list) || list.length === 0) {
        return;
    }
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || typeof item.midHash !== "string" || !item.midHash) {
            continue;
        }
        const content = typeof item.content === "string" ? item.content.trim() : "";
        const midHash = item.midHash;
        const sec = Math.max(0, Math.floor((Number(item.progress) || 0) / 1000));
        const dateStr = formatDanmakuDate(Number(item.ctime) || 0);
        const idStr = typeof item.idStr === "string" ? item.idStr.trim() : "";

        if (idStr) {
            danmakuStore.byDmid.set(idStr, { midHash, content, sec, dateStr });
        }

        addToMapSet(danmakuStore.byTimeKey, `${content}|${sec}`, midHash);
        if (dateStr) {
            addToMapSet(danmakuStore.byExactKey, `${content}|${sec}|${dateStr}`, midHash);
        }

        const dedupToken = `${sec}|${midHash}|${dateStr}`;
        let seen = danmakuStore.byContentSeen.get(content);
        if (!seen) {
            seen = new Set();
            danmakuStore.byContentSeen.set(content, seen);
        }
        if (!seen.has(dedupToken)) {
            seen.add(dedupToken);
            let entries = danmakuStore.byContent.get(content);
            if (!entries) {
                entries = [];
                danmakuStore.byContent.set(content, entries);
            }
            entries.push({ sec, midHash, dateStr });
        }
    }
}

/**
 * Handle an intercepted or on-demand /seg.so ArrayBuffer response.
 */
function handleSegResponse(url, buffer) {
    if (!buffer || !(buffer instanceof ArrayBuffer || ArrayBuffer.isView(buffer))) {
        return;
    }
    let oid = "";
    let segIndex = "";
    try {
        const parsedUrl = new URL(url, typeof location !== "undefined" ? location.href : "https://www.bilibili.com");
        oid = parsedUrl.searchParams.get("oid") || "";
        segIndex = parsedUrl.searchParams.get("segment_index") || "";
    } catch (_) {}

    if (oid && oid !== danmakuStore.cid) {
        resetDanmakuStore(oid);
    } else if (typeof location !== "undefined") {
        danmakuStore.pageUrl = location.href;
    }

    if (segIndex) {
        danmakuStore.loadedSegments.add(String(segIndex));
    }

    try {
        const uint8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        const dmList = decodeDmSegReply(uint8);
        handleDanmakuList(dmList);
    } catch (err) {
        console.warn("[bili-danmaku-tracker] decode seg.so failed:", err);
    }
}

/**
 * Fetch a single 6-minute danmaku segment on demand with in-flight deduplication.
 */
async function fetchDanmakuSegment(cid, segIndex) {
    const cidStr = String(cid || "");
    const idxNum = Math.max(1, Math.floor(Number(segIndex) || 1));
    if (!cidStr) {
        return;
    }
    const idxStr = String(idxNum);
    if (danmakuStore.cid === cidStr && danmakuStore.loadedSegments.has(idxStr)) {
        return;
    }
    const flightKey = `${cidStr}:${idxStr}`;
    if (danmakuStore.inFlightSegments.has(flightKey)) {
        return danmakuStore.inFlightSegments.get(flightKey);
    }

    const url = `https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=${encodeURIComponent(cidStr)}&segment_index=${idxStr}`;
    const promise = (async () => {
        const fetchImpl = typeof bdtOriginalFetch === "function" ? bdtOriginalFetch : fetch;
        const res = await fetchWithTimeout(url, { credentials: "include" }, 10000, fetchImpl);
        if (!res.ok) {
            throw new Error(`seg.so HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        handleSegResponse(url, buf);
    })().finally(() => {
        danmakuStore.inFlightSegments.delete(flightKey);
    });

    danmakuStore.inFlightSegments.set(flightKey, promise);
    return promise;
}

/**
 * Search locally indexed danmaku hashes by exact send time, playback second, or floating proximity.
 */
function queryLocalDanmakuHashes({ content: rawContent, sec, dateStr, isFloating }) {
    const content = typeof rawContent === "string" ? rawContent.trim() : "";
    if (!content) {
        return [];
    }
    const hasSec = Number.isFinite(sec);

    if (!isFloating && hasSec) {
        if (dateStr) {
            const exact = danmakuStore.byExactKey.get(`${content}|${sec}|${dateStr}`);
            if (exact && exact.size > 0) {
                return Array.from(exact);
            }
        }
        const byTime = danmakuStore.byTimeKey.get(`${content}|${sec}`);
        if (byTime && byTime.size > 0) {
            return Array.from(byTime);
        }
        const nearOffsets = [-1, 1];
        for (let i = 0; i < nearOffsets.length; i++) {
            const nearSec = sec + nearOffsets[i];
            if (nearSec < 0) continue;
            if (dateStr) {
                const nearExact = danmakuStore.byExactKey.get(`${content}|${nearSec}|${dateStr}`);
                if (nearExact && nearExact.size > 0) {
                    return Array.from(nearExact);
                }
            }
        }
        for (let i = 0; i < nearOffsets.length; i++) {
            const nearSec = sec + nearOffsets[i];
            if (nearSec < 0) continue;
            const nearTime = danmakuStore.byTimeKey.get(`${content}|${nearSec}`);
            if (nearTime && nearTime.size > 0) {
                return Array.from(nearTime);
            }
        }
    }

    const entries = danmakuStore.byContent.get(content);
    if (entries && entries.length > 0) {
        if (hasSec) {
            const maxWindow = isFloating ? 20 : 2;
            let bestDelta = Infinity;
            const matched = new Set();
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                if (!isFloating && dateStr && entry.dateStr && entry.dateStr !== dateStr) {
                    continue;
                }
                const delta = Math.abs(entry.sec - sec);
                if (delta > maxWindow) {
                    continue;
                }
                if (delta < bestDelta) {
                    bestDelta = delta;
                    matched.clear();
                    matched.add(entry.midHash);
                } else if (delta === bestDelta) {
                    matched.add(entry.midHash);
                }
            }
            if (matched.size > 0) {
                return Array.from(matched);
            }
        } else if (isFloating && entries.length <= 5) {
            return Array.from(new Set(entries.map((e) => e.midHash)));
        }
    }

    if (hasSec && (content.endsWith("...") || content.endsWith("…"))) {
        const prefix = (content.endsWith("...") ? content.slice(0, -3) : content.slice(0, -1)).trim();
        if (prefix.length >= 3) {
            const exactDateMatched = new Set();
            const nearMatched = new Set();
            danmakuStore.byContent.forEach((list, fullText) => {
                if (!fullText.startsWith(prefix)) {
                    return;
                }
                for (let i = 0; i < list.length; i++) {
                    const entry = list[i];
                    if (Math.abs(entry.sec - sec) > 1) {
                        continue;
                    }
                    if (!isFloating && dateStr && entry.dateStr === dateStr) {
                        exactDateMatched.add(entry.midHash);
                    }
                    nearMatched.add(entry.midHash);
                }
            });
            if (exactDateMatched.size > 0) {
                return Array.from(exactDateMatched);
            }
            if (nearMatched.size > 0) {
                return Array.from(nearMatched);
            }
        }
    }

    return [];
}

/**
 * Look up candidate midHash strings for a danmaku, fetching the required segment on demand if absent.
 */
async function lookupDanmakuHashes(query) {
    const localResult = queryLocalDanmakuHashes(query);
    if (localResult.length > 0) {
        return localResult;
    }

    const cid = await resolveCurrentCid();
    if (!cid) {
        return [];
    }

    const targetSec = Number.isFinite(query.sec) ? Math.max(0, query.sec) : 0;
    const segIdx = Math.floor(targetSec / 360) + 1;
    const fetches = [fetchDanmakuSegment(cid, segIdx)];
    const offsetInSeg = targetSec % 360;
    if (offsetInSeg <= 5 && segIdx > 1) {
        fetches.push(fetchDanmakuSegment(cid, segIdx - 1));
    } else if (offsetInSeg >= 355) {
        fetches.push(fetchDanmakuSegment(cid, segIdx + 1));
    }

    await Promise.all(fetches);
    return queryLocalDanmakuHashes(query);
}

/**
 * Record the currently hovered floating danmaku ID from Bilibili's /dm/thumbup/stats request.
 */
function recordHoveredDmid(url) {
    try {
        const parsed = new URL(url, typeof location !== "undefined" ? location.href : "https://www.bilibili.com");
        const idsRaw = parsed.searchParams.get("ids") || "";
        const firstId = idsRaw.split(",")[0].trim();
        const oid = (parsed.searchParams.get("oid") || "").trim();
        if (firstId) {
            hoveredDanmakuState.dmid = firstId;
            hoveredDanmakuState.oid = oid;
            hoveredDanmakuState.updatedAt = Date.now();
        }
    } catch (_) {}
}

/**
 * Look up exact danmaku metadata by its dmid (idStr), fetching the relevant segment if absent.
 */
async function lookupDanmakuByDmid(dmid, approxSec) {
    const dmidStr = String(dmid || "").trim();
    if (!dmidStr) {
        return null;
    }
    const existing = danmakuStore.byDmid.get(dmidStr);
    if (existing) {
        return existing;
    }

    const cid = hoveredDanmakuState.oid || (await resolveCurrentCid());
    if (!cid) {
        return null;
    }

    const targetSec = Number.isFinite(approxSec) ? Math.max(0, approxSec) : 0;
    const segIdx = Math.floor(targetSec / 360) + 1;
    const fetches = [fetchDanmakuSegment(cid, segIdx)];
    const offsetInSeg = targetSec % 360;
    if (offsetInSeg <= 5 && segIdx > 1) {
        fetches.push(fetchDanmakuSegment(cid, segIdx - 1));
    } else if (offsetInSeg >= 355) {
        fetches.push(fetchDanmakuSegment(cid, segIdx + 1));
    }

    await Promise.all(fetches);
    return danmakuStore.byDmid.get(dmidStr) || null;
}

/**
 * Clean up transient UI state on SPA navigation without eagerly spamming segment APIs.
 */
function onRouteChange() {
    if (typeof removeSenderInfoWrap === "function") {
        removeSenderInfoWrap();
    }
}
