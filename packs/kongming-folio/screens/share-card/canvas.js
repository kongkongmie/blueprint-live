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
        const photo = (url,x,y,w,h,r,contain=false) => {
            const img = assets.get(url);
            if (!draw || !img) return false;
            const scale = (contain ? Math.min : Math.max)(w/img.width,h/img.height);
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
        if (local.rows) for (const {speaker,text,mine,avatar,photo:src,title,money,quote,kind} of local.rows) {
            const top=y;
            if (kind==="note") { y=paragraph(text,35,y,290,13,"ink-muted")+8; continue; }
            face(avatar,mine?306:22,y,mine);
            label('',0,0,12,'ink-muted');
            for (const line of lines(g,speaker,230)) {
                label(line,mine?298-measure(g,line):62,y+12,12,'ink-muted'); y+=17;
            }
            if (quote) y=paragraph("↳ "+quote,62,y,230,12,"ink-muted");
            const ink = money?'gold-ink':mine?'bubble-me-ink':'ink';
            const body = text;
            label('',0,0,16,ink);
            const parts = body ? lines(g,body,207) : [];
            const w = Math.max(src?(kind==="sticker"?132:203):title?Math.min(230,measure(g,title)+26):44,...parts.map(l => measure(g,l)+24));
            const x = mine?298-w:62;
            const h = 16+parts.length*24+(title?23:0)+(src?115:0);
            rect(x,y,w,h,mine?[12,3,12,12]:[3,12,12,12],money?'gold-soft':mine?'bubble-me':'surface');
            y+=8;
            if (title) { label(title,x+12,y+15,13,ink); y+=23; }
            if (src) {
                if (kind==="sticker") rect(x+12,y,w-24,108,6,night?"ink":"sheet");
                if (!photo(src,x+12,y,w-24,108,6,kind==="sticker")) {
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
            y = Math.max(y+43,paragraph((wb?'@':'')+card.author.name,64,y+5,267,16,wb?'gold-ink':'accent-ink')+10);
            const x = wb?22:64, w = 338-x;
            y = paragraph(card.text,x,y,w,17,'ink')+10;
            const cols=local.photos.length>1?3:1;
            const size=(w+4)/cols-4, h=cols===1?size*.75:size;
            for (const [i,pic] of local.photos.entries()) {
                const left=x+i%cols*(size+4);
                if (!photo(pic.src,left,y,size,h,6)) {
                    rect(left,y,size,h,6,'accent-soft');
                    label('图片暂缺',left+8,y+h/2,13,'accent-ink');
                }
                if (i%cols===cols-1 || i===local.photos.length-1) y+=h+4;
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
