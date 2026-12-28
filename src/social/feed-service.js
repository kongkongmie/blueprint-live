import { authorContact, visibleBondPost } from '../core/bond/feed.js';
import { bondReason, knownMessage } from '../core/bond/state.js';
import { LiveError } from '../core/errors.js';
import { myNet, netNote, netOf, netPost } from '../core/net-name.js';
import { isContactHomeChat, sameStoryChat } from '../core/state-view.js';
import { storyChatKey } from '../core/story-chat-key.js';
import { prepareChatImage } from '../core/avatar-upload.js';
import { chatImageSrc } from '../media/sanitize.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { feedNets } from '../memory/dossier-source.js';
import { stripThinking } from '../memory/line-protocol.js';
import { messageLine } from '../memory/message-format.js';
import { buildTask } from '../memory/request.js';
import { feedBlock } from '../memory/prompts.js';
import { altAuthor, altsOf, MY_ALT, openAlt, publicPost, renameAlt } from './feed-alts.js';
import { createFollows } from './feed-follow.js';
import { appLabel, createAppNames, restoreAppNames } from './feed-names.js';
import { splitFeed } from './feed-protocol.js';
import { mixReal, realCandidates, realLines, splitReal } from './feed-real.js';
import { brainFeaturePersona } from '../core/brain-feature.js';
import { networkScope } from './feed-net.js';
import { addComment, addPost, applyFeed, feedAudience, feedContext, rememberAction, visiblePosts } from './feed-store.js';

const reject = message => { throw new LiveError('rejected', message); };
const clean = value => String(value ?? '').trim();
const required = text => clean(text) || reject('内容不能为空');
const findPost = (feed, id) => feed.posts.find(p => p.id === id) || reject('找不到这条动态');

