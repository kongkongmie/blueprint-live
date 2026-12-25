const PLACE_TYPES = new Set(['现实', '历史', '虚构']);
const placeName = value => String(value ?? '').trim().slice(0, 40);

export function parseCleanPlaces(location, places) {
    const [city, type, climateCity] = String(location ?? '').split(/[｜|]/).map(placeName);
    return {
        location: city && PLACE_TYPES.has(type) ? { city, type, climateCity: climateCity || '' } : null,
        places: [...new Set(String(places ?? '').split(/[｜|\n]/).map(placeName).filter(Boolean))].slice(0, 12),
    };
}

export function applyCleanPlaces(contact, { location, places }) {
    if (location && contact.citySource !== 'manual' && (!contact.city || contact.citySource === 'clean')) {
        contact.city = location.city;
        contact.citySource = 'clean';
        contact.cityType = location.type;
        contact.climateCity = location.climateCity;
    }
    if (places?.length) contact.storyPlaces = places;
}

// 只采集素材明确标注的场景、地点词和常见地点后缀，用户也可以填写原文里的其它地点。
export function collectStoryPlaces(contact, story) {
    const places = new Set();
    const add = value => { const name = placeName(value); if (name) places.add(name); };
    const scan = text => {
        for (const match of String(text ?? '').matchAll(/(?:地点|场景|所在地|地址)\s*[:：]\s*([^\n，。；|｜]{1,40})|(?:前往|来到|抵达|约在|改去|在|到|^|[\s「『“，。；、])([\p{Script=Han}]{0,8}?(?:旧书店|书店|火车站|车站|码头|广场|街道|咖啡馆|图书馆|公园|宫殿|港口|剧院|小巷))(?=$|[\s」』”，。；、里旁外前了见等碰])/gu)) {
            add(match[1] || match[2]);
        }
    };
    add(story?.scene?.split(/[｜|，。；\n]/)[0]);
    scan(story?.plot);
    for (const row of [...(story?.chatHistory ?? [])].reverse()) scan(row.text);
    for (const card of contact?.profileDeck?.cards ?? []) {
        if (card.enabled !== false && ['world', 'relations'].includes(card.kind)) {
            scan(card.content);
            scan(card.note);
        }
    }
    for (const name of contact?.storyPlaces ?? []) add(name);
    add(contact?.city);
    return [...places].slice(0, 16);
}
