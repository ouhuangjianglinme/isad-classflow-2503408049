'use strict';

/*
 * ClassFlow 本地静态服务器（Windows 一键启动脚本的 Node 备选）。
 * 只监听 127.0.0.1:8021，不需要安装任何 npm 依赖。
 * 云端互动必须在 localhost 来源下运行；不能用电脑 IP 打开。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 8021;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

function safePath(urlPath) {
  let p;
  try {
    p = decodeURIComponent(String(urlPath || '/').split('?')[0]);
  } catch (e) {
    return null;
  }
  if (p === '' || p === '/') p = '/index.html';
  const abs = path.resolve(ROOT, '.' + p);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) return null;
  return abs;
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

const server = http.createServer(function (req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    return;
  }

  let file = safePath(req.url);
  if (!file) {
    send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Forbidden');
    return;
  }

  fs.stat(file, function (err, st) {
    if (err) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 Not Found');
      return;
    }
    if (st.isDirectory()) {
      file = path.join(file, 'index.html');
      try {
        st = fs.statSync(file);
      } catch (e) {
        send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 Not Found');
        return;
      }
    }
    if (!st.isFile()) {
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, '404 Not Found');
      return;
    }

    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(file).on('error', function () {
      res.destroy();
    }).pipe(res);
  });
});

server.on('error', function (err) {
  if (err && err.code === 'EADDRINUSE') {
    console.error('端口 8021 已被占用。请关闭占用该端口的程序，或改用 python -m http.server 8021 --bind 127.0.0.1。');
  } else {
    console.error(err);
  }
  process.exitCode = 1;
});

server.listen(PORT, HOST, function () {
  console.log('ClassFlow 本地服务已启动：http://localhost:8021/textbook-cf/index.html');
  console.log('请保持本窗口开启；按 Ctrl+C 停止。');
});
