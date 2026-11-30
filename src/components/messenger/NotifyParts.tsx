"use client";

import Link from "next/link";
import { ReactNode, useEffect, useRef, useState } from "react";
import { ArrowLeft, AtSign, Bell, Check, Gift, Lock, Mail, MessageCircle, ShieldCheck, User, Users } from "lucide-react";
import { CookieSettingsButton } from "@/components/CookieConsent";
import { LEGAL_DOCS } from "@/lib/messenger/legal";

/** Время в формате м:сс. */
export const fmtTime = (sec: number) => `${Math.floor(Math.max(0, sec) / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;

const STEP_ICONS = [User, AtSign, Mail, ShieldCheck, Lock];

/** Верхняя панель мастера: кнопка «назад» и степпер из стеклянных пузырьков с иконками шагов. */
export function NxTop({ step, total, onBack }: { step: number; total: number; onBack: () => void }) {
  return (
    <div className="nx-top">
      <button type="button" className="nx-back" onClick={onBack} aria-label="Назад"><ArrowLeft size={18} /></button>
      <ol className="nx-stepper" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step} aria-label={`Шаг ${step} из ${total}`}>
        {Array.from({ length: total }).map((_, i) => {
          const Ic = STEP_ICONS[i] ?? User;
          const st = i + 1 < step ? "done" : i + 1 === step ? "cur" : "";
          return <li key={i} className={`nx-st ${st}`}><b>{st === "done" ? <Check size={15} strokeWidth={2.6} /> : <Ic size={15} />}</b></li>;
        })}
      </ol>
    </div>
  );
}

/** Поле ввода с иконкой слева. */
export function NxField({ icon, bad, children }: { icon?: ReactNode; bad?: boolean; children: ReactNode }) {
  return <div className={`nx-field ${bad ? "bad" : ""}`}>{icon}{children}</div>;
}

/** Ссылки на документы (политика, согласие на ПД, правила, cookie, оферта). */
export function LegalLinks({ newTab }: { newTab?: boolean }) {
  const order = ["privacy", "pd-consent", "rules", "cookies", "offer"];
  const docs = order.map((s) => LEGAL_DOCS.find((d) => d.slug === s)!).filter(Boolean);
  const label: Record<string, string> = { privacy: "Политика конфиденциальности", "pd-consent": "Согласие на обработку ПД", rules: "Правила пользования", cookies: "Cookie Policy", offer: "Публичная оферта" };
  return (
    <nav className="nx-links" aria-label="Документы">
      {docs.map((d) => (
        <Link key={d.slug} href={`/m/legal/${d.slug}`} {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{label[d.slug] ?? d.title}</Link>
      ))}
      <CookieSettingsButton>Настройки cookie</CookieSettingsButton>
    </nav>
  );
}

const SLIDES = [
  { icon: MessageCircle, title: "Добро пожаловать в MiliGram", text: "Мессенджер, в котором легко оставаться на связи с теми, кто тебе важен." },
  { icon: Users, title: "Чаты, группы и каналы", text: "Личные переписки, группы, каналы с реакциями, голосовые и видеокружки." },
  { icon: Gift, title: "Подарки и оформление", text: "Рамки, статусы, цвет ника и подарки — чтобы выделяться." },
  { icon: AtSign, title: "Твой @username", text: "Придумай уникальное имя — по нему тебя найдут друзья. Займёт меньше минуты." },
];

/** Карусель приветствия: «Далее» листает, на последнем слайде — «Создать аккаунт», «У меня уже есть аккаунт» и документы. Работает свайп. */
export function IntroCarousel({ onCreate, onLogin }: { onCreate: () => void; onLogin: () => void }) {
  const [i, setI] = useState(0);
  const startX = useRef<number | null>(null);
  const last = i === SLIDES.length - 1;
  const go = (n: number) => setI(Math.min(SLIDES.length - 1, Math.max(0, n)));

  return (
    <div className="nx-col">
      <div className="nx-step">
        <p className="nx-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/miligram/icon-512.png" alt="" />MiliGram
        </p>
        <div
          className="nx-slides"
          onTouchStart={(e) => { startX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (startX.current == null) return;
            const dx = e.changedTouches[0].clientX - startX.current;
            startX.current = null;
            if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1));
          }}
        >
          <div className="nx-track" style={{ transform: `translateX(-${i * 100}%)` }}>
            {SLIDES.map((s, k) => {
              const Icon = s.icon;
              return (
                <div key={k} className="nx-slide" aria-hidden={k !== i}>
                  <div className="nx-hero">
                    <span className="nx-ico"><Icon size={38} strokeWidth={1.6} /></span>
                    <h2>{s.title}</h2>
                    <p>{s.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="nx-dots">
          {SLIDES.map((_, k) => <button key={k} type="button" aria-label={`Слайд ${k + 1}`} onClick={() => go(k)} className={`nx-dot ${k === i ? "on" : ""}`} />)}
        </div>
        {last ? (
          <div className="nx-foot" style={{ paddingTop: 0 }}>
            <button type="button" className="nx-btn nx-btn-primary" onClick={onCreate}>Создать аккаунт</button>
            <button type="button" className="nx-btn nx-btn-ghost" onClick={onLogin}>У меня уже есть аккаунт</button>
            <LegalLinks />
          </div>
        ) : (
          <div className="nx-foot" style={{ paddingTop: 0 }}>
            <button type="button" className="nx-btn nx-btn-primary" onClick={() => go(i + 1)}>Далее</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Шесть ячеек кода поверх одного настоящего input: работают вставка, автоподстановка с телефона и обычная клавиатура. */
export function OtpCells({ value, onChange, disabled, error }: { value: string; onChange: (v: string) => void; disabled?: boolean; error?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="nx-otp" style={{ position: "relative" }} onClick={() => ref.current?.focus()}>
      {Array.from({ length: 6 }).map((_, k) => {
        const active = focused && k === Math.min(value.length, 5);
        return (
          <div key={k} className={`nx-cell ${error ? "bad" : active ? "act" : value[k] ? "fill" : ""}`}>
            {value[k] ?? (active ? <span className="nx-caret" /> : "")}
          </div>
        );
      })}
      <input
        ref={ref} value={value} disabled={disabled} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" aria-label="Код из письма"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, fontSize: 16 }}
      />
    </div>
  );
}

/** Оценка пароля 0..4 (длина, регистр, цифры, символы). */
export function passwordScore(p: string): number {
  let s = 0;
  if (p.length >= 8) s++;
  if (p.length >= 12) s++;
  if (/[a-zа-я]/.test(p) && /[A-ZА-Я]/.test(p)) s++;
  if (/\d/.test(p) && /[^A-Za-zА-Яа-я0-9]/.test(p)) s++;
  return Math.min(4, s);
}
export function StrengthBar({ password }: { password: string }) {
  const s = password ? Math.max(1, passwordScore(password)) : 0;
  return <div className="nx-strength" aria-hidden>{[0, 1, 2, 3].map((k) => <i key={k} className={k < s ? "on" : ""} />)}</div>;
}

const CHAT: { me: boolean; t: string }[] = [
  { me: false, t: "Привет! Ты уже в MiliGram?" },
  { me: true, t: "Да, мне тут нравится" },
  { me: false, t: "А переписки защищены?" },
  { me: true, t: "Да, сквозное шифрование (E2E): читать можем только мы 🔒" },
  { me: false, t: "Супер, тоже регистрируюсь!" },
];

/** Правая витрина: вылетает телефон, в нём друзья переписываются о безопасности MiliGram (печатают по очереди, цикл повторяется). */
export function NxStage({ intro }: { intro?: boolean }) {
  const [n, setN] = useState(0);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    let stop = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const wait = (ms: number) => new Promise<void>((r) => { timers.push(setTimeout(r, ms)); });
    (async () => {
      await wait(1300);
      while (!stop) {
        setN(0);
        for (let i = 0; i < CHAT.length; i++) {
          setTyping(true); await wait(950); if (stop) return;
          setTyping(false); setN(i + 1); await wait(1150);
        }
        await wait(3600);
      }
    })();
    return () => { stop = true; timers.forEach(clearTimeout); };
  }, []);
  const phoneRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState(false);
  useEffect(() => {
    const el = phoneRef.current;
    const scene = sceneRef.current;
    if (!el || !scene) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const BASE = -16;
    let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
    let ang = BASE, vel = 0, dragging = false, lastX = 0, lastT = 0;
    const t0 = performance.now();
    const onMove = (e: PointerEvent) => { tx = (e.clientX / window.innerWidth - 0.5) * 2; ty = (e.clientY / window.innerHeight - 0.5) * 2; };
    // перетаскивание: крутим телефон вокруг оси, после отпускания — инерция и мягкий возврат лицом к экрану
    const down = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastT = performance.now(); vel = 0; try { scene.setPointerCapture(e.pointerId); } catch {} setDragged(true); scene.classList.add("grab"); };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const now = performance.now();
      const dx = e.clientX - lastX;
      ang += dx * 0.6;
      vel = (dx * 0.6) / Math.max(1, now - lastT) * 16;
      lastX = e.clientX; lastT = now;
    };
    const up = () => { dragging = false; scene.classList.remove("grab"); };
    scene.addEventListener("pointerdown", down);
    scene.addEventListener("pointermove", move);
    scene.addEventListener("pointerup", up);
    scene.addEventListener("pointercancel", up);
    window.addEventListener("pointermove", onMove, { passive: true });
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (document.hidden) return;
      const t = (performance.now() - t0) / 1000;
      cx += (tx - cx) * 0.06; cy += (ty - cy) * 0.06;
      if (!dragging) {
        if (Math.abs(vel) > 0.08) { ang += vel; vel *= 0.95; }
        else {
          vel = 0;
          const target = Math.round((ang - BASE) / 360) * 360 + BASE + Math.sin(t * 0.8) * 7 + cx * 14;
          ang += (target - ang) * 0.06;
        }
      }
      const rx = 7 + Math.cos(t * 0.6) * 3 - cy * 9;
      el.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ang.toFixed(2)}deg)`;
      // блик на стекле «бежит» при повороте, тень под телефоном сжимается
      const rel = (((ang - BASE) % 360) + 540) % 360 - 180;
      el.style.setProperty("--sx", `${Math.max(-20, Math.min(120, 50 + rel * 0.9)).toFixed(1)}%`);
      scene.style.setProperty("--sh", `${(1 - Math.min(Math.abs(Math.sin(((ang - BASE) * Math.PI) / 180)), 0.7) * 0.5).toFixed(3)}`);
      if (reduced) cancelAnimationFrame(raf);
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      scene.removeEventListener("pointerdown", down);
      scene.removeEventListener("pointermove", move);
      scene.removeEventListener("pointerup", up);
      scene.removeEventListener("pointercancel", up);
    };
  }, []);
  const next = CHAT[n];
  return (
    <aside className={`nx-stage ${intro ? "intro" : ""}`} aria-hidden>
      <div className="nx-phone-in" ref={sceneRef}>
        <div className="nx-float">
        <div className="nx-phone" ref={phoneRef}>
          {Array.from({ length: 9 }).map((_, i) => (
            <i key={i} className={`nx-layer ${i === 8 ? "face" : ""}`} style={{ transform: `translateZ(${(i - 4) * 2.8}px)`, background: i === 8 ? undefined : `hsl(236 38% ${24 + Math.abs(i - 4) * 5}%)` }} />
          ))}
          <i className="nx-sbtn l1" /><i className="nx-sbtn l2" /><i className="nx-sbtn l3" /><i className="nx-sbtn r1" />
          <div className="nx-backpanel">
            <div className="nx-cam"><i /><i /><i /></div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/miligram/icon-512.png" alt="" className="nx-back-logo" />
            <span className="nx-back-name">MiliGram</span>
          </div>
          <div className="nx-chip-f c1"><Lock size={16} /> Сквозное шифрование</div>
          <div className="nx-chip-f c2"><Bell size={16} /> Уведомления о входах</div>
          <div className="nx-chip-f c3"><ShieldCheck size={16} /> Двухфакторный вход</div>
          <div className="nx-screen">
            <span className="nx-notch" />
            <div className="nx-chat-head">
              <span className="nx-ava">А</span>
              <div><b>Алина</b><small>в сети</small></div>
              <Lock size={15} className="nx-chat-lock" />
            </div>
            <div className="nx-chat-body">
              {CHAT.slice(0, n).map((m, i) => <div key={i} className={`nx-msg ${m.me ? "me" : ""}`}>{m.t}</div>)}
              {typing && next && <div className={`nx-msg nx-typing ${next.me ? "me" : ""}`}><i /><i /><i /></div>}
            </div>
            <div className="nx-chat-input"><span>Сообщение</span><i /></div>
          </div>
        </div>
        </div>
        <div className="nx-phone-shadow" />
        {!dragged && <span className="nx-drag-hint">↻ Потяни, чтобы покрутить</span>}
      </div>
      {!intro && <p className="nx-stage-cap"><b>MiliGram</b> — общайся спокойно.<br />Переписки защищены шифрованием.</p>}
    </aside>
  );
}

