// 开局页的星环：实时绘制，不用图片。打开时从侧面翻开，之后缓缓公转。夜里是深空，白天是它的负片。
// 取不到 WebGL 就不画，页面只剩纸色；系统要求减少动效时只画定格。
const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const FRAG = `precision highp float;
uniform vec2 size; uniform float t, open, night, px; uniform vec3 paper, blue, gold;
#define TAU 6.2831853
float h1(float n){return fract(sin(n*127.1+3.7)*43758.5453);}
float h2(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*97.3);}
float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
float roll, lean; const float K=.42;
vec2 hub;
vec2 toRing(vec2 p){p-=hub;float c=cos(roll),s=sin(roll);p=vec2(c*p.x+s*p.y,-s*p.x+c*p.y);float w=1.+K*p.y;return vec2(p.x/w,p.y/(lean*w));}
vec2 toScreen(vec2 q){float y=q.y*lean;y=y/(1.-K*y);vec2 p=vec2(q.x*(1.+K*y),y);float c=cos(roll),s=sin(roll);return vec2(c*p.x-s*p.y,s*p.x+c*p.y)+hub;}
// 一层星尘：每一圈按自己的速度转，点在屏幕上始终是圆的
vec3 dust(vec2 p,float r,float th,float rings,float seed,float rad){
  float k=floor(r*rings),rc=(k+.5)/rings,n=floor(TAU*rc*rings*.5),spin=.05/pow(rc,1.5);
  float a=fract(th/TAU-spin*t/TAU+h1(k+seed))*n,c=floor(a);
  float rnd=h2(vec2(c+seed*7.,k+seed*13.));
  float jit=.3+.4*h2(vec2(k+seed,c+5.));
  float ang=((c+jit)/n+spin*t/TAU-h1(k+seed))*TAU;
  float d=length(p-toScreen(rc*vec2(cos(ang),sin(ang))));
  float lit=step(.62,rnd)*(.3+.7*fract(rnd*91.));
  float tw=.75+.25*sin(t*(1.+3.*fract(rnd*17.))+rnd*60.);
  return vec3(lit*tw*smoothstep(rad*px*(.6+fract(rnd*53.)),0.,d),fract(rnd*31.),0.);
}
float person(vec2 p,vec2 at,float s){p=(p-at)/s;float w=mix(.055,.125,smoothstep(0.,-.66,p.y));float body=max(abs(p.x)-w,abs(p.y+.36)-.36);float head=length((p-vec2(0.,-.86))*vec2(1.1,1.))-.105;return smoothstep(.035,-.02,min(body,head));}
void main(){
  vec2 p=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size.x;
  float e=open*open*(3.-2.*open);
  hub=vec2(1.13,.60)+vec2(0.,.10)*(1.-e);
  roll=mix(-2.5,.25,e)+.012*sin(t*.13);
  lean=mix(.03,.46,e)+.008*sin(t*.17);
  vec2 q=toRing(p);float r=length(q),th=atan(q.y,q.x);
  vec2 pr=p-hub;float horizon=smoothstep(.06,.34,1.+K*(cos(roll)*pr.y-sin(roll)*pr.x));
  float R=.56,o=r-R;
  float out_=smoothstep(-.004,.004,o)*horizon;
  float band=.30+.55*n1(r*38.)*(.35+.65*n1(r*150.+9.))+.42*pow(n1(r*330.),2.)+.22*n1(r*700.);
  float body=out_*exp(-max(o,0.)*3.1)*band;
  float rim=exp(-abs(o)*(o>0.?17.:55.))*horizon;
  float haze=horizon*(1.-smoothstep(-.004,.004,o))*exp(min(o,0.)*7.5)*(.35+.65*smoothstep(-.2,.5,q.y));
  vec3 a=dust(p,r,th,44.,1.,.95),b=dust(p,r,th,84.,2.,.75),c=dust(p,r,th,20.,3.,1.35);
  float fade=out_*(.30+exp(-max(o,0.)*1.5))*smoothstep(2.6,1.2,r);
  float spark=(a.x+b.x*.9+c.x)*fade*(.55+.45*smoothstep(.25,.6,p.x))*1.25;
  float hue=max(step(.86,a.y)*a.x,step(.88,c.y)*c.x)*fade;
  vec2 sc=floor(p*70.);float sr=h2(sc+4.);
  float star=step(.93,sr)*smoothstep(1.2*px,0.,length(p-(sc+.3+.4*vec2(h2(sc+9.),h2(sc+17.)))/70.))*(.25+.6*fract(sr*77.))*(1.-body);
  // 站在光沿上的两个人，影子拖向暗处
  float ang=1.98;vec2 f1=toScreen(R*1.012*vec2(cos(ang),sin(ang))),f2=toScreen(R*1.012*vec2(cos(ang-.05),sin(ang-.05)));
  float seen=smoothstep(.93,1.,open);
  float who=max(person(p,f1,.040),person(p,f2,.036))*seen;
  vec2 away=normalize(toScreen(R*1.3*vec2(cos(ang),sin(ang)))-f1);
  float sh=0.;for(int i=0;i<2;i++){vec2 g=p-(i==0?f1:f2);float l=dot(g,away),w=abs(g.x*away.y-g.y*away.x);sh=max(sh,smoothstep(.006,.001,w)*smoothstep(-.002,.004,l)*smoothstep(.13,.0,l));}
  sh*=seen*.6;
  vec3 col;
  if(night>.5){
    vec3 deep=blue*vec3(.16,.30,.56);
    col=mix(paper*.35,paper,smoothstep(.9,1.5,p.y));
    col+=deep*body*1.05+mix(blue,vec3(1.),.62)*rim*rim*1.05+blue*vec3(.45,.72,1.)*(rim*.42+haze*.62);
    col+=mix(vec3(.80,.90,1.),blue,.25)*spark*1.1+(gold*vec3(1.1,.62,.5)-vec3(.35,.45,.5))*hue+vec3(.75,.85,1.)*star;
    col*=1.-sh;col=mix(col,vec3(.01,.015,.03),who);
  }else{
    vec3 sea=clamp(blue*vec3(.72,1.05,1.28),0.,1.);
    col=paper;
    col=mix(col,sea,clamp(body*.46+rim*.36+haze*.36,0.,.88));
    col=mix(col,sea*vec3(.42,.52,.62),clamp(rim*rim*rim*.75,0.,1.));
    col=mix(col,mix(blue*.62,gold,step(.001,hue)),clamp(spark*.95,0.,.95));
    col=mix(col,blue,star*.55);
    col=mix(col,blue*.45,sh*.8);col=mix(col,blue*.28,who);
  }
  gl_FragColor=vec4(col,1.);
}`;

