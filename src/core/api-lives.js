import { cardNameIsHolder } from '../memory/card-kind.js';
import { cardImportData, readCardImport } from '../memory/card-import.js';
import { syncLorePersonas } from './lore-people.js';
import { sameVisionTarget } from './vision-lines.js';
import { detachLifeChats, embedDedicatedRows } from '../storage/life-chats.js';
import { createContact, createThread, makeId, normalizeChatState, normalizePhoneState, shardFileName } from '../storage/schema.js';
import { shardScopeKey, validateShardFileRef } from '../storage/archive.js';
import { normalizeCard } from './web-card.js';
import { PROMPT_LABELS } from '../../prompts/templates.js';
import { cleanIdentity, tavernIdentity, writeIdentity } from './identity.js';
import { moveFeats } from './feats.js';
import { validKnowledge } from './brain-knowledge.js';
import { LIFE_BACKUP_MIB, backupNearLimit, measureImages } from './image-cleanup/backup-size.js';
import { embedBackupImages, portableImage } from './image-cleanup/backup-images.js';
const VERSION = 1;
const fail = (code, message) => Object.assign(new Error(message), { code });
const privateKey = /^(api[_-]?key|authorization|password|credential|recovery(code)?|secret|accessToken|refreshToken)$/i;
const unsafeKey = /^(?:__proto__|prototype|constructor)$/;
const copy = value => JSON.parse(JSON.stringify(value), (key, item) => privateKey.test(key) || unsafeKey.test(key) ? undefined : item);

