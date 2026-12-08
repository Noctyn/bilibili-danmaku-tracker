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