/** Приветствие: слева текст и кнопки, справа (на телефоне — сверху) анимированный телефон. */
export function IntroScreen({ onCreate, onLogin }: { onCreate: () => void; onLogin: () => void }) {
  return (
    <div className="nx-split">
      <div className="nx-col">
        <div className="nx-step">
          <p className="nx-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/miligram/icon-512.png" alt="" />MiliGram
          </p>
          <h1 className="nx-h1 nx-big">Переписка, в которой тебе спокойно</h1>
          <p className="nx-p">Чаты, группы и каналы со сквозным шифрованием и защитой входа: двухфакторная проверка и уведомления о каждом входе.</p>
          <div className="nx-foot">
            <button type="button" className="nx-btn nx-btn-primary" onClick={onCreate}>Создать аккаунт</button>
            <button type="button" className="nx-btn nx-btn-ghost-solid" onClick={onLogin}>У меня уже есть аккаунт</button>
            <a href="/m/install" className="nx-link-btn">Как установить и пользоваться</a>
            <LegalLinks />
          </div>
        </div>
      </div>
      <NxStage intro />
    </div>
  );
}

/** Объёмная стеклянная «пузырь-чат» фигура: слои с глубиной, медленно поворачивается, рядом летают глянцевые шары. Только CSS, без библиотек. */
export function NxGem({ className = "" }: { className?: string }) {
  const N = 14;
  return (
    <div className={`nx-gem ${className}`} aria-hidden>
      <div className="nx-gem-rot">
        {Array.from({ length: N }).map((_, i) => (
          <i key={i} className={i === N - 1 ? "front" : ""} style={{ transform: `translateZ(${(i - N / 2) * 4}px)`, borderColor: `hsl(${252 - i * 4} 88% ${34 + i * 2.6}%)` }} />
        ))}
      </div>
      <span className="nx-ball b1" /><span className="nx-ball b2" /><span className="nx-ball b3" />
    </div>
  );
}