function checksum(payload) {
    let hash = 0x811c9dc5;
    for (const char of JSON.stringify(payload)) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function parseBackup(json, { size = LIFE_BACKUP_MIB, nodes = 1_000_000 } = {}) {
    if (typeof json !== 'string' || json.length > size * 1024 * 1024) throw fail('LIFE_INVALID', '备份文件过大或无效');
    let doc;
    try { doc = JSON.parse(json); }
    catch { throw fail('LIFE_INVALID', '备份不是有效 JSON'); }
    const queue = [[doc, 0]];
    let count = 0;
    while (queue.length) {
        const [item, depth] = queue.pop();
        if (++count > nodes || depth > 64) throw fail('LIFE_INVALID', '备份结构过于复杂');
        if (item && typeof item === 'object') {
            for (const [key, child] of Object.entries(item)) {
                if (unsafeKey.test(key)) throw fail('LIFE_INVALID', '备份含不安全字段');
                queue.push([child, depth + 1]);
            }
        }
    }
    return doc;
}
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const validPhone = value => record(value) && record(value.contacts) && record(value.threads);
const isDataImage = value => typeof value === 'string' && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(value);
const omitImages = value => JSON.parse(JSON.stringify(value), (_, item) =>
    typeof item === 'string' && (isDataImage(item) || portableImage(item)) ? '' : item);
const countMessages = phone => Object.values(phone?.threads ?? {}).reduce((n, thread) => n + (thread?.hotMessages?.length ?? 0) + (thread?.archiveShards ?? []).reduce((sum, shard) => sum + (shard?.count ?? 0), 0), 0);

function decode(json) {
    const doc = parseBackup(json);
    if (doc?.life && doc.version !== VERSION) throw fail('LIFE_VERSION', '备份版本不符，请用同一版蓝图 Live 导出');
    const { version, life } = doc ?? {};
    if (typeof life?.name !== 'string' || !validPhone(life.phone) || !record(life.chat)) {
        throw fail('LIFE_INVALID', '备份缺少人生数据');
    }
    if (doc.checksum !== checksum({ version, life })) throw fail('LIFE_CHECKSUM', '备份校验不符');
    return copy(life);
}

function reidentify(life) {
    const ids = new Map();
    function collect(value) {
        if (!value || typeof value !== 'object') return;
        for (const key of ['id', 'turnId']) {
            if (typeof value[key] === 'string' && value[key] && !ids.has(value[key])) ids.set(value[key], makeId('ref'));
        }
        for (const child of Object.values(value)) collect(child);
    }
    function replace(value, field) {
        if (typeof value === 'string') {
            return /^(text|name|title|description|content|mes|personaCard|innerVoice|translation|chatVoice|avatar|chatId|fileName|homeChatId)$/i.test(field)
                ? value : ids.get(value) ?? value;
        }
        if (Array.isArray(value)) return value.map(item => replace(item, field));
        if (value && typeof value === 'object') {
            return Object.fromEntries(Object.entries(value).map(([key, child]) => [ids.get(key) ?? key, replace(child, key)]));
        }
        return value;
    }
    collect(life.phone);
    collect(life.chat);
    collect(life.meets);
    return { ...life, ...Object.fromEntries(["dedicatedChats", "dedicatedChatRowsByContact", "importedChats"].filter(key => life[key]).map(key => [key, replace(life[key], key)])), phone: replace(life.phone), ...(life.meets && { meets: replace(life.meets) }), chat: replace(life.chat), ...(life.storyClean && { storyClean: replace(life.storyClean) }) };
}
export function createLives({ store, host, clock, bus, focusFloor, storyStart }) {
    function lookup(id) {
        const life = Object.hasOwn(store.getSettings().lives ?? {}, id) && store.getSettings().lives[id];
        if (!life) throw fail('LIFE_MISSING', '这段人生已不存在');
        return life;
    }
    function changed() { bus.emit('context:changed', context.get()); }
    const context = {
        get() {
            const lifeId = store.getLifeId();
            if (lifeId != null) return { type: 'life', lifeId };
            if (host.capabilities?.floor === false) return { type: 'lives' };
            const { chatId, floorIndex, swipeId } = focusFloor();
            return { type: 'floor', chatId, floorIndex, swipeId };
        },
        enterFloor(index) {
            if (host.capabilities?.floor === false) return context.get();
            store.selectLife(null);
            const status = focusFloor(index && typeof index === 'object' ? index.floorIndex : index, true);
            changed();
            return status;
        },
        async enterLife(id) {
            id ??= store.getSettings().activeLifeId;
            if (id == null) id = (await lives.create()).lifeId;
            lookup(id);
            if (store.getSettings().activeLifeId !== id) await store.mutateSettings(s => {
                if (!Object.hasOwn(s.lives, id)) throw fail('LIFE_MISSING', '这段人生已不存在');
                s.activeLifeId = id;
            });
            lookup(id);
            store.selectLife(id);
            changed();
            return context.get();
        },
    };

    async function add(life) {
        const lifeId = makeId('life', clock.now());
        await store.mutateSettings(s => { s.lives[lifeId] = life; });
        bus.emit('lives:changed', { lifeId });
        return { lifeId, name: life.name };
    }
    const estimates = new Map();
    async function embedArchives(value) {
        if (!value || typeof value !== 'object') return;
        await Promise.all(Object.entries(value).map(async ([key, child]) => {
            if (key !== 'archiveShards' || !Array.isArray(child)) return embedArchives(child);
            await Promise.all(child.map(async shard => {
                if (shard.content) return;
                if (!host.readArchiveShard) throw fail('LIFE_ARCHIVE', '宿主无法读取归档');
                shard.content = copy(await host.readArchiveShard(validateShardFileRef(shard.fileRef)));
            }));
        }));
    }
    async function settle(data) {
        const images = new Map(), shards = [];
        const scan = value => {
            if (!value || typeof value !== 'object') return;
            for (const [key, child] of Object.entries(value)) {
                if (isDataImage(child) && !key.startsWith('$')) images.set(child, [...images.get(child) ?? [], [value, key]]);
                else if (key === 'archiveShards' && Array.isArray(child)) shards.push(child);
                else scan(child);
            }
        };
        scan(data);
        if (host.uploadUserFile) for (const [image, links] of images) {
            const [, type, body] = /^data:image\/(\w+);base64,(.*)$/i.exec(image);
            const bubble = links.some(([owner, key]) => key === 'src' && owner.kind === 'upload' && ['tl','tr','bl','br'].includes(owner.anchor));
            const name = bubble ? `bp-live-img-bubble-${clock.now()}-${Math.random().toString(36).slice(2,10) || '0'}` : `bp-live-${links.some(([, key]) => /avatar/i.test(key)) ? 'avatar' : 'img'}-${makeId('in')}`;
            const path = await host.uploadUserFile(`${name}.${type.toLowerCase() === 'jpeg' ? 'jpg' : type.toLowerCase()}`, body).catch(() => '');
            if (path) for (const [owner, key] of links) owner[key] = path;
        }
        if (host.save && host.writeArchiveShard) for (const list of shards) {
            const scope = shardScopeKey(makeId('import'));
            for (const shard of list) {
                if (!shard?.content) continue;
                const saved = await host.writeArchiveShard(shardFileName(scope, shard.seq), shard.content).catch(() => null);
                if (saved) { shard.fileRef = saved.fileRef; delete shard.content; }
            }
        }
        return data;
    }

    // 设置里不跟着备份走的：另外单独装的那几块、只对这台机器有意义的、和密钥密码。
    const STAY = ['enabled', 'developerMode', 'phone', 'lives', 'activeLifeId', 'brain', 'brainKnowledge', 'localCards', 'spareIdentities', 'feats', 'usage', 'account', 'privacyLock', 'visionCache', 'visionLines', 'visionLineId', 'imageVerdicts', 'schemaVersion', 'drawImageFiles'];
    function settingsOf(all) {
        const kept = copy(Object.fromEntries(Object.entries(all).filter(([key]) => !STAY.includes(key))));
        if (kept.api?.vision) delete kept.api.vision.key;
        return kept;
    }
    function applySettings(settings, incoming) {
        if (!record(incoming)) return;
        const { vision, connectionProfileId } = settings.api;
        for (const [key, value] of Object.entries(settingsOf(incoming))) settings[key] = value;
        settings.api = { ...settings.api, vision: { ...settings.api?.vision, key: sameVisionTarget(settings.api?.vision, vision) ? vision.key : '' } };
        // 连接配置是酒馆里的编号：那边有同一个才换，没有就留着现在用的
        if (!(host.getConnectionProfiles?.() ?? []).some(profile => profile.id === settings.api.connectionProfileId)) settings.api.connectionProfileId = connectionProfileId;
    }

    function readDevice(json) {
        const { checksum: check, ...payload } = parseBackup(json, { size: 256, nodes: 8_000_000 }) ?? {};
        if (payload.kind !== 'blueprint-live-device' || payload.version !== VERSION || !Array.isArray(payload.backups)
            || payload.backups.length > 500 || !validPhone(payload.phone)
            || (payload.brain && (!validPhone(payload.brain) || !payload.brain.contacts?.brain?.isBrain))) {
            throw fail('LIFE_INVALID', '整机备份格式无效');
        }
        if (check !== checksum(payload)) throw fail('LIFE_CHECKSUM', '备份校验不符');
        if (payload.spareIdentities !== undefined && (!record(payload.spareIdentities)
            || Object.values(payload.spareIdentities).some(item => !record(item) || typeof item.name !== 'string' || !cleanIdentity(item).name))) {
            throw fail('LIFE_INVALID', '备用身份格式无效');
        }
        const cards = {};
        if (payload.cards !== undefined) {
            if (!record(payload.cards) || Object.keys(payload.cards).length > 1500) throw fail('LIFE_INVALID', '卡库格式无效');
            for (const [id, value] of Object.entries(payload.cards)) {
                if (!/^[\w.-]{1,160}$/.test(id)) throw fail('LIFE_INVALID', '卡库编号无效');
                cards[id] = { ...normalizeCard(value), avatar: id, avatarUrl: isDataImage(value.avatarUrl) ? value.avatarUrl : '' };
            }
        }
        return { payload, lives: payload.backups.map(decode), cards };
    }

    const embedMeetChats = life => embedDedicatedRows(life, host.readForeignChat?.bind(host), () => fail('LIFE_CHAT', '宿主无法只读获取专属聊天'));
    async function exportLife(life, images, measure) {
        life = copy(life);
        await embedMeetChats(life);
        await Promise.all([embedArchives(life.phone), embedArchives(life.chat)]);
        if (images) await embedBackupImages(life, host.readBackupImage?.bind(host), measure);
        const payload = { version: VERSION, life: images ? life : omitImages(life) };
        return JSON.stringify({ ...payload, checksum: measure ? '00000000' : checksum(payload) });
    }

    async function exportDevice(images, measure) {
        const settings = store.getSettings();
        const brain = settings.brain ? copy(settings.brain) : undefined;
        if (brain?.offline) {
            await embedMeetChats(brain.offline);
            detachLifeChats(brain.offline);
            brain.offline.dedicatedChats = {};
        }
        const brainKnowledge = settings.brainKnowledge ? copy(settings.brainKnowledge) : undefined;
        const [backups, phone] = await Promise.all([
            Promise.all(Object.values(settings.lives ?? {}).map(life => exportLife(life, images, measure))),
            Promise.resolve(copy(settings.phone)),
            embedArchives(brain),
        ]);
        await embedArchives(phone);
        const own = settingsOf(settings);
        const spareIdentities = copy(settings.spareIdentities ?? {});
        const missing = images ? await embedBackupImages({ phone, brain, own, spareIdentities }, host.readBackupImage?.bind(host), measure) : 0;
        const cards = settings.localCards && copy(settings.localCards);
        const payload = { kind: 'blueprint-live-device', version: VERSION, backups, spareIdentities: images ? spareIdentities : omitImages(spareIdentities), activeIndex: Object.keys(settings.lives ?? {}).indexOf(settings.activeLifeId),
            ...(missing && { missingImages: missing }), settings: images ? own : omitImages(own), phone: images ? phone : omitImages(phone),
            ...(brain && { brain: images ? brain : omitImages(brain) }), ...(cards && { cards: images ? cards : omitImages(cards) }), ...(brainKnowledge && { brainKnowledge }),
            ...(settings.feats && { feats: copy(settings.feats) }) };
        return JSON.stringify({ ...payload, checksum: measure ? '00000000' : checksum(payload) });
    }
    let estimate;
    function nearLimit() {
        const settings = store.getSettings(), now = Date.now();
        if (estimate?.settings === settings && now - estimate.at < 30_000) return estimate.result;
        const measure = measureImages(host.backupImageSize);
        const result = exportDevice(true, measure).then(json => backupNearLimit(json.length + measure.extra));
        estimate = { settings, at: now, result };
        return result;
    }

    const lives = {
        list: () => Object.entries(store.getSettings().lives ?? {}).map(([lifeId, { name, source, createdAt, dedicatedChats = {}, phoneOnly, phone }]) =>
            ({ lifeId, name, me: cleanIdentity({ name: phone?.user?.displayName }).name, source, createdAt, dedicatedChats, phoneOnly: !!phoneOnly, active: lifeId === store.getSettings().activeLifeId })),
        async estimateStory(source) {
            const prepared = await storyStart.prepare(source);
            const estimateId = makeId('estimate', clock.now());
            estimates.set(estimateId, prepared);
            if (estimates.size > 4) estimates.delete(estimates.keys().next().value);
            return { estimateId, estimate: { ...prepared.estimate } };
        },
        async create({ name = '新人生', source = { type: 'empty' }, phoneOnly = false, estimateId, me } = {}) {
            const phone = normalizePhoneState();
            const chat = normalizeChatState({ worldMode: 'parallel' });
            let origin, storyClean;
            const prepared = estimates.get(estimateId);
            const sameSource = prepared && prepared.reference.avatar === source.avatar && prepared.reference.chatId === source.chatId;
            const story = source.type === 'story' ? (sameSource ? prepared : await storyStart.prepare(source)) : null;
            if (source.type === 'story' && sameSource) estimates.delete(estimateId);
            if (source.type === 'card' || story) {
                const card = story?.card ?? source.card ?? (source.avatar && host.readCard ? await host.readCard(source.avatar) : host.getCardRawSources?.());
                const charName = card?.charName ?? card?.name;
                if (!charName || card.isBrain) throw fail('LIFE_SOURCE', '缺少可导入的角色卡');
                const id = makeId('contact', clock.now());
                const imported = await readCardImport(host, card);
                const personaCard = story?.material.persona ?? card.fields?.find(field => field.id === 'char_desc')?.content ?? card.description ?? '';
                const related = imported.profiles.filter(person => person.name === charName || person.aliases.includes(charName));
                const cardPersona = !story && imported.kind === 'world' ? '' : [personaCard, ...imported.fields.filter(field => !['char_desc', 'description'].includes(field.id)).map(field => field.content)].filter(Boolean).join('\n\n');
                phone.contacts[id] = createContact({ id, name: charName, personaCard: cardPersona, personaSource: 'phone', cardAvatar: card.avatar ?? '', cardOriginName: host.lifeMeet && card.avatar ? charName : '', worldImportHolder: cardNameIsHolder({ cardImport: imported }), homeChat: null });
                syncLorePersonas(phone.contacts[id], related, clock.now());
                phone.threads[id] = createThread(id);
                chat.appData = { ...chat.appData, ...cardImportData(imported) };
                origin = story ? { type: 'story', reference: story.reference } : { type: 'card', avatar: card.avatar ?? '', name: charName };
                if (!story && card.first_mes) phone.contacts[id].storyOpening = { text: [PROMPT_LABELS.cardOpening, card.first_mes].join('\n') };
                if (story) {
                    phone.contacts[id].storyOpening = { text: story.opening };
                    storyClean = { contactId: id, phase: 'pending', material: story.material, estimate: story.estimate };
                }
            } else if (source.type === 'empty') origin = { type: 'empty' };
            else throw fail('LIFE_SOURCE', '未知开局来源');
            const now = tavernIdentity(host);
            const who = me ? cleanIdentity(me) : story?.userName && story.userName !== now.name
                ? cleanIdentity((host.listPersonas?.() ?? []).find(item => item.name === story.userName) ?? { name: story.userName }) : now;
            if (who.name) writeIdentity(phone, who);
            const created = await add({ name, source: origin, createdAt: clock.now(), phoneOnly: phoneOnly === true, dedicatedChats: {},
                phone, chat, ...(storyClean && { storyClean }) });
            return storyClean ? { ...created, cleaning: storyStart.status(created.lifeId) } : created;
        },
        cleanStory: options => storyStart.clean(options),
        cancelStoryClean: lifeId => storyStart.cancel(lifeId),
        storyCleanStatus: lifeId => storyStart.status(lifeId),
        async rename(id, name) {
            name = String(name ?? '').trim();
            if (!name) throw fail('LIFE_NAME', '请输入人生名字');
            await store.mutateSettings(s => {
                if (!Object.hasOwn(s.lives ?? {}, id)) throw fail('LIFE_MISSING', '这段人生已不存在');
                s.lives[id].name = name;
            });
            bus.emit('lives:changed', { lifeId: id });
        },
        setActive: id => context.enterLife(id),
        async export(id, { images = true } = {}) { return exportLife(lookup(id), images); },
        preview(json) {
            const life = decode(json);
            const threads = Object.values(life.phone.threads);
            return {
                version: VERSION, name: life.name, contacts: Object.keys(life.phone.contacts).length,
                threads: threads.length, messages: threads.reduce((n, t) => n + (t.hotMessages?.length ?? 0), 0),
                archives: threads.reduce((n, t) => n + (t.archiveShards?.length ?? 0), 0),
                chatRows: Object.values(life.dedicatedChatRowsByContact ?? {}).reduce((n, rows) => n + rows.length, 0)
                    + Object.values(life.importedChats ?? {}).reduce((n, chat) => n + (chat.rows?.length ?? 0), 0),
            };
        },
        previewDevice(json) {
            const { payload, lives, cards } = readDevice(json);
            return { version: payload.version, lives: lives.map(life => life.name), contacts: Object.keys(payload.phone.contacts).length, cards: Object.keys(cards).length, brain: !!payload.brain,
                messages: [payload.phone, payload.brain, ...lives.map(life => life.phone)].reduce((n, phone) => n + countMessages(phone), 0), settings: record(payload.settings), missingImages: Number(payload.missingImages) || 0 };
        },
        async importDevice(json, { confirm = false, mode } = {}) {
            if (confirm !== true) throw fail('LIFE_CONFIRM', '导入整机备份需要明确确认');
            if (!['replace', 'copy'].includes(mode)) throw fail('LIFE_INVALID', '未知导入方式');
            const { payload, lives, cards } = readDevice(json);
            const moved = []; // 联系人的新旧编号，成就里的来往条数照着搬
            for (const part of [payload.phone, payload.brain, payload.settings, payload.spareIdentities, ...lives]) if (part) await settle(part);
            const imported = lives.map(value => {
                const life = detachLifeChats(reidentify(value)), next = Object.keys(life.phone.contacts);
                Object.keys(value.phone.contacts).forEach((id, i) => moved.push([id, next[i]]));
                return [makeId('life', clock.now()), life];
            });
            await store.mutateSettings(settings => {
                if (mode === 'replace') {
                    applySettings(settings, payload.settings); settings.developerMode = false;
                    settings.lives = {};
                    settings.activeLifeId = (imported[payload.activeIndex] ?? imported[0])?.[0] ?? null;
                    if (!payload.brain) delete settings.brain;
                    if (!payload.brainKnowledge) delete settings.brainKnowledge;
                }
                if (mode === 'replace') { if (payload.feats) settings.feats = moveFeats(payload.feats, moved); else delete settings.feats; }
                if (mode === 'replace') settings.spareIdentities = {};
                for (const item of Object.values(payload.spareIdentities ?? {})) {
                    (settings.spareIdentities ??= {})[makeId('identity')] = cleanIdentity(item);
                }
                if (mode === 'replace') settings.localCards = cards;
                else if (Object.keys(cards).length) Object.assign(settings.localCards ??= {}, cards);
                if (mode === 'replace') settings.phone = normalizePhoneState(copy(payload.phone));
                if (mode === 'copy' && Object.keys(payload.phone.contacts).length) {
                    const life = reidentify({ name: '导入的手机', phone: normalizePhoneState(copy(payload.phone)), chat: normalizeChatState({}) });
                    imported.push([makeId('life', clock.now()), life]);
                }
                Object.assign(settings.lives ??= {}, Object.fromEntries(imported));
                if (mode === 'replace' && payload.brain) settings.brain = normalizePhoneState(copy(payload.brain));
                if (mode === 'replace' && validKnowledge(payload.brainKnowledge?.document)) settings.brainKnowledge = copy(payload.brainKnowledge);
            });
            if (mode === 'replace' && store.getLifeId() != null) {
                store.selectLife(store.getSettings().activeLifeId);
                changed();
            }
            if (mode === 'replace') bus.emit('device:restored', {}); bus.emit('lives:changed', {});
            if (mode === 'replace') bus.emit('feats:changed', { restored: true });
            if (mode === 'replace' && payload.brain) bus.emit('brain:changed', { restored: true });
            return { lifeIds: imported.map(([id]) => id), brain: !!payload.brain };
        },
        async import(json) {
            return add(detachLifeChats(reidentify(await settle(decode(json)))));
        },
        async remove(id, { confirm = false } = {}) {
            if (confirm !== true) throw fail('LIFE_CONFIRM', '删除人生需要明确确认');
            const original = lookup(id);
            const json = await lives.export(id);
            await store.mutateSettings(s => {
                if (JSON.stringify(s.lives?.[id]) !== JSON.stringify(original)) throw fail('LIFE_CHANGED', '导出期间人生有更新，请重新删除');
                delete s.lives[id];
                if (s.activeLifeId === id) s.activeLifeId = Object.keys(s.lives)[0] ?? null;
            });
            if (store.getLifeId() === id) {
                store.selectLife(store.getSettings().activeLifeId);
                changed();
            }
            bus.emit('lives:changed', { lifeId: id });
            return { json };
        },
    };
    const { importDevice, previewDevice, ...lifeOperations } = lives;
    return { context, lives: lifeOperations, backup: { export: ({ images = true } = {}) => exportDevice(images), preview: previewDevice, import: importDevice, nearLimit } };
}