const FLIP = 2600; // 翻开用时，毫秒
const FRAME = 1000 / 30;
const SLOW = 6; // 连着这么多帧超过 90 毫秒，先降清晰度，降到底还慢就不再转
const SHARP = [2, 1, .6]; // 每个 CSS 像素最多画几个点

export function createOrbit(doc, { mode, tokens, isExpanded, onLeave, from = 0, moving = true }) {
    const canvas = doc.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power', preserveDrawingBuffer: true }); // 定格时不重画，换页重挂后画面得还在
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, 'a');
    gl.vertexAttribPointer(gl.getAttribLocation(program, 'a'), 2, gl.FLOAT, false, 0, 0);
    const at = name => gl.getUniformLocation(program, name);
    const u = Object.fromEntries(['size', 't', 'open', 'night', 'px', 'paper', 'blue', 'gold'].map(name => [name, at(name)]));
    const win = () => canvas.ownerDocument.defaultView;
    const still = !moving || win().matchMedia('(prefers-reduced-motion: reduce)').matches;
    let timer = 0, last = 0, elapsed = from, dead = false, seen = 0, slow = 0, sharp = 0, drawn = '';

    function draw() {
        const ratio = Math.min(win().devicePixelRatio || 1, SHARP[sharp]);
        const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
        if (!w || !h) return;
        drawn = canvas.clientWidth + 'x' + canvas.clientHeight;
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        gl.viewport(0, 0, w, h);
        gl.uniform2f(u.size, w, h);
        gl.uniform1f(u.px, ratio / w);
        gl.uniform1f(u.t, (still ? 40000 : elapsed) / 1000 + 20);
        gl.uniform1f(u.open, still ? 1 : Math.min(1, elapsed / FLIP));
        gl.uniform1f(u.night, mode === 'night' ? 1 : 0);
        for (const key of ['paper', 'blue', 'gold']) gl.uniform3fv(u[key], tokens[key]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function tick(now) {
        if (dead) return;
        timer = win().requestAnimationFrame(tick);
        const gap = now - seen;
        seen = now;
        if (!canvas.isConnected || !isExpanded()) { last = 0; return; }
        if (still || slow > SLOW) { // 不想动，或这台机器转不动：翻到位定格，尺寸变了才补画
            if (drawn !== canvas.clientWidth + 'x' + canvas.clientHeight) draw();
            return;
        }
        if (now - last < FRAME - 2) return;
        if (last && gap < 2000) slow = gap > 90 ? slow + 1 : Math.max(0, slow - .5);
        if (slow > SLOW && sharp < SHARP.length - 1) { sharp++; slow = 0; }
        if (slow > SLOW) { elapsed = Math.max(elapsed, FLIP); draw(); return; }
        elapsed += last ? Math.min(now - last, 100) : 0; // 收起或切走再回来，从停下的地方接着转
        last = now;
        draw();
    }
    timer = win().requestAnimationFrame(tick);
    onLeave(() => {
        dead = true;
        win()?.cancelAnimationFrame(timer);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
    });
    return canvas;
}

const kept = new WeakMap(); // 根节点 → 主屏正在转的那张
/** 主屏用：页面重画时接着转同一张，不重翻、不重编译；离开主屏一会儿就收掉。 */
export function keepOrbit(root, { mode, moving = true, isExpanded, onLeave }) {
    const tokens = orbitTokens(root), key = JSON.stringify([mode, moving, tokens]);
    let one = kept.get(root);
    if (one && (one.key !== key || one.canvas.ownerDocument !== root.ownerDocument || one.dead)) { one.stop(); one = null; }
    if (!one) {
        let stop = () => {};
        const canvas = createOrbit(root.ownerDocument, { mode, moving, tokens, isExpanded, from: kept.has(root) ? FLIP : 0, onLeave: fn => { stop = fn; } });
        if (!canvas) return null;
        const made = { key, canvas, dead: false, stop() { if (!made.dead) { made.dead = true; stop(); } } };
        kept.set(root, one = made);
    }
    onLeave(() => setTimeout(() => { if (!one.canvas.isConnected) one.stop(); }, 80));
    return one.canvas;
}

/** 从手机当前配色取三种颜色，换主题时星环跟着变。 */
export function orbitTokens(root) {
    const probe = root.ownerDocument.createElement('i');
    root.append(probe);
    const read = name => {
        probe.style.color = `var(${name})`;
        const parts = root.ownerDocument.defaultView.getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number);
        return parts.map(v => v / 255);
    };
    const out = { paper: read('--lv-surface'), blue: read('--lv-accent'), gold: read('--lv-gold') };
    probe.remove();
    return out;
}
