// 查手机只读投影。会话以对方手机为视角，真实私聊只取服务提供的记录。
function conversations({ sections, realConversation }, owner) {
    const aliases = new Map();
    for (const raw of sections.remarks?.others ?? []) {
        const match = /^([^:：]+)[:：]\s*(.+)$/.exec(raw);
        if (match) aliases.set(match[1].trim(), match[2].trim());
    }
    const display = name => aliases.get(name) || name;
    const chats = new Map((sections.chats ?? []).map(item => [display(item.name), item.messages]));
    const lines = [...(sections.wechat ?? [])].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    // 截断时可能只有聊天段，仍让已拿到的记录可读。
    for (const [name, messages] of chats) {
        if (!lines.some(line => display(line.name) === name)) lines.push({ name, last: messages.at(-1)?.text });
    }
    const rows = lines.map(line => ({
        ...line, name: display(line.name),
        messages: (chats.get(display(line.name)) ?? []).map(m => ({
            ...m, speaker: display(m.speaker), outgoing: [owner, '我', 'TA'].includes(m.speaker),
        })),
    }));
    if (realConversation) {
        const { name, messages } = realConversation;
        const last = messages.at(-1);
        rows.unshift({
            name, real: true, last: last?.text, time: last?.time,
            messages: messages.map(m => ({
                text: m.text, time: m.time, outgoing: m.from !== 'me', speaker: m.from === 'me' ? name : owner,
            })),
        });
    }
    return rows;
}

export function buildPeekView(snapshot, page, owner, index = 0) {
    const { sections, missing = [] } = snapshot;
    const section = page === 'hidden' ? 'album' : page;
    const viewed = ['home', 'weibo', 'alt'].includes(section) ? [] : section === 'wechat' ? ['wechat', 'remarks'] : [section];
    const view = { missing, viewed: viewed.filter(key => !missing.includes(key)), rows: [] };
    if (section === 'lock') view.lock = sections.lock;
    else if (section === 'wechat' || section === 'chats') {
        const rows = conversations(snapshot, owner);
        if (section === 'wechat') {
            view.rows = rows.map(({ messages, ...row }) => row);
            view.remarks = sections.remarks;
        } else {
            const chat = rows[index];
            view.title = chat?.name;
            view.rows = chat?.messages ?? [];
            if (chat?.real) view.viewed = ['chats'];
        }
    } else if (section === 'album') {
        const photos = sections.album ?? [];
        view.rows = photos.filter(photo => !!photo.hidden === (page === 'hidden'));
        view.hasHidden = photos.some(photo => photo.hidden);
    } else if (section !== 'home') view.rows = sections[section] ?? [];
    return view;
}