const LQ_VS = "attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}";
const LQ_FS = `
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform vec2 uMouse;
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.0)/k;return min(a,b)-h*h*k*0.25;}
float map(vec3 p,float asp){
  float t=uTime*0.55;
  float ax=min(asp,1.9)*0.62;
  float d=length(p-vec3(sin(t)*ax*0.9+0.2,cos(t*1.3)*0.45,0.0))-0.78;
  d=smin(d,length(p-vec3(cos(t*0.8+2.0)*ax,sin(t*1.1)*0.7,0.3))-0.55,0.6);
  d=smin(d,length(p-vec3(sin(t*0.7+4.0)*ax*0.8,cos(t*0.9+1.0)*0.8,-0.2))-0.42,0.55);
  d+=sin(p.x*3.5+t*2.0)*sin(p.y*3.5+t*1.6)*sin(p.z*3.5+t)*0.03;
  return d;
}
vec3 env(vec3 d){
  float y=d.y*0.5+0.5;
  vec3 c=mix(vec3(0.02,0.03,0.18),vec3(0.38,0.28,1.0),y);
  c+=vec3(0.10,0.75,1.0)*pow(max(dot(d,normalize(vec3(-0.6,0.4,0.7))),0.0),5.0);
  c+=vec3(0.75,0.45,1.0)*pow(max(dot(d,normalize(vec3(0.8,-0.3,0.5))),0.0),7.0)*0.8;
  c+=vec3(1.0)*pow(max(dot(d,normalize(vec3(0.4,0.8,0.5))),0.0),36.0)*2.2;
  return c;
}
void main(){
  float asp=uRes.x/uRes.y;
  vec2 uv=(gl_FragCoord.xy*2.0-uRes)/uRes.y;
  uv+=uMouse*0.05;
  vec3 ro=vec3(0.0,0.0,3.2);
  vec3 rd=normalize(vec3(uv,-1.9));
  float t=0.0,m=10.0;float hit=0.0;vec3 p=ro;
  for(int i=0;i<60;i++){
    p=ro+rd*t;
    float d=map(p,asp);
    m=min(m,d);
    if(d<0.002){hit=1.0;break;}
    t+=d;
    if(t>8.0)break;
  }
  vec3 col=vec3(0.0);float a=0.0;
  if(hit>0.5){
    vec2 e=vec2(0.004,0.0);
    vec3 n=normalize(vec3(map(p+e.xyy,asp)-map(p-e.xyy,asp),map(p+e.yxy,asp)-map(p-e.yxy,asp),map(p+e.yyx,asp)-map(p-e.yyx,asp)));
    float fres=pow(1.0-max(dot(n,-rd),0.0),3.0);
    vec3 refl=env(reflect(rd,n));
    vec3 refr=env(refract(rd,n,0.7));
    vec3 inner=mix(vec3(0.22,0.15,0.8),vec3(0.1,0.8,1.0),n.y*0.5+0.5);
    col=mix(refr*0.65+inner*0.5,refl,clamp(fres*0.95+0.1,0.0,1.0));
    col+=vec3(1.0)*pow(max(dot(n,normalize(vec3(0.45,0.8,0.6))),0.0),70.0)*1.3;
    a=0.92;
    col*=a;
  } else {
    a=exp(-max(m,0.0)*7.0)*0.28;
    col=vec3(0.35,0.42,1.0)*a;
  }
  gl_FragColor=vec4(col,a);
}`;

