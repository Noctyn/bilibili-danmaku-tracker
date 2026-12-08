const fs = require("fs");
const path = require("path");
const uglifyjs = require("uglify-js");

const SOURCE_FILES = [
  "./src/global.js",
  "./src/require/protobuf/protobuf.js",
  "./src/require/crc32-crack/crc32-crack.js",
  "./src/require/GetVideoCid/GetVideoCid.js",
  "./src/packages/CollectAllDanmaku/CollectAllDanmaku.js",
  "./src/packages/Main/Main.js",
  "./src/router/index.js"
];

const CSS_FILES = [
  "./src/packages/Main/Main.css"
];

function minifyCss(rawCss) {
  return rawCss
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{:;,}])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}

function build() {
  const css = minifyCss(
    CSS_FILES.map((filePath) => fs.readFileSync(path.resolve(__dirname, filePath), "utf8")).join("\n")
  );
  const js = SOURCE_FILES
    .map((filePath) => fs.readFileSync(path.resolve(__dirname, filePath), "utf8"))
    .join("\n\n");

  let template = fs.readFileSync(path.resolve(__dirname, "./src/main.js"), "utf8");
  template = template
    .replace("\"/*编译器标记 勿删*/\"", () => JSON.stringify(css))
    .replace("// 编译器标记 勿删", () => js);

  const distDir = path.resolve(__dirname, "./dist");
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }
  fs.writeFileSync(path.join(distDir, "index.js"), template, "utf8");

  const headerEndMarker = "// ==/UserScript==";
  const headerIdx = template.indexOf(headerEndMarker);
  if (headerIdx === -1) {
    console.error("Missing // ==/UserScript== header marker in src/main.js");
    process.exit(1);
  }
  const header = template.slice(0, headerIdx + headerEndMarker.length) + "\r\n";

  const result = uglifyjs.minify(template);
  if (result.error) {
    console.error("UglifyJS error:", result.error);
    process.exit(1);
  }

  fs.writeFileSync(path.join(distDir, "index.user.js"), header + result.code, "utf8");
}

build();
