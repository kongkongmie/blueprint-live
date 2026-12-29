import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const port = Number(process.env.BP_LIVE_PORT ?? 8917);
const grants = new Map();
const types = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json',
    '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > 16 * 1024 * 1024) throw new Error('size');
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = createServer(async (req, res) => {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const finish = (code, body = '') => { res.writeHead(code); res.end(body); };
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
        if (req.headers.host !== new URL(origin).host) return finish(403);
        const url = new URL(req.url, origin);
        if (url.origin !== origin) return finish(403);
        if (req.method === 'HEAD' && url.pathname === '/web/_live') {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Blueprint-Live', 'local-server-v1');
            return finish(204);
        }
        if (url.pathname === '/web/_grant' || url.pathname === '/web/_relay') {
            res.setHeader('Cache-Control', 'no-store');
            if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin') return finish(403);
            if (url.pathname.endsWith('_grant')) {
                const now = Date.now();
                for (const [key, expires] of grants) if (expires <= now) grants.delete(key);
                if (grants.size >= 128) return finish(429);
                const grant = randomBytes(24).toString('hex');
                grants.set(grant, now + 15000);
                return finish(200, grant);
            }
            const grant = req.headers['x-live-grant'];
            const expires = grants.get(grant);
            grants.delete(grant);
            if (!expires || expires <= Date.now()) return finish(403);
            const { url: address, method, key, body } = await readJson(req);
            const target = new URL(address);
            if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password || target.search || target.hash
                || !((method === 'POST' && target.pathname.endsWith('/chat/completions')) || (method === 'GET' && target.pathname.endsWith('/models')))) return finish(400);
            const controller = new AbortController();
            res.once('close', () => controller.abort());
            const response = await fetch(target, { method, redirect: 'manual',
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]),
                headers: { 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) },
                body: method === 'POST' ? JSON.stringify(body) : undefined });
            if (!response.ok) {
                await response.body?.cancel();
                return finish(response.status >= 300 && response.status < 400 ? 502 : response.status);
            }
            res.writeHead(200, { 'Content-Type': response.headers.get('content-type')?.includes('text/event-stream') ? 'text/event-stream' : 'application/json' });
            await pipeline(Readable.fromWeb(response.body), res);
            return;
        }
        if (req.method !== 'GET') return finish(405);
        if (url.pathname === '/') { res.writeHead(302, { Location: '/web/index.html' }); return res.end(); }
        const path = decodeURIComponent(url.pathname);
        const bundled = /^\/(?:index\.js|live-(?:web-|chunk-)?[A-Z0-9]+\.js|(?:style|floor)-[a-f0-9]+\.css)$/.test(path);
        if (!bundled && !/^\/(web|src|packs|prompts|knowledge)\//.test(path)) return finish(404);
        const file = await realpath(resolve(root, '.' + path)).catch(() => '');
        const type = types[extname(file)];
        if (!file.startsWith(root + sep) || !type) return finish(404);
        let body = await readFile(file);
        if (path === '/web/index.html') body = body.toString().replace('</head>', '<meta name="lv-local-proxy" content="1"></head>');
        res.writeHead(200, { 'Content-Type': type });
        res.end(body);
    } catch {
        if (!res.headersSent) finish(502);
        else res.destroy();
    }
});

function showPhone(actualPort) {
    const url = 'http://127.0.0.1:' + actualPort + '/web/index.html';
    console.log(url);
    if (process.platform === 'win32' && process.argv.includes('--open')) {
        spawn('explorer.exe', [url], { windowsHide: true }).on('error', () => console.log('请在浏览器打开上面的地址。'));
    }
}

async function isLiveServer() {
    try {
        const response = await fetch('http://127.0.0.1:' + port + '/web/_live', {
            method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(2000),
        });
        return response.status === 204 && response.headers.get('x-blueprint-live') === 'local-server-v1';
    } catch { return false; }
}

server.on('error', async error => {
    if (error.code === 'EADDRINUSE') {
        if (await isLiveServer()) {
            console.log('蓝图 Live 已启动，沿用原窗口。');
            return showPhone(port);
        }
        console.error('端口 ' + port + ' 已占用，无法确认是蓝图 Live，未打开网页。请检查占用情况后重试。换端口会看到不同的存档。');
    } else console.error('启动失败，请检查端口设置。');
    process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => showPhone(server.address().port));