/** Живое 3D на WebGL: жидкая стеклянная капля (метаболы с преломлением и бликами), считается шейдером, без библиотек. Нет WebGL — покажется CSS-фигура. */
export function NxLiquid({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ok, setOk] = useState(true);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false }) as WebGLRenderingContext | null;
    if (!gl) { setOk(false); return; }
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, LQ_VS);
    const fs = compile(gl.FRAGMENT_SHADER, LQ_FS);
    const pr = gl.createProgram();
    if (!vs || !fs || !pr) { setOk(false); return; }
    gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { setOk(false); return; }
    gl.useProgram(pr);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(pr, "uRes");
    const uTime = gl.getUniformLocation(pr, "uTime");
    const uMouse = gl.getUniformLocation(pr, "uMouse");
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    const onMove = (e: PointerEvent) => { mouse.tx = (e.clientX / window.innerWidth - 0.5) * 2; mouse.ty = (0.5 - e.clientY / window.innerHeight) * 2; };
    window.addEventListener("pointermove", onMove, { passive: true });
    let raf = 0;
    const t0 = performance.now();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const w = cv.clientWidth, h = cv.clientHeight;
      if (!w || !h || document.hidden) return;
      const k = Math.min(window.devicePixelRatio || 1, 2) * 0.7;
      const cw = Math.round(w * k), ch = Math.round(h * k);
      if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; gl.viewport(0, 0, cw, ch); }
      mouse.x += (mouse.tx - mouse.x) * 0.05; mouse.y += (mouse.ty - mouse.y) * 0.05;
      gl.uniform2f(uRes, cw, ch);
      gl.uniform1f(uTime, reduced ? 3 : (performance.now() - t0) / 1000 + 3);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (reduced) cancelAnimationFrame(raf);
    };
    frame();
    return () => { cancelAnimationFrame(raf); window.removeEventListener("pointermove", onMove); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
  }, []);
  if (!ok) return <NxGem className="big fallback" />;
  return <canvas ref={ref} className={`nx-liquid ${className}`} aria-hidden />;
}

/** Фон экрана: жидкая 3D-капля на весь экран + SVG-фильтр «жидкого стекла» для карточек. Ставится первым ребёнком экрана. */
export function NxBg() {
  return (
    <div className="nx-bg" aria-hidden>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <filter id="nx-liquid" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.007 0.011" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="22" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <NxLiquid />
    </div>
  );
}
