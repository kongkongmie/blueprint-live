// 新功能的存放格。全机、每部手机、每个聊天各有一个 mods：{ 功能编号: { v, secrets, named, data } }，v 是功能自己的版本。
// 用到才读、才升级；读不了只停这一个功能，原件不动。不认识的格子谁都不碰。用法见 功能树/底层/存放格.md。
import { LiveError } from '../../core/errors.js';
import { deepFreeze } from '../schema.js';
import { declareMod } from './rules.js';

const PLACES = {
    settings: { get: store => store.getSettings(), put: (store, fn) => store.mutateSettings(fn) },
    phone: { get: store => store.getPhoneState(), put: (store, fn) => store.mutatePhone(phone => fn(phone)) },
    chat: { get: store => store.getChatState(), put: (store, fn) => store.mutateChat(fn) },
};
/** 已经拿在手上的那部手机（算备忘、清记忆时给的），当 store 用。 */
export const inHand = phone => ({ getPhoneState: () => phone, mutatePhone: fn => fn(phone) });
const ID = /^[a-z][a-z0-9-]{1,31}$/;
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const texts = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const version = value => Number.isSafeInteger(value) && value > 0;
const fail = (code, message, cause) => Object.assign(new LiveError('storage', message, { cause }), { code });
const newer = id => fail('MOD_NEWER', `「${id}」的数据是更新的蓝图 Live 写的，请先更新扩展`);
const broken = (id, cause) => fail('MOD_BROKEN', `「${id}」的数据读不出来，原来的没有动`, cause);

/**
 * 声明一格。同一个功能要存几处，就用同一个 id 各声明一次。写错了当场抛错，不等到用户手里。
 * at        'settings' 全机、'phone' 这部手机、'chat' 这个聊天
 * v, steps  当前版本；steps[2] 收第 1 版的 data、交回第 2 版的，一版一步
 * defaults  没存过时的样子；normalize 补齐和纠正，两个都要交回普通对象
 * secrets   密钥字段名，不进备份，只许放全机；named 拿人名当键的表的字段名。没有也要写 []
 */
export function defineMod({ id, at, v = 1, defaults, normalize = data => data, steps = {}, secrets, named }) {
    const wrong = why => { throw new TypeError(`存放格 ${id}：${why}`); };
    if (!ID.test(id ?? '')) wrong('编号只用小写字母、数字和短横');
    if (!Object.hasOwn(PLACES, at)) wrong('at 要写 settings、phone 或 chat');
    if (!version(v)) wrong('版本要是正整数');
    if (typeof defaults !== 'function' || typeof normalize !== 'function') wrong('defaults、normalize 要是函数');
    if (!texts(secrets) || !texts(named)) wrong('secrets、named 都要写明，没有就写 []');
    if (secrets.length && at !== 'settings') wrong('密钥只许放全机：聊天文件和单段人生会被拿去分享');
    for (let to = 2; to <= v; to++) if (typeof steps[to] !== 'function') wrong(`缺少升到第 ${to} 版的步骤`);
    declareMod(id, { secrets, named });

    const seen = new WeakMap(); // 冻结的格子 → 读好的结果；格子没变就不重算
    let empty;

    /** data 归我改：要么是新的默认值，要么是拷贝或草稿。 */
    function open(cell) {
        if (cell === undefined) return normalize(defaults());
        if (!plain(cell) || !version(cell.v)) throw broken(id);
        if (cell.v > v) throw newer(id);
        try {
            let { data } = cell;
            for (let to = cell.v + 1; to <= v; to++) data = steps[to](data);
            data = normalize(data);
            if (!plain(data)) throw new TypeError('归一化没有交回对象');
            return data;
        } catch (cause) { throw broken(id, cause); }
    }
    function cellIn(owner) {
        if (owner.mods === undefined) return undefined;
        if (!plain(owner.mods)) throw broken(id);
        return Object.hasOwn(owner.mods, id) ? owner.mods[id] : undefined;
    }
    function look(owner) {
        try {
            const cell = cellIn(owner);
            if (cell === undefined) return empty ??= deepFreeze({ status: 'ok', data: open() });
            const kept = plain(cell) && seen.get(cell);
            if (kept) return kept;
            const out = deepFreeze({ status: 'ok', data: open(structuredClone(cell)) });
            if (Object.isFrozen(cell)) seen.set(cell, out);
            return out;
        } catch (error) {
            const out = { status: error.code === 'MOD_NEWER' ? 'newer' : 'broken', data: null, error };
            const cell = plain(owner.mods) ? owner.mods[id] : null;
            if (plain(cell) && Object.isFrozen(cell)) seen.set(cell, out);
            return out;
        }
    }

    return {
        id, at, v,
        /** → { status, data, error }。ok 才有 data（冻结的，别改）；newer 请更新扩展；broken 读不出来；missing 这部手机不在了。 */
        read(store) {
            const owner = PLACES[at].get(store);
            return owner ? look(owner) : { status: 'missing', data: null };
        },
        /** fn(data) 直接改 data，返回值原样交回。读不了的格子不写，抛 MOD_NEWER / MOD_BROKEN / MOD_MISSING。 */
        async write(store, fn) {
            let found = false;
            const result = await PLACES[at].put(store, owner => {
                found = true;
                const cell = cellIn(owner);
                const data = open(Object.isFrozen(cell) ? structuredClone(cell) : cell);
                const out = fn(data);
                (owner.mods ??= {})[id] = { ...cell, v, secrets: [...secrets], named: [...named], data };
                return out;
            });
            if (!found) throw fail('MOD_MISSING', '这部手机已经不在了');
            return result;
        },
    };
}
