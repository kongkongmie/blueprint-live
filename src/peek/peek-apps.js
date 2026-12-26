// TA 手机里有哪些 App。人人都有的四个写在这里；只有 TA 才会装的由模型在第一次进门时定，落在同样几种版式里。
export const FORMS = Object.freeze({ messages: '对话', list: '条目', notes: '便笺', photos: '照片', timeline: '时间线' });
const formByName = new Map(Object.entries(FORMS).map(([key, name]) => [name, key]));
/** 专属 App 只能选这几种；写了别的当条目。 */
export const extraForm = name => { const key = formByName.get(String(name ?? '').trim()); return key && key !== 'messages' ? key : 'list'; };

export const BUILTIN_APPS = Object.freeze([
    { key: 'messages', name: '微信', form: 'messages' },
    { key: 'album', name: '相册', form: 'photos' },
    { key: 'notes', name: '备忘录', form: 'notes' },
    { key: 'browser', name: '浏览器', form: 'list' },
].map(Object.freeze));

/** 每种版式最多留多少条，更早的丢掉。 */
export const KEEP = Object.freeze({ messages: 10, lines: 40, list: 40, notes: 24, photos: 24, timeline: 40 });

export const appsOf = record => [...BUILTIN_APPS, ...(record?.extras ?? [])];
export const appOf = (record, key) => appsOf(record).find(app => app.key === key) ?? null;

const plain = name => String(name ?? '').normalize('NFKC').replace(/[\s「」《》"“”]/g, '').toLowerCase();
export const sameName = (a, b) => !!plain(a) && plain(a) === plain(b);
/** 通知和「停在」里写的是 App 名，认回是哪一个；认不出就只当文字。 */
export const appNamed = (record, name) => appsOf(record).find(app => sameName(app.name, name)
    || app.key === 'messages' && /^(?:微信|消息|短信|聊天)$/.test(plain(name)))?.key ?? null;
