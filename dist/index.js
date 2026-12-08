// ==UserScript==
// @name         Bilibili弹幕查询发送者
// @namespace    https://github.com/Noctyn/bilibili-danmaku-tracker
// @version      2026.12.09.01
// @icon         https://static.hdslb.com/mobile/img/512.png
// @description  bilibili（b站/哔哩哔哩）根据弹幕查询发送者信息
// @author       小淳, Noctyn
// @homepageURL  https://github.com/Noctyn/bilibili-danmaku-tracker
// @supportURL   https://github.com/Noctyn/bilibili-danmaku-tracker/issues
// @updateURL    https://raw.githubusercontent.com/Noctyn/bilibili-danmaku-tracker/main/dist/index.user.js
// @downloadURL  https://raw.githubusercontent.com/Noctyn/bilibili-danmaku-tracker/main/dist/index.user.js
// @match        *://www.bilibili.com/video/*
// @match        *://www.bilibili.com/festival/*
// @match        *://www.bilibili.com/bangumi/play/*
// @match        *://www.bilibili.com/cheese/play/*
// @match        *://www.bilibili.com/list/*
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @connect      bilibili.com
// @run-at       document-start
// @license      MIT
// ==/UserScript==

(function () {
    "use strict";

    const PAGE_WINDOW = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
let bdtOriginalFetch = null;

const DOM_MENU_SELECTORS = [
    ".bpx-player-contextmenu.bpx-player-active",
    ".player-auxiliary-context-menu-container"
];

/**
 * Format milliseconds into MM:SS or HH:MM:SS.
 */
function formatSeconds(ms) {
    if (!Number.isFinite(ms) || ms < 0) {
        return "00:00";
    }
    const totalSec = Math.floor(ms / 1000);
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    const pad = (n) => (n < 10 ? "0" + n : String(n));
    if (hours > 0) {
        return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
    }
    return `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Parse SS, MM:SS, or HH:MM:SS into integer seconds. Returns NaN when invalid.
 */
function toSecond(timeStr) {
    if (typeof timeStr !== "string") {
        return NaN;
    }
    const trimmed = timeStr.trim();
    if (!trimmed) {
        return NaN;
    }
    const parts = trimmed.split(":");
    if (parts.length < 1 || parts.length > 3) {
        return NaN;
    }
    const nums = [];
    for (let i = 0; i < parts.length; i++) {
        if (!/^\d+(?:\.\d+)?$/.test(parts[i].trim())) {
            return NaN;
        }
        nums.push(Number(parts[i].trim()));
    }
    if (parts.length === 3) {
        return Math.floor(nums[0] * 3600 + nums[1] * 60 + nums[2]);
    }
    if (parts.length === 2) {
        return Math.floor(nums[0] * 60 + nums[1]);
    }
    return Math.floor(nums[0]);
}

/**
 * Format Unix epoch seconds into local MM-DD HH:mm matching Bilibili's danmaku list.
 */
function formatDanmakuDate(ctimeSec) {
    if (!Number.isFinite(ctimeSec) || ctimeSec <= 0) {
        return "";
    }
    const d = new Date(ctimeSec * 1000);
    if (Number.isNaN(d.getTime())) {
        return "";
    }
    const pad = (n) => (n < 10 ? "0" + n : String(n));
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Normalize protocol-relative or http:// URLs to https://.
 */
function normalizeHttps(url) {
    if (typeof url !== "string") {
        return "";
    }
    const trimmed = url.trim();
    if (!trimmed) {
        return "";
    }
    if (trimmed.startsWith("//")) {
        return "https:" + trimmed;
    }
    if (trimmed.startsWith("http://")) {
        return "https://" + trimmed.slice(7);
    }
    return trimmed;
}

/**
 * Format follower or archive counts concisely for compact UI display.
 */
function formatCompactCount(num) {
    if (!Number.isFinite(num) || num < 0) {
        return "0";
    }
    if (num >= 100000000) {
        return (num / 100000000).toFixed(1).replace(/\.0$/, "") + "亿";
    }
    if (num >= 10000) {
        return (num / 10000).toFixed(1).replace(/\.0$/, "") + "万";
    }
    return String(Math.floor(num));
}

/**
 * Safely extract substring between two literal markers without RegExp escaping pitfalls.
 */
function getStrMiddle(str, before, after) {
    if (typeof str !== "string" || !before || !after) {
        return "";
    }
    const startIdx = str.indexOf(before);
    if (startIdx === -1) {
        return "";
    }
    const contentStart = startIdx + before.length;
    const endIdx = str.indexOf(after, contentStart);
    if (endIdx === -1) {
        return "";
    }
    return str.slice(contentStart, endIdx);
}

/**
 * Perform a fetch request guarded by an AbortController timeout.
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 10000, fetchImpl = null) {
    const fn = typeof fetchImpl === "function" ? fetchImpl : fetch;
    if (typeof AbortController !== "function") {
        return fn(url, options);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
        try {
            controller.abort();
        } catch (_) {}
    }, timeoutMs);
    try {
        return await fn(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}


const dmUtf8Decoder = new TextDecoder("utf-8");

/**
 * Read an unsigned protobuf varint (up to 10 bytes / 64-bit) within [state.pos, end).
 */
function readVarint(buf, state, end) {
    let lo = 0;
    let hi = 0;
    let shift = 0;
    while (state.pos < end && shift < 70) {
        const b = buf[state.pos++];
        if (shift < 28) {
            lo |= (b & 0x7f) << shift;
        } else if (shift === 28) {
            lo |= (b & 0x0f) << 28;
            hi |= (b & 0x70) >>> 4;
        } else if (shift < 56) {
            hi |= (b & 0x7f) << (shift - 32);
        }
        if ((b & 0x80) === 0) {
            return hi * 4294967296 + (lo >>> 0);
        }
        shift += 7;
    }
    throw new Error("Malformed protobuf varint");
}

/**
 * Skip an unused protobuf field according to its wire type.
 */
function skipField(buf, state, end, wireType) {
    if (wireType === 0) {
        readVarint(buf, state, end);
    } else if (wireType === 1) {
        state.pos = Math.min(end, state.pos + 8);
    } else if (wireType === 2) {
        const len = readVarint(buf, state, end);
        state.pos = Math.min(end, state.pos + Math.max(0, len));
    } else if (wireType === 5) {
        state.pos = Math.min(end, state.pos + 4);
    } else {
        throw new Error("Unsupported protobuf wireType: " + wireType);
    }
}

/**
 * Decode a single DmElem protobuf message in [start, end).
 */
function decodeDmItem(buf, start, end) {
    const state = { pos: start };
    const item = {
        progress: 0,
        midHash: "",
        content: "",
        ctime: 0,
        idStr: ""
    };
    while (state.pos < end) {
        const tag = readVarint(buf, state, end);
        const field = tag >>> 3;
        const wireType = tag & 7;
        if (field === 1 && wireType === 0) {
            const numId = readVarint(buf, state, end);
            if (!item.idStr && numId > 0) {
                item.idStr = String(numId);
            }
        } else if (field === 2 && wireType === 0) {
            item.progress = readVarint(buf, state, end);
        } else if (field === 6 && wireType === 2) {
            const len = readVarint(buf, state, end);
            const strEnd = Math.min(end, state.pos + Math.max(0, len));
            item.midHash = dmUtf8Decoder.decode(buf.subarray(state.pos, strEnd));
            state.pos = strEnd;
        } else if (field === 7 && wireType === 2) {
            const len = readVarint(buf, state, end);
            const strEnd = Math.min(end, state.pos + Math.max(0, len));
            item.content = dmUtf8Decoder.decode(buf.subarray(state.pos, strEnd));
            state.pos = strEnd;
        } else if (field === 8 && wireType === 0) {
            item.ctime = readVarint(buf, state, end);
        } else if (field === 12 && wireType === 2) {
            const len = readVarint(buf, state, end);
            const strEnd = Math.min(end, state.pos + Math.max(0, len));
            item.idStr = dmUtf8Decoder.decode(buf.subarray(state.pos, strEnd));
            state.pos = strEnd;
        } else {
            skipField(buf, state, end, wireType);
        }
    }
    return item;
}

/**
 * Decode Bilibili DmSegMobileReply binary payload without external protobufjs.
 */
function decodeDmSegReply(uint8) {
    if (!uint8 || typeof uint8.length !== "number" || uint8.length === 0) {
        return [];
    }
    const end = uint8.length;
    const state = { pos: 0 };
    const list = [];
    while (state.pos < end) {
        const tag = readVarint(uint8, state, end);
        const field = tag >>> 3;
        const wireType = tag & 7;
        if (field === 1 && wireType === 2) {
            const len = readVarint(uint8, state, end);
            const itemEnd = Math.min(end, state.pos + Math.max(0, len));
            list.push(decodeDmItem(uint8, state.pos, itemEnd));
            state.pos = itemEnd;
        } else {
            skipField(uint8, state, end, wireType);
        }
    }
    return list;
}


let _crc32_cracker = null;
const _uhashCache = new Map();

/**
 * Build a rainbow-table CRC32 cracker for reversing Bilibili danmaku midHash to numeric UIDs.
 */
function make_crc32_cracker() {
    const POLY = 0xedb88320;
    const crc32_table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let crc = i;
        for (let j = 0; j < 8; j++) {
            crc = (crc & 1) ? ((crc >>> 1) ^ POLY) >>> 0 : (crc >>> 1);
        }
        crc32_table[i] = crc;
    }

    function update_crc(by, crc) {
        return ((crc >>> 8) ^ crc32_table[(crc & 0xff) ^ by]) >>> 0;
    }

    const rainbow_0 = new Uint32Array(100000);
    for (let i = 1; i < 100000; i++) {
        rainbow_0[i] = update_crc(i % 10, rainbow_0[(i / 10) | 0]);
    }

    const rainbow_1 = new Uint32Array(100000);
    for (let i = 0; i < 100000; i++) {
        let crc = rainbow_0[i];
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        crc = update_crc(0, crc);
        rainbow_1[i] = crc;
    }

    const rainbow_pos = new Uint32Array(65537);
    const rainbow_hash = new Uint32Array(200000);
    for (let i = 0; i < rainbow_0.length; i++) {
        rainbow_pos[rainbow_0[i] >>> 16]++;
    }
    for (let i = 1; i <= 65536; i++) {
        rainbow_pos[i] += rainbow_pos[i - 1];
    }
    for (let i = 0; i < rainbow_0.length; i++) {
        const po = --rainbow_pos[rainbow_0[i] >>> 16];
        rainbow_hash[po << 1] = rainbow_0[i];
        rainbow_hash[(po << 1) | 1] = i;
    }

    function crack(maincrc, max_digit) {
        const results = [];
        maincrc = (~maincrc) >>> 0;
        let basecrc = 0xffffffff;
        for (let ndigits = 1; ndigits <= max_digit; ndigits++) {
            basecrc = update_crc(0x30, basecrc);
            if (ndigits < 6) {
                const first_uid = Math.pow(10, ndigits - 1);
                const last_uid = Math.pow(10, ndigits);
                for (let uid = first_uid; uid < last_uid; uid++) {
                    if (maincrc === ((basecrc ^ rainbow_0[uid]) >>> 0)) {
                        results.push(uid);
                    }
                }
            } else {
                const first_prefix = Math.pow(10, ndigits - 6);
                const last_prefix = Math.pow(10, ndigits - 5);
                for (let prefix = first_prefix; prefix < last_prefix; prefix++) {
                    const rem = (maincrc ^ basecrc ^ rainbow_1[prefix]) >>> 0;
                    const bucket = rem >>> 16;
                    const first = rainbow_pos[bucket];
                    const last = rainbow_pos[bucket + 1];
                    for (let j = first; j < last; j++) {
                        if (rainbow_hash[j << 1] === rem) {
                            results.push(prefix * 100000 + rainbow_hash[(j << 1) | 1]);
                        }
                    }
                }
            }
        }
        return results;
    }

    return {
        crack: crack
    };
}

/**
 * Reverse a CRC32 midHash hex string to candidate numeric UIDs up to max_digit digits.
 */
function uhash2uid(uidhash, max_digit = 10) {
    if (typeof uidhash !== "string") {
        return [];
    }
    const normalized = uidhash.trim().toLowerCase();
    if (!/^[0-9a-f]{1,8}$/.test(normalized)) {
        return [];
    }
    const cacheKey = `${normalized}:${max_digit}`;
    if (_uhashCache.has(cacheKey)) {
        return _uhashCache.get(cacheKey).slice();
    }
    const parsed = parseInt(normalized, 16);
    if (Number.isNaN(parsed)) {
        return [];
    }
    if (!_crc32_cracker) {
        _crc32_cracker = make_crc32_cracker();
    }
    const result = _crc32_cracker.crack(parsed, max_digit);
    _uhashCache.set(cacheKey, result);
    return result.slice();
}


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
    ghLink.href = "https://github.com/Noctyn/bilibili-danmaku-tracker";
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


function init_Router() {
    initPkg_Main();
}

function getRoute() {
    // 0: 默认视频页, 1: 番剧 bangumi 页面, 2: cheese 课程页面
    const url = String(location.href);
    if (url.includes("bangumi/play")) {
        return 1;
    }
    if (url.includes("cheese/play")) {
        return 2;
    }
    return 0;
}


    try {
        const XHRProto = PAGE_WINDOW.XMLHttpRequest && PAGE_WINDOW.XMLHttpRequest.prototype;
        if (XHRProto) {
            const originalOpen = XHRProto.open;
            const originalSend = XHRProto.send;
            XHRProto.open = function () {
                const reqUrl = arguments[1];
                this._bdtUrl = reqUrl;
                try {
                    if (typeof reqUrl === "string" && reqUrl.includes("/dm/thumbup/stats")) {
                        recordHoveredDmid(reqUrl);
                    }
                } catch (_) {}
                return originalOpen.apply(this, arguments);
            };
            XHRProto.send = function () {
                this.addEventListener("load", function () {
                    try {
                        const resUrl = this.responseURL || (typeof this._bdtUrl === "string" ? this._bdtUrl : "");
                        if (this.readyState === 4 && this.status === 200 && resUrl.includes("/seg.so") && this.response) {
                            handleSegResponse(resUrl, this.response);
                        }
                    } catch (_) {}
                });
                return originalSend.apply(this, arguments);
            };
        }
    } catch (_) {}

    try {
        if (typeof PAGE_WINDOW.fetch === "function") {
            const rawFetch = PAGE_WINDOW.fetch;
            bdtOriginalFetch = rawFetch.bind(PAGE_WINDOW);
            PAGE_WINDOW.fetch = function () {
                const reqInput = arguments[0];
                const reqUrl = typeof reqInput === "string" ? reqInput : (reqInput && reqInput.url ? reqInput.url : "");
                try {
                    if (typeof reqUrl === "string" && reqUrl.includes("/dm/thumbup/stats")) {
                        recordHoveredDmid(reqUrl);
                    }
                } catch (_) {}
                const promise = rawFetch.apply(this, arguments);
                if (typeof reqUrl === "string" && reqUrl.includes("/seg.so")) {
                    promise.then((res) => {
                        if (res && res.ok) {
                            res.clone().arrayBuffer().then((buf) => {
                                handleSegResponse(res.url || reqUrl, buf);
                            }).catch(() => {});
                        }
                    }).catch(() => {});
                }
                return promise;
            };
        }
    } catch (_) {}

    function initStyles() {
        const cssText = ".bdt-menu-item a{color:inherit !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"]{width:208px !important;height:42px !important;border-radius:21px;background:rgba(24,25,28,0.84);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,0.22);box-shadow:0 4px 16px rgba(0,0,0,0.35);box-sizing:border-box}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-svgm,.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-svgl{display:none !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-like,.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-copy,.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-back,.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-recall{top:4px !important;height:32px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-like{left:12px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"].bpx-player-many-like .bpx-player-dm-tip-like{left:10px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-like-num{left:42px !important;top:10px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"].bpx-player-many-like .bpx-player-dm-tip-like-num{left:30px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-copy{left:64px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-back,.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bpx-player-dm-tip-recall{left:114px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bdt-dm-tip-sender{position:absolute;left:164px !important;top:4px !important;width:32px;height:32px !important;display:flex;align-items:center;justify-content:center;border-radius:4px;cursor:pointer;color:#ffffff;z-index:2;transition:background-color 0.15s ease,color 0.15s ease}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bdt-dm-tip-sender:hover{background:rgba(47,50,56,0.9);color:#00aeec}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"] .bdt-dm-tip-sender svg{width:19px;height:19px;display:block}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"].bpx-player-dm-tip-patch{width:96px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"].bpx-player-dm-tip-patch .bpx-player-dm-tip-copy{left:12px !important}.bpx-player-dm-tip[data-bdt-enhanced=\"1\"].bpx-player-dm-tip-patch .bdt-dm-tip-sender{left:52px !important}.bdt-panel{--bdt-bg:#ffffff;--bdt-bg-subtle:#f6f7f8;--bdt-bg-hover:#f1f2f3;--bdt-border:#e3e5e7;--bdt-text:#18191c;--bdt-text-secondary:#61666d;--bdt-text-muted:#9499a0;--bdt-accent:#00aeec;--bdt-accent-soft:rgba(0,174,236,0.12);--bdt-shadow:0 10px 30px rgba(0,0,0,0.16),0 1px 4px rgba(0,0,0,0.08);--bdt-skeleton:#e7e9ec;--bdt-scroll-thumb:rgba(0,0,0,0.22);position:fixed;z-index:1000001;width:320px;max-width:calc(100vw - 24px);max-height:min(440px,calc(100vh - 32px));display:flex;flex-direction:column;overflow:hidden;background:var(--bdt-bg);color:var(--bdt-text);border:1px solid var(--bdt-border);border-radius:10px;box-shadow:var(--bdt-shadow);font-family:-apple-system,BlinkMacSystemFont,\"Helvetica Neue\",Helvetica,Arial,\"PingFang SC\",\"Hiragino Sans GB\",\"Microsoft YaHei\",sans-serif;font-size:13px;line-height:1.4;box-sizing:border-box;text-align:left}.bdt-panel *,.bdt-panel *::before,.bdt-panel *::after{box-sizing:border-box}@media (prefers-color-scheme:dark){.bdt-panel{--bdt-bg:#1e2022;--bdt-bg-subtle:#272a2e;--bdt-bg-hover:#2f3338;--bdt-border:#383c42;--bdt-text:#e7e9ec;--bdt-text-secondary:#a2a7ae;--bdt-text-muted:#797f87;--bdt-shadow:0 12px 32px rgba(0,0,0,0.45);--bdt-skeleton:#32363b;--bdt-scroll-thumb:rgba(255,255,255,0.22)}}html.dark .bdt-panel,html[data-theme=\"dark\"] .bdt-panel,body.bili-dark .bdt-panel{--bdt-bg:#1e2022;--bdt-bg-subtle:#272a2e;--bdt-bg-hover:#2f3338;--bdt-border:#383c42;--bdt-text:#e7e9ec;--bdt-text-secondary:#a2a7ae;--bdt-text-muted:#797f87;--bdt-shadow:0 12px 32px rgba(0,0,0,0.45);--bdt-skeleton:#32363b;--bdt-scroll-thumb:rgba(255,255,255,0.22)}.bdt-header{flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 12px;border-bottom:1px solid var(--bdt-border);background:var(--bdt-bg)}.bdt-header-left{display:flex;align-items:center;gap:7px;min-width:0}.bdt-github{display:inline-flex;align-items:center;justify-content:center;color:var(--bdt-text-secondary);text-decoration:none;flex-shrink:0;transition:color 0.15s ease}.bdt-github:hover{color:var(--bdt-accent)}.bdt-title{font-size:13px;font-weight:600;color:var(--bdt-text);white-space:nowrap}.bdt-count-badge{font-size:11px;font-weight:500;color:var(--bdt-accent);background:var(--bdt-accent-soft);padding:1px 6px;border-radius:999px;white-space:nowrap}.bdt-close{flex-shrink:0;width:24px;height:24px;border:none;border-radius:6px;background:transparent;color:var(--bdt-text-muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;transition:background-color 0.15s ease,color 0.15s ease}.bdt-close:hover{background:var(--bdt-bg-hover);color:var(--bdt-text)}.bdt-dm-preview{flex-shrink:0;display:flex;align-items:center;gap:6px;padding:6px 12px;background:var(--bdt-bg-subtle);border-bottom:1px solid var(--bdt-border);font-size:12px;color:var(--bdt-text-secondary)}.bdt-dm-time{flex-shrink:0;font-variant-numeric:tabular-nums;font-weight:600;color:var(--bdt-accent)}.bdt-dm-date{flex-shrink:0;font-variant-numeric:tabular-nums;color:var(--bdt-text-muted);font-size:11px}.bdt-dm-text{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bdt-text)}.bdt-body{flex:1;min-height:60px;overflow-y:auto;overflow-x:hidden;padding:8px}.bdt-body::-webkit-scrollbar{width:5px}.bdt-body::-webkit-scrollbar-thumb{border-radius:999px;background:var(--bdt-scroll-thumb)}.bdt-body::-webkit-scrollbar-track{background:transparent}.bdt-card{display:flex;align-items:flex-start;gap:10px;padding:8px;border-radius:8px;transition:background-color 0.15s ease}.bdt-card + .bdt-card{margin-top:4px}.bdt-card:hover{background:var(--bdt-bg-hover)}.bdt-avatar-link{flex-shrink:0;width:44px;height:44px;border-radius:50%;overflow:hidden;display:block;background:var(--bdt-skeleton);border:1px solid var(--bdt-border)}.bdt-avatar{width:100%;height:100%;object-fit:cover;display:block}.bdt-card-main{flex:1;min-width:0}.bdt-card-top{display:flex;align-items:center;gap:5px;flex-wrap:wrap}.bdt-name{font-size:13.5px;font-weight:600;color:var(--bdt-text);text-decoration:none;max-width:155px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bdt-name:hover{color:var(--bdt-accent)}.bdt-lv{display:inline-block;font-size:10px;font-weight:700;line-height:1.2;padding:1px 4px;border-radius:3px;color:#fff;flex-shrink:0}.bdt-lv-0{background:#bfbfbf}.bdt-lv-1{background:#9ad4c9}.bdt-lv-2{background:#95ddb2}.bdt-lv-3{background:#92d1e5}.bdt-lv-4{background:#ffb37c}.bdt-lv-5{background:#ff6c00}.bdt-lv-6{background:#ff0000}.bdt-badge{font-size:10px;line-height:1.2;padding:1px 5px;border-radius:3px;background:var(--bdt-bg-subtle);color:var(--bdt-text-secondary);border:1px solid var(--bdt-border);max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bdt-badge-vip{color:#fb7299;border-color:rgba(251,114,153,0.35);background:rgba(251,114,153,0.08)}.bdt-badge-ban{color:#e53935;border-color:rgba(229,57,53,0.35);background:rgba(229,57,53,0.08)}.bdt-card-meta{display:flex;align-items:center;gap:6px;margin-top:2px;font-size:11.5px;color:var(--bdt-text-muted);flex-wrap:wrap}.bdt-uid{font-variant-numeric:tabular-nums}.bdt-copy-btn{border:1px solid var(--bdt-border);background:var(--bdt-bg);color:var(--bdt-text-secondary);font-size:10.5px;line-height:1.2;padding:1px 6px;border-radius:4px;cursor:pointer;transition:all 0.15s ease}.bdt-copy-btn:hover{border-color:var(--bdt-accent);color:var(--bdt-accent)}.bdt-copy-btn.is-copied{border-color:#2e9e5b;color:#2e9e5b}.bdt-fans{color:var(--bdt-text-secondary)}.bdt-card-sign{margin-top:3px;font-size:11.5px;color:var(--bdt-text-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}.bdt-card-sign.is-empty{color:var(--bdt-text-muted);font-style:italic}.bdt-hint{font-size:11.5px;color:var(--bdt-text-muted);padding:4px 8px 6px}.bdt-lv0-toggle{width:100%;margin-top:6px;padding:6px 10px;border:1px dashed var(--bdt-border);border-radius:7px;background:var(--bdt-bg-subtle);color:var(--bdt-text-secondary);font-size:11.5px;cursor:pointer;text-align:center;transition:all 0.15s ease}.bdt-lv0-toggle:hover{border-color:var(--bdt-accent);color:var(--bdt-accent)}.bdt-lv0-list{margin-top:6px;padding-top:6px;border-top:1px solid var(--bdt-border)}.bdt-lv0-list.is-hidden{display:none}.bdt-empty,.bdt-error{padding:18px 12px;text-align:center;color:var(--bdt-text-secondary);font-size:12.5px}.bdt-empty-sub{margin-top:6px;font-size:11px;color:var(--bdt-text-muted);word-break:break-all}.bdt-retry-btn{margin-top:10px;padding:5px 14px;border:none;border-radius:6px;background:var(--bdt-accent);color:#fff;font-size:12px;cursor:pointer}.bdt-retry-btn:hover{opacity:0.9}.bdt-skeleton{display:flex;align-items:center;gap:10px;padding:8px}.bdt-skeleton-avatar{width:44px;height:44px;border-radius:50%;background:var(--bdt-skeleton);flex-shrink:0}.bdt-skeleton-lines{flex:1;display:flex;flex-direction:column;gap:7px}.bdt-skeleton-line{height:12px;border-radius:4px;background:var(--bdt-skeleton)}.bdt-skeleton-line.is-short{width:48%}.bdt-skeleton-line.is-long{width:82%}";
        if (!cssText) {
            return;
        }
        if (typeof GM_addStyle === "function") {
            GM_addStyle(cssText);
            return;
        }
        const style = document.createElement("style");
        style.textContent = cssText;
        (document.head || document.documentElement).appendChild(style);
    }

    try {
        const origPushState = PAGE_WINDOW.history && PAGE_WINDOW.history.pushState;
        const origReplaceState = PAGE_WINDOW.history && PAGE_WINDOW.history.replaceState;
        if (typeof origPushState === "function") {
            PAGE_WINDOW.history.pushState = function () {
                const rv = origPushState.apply(this, arguments);
                try { onRouteChange(); } catch (_) {}
                return rv;
            };
        }
        if (typeof origReplaceState === "function") {
            PAGE_WINDOW.history.replaceState = function () {
                const rv = origReplaceState.apply(this, arguments);
                try { onRouteChange(); } catch (_) {}
                return rv;
            };
        }
    } catch (_) {}

    window.addEventListener("hashchange", onRouteChange);
    window.addEventListener("popstate", onRouteChange);

    function bootstrap() {
        initStyles();
        init_Router();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
    } else {
        bootstrap();
    }
})();
