import {plazaImages} from './images.js';
import { commenting } from './comments.js';
import { sharing } from './share.js';
import { newId } from '../core/uuid.js';
import { VERSION, device } from './device.js';

const errors = new Map(Object.entries({
    invalid_input: '请检查填写的内容和字数', invalid_consent: '广场规则变了，请更新小手机', request_id: '请求编号无效，请重试',
    invalid_key: '钥匙已失效，请重新绑定', invalid_code: '短码无效或已过期，请重新领取', member_required: '请先加入喵喵电波并完成成年认证',
    owner_required: '只有站长能操作', consent_required: '请重新阅读并同意广场规则', muted: '目前被禁言了',
    not_found: '内容已收起、已删除或无权操作', method: '广场接口不匹配', request_conflict: '请求编号冲突，请再试一次',
    body_limit: '内容太长了，请少选几句', content_type: '发送格式有误', rate_limit: '今天的次数用完了，明天再来吧',
    invalid_image: '图片格式或大小不合适', image_full: '广场图片库已满',
    internal: '广场暂时出错，请稍后重试', closed: '今天广场打烊了', configuration: '广场还没配置好',
}));
export function createPlaza(ctx) {
    const { host, kernel, fetchImpl } = ctx;
    const local = device(host), pending = new Map();
    function state() {
        const { url, connect, consent, token, unread, profile, named } = local.read();
        return { url, connect: connect || (url && new URL('/plaza/connect', url).href), agreed: consent === VERSION,
            bound: !!token, named: !!token && !!named, profile: token ? profile ?? null : null, unread: token && consent === VERSION ? Number(unread) || 0 : 0 };
    }
    function guard(binding = false) {
        kernel.guard();
        const data = local.read();
        if (data.consent !== VERSION) throw Error('请先阅读并同意广场规则');
        if (!binding && !data.token) throw Error('请先绑定 Discord');
        return data;
    }
    async function send(path, input, binary) {
        const binding = path === '/bind', data = guard(binding);
        const headers = {}, body = binary?.blob ?? JSON.stringify(input);
        if (!binding) headers.Authorization = 'Bearer ' + data.token;
        const key = JSON.stringify([data.url, data.id, path, body]);
        if (binary?.blob) {
            headers["Content-Type"] = binary.blob.type;
            headers["X-Request-Id"] = binary.request;
        } else if (body) {
            if (new TextEncoder().encode(body).length > (path === "/posts" ? 32768 : 16384)) throw Error(errors.get('body_limit'));
            headers['Content-Type'] = 'application/json';
            headers['X-Request-Id'] = pending.get(key) ?? newId();
            pending.set(key, headers['X-Request-Id']);
        }
        const controller = new AbortController(), release = kernel.requests.track(controller);
        const timer = kernel.timers.setTimeout(() => controller.abort(), 25000);
        let res, result;
        try {
            res = await (fetchImpl ?? host.window.fetch.bind(host.window))(data.url + path, {
                method: body ? 'POST' : 'GET', body, headers, credentials: 'omit', redirect: 'error', cache: binary?.download ? 'force-cache' : 'no-store',
                referrerPolicy: 'no-referrer', signal: controller.signal,
            });
            result = binary?.download && res.ok ? await res.blob() : await res.json();
            controller.signal.throwIfAborted();
        } catch { throw Error('没收到广场的回复，请重试'); }
        finally { release(); kernel.timers.clearTimeout(timer); }
        const current = guard(binding);
        if (current.url !== data.url || current.token !== data.token) throw Error('广场账号已变更，请重新打开');
        if (res.status < 500) pending.delete(key);
        if (!res.ok) {
            const code = result?.error;
            if (code === 'invalid_key') { images.releaseImages(); local.save({ ...current, token:null, unread:0, profile:null, named:false }); }
            if (code === 'consent_required' || code === 'invalid_consent') local.save({ ...current, consent: null });
            throw Error(errors.get(code) ?? (res.status === 429 ? errors.get('rate_limit') : '广场暂时无法访问'));
        }
        return result;
    }
    const images = plazaImages(ctx,guard,send), profileUploads = new Map();
    const cacheProfile = me => {
        const {handle,nickname,avatar,named} = me;
        local.save({...guard(),named,profile:handle ? {handle,nickname,avatar} : null});
    };
    const page = (path, cursor, filters = {}) => send(path + '?' + new URLSearchParams({ ...filters, ...(cursor && { cursor }) }));
    const postPath = id => {
        if (!/^[\w-]+$/.test(id)) throw Error('帖子编号有误');
        return '/posts/' + id;
    };
    const forget = leave => {
        const { url, connect, consent } = local.read();
        local.save({ url, connect, ...(!leave && { consent }) }); pending.clear(); profileUploads.clear(); images.releaseImages();
    };
    return {
        state, compose: commenting(ctx,guard,send,images.upload), draft: sharing(ctx,send,images.upload,guard),
        configure: local.configure, image:images.image, releaseImages:images.releaseImages,
        member: handle => {
            if (!/^[a-f0-9]{32}$/.test(handle)) throw Error('成员编号有误');
            return send('/members/'+handle);
        },
        async profile({nickname,avatar}) {
            guard();
            const name = nickname?.trim();
            if (!name || name.length>16) throw Error('昵称须为 1 到 16 字');
            const id = typeof avatar==='string' ? await images.upload(avatar,true,profileUploads) : avatar;
            const result = await send('/profile',{nickname:name,avatar:id});
            cacheProfile(await send('/me'));
            profileUploads.clear();
            return result;
        },
        agree(sharing, adult) {
            kernel.guard();
            if (sharing !== true || adult !== true || !state().url) throw Error('请先确认两项说明');
            local.save({ ...local.read(), consent: VERSION });
        },
        async bind(code) {
            if (state().bound) throw Error('这台设备已绑定');
            const { id, token } = await send('/bind', { code: code.trim().toUpperCase() });
            if (!token || !id) throw Error('绑定失败，请重新领取短码');
            local.save({ ...local.read(), id, token });
        },
        async open() {
            const me = await send('/me');
            if (me.consentVersion !== VERSION) throw Error(errors.get('invalid_consent'));
            if (me.consent !== VERSION) await send('/consent', { version: VERSION, publicSharing: true, adult: true });
            cacheProfile(me);
            const inbox = await send('/inbox');
            local.save({ ...guard(), unread: inbox.count });
            return { me, inbox };
        },
        inbox: cursor => page('/inbox', cursor),
        async read(ids) {
            await send('/inbox/read', { ids });
            local.save({ ...guard(), unread: Math.max(0, state().unread - ids.length) });
        },
        posts: (filter, cursor) => page('/posts', cursor, typeof filter==='object' && filter ? {
            ...(filter.type && {type:filter.type}),...(filter.mine && {mine:1}),...(filter.author && {author:filter.author}),
        } : filter === 'mine' ? { mine: 1 } : filter ? { type: filter } : {}),
        post: id => send(postPath(id)), comments: (id, cursor) => page(postPath(id) + '/comments', cursor),
        like: (id, liked) => send('/likes', { id, liked }), report: (kind, id, reason) => send('/reports', { kind, id, reason }),
        remove: (kind, id) => send(kind === 'post' ? '/posts/delete' : '/comments/delete', { id }),
        nickname: nickname => send('/nickname', { nickname }), keys: () => send('/keys'),
        async revoke(id) { await send('/keys/revoke', { id }); if (id === guard().id) forget(false); },
        async leave() { await send('/leave', { confirm: true }); forget(true); },
        reports: cursor => page('/owner/reports', cursor), inspect: (kind, id) => send('/owner/inspect', { kind, id }),
        moderate: input => send('/owner/moderate', input),
    };
}
