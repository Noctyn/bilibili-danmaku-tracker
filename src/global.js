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
