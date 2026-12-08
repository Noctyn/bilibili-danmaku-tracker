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

    // 编译器标记 勿删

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
        const cssText = "/*编译器标记 勿删*/";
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
