// 同一张画布用于预览、发布确认和 2× 导出。先量出全文，再分配像素。
const tooLong = '图片过长，请少选几条或关闭评论';
const width = 360;
function bodyFont(canvas) {
    return getComputedStyle(canvas).getPropertyValue('--lv-font-sans').trim() || 'serif';
}
export async function readyFont(canvas,{post,local}) {
    const fonts = canvas.ownerDocument.fonts;
    if (!fonts) return;
    const sample = JSON.stringify([post.card,local.comments]) + '聊天片段朋友圈微博蓝图语音转账';
    try { await fonts.load('400 16px '+bodyFont(canvas),sample); }
    catch { /* 自定义字体不可用时继续使用字体栈的下一项。 */ }
    await fonts.ready;
}
const chunks = str => str.match(/██|./gu) || [];
const measure = (g,text) => text.split('██').reduce((w,part,i) =>
    w+g.measureText(part).width+(i ? 2*Number(g.font.match(/([\d.]+)px/)?.[1] || 16) : 0),0);
function lines(g,text,max) {
    return text.split('\n').flatMap(p => {
        const out = [];
        let line = '';
        for (const ch of chunks(p)) {
            if (line && measure(g,line + ch) > max) {
                out.push(line);
                line = '';
            }
            line += ch;
        }
        if ([...line.replace(/[，。！？、；…]/gu,'')].length <= 1 && out.length && [...out.at(-1)].length > 2) {
            const prev = chunks(out.pop());
            line = prev.splice(-2).join("") + line;
            out.push(prev.join(''));
        }
        return [...out,line];
    });
}

export function paint(canvas,{post,local},assets) {
    const hits = [];
    const g = canvas.getContext('2d');
    const style = getComputedStyle(canvas);
    const color = key => style.getPropertyValue('--lv-' + key).trim();
    const sans = bodyFont(canvas);
    const night = !!canvas.closest('[data-mode=night]');
    function layout(draw,height) {
        const rect = (x,y,w,h,r,c) => {
            if (!draw) return;
            g.fillStyle = color(c);
            g.beginPath(); g.roundRect(x,y,w,h,r); g.fill();
        };
        const label = (str,x,y,size,c) => {
            g.font = size+'px '+sans;
            if (!draw) return;
            for (const [i,part] of str.split('██').entries()) {
                if (i) {
                    if (night) rect(x-1,y-size*.82-1,size*2+2,size*.87+2,3,'ink-muted');
                    rect(x,y-size*.82,size*2,size*.87,2,night?'surface':'ink');
                    x+=size*2;
                }
                g.fillStyle = color(c);
                g.fillText(part,x,y);
                x+=g.measureText(part).width;
            }
        };
        const photo = (url,x,y,w,h,r) => {
            const img = assets.get(url);
            if (!draw || !img) return false;
            const scale = Math.max(w/img.width,h/img.height);
            g.save();
            g.beginPath(); g.roundRect(x,y,w,h,r); g.clip();
            g.drawImage(img,x+(w-img.width*scale)/2,y+(h-img.height*scale)/2,img.width*scale,img.height*scale);
            g.restore();
            return true;
        };
        const face = (url,x,y,mine) => {
            if (photo(url,x,y,32,32,16)) return;
            rect(x,y,32,32,16,mine?'accent-soft':'gold-soft');
            const ink = mine?'accent-ink':'gold-ink';
            rect(x+12,y+7,8,8,4,ink); rect(x+8,y+17,16,8,[8,8,3,3],ink);
        };
        const paragraph = (str,x,y,w,size,c) => {
            label('',0,0,size,c);
            for (const line of lines(g,str,w)) {
                label(line,x,y+size,size,c);
                y += size+9;
            }
            return y;
        };
        const {card,type} = post;
        rect(0,0,width,height,0,'surface');
        rect(4,4,352,height-8,3,'border');
        rect(5,5,350,height-10,2,'sheet');
        label(({chat:'聊天片段',moment:'朋友圈',weibo:'微博'})[type],22,35,16,'accent-ink');
        rect(112,29,226,1,0,'border-soft');
        let y = 55;
        if (local.rows) for (const {speaker,text,mine,avatar,photo:src} of local.rows) {
            const top=y;
            face(avatar,mine?306:22,y,mine);
            label('',0,0,12,'ink-muted');
            for (const line of lines(g,speaker,230)) {
                label(line,mine?298-measure(g,line):62,y+12,12,'ink-muted'); y+=17;
            }
            const tag = text.match(/^［(语音|转账|红包|图片|表情)］/)?.[1];
            const title = ({语音:'▸ ılılıı  语音',转账:'¥  转账',红包:'◇  红包',图片:'▧  图片',表情:'☺  表情'})[tag];
            const money = tag==='转账' || tag==='红包';
            const ink = money?'gold-ink':mine?'bubble-me-ink':'ink';
            const body = title ? text.slice(4) : text;
            label('',0,0,16,ink);
            const parts = body ? lines(g,body,207) : [];
            const w = Math.max(src?203:title?115:44,...parts.map(l => measure(g,l)+24));
            const x = mine?298-w:62;
            const h = 16+parts.length*24+(title?23:0)+(src?115:0);
            rect(x,y,w,h,mine?[12,3,12,12]:[3,12,12,12],money?'gold-soft':mine?'bubble-me':'surface');
            y+=8;
            if (title) { label(title,x+12,y+15,13,ink); y+=23; }
            if (src) {
                if (!photo(src,x+12,y,w-24,108,6)) {
                    rect(x+12,y,w-24,108,6,'accent-soft');
                    label('图片暂不可用',x+58,y+59,13,'accent-ink');
                }
                y+=115;
            }
            for (const line of parts) { label(line,x+12,y+18,16,ink); y+=24; }
            y+=25;
            if (draw) hits.push({top,bottom:y});
        } else {
            const wb = type === 'weibo';
            face(local.avatar,22,y,false);
            y = Math.max(y+43,paragraph((wb?'@':'')+card.author,64,y+5,267,16,wb?'gold-ink':'accent-ink')+10);
            const x = wb?22:64, w = 338-x;
            y = paragraph(card.text,x,y,w,17,'ink')+10;
            for (const pic of local.photos) {
                if (!photo(pic.src,x,y,w,160,6)) {
                    rect(x,y,w,160,6,'accent-soft');
                    label('▧  配图',x+w/2-24,y+85,15,'accent-ink');
                }
                y = paragraph(pic.desc,x,y+166,w,13,'ink-muted')+10;
            }
            if (local.comments.length) {
                rect(x,y,w,1,0,'border'); y+=12;
                for (const comment of local.comments) y=paragraph(comment,x,y,w,14,'ink-2')+6;
            }
        }
        rect(22,y+10,230,1,0,'border-soft');
        label('蓝图 Live',270,y+15,12,'ink-muted');
        return Math.ceil(y+37);
    }
    const height = layout(false,1);
    if (height*2 > 16384) throw Error(tooLong);
    canvas.width = width*2;
    canvas.height = height*2;
    g.scale(2,2);
    layout(true,height);
    return hits;
}