export function createFeedService(ctx) {
    const { host, store, clock, bus, kernel, getSettings, getComposedState, subApi, storyNow, search } = ctx;
    // 同层接管时动态读写当前楼层路径，否则读写这段人生自己的 feed。
    const publicPosts = feed => {
        const { threads, hiddenCardIds } = getComposedState();
        return (feed?.posts ?? []).map(post => visibleBondPost(threads, post, { hidden: true, exclude: hiddenCardIds })).filter(Boolean);
    };
    const guardPost = (post, reply) => {
        const { threads, hiddenCardIds } = getComposedState();
        for (const author of [post.author, post.original?.author, reply?.author]) {
            if (hiddenCardIds?.has(authorContact(author)) || bondReason(threads[authorContact(author)]?.bond, { channel: post.app, hidden: true })) reject('这条动态当前无法互动');
        }
    };
    const floor = () => (store.getLifeId() == null && ctx.floor?.feed.active() ? ctx.floor.feed : null);
    const user = () => ({ kind: 'me', name: ctx.me().name || '用户' });
    const userHandle = () => { const me = user(); return { ...me, handle: me.name }; };
    /** 微博上用哪个号发：大号，或用户自己的小号。 */
    const poster = (feed, app, asAlt) => {
        if (!asAlt) return app === 'weibo' ? userHandle() : user();
        if (app !== 'weibo' || !altsOf(feed)[MY_ALT]) reject(`你还没有${appLabel(feed, 'weibo')}小号`);
        return altAuthor(feed, MY_ALT);
    };
    const current = () => {
        kernel.guard();
        return store.getChatId() ?? reject('请先打开聊天');
    };
    const storyKey = () => storyChatKey(host.getHomeChatRef?.());
    const target = () => JSON.stringify([store.getLifeId(), storyKey(), store.getChatId(), floor()?.signature()]);
    const assertTarget = expected => { if (target() !== expected) reject('聊天已切换，本次操作已放弃'); };
    // 在途的手动刷新。放在服务里而不是页面上，退出再进来也接得上。
    const refreshing = new Map();
    const read = () => store.getChatId() == null ? null : floor()?.read() ?? store.getChatState().feed;
    async function change(op, fn, chatId = current(), options) {
        if (current() !== chatId) reject('聊天已切换，本次操作已放弃');
        const layer = floor();
        const expected = options?.target ?? target();
        assertTarget(expected);
        const apply = feed => { assertTarget(expected); return fn(feed); };
        const result = layer ? await layer.write(apply, options) : await store.mutateChat(s => apply(s.feed), chatId);
        if (chatId === store.getChatId()) bus.emit('feed:changed', { op, chatId, unread: api.unread(),
            notifications: result?.notifications ?? [], result });
        return result;
    }

    async function receive(plan, lines, source, kind = 'gen') {
        const { chatId, ids, limits, actionIds, userName, netName, altKeys } = plan;
        const scope = store.scoped(plan.lifeId ?? null);
        const { contacts, threads, cardFiles } = scope.getPhoneState() ?? {};
        const appData = (plan.lifeId == null ? store.story.getChatState(chatId) : scope.getChatState())?.appData;
        if (!contacts) return;
        const changeFeed = plan.lifeId == null ? change : (_op, fn) => scope.mutateChat(s => fn(s.feed));
        const landed = await changeFeed(source, feed => {
            const result = applyFeed(feed, lines, { contacts, threads, ids, userName, netName, limits, source, at: clock.now(), altKeys, appData, cardFiles, storyHome: plan.lifeId == null ? host.getHomeChatRef?.() : null, across: plan.across });
            feed.actions = feed.actions.filter(a => !actionIds.includes(a.id));
            return result;
        }, chatId, { kind });
        bus.emit('feed:landed', { lifeId: plan.lifeId ?? null });
        return landed;
    }

    function comment(postId, text, replyTo, asAlt) {
        return change(replyTo ? 'reply' : 'comment', feed => {
            const p = findPost(feed, postId);
            guardPost(p, p.comments.find(c => c.id === replyTo));
            if (replyTo && !p.comments.some(c => c.id === replyTo)) reject('找不到要回复的评论');
            const c = addComment(feed, p, asAlt ? poster(feed, p.app, true) : user(), required(text), replyTo, clock.now());
            if (!asAlt) rememberAction(feed, p, replyTo ? '回复' : '评论', c.id);
            return c;
        });
    }

    function changeAlt(key, fn) {
        return change('alt', feed => {
            const alt = altsOf(feed)[key] ?? reject('找不到这个小号');
            return fn(alt, feed);
        });
    }

    async function unmask(contactId, fn) {
        const hidden = altsOf(read())[contactId]?.discovered === 'no';
        const out = await changeAlt(contactId, fn);
        if (hidden) bus.emit('feats:did', { act: 'unmasked' });
        return out;
    }

    const alts = {
        /** 用户自己的小号。told = 已经告诉过的联系人。 */
        mine() {
            const alt = altsOf(read())[MY_ALT];
            return alt ? { altId: alt.id, seed: alt.seed, handle: alt.handle, bio: alt.bio, history: [...alt.history], told: [...alt.told] } : null;
        },
        saveMine: ({ handle, bio = '' }) => change('alt', feed => {
            const next = clean(handle);
            if (!next) reject('给小号起个昵称');
            const args = { contacts: store.getPhoneState().contacts, userName: user().name, netName: netOf(store.getPhoneState().user), key: MY_ALT, handle: next, bio };
            const alt = altsOf(feed)[MY_ALT];
            if (!alt) return openAlt(feed, args) ?? reject('这个昵称已经有人用了');
            if (next !== alt.handle && !renameAlt(feed, args)) reject('这个昵称已经有人用了');
            alt.bio = clean(bio).slice(0, 60);
            return alt;
        }),
        tell: (contactId, on = true) => changeAlt(MY_ALT, alt => {
            alt.told = [...alt.told.filter(id => id !== contactId), ...(on ? [contactId] : [])];
        }),
        /** TA 手机里登录着的小号。只给查手机用，看到就算认出来。 */
        of(contactId) {
            const feed = read(), alt = altsOf(feed)[contactId];
            return alt && contactId !== MY_ALT ? { altId: alt.id, seed: alt.seed, handle: alt.handle, bio: alt.bio, history: [...alt.history],
                posts: publicPosts(feed).filter(p => p.author.kind === 'alt' && p.author.key === contactId).slice(-20).reverse()
                    .map(p => publicPost(feed, structuredClone(p))) } : null;
        },
        discover: contactId => unmask(contactId, alt => { if (alt.discovered === 'no') alt.discovered = 'quiet'; }),
        /** 猜这条微博是谁发的。猜错和猜中路人给一样的答案。 */
        async guess(postId, contactId) {
            const author = findPost(read() ?? reject('请先打开聊天'), postId).author;
            if (author.kind !== 'alt' || author.key !== contactId || contactId === MY_ALT) return false;
            await alts.discover(contactId);
            return true;
        },
        confront: contactId => unmask(contactId, alt => { alt.discovered = 'open'; }),
    };

    const api = {
        alts,
        follows: createFollows({ store, bus, current, unread: () => api.unread() }),
        names: createAppNames({ store, bus, current, unread: () => api.unread() }),
        snapshot: read, // 存储层深冻结的只读快照，供实际请求预览
        list(app, { contactId } = {}) {
            const state = contactId ? getComposedState() : null;
            const feed = read();
            const posts = state ? visiblePosts(state, feedAudience(state, contactId)) : publicPosts(feed);
            const net = netOf(store.getPhoneState()?.user);
            return structuredClone(posts.filter(p => !app || p.app === app).reverse().map(p => netPost(publicPost(feed, p), net)));
        },
        unread(app) {
            const counts = read()?.unread;
            return !counts ? 0 : app ? counts[app] ?? 0 : counts.moments + counts.weibo;
        },
        async markRead(app) {
            const chatId = current();
            const lifeId = store.getLifeId();
            const layer = floor();
            if (!layer) {
                return change('read', feed => {
                    for (const key of ['moments', 'weibo']) if (!app || key === app) feed.unread[key] = 0;
                });
            }
            await layer.markRead(app);
            bus.emit('feed:changed', { op: 'read', chatId, unread: api.unread(), notifications: [] });
        },
        onChange(handler) {
            const off = bus.on('feed:changed', handler);
            const switched = bus.on('chat:switched', ({ chatId }) => handler({ op: 'switch', chatId, unread: api.unread(), notifications: [] }));
            return () => { off(); switched(); };
        },
        async post({ app, text, images = [], visibleTo = 'all', topic, asAlt = false }) {
            const chatId = current();
            if (!['moments', 'weibo'].includes(app)) reject('未知动态类型');
            if (visibleTo !== 'all' && !Array.isArray(visibleTo)) reject('可见范围无效');
            const expected = target();
            const pics = [];
            for (const image of images) {
                assertTarget(expected);
                const src = image.file && chatImageSrc(await prepareChatImage(image.file, host), host.capabilities?.localMedia);
                assertTarget(expected);
                const desc = clean(typeof image === 'string' ? image : image.desc);
                if (!desc && !src) reject('图片上传失败，请补充图片描述');
                pics.push({ desc: desc || '照片', ...(src && { src }) });
            }
            if (!clean(text) && !pics.length) reject('请填写内容或添加图片');
            const tag = clean(topic).replace(/#/g, '').trim();
            return change('post', feed => {
                const p = addPost(feed, { app, text: clean(text), images: pics, visibleTo: structuredClone(visibleTo),
                    topic: tag && '#' + tag + '#' }, poster(feed, app, asAlt), 'user', clock.now());
                if (!asAlt) rememberAction(feed, p, '发帖');
                return p;
            }, chatId, { target: expected });
        },
        like: (id, liked) => change('like', feed => {
            const p = findPost(feed, id);
            guardPost(p);
            const next = liked == null ? !p.mine.liked : !!liked;
            if (p.mine.liked === next) return p;
            const name = user().name;
            if (next) { p.likes.push(name); p.mine.likeName = name; }
            else p.likes = p.likes.filter(n => n !== (p.mine.likeName || name));
            p.mine.liked = next;
            if (p.app === 'weibo') p.likeCount += next ? 1 : -1;
            rememberAction(feed, p, next ? '点赞' : '取消点赞');
            return p;
        }),
        comment: (id, text, { asAlt } = {}) => comment(id, text, undefined, asAlt),
        reply: (id, commentId, text, { asAlt } = {}) => comment(id, text, required(commentId), asAlt),
        repost: (id, text = '', { asAlt } = {}) => change('repost', feed => {
            const p = findPost(feed, id);
            guardPost(p);
            if (p.app !== 'weibo') reject(`仅${appLabel(feed, 'weibo')}支持转发`);
            p.reposts++;
            const original = { id, author: p.author, text: p.text, images: p.images, topic: p.topic, ...(p.real && { real: p.real }) };
            const out = addPost(feed, { app: 'weibo', text: clean(text), original }, poster(feed, 'weibo', asAlt), 'user', clock.now());
            if (!asAlt) rememberAction(feed, out, '转发');
            return out;
        }),
        async refresh(contactId, { auto = false } = {}) {
            if (auto) reject('请手动刷新动态');
            const chatId = current();
            const lifeId = store.getLifeId();
            const layer = floor();
            const st = layer?.writable();
            const home = host.getHomeChatRef?.(), signature = layer?.signature();
            const view = getComposedState(chatId);
            const settings = getSettings();
            if (layer && !settings.feed.enabled) reject('动态已关闭');
            const contact = contactId ? view.contacts[contactId] : st?.contactId ? view.contacts[st.contactId] :
                lifeId === 'brain' ? view.contacts.brain : Object.values(view.contacts).find(c => isContactHomeChat(c, home));
            if (contactId && !contact) reject('找不到联系人');
            const across = networkScope(view).active && !contactId && lifeId != null && lifeId !== 'brain';
            const ids = across ? networkScope(view).candidates.map(c => c.id) : contact ? feedAudience(view, contact.id) : [];
            // 同一段人生、聊天、楼层候选和受众还在刷，就接上那一次，不再发请求。
            const key = JSON.stringify([lifeId, lifeId == null ? storyChatKey(home) ?? chatId : chatId, signature ?? null, [...ids].sort()]);
            if (refreshing.has(key)) return refreshing.get(key);
            const run = async () => {
                // 手动刷新由旁白写所有人，联系人的小号归属都要交代。
                const altKeys = settings.feed.alts === false ? [] : Object.keys(view.contacts).filter(id => view.contacts[id].kind !== 'group');
                const { text, actionIds, people } = feedContext(view, ids, settings, altKeys, { across });
                const profile = resolveContactProfile(contact);
                // 果农也在场：主脑的私聊原文和记下的印象不送，免得写进两人都看得到的动态。
                const farmer = lifeId === 'brain' ? ctx.brain.farmer.feedNote(view) : '';
                const userName = user().name, netName = myNet(view);
                const story = lifeId !== 'brain' && (!contact || isContactHomeChat(contact, home)) ? storyNow() : null;
                // 同层动态所有人都可能看到：私聊原文与可能混有手机内容的大总结都不送。
                const recent = layer ? [] : (view.threads[contact?.id]?.hotMessages ?? []).filter(knownMessage);
                const publicText = text => (layer ? String(text ?? '').replace(/【[^【】@]{1,40}@[^】]*】/g, '') : text);
                const archive = [
                    '用户：' + userName, netNote(settings, view.user, userName), contact && '当前联系人：' + contact.name,
                    brainFeaturePersona(ctx, contact, lifeId, { company: !!farmer }) || profile.persona, farmer, feedNets(view, settings),
                    story?.plot, layer ? story?.scene : story?.megaTail,
                    ...(story?.chatHistory ?? []).map(row => row.speaker + '：' + publicText(row.text)),
                    ...(farmer || across ? [] : recent).filter(m => m.deliveryState === 'sent').slice(-8).map(m => messageLine(m, contact.name, userName)), text,
                ].filter(Boolean).join('\n');
                // 资料里提到名字的人也算看得见
                const seen = Object.values(view.contacts).filter(c => c.kind !== 'group' && c.name.length > 1 && !view.hiddenCardIds?.has(c.id) && archive.includes(c.name)).map(c => c.id);
                const news = await realCandidates({ search, timers: kernel.timers, settings: settings.feed, posts: read()?.posts,
                    text: recent.slice(-8).map(m => m.text).filter(Boolean).join('\n'), persona: profile.persona });
                const { messages } = buildFeedRequest(settings, { userName, charName: contact?.name, archive, layer, feed: view.feed, contacts: view.contacts, people: [...new Set([...people, ...seen])],
                    real: news.length ? { mode: settings.feed.realNews, items: news } : null });
                kernel.guard();
                if (lifeId === 'brain' && store.getLifeId() !== lifeId) reject('手机已切换，本次刷新已放弃');
                const res = await subApi.request({ messages, purpose: 'feed', priority: 'interactive', manual: lifeId !== 'brain', forceSubApi: lifeId === 'brain' });
                kernel.guard();
                if (lifeId === 'brain' && store.getLifeId() !== lifeId) reject('手机已切换，本次刷新已放弃');
                const reply = stripThinking(restoreAppNames(res.text, view.feed)), found = splitReal(reply);
                const parsed = splitFeed(news.length ? found.rest : reply);
                if (!parsed.lines.length && !(news.length && found.picks.length)) reject('没有收到有效动态');
                const lines = mixReal(parsed.lines, found, news, { maxPosts: settings.feed.maxPosts, mode: settings.feed.realNews, userName, netName });
                if ((lifeId == null && home && !sameStoryChat(home, host.getHomeChatRef?.())) || (layer && layer.signature() !== signature)) reject('正文已切换或剧情已经变化，本次刷新已放弃');
                return receive({ chatId, lifeId, ids, userName, netName, limits: settings.feed, actionIds, altKeys, across }, lines, 'manual', 'gen');
            };
            const job = run().finally(() => refreshing.delete(key));
            refreshing.set(key, job);
            return job;
        },
    };

    // 换楼层、候选或回看历史时，让动态页跟着重画。
    bus.on('floor:changed', () => {
        if (floor()) bus.emit('feed:changed', { op: 'path', chatId: store.getChatId(), unread: api.unread(), notifications: [] });
    });

    return {
        api,
        // 同一聊天的不同线程串行领号，重试复用轮次。没有打开聊天时仍允许原有手机网聊。
        async round(turn, settings, view) {
            const chatId = turn.lifeId ?? store.getChatId();
            if (!settings.feed.enabled || chatId == null || chatId !== turn.chatId) return 0;
            if (!turn.social || turn.social.chatId !== chatId) {
                const writer = turn.lifeId != null ? store.scoped(turn.lifeId) : store;
                const from = storyKey();
                const round = await writer.mutateChat(s => ++s.feed.rounds, chatId);
                turn.social = { chatId, lifeId: turn.lifeId, storyKey: from, round };
            }
            Object.assign(turn.social, { ids: feedAudience(view, turn.threadId), limits: settings.feed, userName: user().name, netName: myNet(view) });
            return turn.social.round;
        },
        async accept(turn) {
            const plan = turn.social;
            if (!plan || plan.done || !kernel.isEnabled() || !getSettings().feed.enabled || (plan.lifeId == null && (store.getChatId() !== plan.chatId || storyKey() !== plan.storyKey))) return;
            const layer = plan.lifeId == null ? floor()?.active() : null;
            if (layer && (layer.historical || layer.generating || layer.readOnly)) return;
            const { blocks, feedActionIds } = turn.promptMeta;
            const lines = blocks.some(b => b.id === 'feed_rules' && !b.empty) ? turn.reply.feed ?? [] : [];
            plan.done = true;
            if (lines.length || feedActionIds.length) await receive({ ...plan, actionIds: feedActionIds }, lines, 'chat-round');
        },
    };
}

export function buildFeedRequest(settings, { userName, charName, archive, layer, real, feed, contacts, people }) {
    return buildTask(settings, 'feed', {
        source: () => archive,
        task: tpl => feedBlock(tpl, settings, 'feed_refresh_task', { altOwner: settings.feed.alts === false ? '' : '联系人', floor: !!layer, feed, contacts, people,
            real: real && { mode: real.mode, content: realLines(real.items) } }),
    }, { userName, charName });
}
